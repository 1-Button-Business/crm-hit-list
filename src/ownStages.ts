// Saved stages have to be on the shared config before the screens read it.
// Doing this during render (not after paint) means the first paint and every
// later refresh already show the member's pipeline.
import type { ReactNode } from "react";
import { config, setFlavor } from "../crm.config.ts";
import type { Settings } from "../shared/types.ts";
import type { Stage } from "../presets/types.ts";

type StageList = { id: string; label: string; rest?: boolean };

// The stages this copy shipped with, taken before a member's list is laid on top.
const builtIn: StageList[] = config.stages.map((s) => ({ ...s }));
const builtInFirst = config.firstStage;

const sameList = (stages: StageList[], first: string) =>
  config.firstStage === first &&
  config.stages.length === stages.length &&
  config.stages.every((s, i) => s.id === stages[i]?.id && s.label === stages[i]?.label && !!s.rest === !!stages[i]?.rest);

/** Returns true when the screens' stages were changed. The hosted site applies its own stages before these screens load. An empty saved list puts the built-in stages back. */
export function applyOwnStages(settings: Pick<Settings, "customStages"> | undefined, hosted: boolean) {
  if (hosted) return false;
  const own = settings?.customStages;
  const next = own?.length ? own : builtIn;
  const first = own?.length ? own[0]!.id : builtInFirst;
  if (sameList(next, first)) return false;
  setFlavor({ ...config, stages: next as Stage[], firstStage: first });
  return true;
}

/** What App wraps its screens in, so saved stages are set before those screens read them. */
export function StageGate({ settings, hosted, children }: { settings?: Pick<Settings, "customStages">; hosted: boolean; children: ReactNode }) {
  applyOwnStages(settings, hosted);
  return children;
}
