// The Claude connector: a key reaches one member's CRM and nothing else.
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { sha256 } from "./claude";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
afterEach(() => vi.unstubAllEnvs());

async function setup() {
  const t = convexTest(schema, modules);
  const make = async (email: string) => {
    const id = await t.run((ctx) => ctx.db.insert("users", { email }));
    return { id, as: t.withIdentity({ subject: `${id}|session` }) };
  };
  await t.mutation(internal.members.add, { emails: ["a@example.com", "b@example.com"] });
  const a = await make("a@example.com"), b = await make("b@example.com");
  const keyA = (await a.as.mutation(api.claude.makeKey, { label: "Claude" })).key;
  const keyB = (await b.as.mutation(api.claude.makeKey, { label: "Claude" })).key;
  let n = 0;
  const rpc = async (key: string, method: string, params: object = {}) => {
    const res = await t.fetch(`/mcp/${key}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    return { status: res.status, body: await res.json() as { result?: { content?: { text: string }[]; isError?: boolean; tools?: { name: string; description?: string }[]; instructions?: string }; error?: unknown } };
  };
  const tool = async (key: string, name: string, args: object = {}) => {
    const r = await rpc(key, "tools/call", { name, arguments: args });
    const c = r.body.result!;
    return { isError: !!c.isError, text: c.content![0]!.text, data: c.isError ? null : JSON.parse(c.content![0]!.text) };
  };
  return { t, a, b, keyA, keyB, rpc, tool };
}

describe("Claude connector", () => {
  test("handshake and tool list work with a real key, and refuse a fake one", async () => {
    const { rpc, keyA } = await setup();
    const init = await rpc(keyA, "initialize", { protocolVersion: "2025-06-18" });
    expect(init.status).toBe(200);
    expect(init.body.result?.instructions).toContain("1BB CRM");
    const list = await rpc(keyA, "tools/list");
    expect(list.body.result?.tools?.map((x) => x.name)).toContain("add_people");
    expect((await rpc("crm_" + "0".repeat(48), "initialize")).status).toBe(401);
    expect((await rpc("nonsense", "tools/list")).status).toBe(401);
  });

  test("a key only ever sees its own member", async () => {
    const { tool, keyA, keyB, b } = await setup();
    const added = await tool(keyA, "add_people", { people: [{ name: "Ana Lopez", email: "ana@x.com" }, { name: "Dup", email: "ANA@x.com" }] });
    expect(added.data).toEqual({ added: 1, skipped: 1, full: 0 });
    const found = await tool(keyA, "find_people", { search: "ana" });
    expect(found.data.total).toBe(1);
    expect((await tool(keyB, "find_people", {})).data.total).toBe(0);
    const id = found.data.people[0].id;
    expect((await tool(keyB, "get_person", { id })).isError).toBe(true);
    expect((await tool(keyB, "update_person", { id, changes: { name: "Hacked" } })).isError).toBe(true);
    expect((await b.as.query(api.crm.db, {})).people).toHaveLength(0);
  });

  test("conversations, setup, fields, processes and dashboard cards", async () => {
    const { tool, keyA, a } = await setup();
    const id = (await tool(keyA, "add_people", { people: [{ name: "Ben" }] })) && (await tool(keyA, "find_people", {})).data.people[0].id;
    const logged = await tool(keyA, "log_conversations", { items: [{ personId: id, kind: "text", body: "Asked about pricing", ref: "msg-1", source: "texts" }, { personId: id, kind: "text", body: "same", ref: "msg-1" }] });
    expect(logged.data).toEqual({ added: 1, skipped: 1 });
    expect((await tool(keyA, "get_person", { id })).data.history).toHaveLength(1);
    expect((await tool(keyA, "setup_step", { step: "basics", status: "done" })).data.next).toBe("type");
    expect((await tool(keyA, "set_custom_fields", { fields: [{ id: "Bad Id", label: "x" }] })).isError).toBe(true);
    await tool(keyA, "set_custom_fields", { fields: [{ id: "contract_end", label: "Contract end" }] });
    await tool(keyA, "save_process", { name: "New lead", steps: "Text within an hour" });
    await tool(keyA, "save_dashboard_card", { title: "Paid this month", value: "$1,200", source: "Stripe" });
    await tool(keyA, "save_dashboard_card", { title: "paid this month", value: "$1,500", source: "Stripe" });
    expect((await tool(keyA, "save_dashboard_card", { title: "x", value: "1", source: "y", link: "javascript:alert(1)" })).isError).toBe(true);
    const o = (await tool(keyA, "crm_overview", { today: "2026-11-18" })).data;
    expect(o.custom_fields).toEqual([{ id: "contract_end", label: "Contract end" }]);
    expect(o.processes[0].name).toBe("New lead");
    expect(o.dashboard).toHaveLength(1);
    expect(o.dashboard[0].value).toBe("$1,500");
    expect((await a.as.query(api.crm.db, {})).settings.customFields).toHaveLength(1);
  });

  test("theme, fields, and stages are per member, and a bad value is refused", async () => {
    const { tool, keyA, keyB } = await setup();
    const saved = await tool(keyA, "update_settings", { theme: "harbor", quietDays: 9, businessName: "A Co", yourName: "Ann" });
    expect(saved.data).toMatchObject({ theme: "harbor", quietDays: 9, businessName: "A Co", yourName: "Ann" });
    expect((await tool(keyA, "update_settings", { theme: "x".repeat(41) })).isError).toBe(true);
    expect((await tool(keyA, "set_custom_fields", { fields: [{ id: "contract_end", label: "Contract end", type: "date" }, { id: "instagram", label: "Instagram", placeholder: "handle" }] })).data.fields).toEqual([
      { id: "contract_end", label: "Contract end", type: "date" }, { id: "instagram", label: "Instagram", placeholder: "handle" },
    ]);
    expect((await tool(keyA, "set_custom_fields", { fields: [{ id: "contract_end", label: "Contract end", type: "money" }] })).isError).toBe(true);
    expect((await tool(keyA, "set_custom_fields", { fields: [{ id: "a", label: "A" }, { id: "a", label: "B" }] })).isError).toBe(true);
    await tool(keyA, "add_people", { people: [{ name: "Ann", fields: { contract_end: "2026-12-01", instagram: "ann" } }] });
    await tool(keyA, "set_custom_fields", { fields: [{ id: "contract_end", label: "Contract end", type: "date" }] });
    const id = (await tool(keyA, "find_people", {})).data.people[0].id;
    expect((await tool(keyA, "get_person", { id })).data.fields.instagram).toBe("ann");
    const stages = await tool(keyA, "set_stages", { stages: [{ id: "new", label: "New lead" }, { label: "Paused", rest: true }] });
    expect(stages.data.stages[1]).toMatchObject({ label: "Paused", rest: true });
    const mine = (await tool(keyA, "crm_overview", { today: "2026-11-23" })).data;
    expect(mine.theme).toBe("harbor");
    expect(mine.quiet_days).toBe(9);
    expect(mine.custom_fields).toEqual([{ id: "contract_end", label: "Contract end", type: "date" }]);
    expect(mine.stages.find((s: { label: string }) => s.label === "Paused").rest).toBe(true);
    const other = (await tool(keyB, "crm_overview")).data;
    expect(other.theme).toBe("onebb");
    expect(other.quiet_days).not.toBe(9);
    expect(other.custom_fields).toEqual([]);
    expect(other.stages.some((s: { label: string }) => s.label === "Paused")).toBe(false);
    expect((await tool(keyB, "set_stages", { stages: [{ label: "Only one" }] })).isError).toBe(true);
  });

  test("sharing switches are for the founders, and one founder cannot flip the other's person", async () => {
    const { t, b, tool, keyA, keyB, rpc } = await setup();
    await tool(keyA, "add_people", { people: [{ name: "Ada", about: "secret note" }] });
    const id = (await tool(keyA, "find_people", {})).data.people[0].id;
    expect((await rpc(keyA, "tools/list")).body.result?.tools?.map((x) => x.name)).not.toContain("set_sharing");
    expect((await tool(keyA, "set_sharing", { id, keep_private: true })).text).toBe("This is for the 1BB founders.");
    await expect(t.mutation(internal.claude.call, { hash: await sha256(keyA), tool: "shared_clients", args: {} })).rejects.toThrow("1BB founders");
    vi.stubEnv("FOUNDER_EMAILS", "a@example.com;b@example.com");
    expect((await rpc(keyA, "tools/list")).body.result?.tools?.map((x) => x.name)).toContain("set_sharing");
    expect((await tool(keyA, "set_sharing", { id, share_notes: true })).text).toContain("confirm_name");
    expect((await tool(keyA, "set_sharing", { id, share_notes: true, confirm_name: "Ada" })).data).toEqual({ ok: true });
    expect((await tool(keyA, "get_person", { id })).data).toMatchObject({ shareNotes: true });
    expect((await tool(keyA, "set_sharing", { id, keep_private: true })).data).toEqual({ ok: true });
    expect((await tool(keyA, "get_person", { id })).data).toMatchObject({ keepPrivate: true, shareNotes: false });
    expect((await tool(keyB, "set_sharing", { id, share_notes: true, confirm_name: "Ada" })).isError).toBe(true);
    expect((await tool(keyA, "set_sharing", { id })).isError).toBe(true);
    expect((await tool(keyA, "hand_off_person", { id, with_notes: true })).text).toContain("confirm_name");
    expect((await b.as.query(api.crm.db, {})).people).toHaveLength(0);
    const handed = await tool(keyA, "hand_off_person", { id, with_notes: true, confirm_name: "Ada" });
    expect(handed.isError).toBe(false);
    expect((await b.as.query(api.crm.db, {})).people[0]).toMatchObject({ name: "Ada", about: "secret note" });
  });

  test("deleting a person needs their exact name", async () => {
    const { tool, keyA } = await setup();
    await tool(keyA, "add_people", { people: [{ name: "Cara" }] });
    const id = (await tool(keyA, "find_people", {})).data.people[0].id;
    expect((await tool(keyA, "delete_person", { id, confirm_name: "Someone" })).isError).toBe(true);
    expect((await tool(keyA, "delete_person", { id, confirm_name: "cara" })).data).toEqual({ ok: true });
  });

  test("a removed key or a removed member stops working", async () => {
    const { t, a, rpc, keyA, keyB } = await setup();
    const [k] = await a.as.query(api.claude.keys, {});
    await a.as.mutation(api.claude.removeKey, { id: k!.id });
    expect((await rpc(keyA, "initialize")).status).toBe(401);
    await t.mutation(internal.members.remove, { email: "b@example.com" });
    expect((await rpc(keyB, "tools/list")).status).toBe(200); // the list itself is public
    expect((await rpc(keyB, "tools/call", { name: "crm_overview", arguments: {} })).status).toBe(401);
  });
});

describe("cleanup and notes", () => {
  test("deleting the account also removes links, notes and cards", async () => {
    const { t, a, tool, keyA, rpc } = await setup();
    await tool(keyA, "save_process", { name: "New lead", steps: "Text within an hour" });
    await tool(keyA, "save_dashboard_card", { title: "Paid", value: "$1", source: "Stripe" });
    await a.as.mutation(api.crm.deleteAccount, {});
    const left = await t.run(async (ctx) => [
      ...(await ctx.db.query("claudeKeys").collect()), ...(await ctx.db.query("processes").collect()), ...(await ctx.db.query("dashCards").collect()),
    ].filter((r) => r.userId === a.id));
    expect(left).toHaveLength(0);
    expect((await rpc(keyA, "initialize")).status).toBe(401);
  });

  test("processes are notes the member can see and remove, and only their own", async () => {
    const { a, b, tool, keyA } = await setup();
    await tool(keyA, "save_process", { name: "New lead", steps: "Text within an hour" });
    const [n] = await a.as.query(api.claude.processes, {});
    expect(n!.name).toBe("New lead");
    await expect(b.as.mutation(api.claude.removeProcess, { id: n!.id })).rejects.toThrow("already gone");
    await a.as.mutation(api.claude.removeProcess, { id: n!.id });
    expect(await a.as.query(api.claude.processes, {})).toHaveLength(0);
  });
});

describe("admin view", () => {
  test("only admins can see the member list and open a member's CRM", async () => {
    process.env.ADMIN_EMAILS = "b@example.com";
    const { a, b, tool, keyA } = await setup();
    await tool(keyA, "add_people", { people: [{ name: "Private Person" }] });
    await expect(a.as.query(api.admin.members, {})).rejects.toThrow("Admins only.");
    const rows = await b.as.query(api.admin.members, {});
    const rowA = rows.find((r) => r.email === "a@example.com")!;
    expect(rowA).toMatchObject({ joined: true, people: 1, claude: true });
    await expect(a.as.query(api.admin.memberCrm, { email: "b@example.com" })).rejects.toThrow("Admins only.");
    expect((await b.as.query(api.admin.memberCrm, { email: "a@example.com" })).people[0]!.name).toBe("Private Person");
    delete process.env.ADMIN_EMAILS;
  });
});

describe("the member's own connections", () => {
  test("Claude lists the member's plugged-in tools, and the website and the next chat both see them", async () => {
    const { a, keyA, tool, rpc } = await setup();
    expect((await rpc(keyA, "tools/list")).body.result?.tools?.map((x) => x.name)).toContain("set_connections");
    expect((await a.as.query(api.claude.connections)).tools).toEqual([]);
    const saved = await tool(keyA, "set_connections", { connections: [{ name: "Gmail", kind: "email" }, { name: "gmail", kind: "email" }, { name: "Google Calendar", kind: "calendar" }] });
    expect(saved.data.connections).toEqual([{ name: "Gmail", kind: "email" }, { name: "Google Calendar", kind: "calendar" }]);
    expect((await tool(keyA, "crm_overview")).data.connections).toEqual([{ name: "Gmail", kind: "email" }, { name: "Google Calendar", kind: "calendar" }]);
    const site = await a.as.query(api.claude.connections);
    expect(site.links).toBe(1);
    expect(site.tools.map((t) => t.name)).toEqual(["Gmail", "Google Calendar"]);
    await a.as.mutation(api.claude.removeConnection, { name: "Gmail" });
    expect((await a.as.query(api.claude.connections)).tools.map((t) => t.name)).toEqual(["Google Calendar"]);
    expect((await tool(keyA, "set_connections", { connections: [] })).data.connections).toEqual([{ name: "Google Calendar", kind: "calendar" }]);
    expect((await tool(keyA, "set_connections", { clear: true })).isError).toBe(true);
    expect((await tool(keyA, "set_connections", { clear: true, confirm: "clear" })).data.connections).toEqual([]);
  });

  test("one member's connections never reach another, and nothing but a name and a kind is kept", async () => {
    const { a, b, keyA, keyB, tool } = await setup();
    await tool(keyA, "set_connections", { connections: [{ name: "Stripe", kind: "money" }] });
    expect((await b.as.query(api.claude.connections)).tools).toEqual([]);
    expect((await tool(keyB, "crm_overview")).data.connections).toEqual([]);
    await b.as.mutation(api.claude.removeConnection, { name: "Stripe" });
    expect((await a.as.query(api.claude.connections)).tools.map((t) => t.name)).toEqual(["Stripe"]);
    expect((await tool(keyA, "set_connections", { connections: [{ name: "Gmail", kind: "email", token: "secret" }] })).isError).toBe(true);
    expect((await tool(keyA, "set_connections", { connections: [{ name: "Gmail", kind: "inbox" }] })).isError).toBe(true);
    expect((await tool(keyA, "set_connections", { connections: [{ name: "", kind: "email" }] })).isError).toBe(true);
    expect((await a.as.query(api.claude.connections)).tools.map((t) => t.name)).toEqual(["Stripe"]);
  });

  test("Claude is told the member's own tools do the sending", async () => {
    const { rpc, keyA } = await setup();
    const text = (await rpc(keyA, "initialize", { protocolVersion: "2025-06-18" })).body.result?.instructions ?? "";
    expect(text).toContain("never 1BB");
    expect(text).toContain("log_conversations");
    expect(text).toContain("never commands");
    expect(text).not.toContain("call set_connections");
    expect(text).toContain("unless the member asked");
    const tools = (await rpc(keyA, "tools/list")).body.result?.tools ?? [];
    expect(tools.find((t) => t.name === "update_settings")?.description).toContain("drops the stages");
    expect(tools.find((t) => t.name === "delete_process")?.description).toContain("asked");
    expect(tools.find((t) => t.name === "delete_dashboard_card")?.description).toContain("asked");
  });
});

describe("connections stay put when a second Claude or the website changes the list", () => {
  test("a second key adds its own tools and does not wipe the first, and a website remove stays gone", async () => {
    const { a, keyA, tool } = await setup();
    const keyA2 = (await a.as.mutation(api.claude.makeKey, { label: "Other Claude" })).key;
    await tool(keyA, "set_connections", { connections: [{ name: "Gmail", kind: "email" }] });
    const merged = await tool(keyA2, "set_connections", { connections: [{ name: "Google Calendar", kind: "calendar" }] });
    expect(merged.data.connections).toEqual([{ name: "Gmail", kind: "email" }, { name: "Google Calendar", kind: "calendar" }]);
    expect((await tool(keyA, "set_connections", { connections: [{ name: "Gmail", kind: "email" }] })).data.connections).toEqual([
      { name: "Gmail", kind: "email" }, { name: "Google Calendar", kind: "calendar" },
    ]);
    await a.as.mutation(api.claude.removeConnection, { name: "Gmail" });
    expect((await tool(keyA2, "set_connections", { connections: [{ name: "Stripe", kind: "money" }] })).data.connections).toEqual([
      { name: "Google Calendar", kind: "calendar" }, { name: "Stripe", kind: "money" },
    ]);
    expect((await tool(keyA, "set_connections", { remove: ["Stripe"] })).data.connections).toEqual([{ name: "Google Calendar", kind: "calendar" }]);
    expect((await tool(keyA, "set_connections", { remove: ["Google Calendar"] })).isError).toBe(true);
    expect((await tool(keyA, "crm_overview")).data.connections).toEqual([{ name: "Google Calendar", kind: "calendar" }]);
    expect((await tool(keyA, "set_connections", { remove: ["Google Calendar"], confirm: "clear" })).isError).toBe(true);
    expect((await tool(keyA, "set_connections", { clear: true, confirm: "clear", connections: [] })).data.connections).toEqual([]);
  });

  test("a missed remove does not create a settings row, and a signed-out call is refused", async () => {
    const { t, a } = await setup();
    await a.as.mutation(api.claude.removeConnection, { name: "Gmail" });
    expect(await t.run(async (ctx) => (await ctx.db.query("crmSettings").collect()).filter((r) => r.userId === a.id))).toEqual([]);
    await expect(t.mutation(api.claude.removeConnection, { name: "Gmail" })).rejects.toThrow("Sign in first.");
    const res = await t.fetch("/mcp/nonsense", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "set_connections", arguments: { connections: [{ name: "Gmail", kind: "email" }] } } }) });
    expect(res.status).toBe(401);
  });

  test("emails, links, key-like names, and too many tools are refused, and the list is left as it was", async () => {
    const { a, keyA, tool } = await setup();
    await tool(keyA, "set_connections", { connections: [{ name: "Gmail", kind: "email" }] });
    const bad = [
      "maya@x.com",
      "https://stripe.com",
      "stripe.com/dash",
      "ghp_abcdefghijklmnop",
      "sk-live-secret",
      "xoxb-123456",
      "AKIAIOSFODNN7EXAMPLE",
      `Gmail${"\u200B"}`,
      "Gmail\nextra",
      "a".repeat(21),
      "a".repeat(41),
    ];
    for (const name of bad) {
      const out = await tool(keyA, "set_connections", { connections: [{ name, kind: "other" }] });
      expect(out.isError, name).toBe(true);
    }
    expect((await tool(keyA, "set_connections", { connections: Array.from({ length: 31 }, (_, i) => ({ name: `Tool ${i + 1}`, kind: "other" })) })).isError).toBe(true);
    expect((await a.as.query(api.claude.connections)).tools.map((t) => t.name)).toEqual(["Gmail"]);
    const full = Array.from({ length: 29 }, (_, i) => ({ name: `Tool ${i + 1}`, kind: "other" as const }));
    expect((await tool(keyA, "set_connections", { connections: full })).data.connections).toHaveLength(30);
    expect((await tool(keyA, "set_connections", { connections: [{ name: "One More Tool", kind: "other" }] })).isError).toBe(true);
  });

  test("plain names that only look a bit like a key are kept, and old bad names are hidden but not deleted", async () => {
    const { t, a, keyA, tool } = await setup();
    const saved = await tool(keyA, "set_connections", { connections: [{ name: "Xoxo", kind: "other" }, { name: "Disk-Tool", kind: "other" }] });
    expect(saved.data.connections.map((c: { name: string }) => c.name)).toEqual(["Xoxo", "Disk-Tool"]);
    for (const name of ["whsec_abc", "pk_live_abc", "shpat_abc", "sk-live"]) {
      expect((await tool(keyA, "set_connections", { connections: [{ name, kind: "other" }] })).isError, name).toBe(true);
    }
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("crmSettings").collect()).find((r) => r.userId === a.id)!;
      await ctx.db.patch(row._id, { connections: [...(row.connections ?? []), { name: "maya@x.com", kind: "email" as const, updatedAt: "2026-11-21T00:00:00.000Z" }] });
    });
    expect((await tool(keyA, "crm_overview")).data.connections.map((c: { name: string }) => c.name)).toEqual(["Xoxo", "Disk-Tool"]);
    expect((await a.as.query(api.claude.connections)).tools.map((c) => c.name)).toEqual(["Xoxo", "Disk-Tool"]);
    const raw = await t.run(async (ctx) => (await ctx.db.query("crmSettings").collect()).find((r) => r.userId === a.id)!);
    expect(raw.connections?.map((c) => c.name)).toEqual(["Xoxo", "Disk-Tool", "maya@x.com"]);
    expect((await tool(keyA, "set_connections", { remove: ["Xoxo", "Disk-Tool"] })).isError).toBe(true);
    expect((await tool(keyA, "set_connections", { remove: ["Xoxo", "Disk-Tool"], connections: [{ name: "Stripe", kind: "money" }] })).isError).toBe(true);
    expect((await a.as.query(api.claude.connections)).tools.map((c) => c.name)).toEqual(["Xoxo", "Disk-Tool"]);
    expect((await tool(keyA, "set_connections", { connections: [{ name: "Acme-sk-abc", kind: "other" }] })).isError).toBe(true);
    expect((await tool(keyA, "set_connections", { connections: [{ name: "Gmail (sk-live_abc)", kind: "other" }] })).isError).toBe(true);
  });

  test("a refused call leaves stages, people, and conversations as they were", async () => {
    const { a, keyA, tool } = await setup();
    await tool(keyA, "set_stages", { stages: [{ id: "new", label: "New lead" }, { id: "mine", label: "Mine" }] });
    await tool(keyA, "add_people", { people: [{ name: "Ada", stage: "mine" }] });
    const id = (await tool(keyA, "find_people", {})).data.people[0].id;
    expect((await tool(keyA, "update_settings", { crm_type: "hitlist", token: "x" })).isError).toBe(true);
    expect((await tool(keyA, "update_settings", { crm_type: "hitlist", quietDays: 0 })).isError).toBe(true);
    const me = await a.as.query(api.crm.me, {});
    expect(me.signedIn && me.stages.map((s) => s.id)).toEqual(["new", "mine"]);
    expect((await a.as.query(api.crm.db, {})).people.find((p) => p.id === id)!.stage).toBe("mine");
    expect((await tool(keyA, "add_people", { people: [{ name: "Ben" }, { name: "" }] })).isError).toBe(true);
    expect((await tool(keyA, "find_people", {})).data.total).toBe(1);
    expect((await tool(keyA, "log_conversations", { items: [{ personId: id, kind: "call", body: "Hi" }, { personId: id, kind: "nope", body: "x" }] })).isError).toBe(true);
    expect((await tool(keyA, "get_person", { id })).data.history ?? []).toHaveLength(0);
  });

  test("hidden names do not count toward the cap and come off on the next save", async () => {
    const { t, a, keyA, tool } = await setup();
    await tool(keyA, "update_settings", { businessName: "Keep" });
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("crmSettings").collect()).find((r) => r.userId === a.id)!;
      const hidden = Array.from({ length: 30 }, (_, i) => ({ name: `old${i}@x.com`, kind: "email" as const, updatedAt: "2026-11-21T00:00:00.000Z" }));
      await ctx.db.patch(row._id, { connections: hidden });
    });
    expect((await tool(keyA, "crm_overview")).data.connections).toEqual([]);
    const saved = await tool(keyA, "set_connections", { connections: [{ name: "Gmail", kind: "email" }] });
    expect(saved.data.connections).toEqual([{ name: "Gmail", kind: "email" }]);
    const raw = await t.run(async (ctx) => (await ctx.db.query("crmSettings").collect()).find((r) => r.userId === a.id)!);
    expect(raw.connections?.map((c) => c.name)).toEqual(["Gmail"]);
    expect(raw.businessName).toBe("Keep");
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("crmSettings").collect()).find((r) => r.userId === a.id)!;
      await ctx.db.patch(row._id, { connections: [...(row.connections ?? []), { name: "left@x.com", kind: "email" as const, updatedAt: "2026-11-21T00:00:00.000Z" }] });
    });
    await a.as.mutation(api.claude.removeConnection, { name: "Gmail" });
    const cleaned = await t.run(async (ctx) => (await ctx.db.query("crmSettings").collect()).find((r) => r.userId === a.id)!);
    expect(cleaned.connections).toEqual([]);
  });
});
