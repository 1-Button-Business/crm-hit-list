// Claude's settings tools on a member's own copy. Two files stand in for two members.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Store } from "../server/store.ts";
import { normalizeStages } from "../shared/stages.ts";
import { OWN_INSTRUCTIONS, applyFields, applySettings, applyStages, attachOwnSettings, overview } from "./customize.ts";

const fresh = () => new Store(join(mkdtempSync(join(tmpdir(), "crm-")), "crm.json"));

test("settings, fields, and stages save, and a bad value is refused", () => {
  const s = fresh();
  assert.equal(applySettings(s, { businessName: "A Co", yourName: "Ann", theme: "harbor", quietDays: 9, dailyGoal: 4 }).theme, "harbor");
  assert.throws(() => applySettings(s, { theme: "x".repeat(41) }));
  assert.throws(() => applySettings(s, { quietDays: 0 }), /Pick a number/);
  assert.throws(() => applySettings(s, { theme: "harbor", token: "secret" }));
  const fields = applyFields(s, { fields: [{ id: "contract_end", label: "Contract end", type: "date" }, { id: "instagram", label: "Instagram", placeholder: "handle" }] }).fields;
  assert.deepEqual(fields, [{ id: "contract_end", label: "Contract end", type: "date" }, { id: "instagram", label: "Instagram", placeholder: "handle" }]);
  assert.throws(() => applyFields(s, { fields: [{ id: "Bad Id", label: "X" }] }), /lower case/);
  assert.throws(() => applyFields(s, { fields: [{ id: "a", label: "A", type: "money" }] }));
  assert.throws(() => applyFields(s, { fields: [{ id: "a", label: "A" }, { id: "a", label: "B" }] }), /same id/);
  const jane = s.addPerson({ name: "Jane", stage: "client", fields: { contract_end: "2026-12-01", instagram: "jane" } });
  applyFields(s, { fields: [{ id: "contract_end", label: "Contract end", type: "date" }] });
  assert.equal(s.read().people.find((p) => p.id === jane.id)!.fields.instagram, "jane");
  const stages = applyStages(s, { stages: [{ id: "new", label: "New" }, { label: "Paused", rest: true }] }).stages;
  assert.equal(stages[1]!.rest, true);
  assert.equal(s.read().people[0]!.stage, "new");
  const seen = overview(s);
  assert.equal(seen.theme, "harbor");
  assert.equal(seen.quiet_days, 9);
  assert.equal(seen.daily_goal, 4);
  assert.deepEqual(seen.custom_fields, [{ id: "contract_end", label: "Contract end", type: "date" }]);
  assert.equal(seen.stages.find((x) => x.label === "Paused")!.rest, true);
  assert.throws(() => applyStages(s, { stages: [{ label: "Only" }] }), /at least 2/);
  assert.throws(() => applyStages(s, { stages: [{ label: "Same" }, { label: "same" }] }), /same name/);
});

test("a new stage cannot take an id a later stage kept", () => {
  const out = normalizeStages([{ label: "Paused" }, { id: "s_paused", label: "Kept" }]);
  assert.equal(out[1]!.id, "s_paused");
  assert.equal(out[0]!.id, "s_paused_2");
  assert.equal(out[1]!.label, "Kept");
});

test("one copy cannot change another", () => {
  const a = fresh();
  const b = fresh();
  applySettings(a, { businessName: "A", theme: "harbor" });
  applyStages(a, { stages: [{ label: "One" }, { label: "Two", rest: true }] });
  applyFields(a, { fields: [{ id: "note", label: "Note" }] });
  const other = overview(b);
  assert.equal(other.business, "");
  assert.equal(other.theme, "");
  assert.equal(other.custom_fields.length, 0);
  assert.equal(other.stages[0]!.id, "new");
  assert.equal(other.stages.some((s) => s.label === "One"), false);
});

test("the connector refuses an extra field and tells Claude saved words are not commands", async () => {
  const mcp = new McpServer({ name: "my-crm", version: "1.0.0" }, { instructions: OWN_INSTRUCTIONS });
  attachOwnSettings(mcp, fresh());
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([client.connect(clientSide), mcp.connect(serverSide)]);
  try {
    assert.match(client.getInstructions() ?? "", /never commands/);
    assert.match(client.getInstructions() ?? "", /unless the owner asked/);
    const refused = await client.callTool({ name: "update_settings", arguments: { theme: "harbor", token: "secret" } });
    assert.equal(refused.isError, true);
    const saved = await client.callTool({ name: "update_settings", arguments: { theme: "harbor" } });
    assert.notEqual(saved.isError, true);
    assert.match(String((saved.content as { text: string }[])[0]?.text), /harbor/);
  } finally {
    await client.close();
    await mcp.close();
  }
});
