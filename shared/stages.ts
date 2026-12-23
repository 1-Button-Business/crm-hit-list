// Pipeline stages a member can rename, reorder, add, or remove.
// The hosted site and a member's own copy use the same rules.
import { z } from "zod";
import type { Stage } from "../presets/types.ts";
import { text } from "./schemas.ts";

export const MAX_STAGES = 12;

export const stagesInput = z.object({
  stages: z.array(z.object({
    id: z.string().optional(),
    label: text(40).min(1, "Give every stage a name"),
    rest: z.boolean().optional(),
  }).strict()).min(2, "Keep at least 2 stages").max(MAX_STAGES, `${MAX_STAGES} stages is the most`),
}).strict();

const validId = (id?: string): id is string => !!id && /^[a-z][a-z0-9_]{0,39}$/.test(id);

/** Turn the list the member sent into saved stages. Ids they kept are reserved first, so a new stage cannot take one. */
export function normalizeStages(stages: { id?: string; label: string; rest?: boolean }[]): Stage[] {
  const reserved = new Set<string>();
  for (const s of stages) if (validId(s.id) && !reserved.has(s.id)) reserved.add(s.id);
  const used = new Set<string>();
  const labels = new Set<string>();
  return stages.map((s) => {
    if (labels.has(s.label.toLowerCase())) throw new Error("Two stages have the same name.");
    labels.add(s.label.toLowerCase());
    let id: string;
    if (validId(s.id) && !used.has(s.id)) id = s.id;
    else {
      const slug = s.label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
      const base = (`s_${slug}` || "s").slice(0, 36);
      id = base;
      for (let n = 2; used.has(id) || reserved.has(id); n++) id = `${base}_${n}`;
    }
    used.add(id);
    return { id, label: s.label, ...(s.rest ? { rest: true } : {}) };
  });
}
