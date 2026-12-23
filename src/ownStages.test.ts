// Saved stages must be visible in the same render that reads them, not after paint.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { config, restStages, setFlavor } from "../crm.config.ts";
import { StageGate, applyOwnStages } from "./ownStages.ts";

const saved = [
  { id: "alpha", label: "Alpha" },
  { id: "beta", label: "Beta", rest: true },
];

// Whichever preset this copy started from. Each template has its own, so no stage name is written out here.
const own = { ...config };
const restore = () => setFlavor({ ...own });

test("saved stages are on the config before the screen reads them", () => {
  restore();
  try {
    assert.equal(applyOwnStages({ customStages: saved }, true), false);
    assert.equal(config.stages[0]!.id, "new");

    function Screen({ settings }: { settings: { customStages: typeof saved } }) {
      applyOwnStages(settings, false);
      return createElement("p", null, config.stages.map((s) => s.label).join("|"));
    }
    const html = renderToString(createElement(Screen, { settings: { customStages: saved } }));
    assert.match(html, /Alpha\|Beta/);
    assert.equal(config.firstStage, "alpha");
    assert.deepEqual(restStages, ["beta"]);
    assert.equal(applyOwnStages({ customStages: saved }, false), false);
    assert.equal(applyOwnStages({ customStages: [] }, false), true);
    assert.equal(config.stages[0]!.id, "new");
    assert.equal(config.firstStage, "new");

    applyOwnStages({ customStages: saved }, false);
    function Labels() {
      return createElement("p", null, config.stages.map((s) => s.label).join("|"));
    }
    const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
    assert.match(app, /<StageGate settings=\{db\.settings\} hosted=\{host\.hosted\}>/);
    const throughApp = renderToString(createElement(StageGate, { settings: { customStages: saved }, hosted: false, children: createElement(Labels) }));
    assert.match(throughApp, /Alpha\|Beta/);
    const cleared = renderToString(createElement(StageGate, { settings: { customStages: [] }, hosted: false, children: createElement(Labels) }));
    assert.equal(cleared, `<p>${own.stages.map((s) => s.label).join("|")}</p>`);
    assert.doesNotMatch(cleared, /Alpha/);
  } finally {
    restore();
  }
});
