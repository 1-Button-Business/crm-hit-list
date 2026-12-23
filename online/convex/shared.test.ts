/// <reference types="vite/client" />
// Shared 1BB clients: the two founders see each other's 1BB clients and nothing else.
// The test that matters most: a contact who is NOT a 1BB member never reaches the other founder, by any door.
// Every contact here is made up. Keep it that way: make-templates.mjs copies this file into the public templates.
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
afterEach(() => vi.unstubAllEnvs());

const SECRET = "PRIVATE-NOTE-do-not-leak";

async function setup() {
  vi.stubEnv("FOUNDER_EMAILS", "drey@example.com, drey2@example.com; kevin@example.com");
  vi.stubEnv("ADMIN_EMAILS", "drey@example.com,kevin@example.com");
  const t = convexTest(schema, modules);
  const make = async (email: string) => {
    const id = await t.run((ctx) => ctx.db.insert("users", { email }));
    return { id, as: t.withIdentity({ subject: `${id}|session` }) };
  };
  // Founders and one guest are added by hand. The daily sync marks the real 1BB members.
  await t.mutation(internal.members.add, { emails: ["drey@example.com", "drey2@example.com", "kevin@example.com", "member@example.com", "guest@example.com"] });
  await t.mutation(internal.sync.apply, { emails: ["maya@1bb.test", "devon@1bb.test", "member@example.com"] });
  const drey = await make("drey@example.com"), drey2 = await make("drey2@example.com"), kevin = await make("kevin@example.com"), member = await make("member@example.com");
  for (const [who, name] of [[drey, "Drey"], [kevin, "Kevin"]] as const) await who.as.mutation(api.crm.updateSettings, { settings: { yourName: name } });

  // Kevin's CRM: one 1BB client, one personal contact (not in 1BB), one hand-added guest.
  const maya = await kevin.as.mutation(api.crm.addPerson, { person: { name: "Maya Ortiz", email: "Maya@1bb.test", company: "Ortiz Fitness", about: SECRET, phone: "555-0100", followUpOn: "2026-11-21" } });
  await kevin.as.mutation(api.crm.addTouch, { touch: { personId: maya.id, kind: "call", body: SECRET, at: "2026-11-17T15:00:00.000Z" } });
  const personal = await kevin.as.mutation(api.crm.addPerson, { person: { name: "Kevin Personal Contact", email: "friend@outside.test", about: SECRET } });
  await kevin.as.mutation(api.crm.addPerson, { person: { name: "Hand Added Guest", email: "guest@example.com", about: SECRET } });
  await kevin.as.mutation(api.crm.addPerson, { person: { name: "No Email Person", about: SECRET } });
  return { t, drey, drey2, kevin, member, maya, personal };
}

/** Everything Drey can pull from the server about Kevin's CRM, as one string to search. */
async function everythingDreySees(s: Awaited<ReturnType<typeof setup>>) {
  const key = (await s.drey.as.mutation(api.claude.makeKey, { label: "Claude" })).key;
  const call = async (name: string, args: object = {}) => (await (await s.t.fetch(`/mcp/${key}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) })).json()) as unknown;
  return JSON.stringify([
    await s.drey.as.query(api.shared.list, {}),
    await s.drey.as.query(api.crm.db, {}),
    await call("shared_clients"), await call("find_people", {}), await call("crm_overview"),
    await call("get_person", { id: s.personal.id }), await call("get_person", { id: s.maya.id }),
  ]);
}

describe("a contact who is not in 1BB never reaches the other founder", () => {
  test("only the synced 1BB member shows, as a status card with no notes", async () => {
    const s = await setup();
    const rows = await s.drey.as.query(api.shared.list, {});
    expect(rows.map((r) => r.name)).toEqual(["Maya Ortiz"]);
    expect(rows[0]!.entries).toEqual([{ owner: "Kevin", mine: false, personId: "", stage: "New lead", lastKind: "call", lastAt: "2026-11-17T15:00:00.000Z", followUpOn: "2026-11-21" }]);

    const all = await everythingDreySees(s);
    for (const hidden of ["Kevin Personal Contact", "friend@outside.test", "Hand Added Guest", "No Email Person", SECRET, "555-0100"]) expect(all).not.toContain(hidden);
  });

  test("the admin page no longer opens the other founder's CRM, but still opens a member's", async () => {
    const s = await setup();
    await expect(s.drey.as.query(api.admin.memberCrm, { email: "kevin@example.com" })).rejects.toThrow("A founder's own CRM is private");
    await expect(s.kevin.as.query(api.admin.memberCrm, { email: "Drey@Example.com" })).rejects.toThrow("A founder's own CRM is private");
    await expect(s.kevin.as.query(api.admin.memberCrm, { email: "drey2@example.com" })).rejects.toThrow("A founder's own CRM is private");
    expect((await s.drey.as.query(api.admin.memberCrm, { email: "drey2@example.com" })).people).toEqual([]); // his own second sign-in
    await s.member.as.mutation(api.crm.addPerson, { person: { name: "A Member Client" } });
    expect((await s.drey.as.query(api.admin.memberCrm, { email: "member@example.com" })).people).toHaveLength(1);
  });

  test("the other founder cannot read or change the record by its id", async () => {
    const s = await setup();
    const no = "That person is not in your CRM.";
    for (const id of [s.maya.id, s.personal.id]) {
      await expect(s.drey.as.mutation(api.crm.updatePerson, { id, changes: { name: "Changed" } })).rejects.toThrow(no);
      await expect(s.drey.as.mutation(api.crm.removePerson, { id })).rejects.toThrow(no);
      await expect(s.drey.as.query(api.shared.forPerson, { id })).rejects.toThrow(no);
      await expect(s.drey.as.mutation(api.shared.setSharing, { id, shareNotes: true })).rejects.toThrow(no);
      await expect(s.drey.as.mutation(api.shared.handOff, { id, to: s.drey2.id, withNotes: true })).rejects.toThrow(no);
    }
  });

  test("a 1BB member who is not a founder gets nothing", async () => {
    const s = await setup();
    await expect(s.member.as.query(api.shared.list, {})).rejects.toThrow("This is for the 1BB founders.");
    const p = await s.member.as.mutation(api.crm.addPerson, { person: { name: "Theirs", email: "maya@1bb.test" } });
    expect(await s.member.as.query(api.shared.forPerson, { id: p.id })).toBeNull();
    await expect(s.member.as.mutation(api.shared.setSharing, { id: p.id, shareNotes: true })).rejects.toThrow("This is for the 1BB founders.");
    await expect(s.member.as.mutation(api.shared.handOff, { id: p.id, to: s.kevin.id, withNotes: false })).rejects.toThrow("This is for the 1BB founders.");
    expect((await s.member.as.query(api.crm.me, {})).founder).toBe(false);
    expect((await s.drey.as.query(api.crm.me, {})).founder).toBe(true);
    // A member's own copy of a 1BB client is never pulled into the founders' shared list.
    expect((await s.drey.as.query(api.shared.list, {}))[0]!.entries).toHaveLength(1);

    const key = (await s.member.as.mutation(api.claude.makeKey, { label: "Claude" })).key;
    const rpc = async (method: string, params: object = {}) => (await (await s.t.fetch(`/mcp/${key}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()) as { result: { tools?: { name: string }[]; isError?: boolean; content?: { text: string }[] } };
    const names = (await rpc("tools/list")).result.tools!.map((x) => x.name);
    expect(names).toContain("set_stages");
    expect(names).not.toContain("shared_clients");
    expect(names).not.toContain("hand_off_person");
    expect(names).not.toContain("set_sharing");
    const tried = (await rpc("tools/call", { name: "shared_clients", arguments: {} })).result;
    expect(tried.isError).toBe(true);
    expect(tried.content![0]!.text).toBe("This is for the 1BB founders.");
  });

  test("with no founders set, nobody shares anything", async () => {
    const s = await setup();
    vi.stubEnv("FOUNDER_EMAILS", "");
    await expect(s.drey.as.query(api.shared.list, {})).rejects.toThrow("This is for the 1BB founders.");
  });
});

describe("the owner's two switches", () => {
  test("Keep private hides the person; Share my notes shows notes for that one person only", async () => {
    const s = await setup();
    const devon = await s.kevin.as.mutation(api.crm.addPerson, { person: { name: "Devon Price", email: "devon@1bb.test", about: "devon-note" } });
    // Drey signs in with two emails but is one founder: he shows once, and a hand-off goes to the sign-in that holds his CRM.
    const view = await s.kevin.as.query(api.shared.forPerson, { id: s.maya.id });
    expect(view).toMatchObject({ oneBb: true, keepPrivate: false, shareNotes: false, onBoard: false, others: [{ name: "Drey" }] });
    expect(view!.others).toHaveLength(1);
    expect((await s.kevin.as.query(api.shared.forPerson, { id: s.personal.id }))!.oneBb).toBe(false);

    await s.kevin.as.mutation(api.shared.setSharing, { id: s.maya.id, shareNotes: true });
    let rows = await s.drey.as.query(api.shared.list, {});
    expect(rows.find((r) => r.name === "Maya Ortiz")!.entries[0]).toMatchObject({ about: SECRET, history: [{ kind: "call", body: SECRET }] });
    expect(JSON.stringify(rows.find((r) => r.name === "Devon Price"))).not.toContain("devon-note");

    await s.kevin.as.mutation(api.shared.setSharing, { id: s.maya.id, keepPrivate: true });
    rows = await s.drey.as.query(api.shared.list, {});
    expect(rows.map((r) => r.name)).toEqual(["Devon Price"]);
    expect(JSON.stringify(rows)).not.toContain(SECRET);
    expect(devon.id).toBeTruthy();

    // Un-hiding her later does not bring the shared notes back.
    await s.kevin.as.mutation(api.shared.setSharing, { id: s.maya.id, keepPrivate: false });
    rows = await s.drey.as.query(api.shared.list, {});
    expect(rows.map((r) => r.name)).toEqual(["Devon Price", "Maya Ortiz"]);
    expect(JSON.stringify(rows)).not.toContain(SECRET);
  });

  test("a client both founders hold shows once, with both sides", async () => {
    const s = await setup();
    const mine = await s.drey.as.mutation(api.crm.addPerson, { person: { name: "Maya O.", email: "maya@1bb.test", stage: "client" } });
    const row = (await s.drey.as.query(api.shared.list, {})).find((r) => r.email === "maya@1bb.test")!;
    expect(row.entries.map((e) => [e.owner, e.stage, e.mine])).toEqual([["You", "Client", true], ["Kevin", "New lead", false]]);
    expect(row.entries[0]!.personId).toBe(mine.id);
  });

  test("someone who leaves 1BB stops being shared", async () => {
    const s = await setup();
    await s.t.run(async (ctx) => { for (const m of await ctx.db.query("members").collect()) if (m.email === "maya@1bb.test") await ctx.db.delete(m._id); });
    expect(await s.drey.as.query(api.shared.list, {})).toEqual([]);
  });
});

describe("handing a person to the other founder", () => {
  test("a copy lands in their CRM, tagged, and notes go only when asked", async () => {
    const s = await setup();
    const guest = await s.drey.as.mutation(api.crm.addPerson, { person: { name: "Jordan Lee", email: "jordan@guest.test", about: "my private read", tags: ["Clubhouse Nov 10"], followUpOn: "2026-11-22", fields: { package: "x" } } });
    await s.drey.as.mutation(api.crm.addTouch, { touch: { personId: guest.id, kind: "meeting", body: "Met at the event" } });

    expect(await s.drey.as.mutation(api.shared.handOff, { id: guest.id, to: s.kevin.id, withNotes: false })).toEqual({ ok: true, to: "Kevin", added: true, notes: 0 });
    let theirs = await s.kevin.as.query(api.crm.db, {});
    const copy = theirs.people.find((p) => p.name === "Jordan Lee")!;
    expect(copy).toMatchObject({ email: "jordan@guest.test", about: "", tags: ["Clubhouse Nov 10", "From Drey"], followUpOn: "2026-11-22", stage: "new", fields: {} });
    expect(theirs.touches.filter((x) => x.personId === copy.id)).toHaveLength(0);
    expect((await s.drey.as.query(api.crm.db, {})).people.find((p) => p.id === guest.id)!.tags).toContain("Handed to Kevin");

    // Again, this time with notes: no second copy, and the history lands once however often it is sent.
    for (let i = 0; i < 2; i++) await s.drey.as.mutation(api.shared.handOff, { id: guest.id, to: s.kevin.id, withNotes: true });
    theirs = await s.kevin.as.query(api.crm.db, {});
    expect(theirs.people.filter((p) => p.name === "Jordan Lee")).toHaveLength(1);
    expect(theirs.touches.filter((x) => x.personId === copy.id).map((x) => x.body)).toEqual(["Met at the event"]);
  });

  test("it only goes to the other founder, never to a member, a stranger or yourself", async () => {
    const s = await setup();
    const p = await s.drey.as.mutation(api.crm.addPerson, { person: { name: "Jordan Lee" } });
    for (const to of [s.member.id, s.drey.id, s.drey2.id, "not-an-id"]) await expect(s.drey.as.mutation(api.shared.handOff, { id: p.id, to, withNotes: true })).rejects.toThrow("Pick which founder");
    expect((await s.member.as.query(api.crm.db, {})).people).toHaveLength(0);
  });
});

describe("your own stages", () => {
  test("rename keeps people in place, remove moves them to the first stage, and a new type resets", async () => {
    const { member: m } = await setup();
    const p = await m.as.mutation(api.crm.addPerson, { person: { name: "Jane", stage: "talking" } });
    const q = await m.as.mutation(api.crm.addPerson, { person: { name: "Bob", stage: "past" } });
    const out = await m.as.mutation(api.crm.setStages, { stages: [{ label: "Fresh lead" }, { id: "talking", label: "Discovery call" }, { label: "1BB member" }, { label: "Cold", rest: true }] });
    expect(out.stages).toEqual([{ id: "s_fresh_lead", label: "Fresh lead" }, { id: "talking", label: "Discovery call" }, { id: "s_1bb_member", label: "1BB member" }, { id: "s_cold", label: "Cold", rest: true }]);
    const db = await m.as.query(api.crm.db, {});
    expect(db.people.find((x) => x.id === p.id)!.stage).toBe("talking");
    expect(db.people.find((x) => x.id === q.id)!.stage).toBe("s_fresh_lead");
    expect((await m.as.query(api.crm.me, {})).stages).toHaveLength(4);
    expect((await m.as.mutation(api.crm.addPerson, { person: { name: "New", stage: "client" } })).stage).toBe("s_fresh_lead");

    await expect(m.as.mutation(api.crm.setStages, { stages: [{ label: "Only one" }] })).rejects.toThrow("Keep at least 2 stages");
    await expect(m.as.mutation(api.crm.setStages, { stages: [{ label: "Same" }, { label: "same" }] })).rejects.toThrow("Two stages have the same name.");
    await expect(m.as.mutation(api.crm.setStages, { stages: [{ label: "A" }, { label: "  " }] })).rejects.toThrow("Give every stage a name");

    await m.as.mutation(api.crm.setFlavor, { flavor: "roster" });
    await m.as.mutation(api.crm.setFlavor, { flavor: "hitlist" });
    expect((await m.as.query(api.crm.me, {})).stages).toEqual([]);
  });
});

describe("a founder with two sign-ins", () => {
  test("is one founder, and a hand-off lands in the sign-in that holds their CRM", async () => {
    const s = await setup();
    // Drey's real CRM lives on his second email. His first email has signed in but holds nothing.
    for (const name of ["A", "B"]) await s.drey2.as.mutation(api.crm.addPerson, { person: { name } });
    const lead = await s.kevin.as.mutation(api.crm.addPerson, { person: { name: "Alex Rivers", about: "big client" } });
    const view = await s.kevin.as.query(api.shared.forPerson, { id: lead.id });
    expect(view!.others).toEqual([{ id: s.drey2.id, name: "Drey" }]);

    // Naming either of his sign-ins works, and the copy always lands in the one with his people.
    await s.kevin.as.mutation(api.shared.handOff, { id: lead.id, to: s.drey.id, withNotes: false });
    expect((await s.drey2.as.query(api.crm.db, {})).people.map((p) => p.name)).toContain("Alex Rivers");
    expect((await s.drey.as.query(api.crm.db, {})).people).toHaveLength(0);

    // Through Claude: "Kevin" hands to "Drey" with no "Drey or Drey?" question.
    const key = (await s.kevin.as.mutation(api.claude.makeKey, { label: "Claude" })).key;
    const out = (await (await s.t.fetch(`/mcp/${key}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "hand_off_person", arguments: { id: lead.id, to: "Drey", with_notes: true, confirm_name: "Alex Rivers" } } }) })).json()) as { result: { isError?: boolean; content: { text: string }[] } };
    expect(out.result.isError).toBeFalsy();
    expect(out.result.content[0]!.text).toContain("Drey");
  });
});

describe("the shared board", () => {
  test("shows only people their owner put on it, as status cards, in stage columns", async () => {
    const s = await setup();
    const lead = await s.drey.as.mutation(api.crm.addPerson, { person: { name: "Riley Stone", company: "Stone Studio", stage: "talking", about: "drey-secret", phone: "555-0199", followUpOn: "2026-12-16" } });
    await s.drey.as.mutation(api.crm.addTouch, { touch: { personId: lead.id, kind: "text", body: "drey-secret-text", at: "2026-11-17T16:00:00.000Z" } });
    await s.drey.as.mutation(api.crm.addPerson, { person: { name: "Not On Board", about: "drey-secret" } });

    expect((await s.kevin.as.query(api.shared.board, {})).total).toBe(0);
    await s.drey.as.mutation(api.shared.setSharing, { id: lead.id, onBoard: true });
    await s.kevin.as.mutation(api.shared.setSharing, { id: s.personal.id, onBoard: true });

    const b = await s.kevin.as.query(api.shared.board, {});
    expect(b.total).toBe(2);
    const talking = b.columns.find((c) => c.label === "Talking")!;
    expect(talking.cards).toEqual([{ owner: "Drey", mine: false, personId: "", name: "Riley Stone", company: "Stone Studio", stage: "Talking", lastKind: "text", lastAt: "2026-11-17T16:00:00.000Z", followUpOn: "2026-12-16" }]);
    expect(b.columns.find((c) => c.label === "New lead")!.cards[0]).toMatchObject({ owner: "You", mine: true, name: "Kevin Personal Contact" });
    const all = JSON.stringify(b);
    for (const hidden of ["Not On Board", "drey-secret", "555-0199"]) expect(all).not.toContain(hidden);

    // Notes cross only when shared; Keep private takes them off the board, and un-hiding does not put them back.
    await s.drey.as.mutation(api.shared.setSharing, { id: lead.id, shareNotes: true });
    expect(JSON.stringify(await s.kevin.as.query(api.shared.board, {}))).toContain("drey-secret-text");
    await s.drey.as.mutation(api.shared.setSharing, { id: lead.id, keepPrivate: true });
    await s.drey.as.mutation(api.shared.setSharing, { id: lead.id, keepPrivate: false });
    expect((await s.kevin.as.query(api.shared.board, {})).total).toBe(1);
  });

  test("you move only your own cards, and only to your own stages", async () => {
    const s = await setup();
    const p = await s.drey.as.mutation(api.crm.addPerson, { person: { name: "Casey Brook" } });
    expect(await s.drey.as.mutation(api.shared.setStage, { id: p.id, stage: "booked" })).toEqual({ ok: true, stage: "Call booked" });
    await expect(s.drey.as.mutation(api.shared.setStage, { id: p.id, stage: "made-up" })).rejects.toThrow("Pick one of your stages.");
    await expect(s.kevin.as.mutation(api.shared.setStage, { id: p.id, stage: "client" })).rejects.toThrow("That person is not in your CRM.");
    await expect(s.member.as.mutation(api.shared.setStage, { id: p.id, stage: "client" })).rejects.toThrow("This is for the 1BB founders.");
    await expect(s.member.as.query(api.shared.board, {})).rejects.toThrow("This is for the 1BB founders.");
  });
});
