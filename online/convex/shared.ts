// Shared 1BB clients and the shared board, for the 1BB founders only (FOUNDER_EMAILS on Convex).
// Each founder's CRM stays private. One of their people is shown to the other founder only when ALL of these hold:
//   1. the viewer is a founder,
//   2. EITHER the person's email is on the synced 1BB member list (members rows with source "1bb"),
//      OR the owner put them on the shared board (onBoard),
//   3. the owner has not marked the person "Keep private".
// What crosses over is a status card: name, company, stage, last contact (type and date), next follow-up.
// Notes and conversation text cross over only when the owner turned on "Share my notes" for that person.
// A hand-off is different: one person, sent on purpose by the owner, so it works for anyone they pick.
// The website and the Claude connector both go through `sharing`, so the rule is the same everywhere.
import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { emptyPerson } from "../../shared/types.ts";
import { MAX_PEOPLE, MAX_TOUCHES, fail, flavorOf, founderEmails, founderOf, isMember, member, mine, ownPerson, settingsRow } from "./crm";

type Ctx = QueryCtx | MutationCtx;
const NOT_FOUNDER = "This is for the 1BB founders.";
const MAX_HANDOFF_NOTES = 200;

/** Emails on the synced 1BB member list. Emails added by hand (guests) do not count as 1BB clients. */
async function oneBbEmails(ctx: Ctx): Promise<Set<string>> {
  // ponytail: one read of up to 2000 rows (under 100 today); page it when 1BB grows past that.
  return new Set((await ctx.db.query("members").take(2000)).filter((m) => m.source === "1bb").map((m) => m.email));
}

/**
 * Every founder who has signed in, ONE entry per person even when they use two emails.
 * userIds is every sign-in of theirs; main is the one that holds their CRM (the most people), so a hand-off lands there.
 */
async function founders(ctx: Ctx) {
  const users = [];
  for (const email of founderEmails()) {
    const u = await ctx.db.query("users").withIndex("email", (q) => q.eq("email", email)).first();
    if (u) users.push(u);
  }
  // Dev database only: recent test sign-ins stand in for the founders.
  if (process.env.TEST_LOGIN === "1") users.push(...(await ctx.db.query("users").order("desc").take(50)).filter((u) => u.isAnonymous));
  const byWho = new Map<string, { who: string; name: string; named: boolean; userIds: Id<"users">[]; main: Id<"users">; size: number }>();
  for (const u of users) {
    const who = await founderOf(ctx, u._id);
    if (!who || !(await isMember(ctx, u._id))) continue;
    const yourName = ((await settingsRow(ctx, u._id))?.yourName ?? "").trim();
    const name = (yourName || u.name || u.email || "Test founder").trim().slice(0, 30);
    const size = (await mine(ctx, u._id).people()).length;
    const f = byWho.get(who);
    if (!f) { byWho.set(who, { who, name, named: yourName !== "", userIds: [u._id], main: u._id, size }); continue; }
    f.userIds.push(u._id);
    if (size > f.size) { f.main = u._id; f.size = size; }
    if (!f.named && yourName) { f.name = name; f.named = true; }
  }
  return [...byWho.values()].map(({ who, name, userIds, main }) => ({ who, name, userIds, userId: main }));
}

async function asFounder(ctx: Ctx, userId: Id<"users">): Promise<string> {
  const who = await founderOf(ctx, userId);
  return who || fail(NOT_FOUNDER);
}

type Shared = { about?: string; history?: { kind: string; at: string; body: string }[] };
/** The status card one founder may see of another's person. Notes only when the owner shared them. */
function card(p: Doc<"people">, touches: Doc<"touches">[], stageLabel: string, notes: boolean) {
  const history = touches.filter((t) => t.personId === p._id).sort((a, b) => b.at.localeCompare(a.at));
  const extra: Shared = notes ? { about: p.about, history: history.slice(0, 20).map(({ kind, at, body }) => ({ kind, at, body })) } : {};
  return { stage: stageLabel, lastKind: history[0]?.kind ?? "", lastAt: history[0]?.at ?? "", followUpOn: p.followUpOn, ...extra };
}

const sameLabel = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export const sharing = {
  /** The shared 1BB clients, one row per email, with one entry per founder who holds them. */
  async list(ctx: Ctx, userId: Id<"users">) {
    const me = await asFounder(ctx, userId);
    const members = await oneBbEmails(ctx);
    type Entry = { owner: string; mine: boolean; personId: string; stage: string; lastKind: string; lastAt: string; followUpOn: string } & Shared;
    const rows = new Map<string, { email: string; name: string; company: string; entries: Entry[] }>();
    for (const f of await founders(ctx)) {
      const own = f.who === me;
      for (const uid of f.userIds) {
        const people = (await mine(ctx, uid).people()).filter((p) => !p.keepPrivate && members.has(p.email.trim().toLowerCase()));
        if (people.length === 0) continue;
        const stages = (await flavorOf(ctx, uid)).stages;
        const touches = await mine(ctx, uid).touches();
        for (const p of people) {
          const email = p.email.trim().toLowerCase();
          const row = rows.get(email) ?? { email, name: p.name, company: p.company, entries: [] };
          // Notes leave the owner's side only when they switched it on for this one person.
          row.entries.push({ owner: own ? "You" : f.name, mine: own, personId: uid === userId ? p._id : "", ...card(p, touches, stages.find((s) => s.id === p.stage)?.label ?? "No stage", !own && p.shareNotes === true) });
          rows.set(email, row);
        }
      }
    }
    return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
  },

  /** The shared board: everyone either founder put on it, in columns by stage. Your own stages come first. */
  async board(ctx: Ctx, userId: Id<"users">) {
    const me = await asFounder(ctx, userId);
    const myStages = (await flavorOf(ctx, userId)).stages;
    type Card = { owner: string; mine: boolean; personId: string; name: string; company: string; stage: string; lastKind: string; lastAt: string; followUpOn: string } & Shared;
    const cards: Card[] = [];
    for (const f of await founders(ctx)) {
      const own = f.who === me;
      for (const uid of f.userIds) {
        const people = (await mine(ctx, uid).people()).filter((p) => p.onBoard === true && !p.keepPrivate);
        if (people.length === 0) continue;
        const stages = (await flavorOf(ctx, uid)).stages;
        const touches = await mine(ctx, uid).touches();
        for (const p of people) {
          cards.push({ owner: own ? "You" : f.name, mine: uid === userId, personId: uid === userId ? p._id : "", name: p.name, company: p.company,
            ...card(p, touches, stages.find((s) => s.id === p.stage)?.label ?? "No stage", !own && p.shareNotes === true) });
        }
      }
    }
    // The other founder may name stages differently. Same name = same column; any other name gets its own column at the end.
    const labels = myStages.map((s) => s.label);
    for (const c of cards) if (!labels.some((l) => sameLabel(l, c.stage))) labels.push(c.stage);
    const byName = (a: Card, b: Card) => (a.followUpOn || "9999").localeCompare(b.followUpOn || "9999") || a.name.localeCompare(b.name);
    return {
      stages: myStages.map(({ id, label }) => ({ id, label })),
      columns: labels.map((label) => ({ label, cards: cards.filter((c) => sameLabel(c.stage, label)).sort(byName) })),
      total: cards.length,
    };
  },

  /** What the person page needs: is this one shared, the switches, and who it can be handed to. */
  async forPerson(ctx: Ctx, userId: Id<"users">, id: string) {
    const me = await founderOf(ctx, userId);
    if (!me) return null;
    const p = await ownPerson(ctx, userId, id);
    return {
      oneBb: (await oneBbEmails(ctx)).has(p.email.trim().toLowerCase()), keepPrivate: p.keepPrivate === true, shareNotes: p.shareNotes === true, onBoard: p.onBoard === true,
      others: (await founders(ctx)).filter((f) => f.who !== me).map((f) => ({ id: f.userId as string, name: f.name })),
    };
  },

  async setSharing(ctx: MutationCtx, userId: Id<"users">, id: string, flags: { keepPrivate?: boolean; shareNotes?: boolean; onBoard?: boolean }) {
    await asFounder(ctx, userId);
    const p = await ownPerson(ctx, userId, id);
    // Hiding a person also takes them off the board and switches their notes back to private,
    // so un-hiding later never re-shares anything by surprise.
    await ctx.db.patch(p._id, flags.keepPrivate ? { ...flags, shareNotes: false, onBoard: false } : flags);
    return { ok: true };
  },

  /** Move one of my own cards on the board to another of my stages. */
  async setStage(ctx: MutationCtx, userId: Id<"users">, id: string, stage: string) {
    await asFounder(ctx, userId);
    const p = await ownPerson(ctx, userId, id);
    const s = (await flavorOf(ctx, userId)).stages.find((x) => x.id === stage) ?? fail("Pick one of your stages.");
    await ctx.db.patch(p._id, { stage: s.id });
    return { ok: true, stage: s.label };
  },

  /** Put a copy of one of my people in another founder's CRM. Notes and history go only when asked. */
  async handOff(ctx: MutationCtx, userId: Id<"users">, id: string, to: string, withNotes: boolean) {
    const me = await asFounder(ctx, userId);
    const p = await ownPerson(ctx, userId, id);
    const all = await founders(ctx);
    // Any of the other founder's sign-ins is fine; the copy always lands in the one that holds their CRM.
    const target = all.find((f) => f.userIds.some((u) => u === to) && f.who !== me) ?? fail("Pick which founder to hand this person to.");
    const myName = all.find((f) => f.who === me)?.name ?? "the other founder";
    const fromTag = `From ${myName}`.slice(0, 40);
    const theirs = await mine(ctx, target.userId).people();
    const email = p.email.trim().toLowerCase();
    const twin = email ? theirs.find((x) => x.email.trim().toLowerCase() === email) : undefined;
    let personId = twin?._id;
    if (twin) {
      if (!twin.tags.includes(fromTag)) await ctx.db.patch(twin._id, { tags: [...twin.tags, fromTag].slice(0, 30) });
    } else {
      if (theirs.length >= MAX_PEOPLE) fail(`${target.name}'s CRM is full.`);
      personId = await ctx.db.insert("people", {
        userId: target.userId, ...emptyPerson(), createdAt: new Date().toISOString(),
        name: p.name, email: p.email, phone: p.phone, company: p.company, address: p.address, birthday: p.birthday, dates: p.dates,
        followUpOn: p.followUpOn, followUpNote: p.followUpNote, source: p.source || `Handed over by ${myName}`,
        stage: (await flavorOf(ctx, target.userId)).firstStage,
        tags: [...p.tags.filter((t) => !t.startsWith("Handed to ") && !t.startsWith("From ")), fromTag].slice(0, 30),
        about: withNotes ? p.about : "", giftIdeas: withNotes ? p.giftIdeas : "",
      });
    }
    let notes = 0;
    if (withNotes && personId) {
      const have = await mine(ctx, target.userId).touches();
      const refs = new Set(have.filter((t) => t.personId === personId).map((t) => t.ref));
      const history = (await ctx.db.query("touches").withIndex("by_person", (q) => q.eq("personId", p._id)).collect()).sort((a, b) => b.at.localeCompare(a.at)).slice(0, MAX_HANDOFF_NOTES);
      for (const t of history) {
        const ref = `handoff:${t._id}`; // the same hand-off twice never doubles the history
        if (refs.has(ref) || have.length + notes >= MAX_TOUCHES) continue;
        await ctx.db.insert("touches", { userId: target.userId, personId, kind: t.kind, body: t.body, at: t.at, source: "handoff", ref });
        notes++;
      }
    }
    const sentTag = `Handed to ${target.name}`.slice(0, 40);
    if (!p.tags.includes(sentTag)) await ctx.db.patch(p._id, { tags: [...p.tags, sentTag].slice(0, 30) });
    return { ok: true, to: target.name, added: !twin, notes };
  },
};

export const list = query({ args: {}, handler: async (ctx) => sharing.list(ctx, await member(ctx)) });
export const board = query({ args: {}, handler: async (ctx) => sharing.board(ctx, await member(ctx)) });
export const forPerson = query({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    // The person page asks this for everyone, so a signed-out or removed account gets a quiet "nothing" instead of an error.
    const userId = await getAuthUserId(ctx);
    if (!userId || !(await isMember(ctx, userId))) return null;
    return sharing.forPerson(ctx, userId, id);
  },
});
export const setSharing = mutation({
  args: { id: v.string(), keepPrivate: v.optional(v.boolean()), shareNotes: v.optional(v.boolean()), onBoard: v.optional(v.boolean()) },
  handler: async (ctx, { id, ...flags }) => sharing.setSharing(ctx, await member(ctx), id, flags),
});
export const setStage = mutation({
  args: { id: v.string(), stage: v.string() },
  handler: async (ctx, { id, stage }) => sharing.setStage(ctx, await member(ctx), id, stage),
});
export const handOff = mutation({
  args: { id: v.string(), to: v.string(), withNotes: v.boolean() },
  handler: async (ctx, { id, to, withNotes }) => sharing.handOff(ctx, await member(ctx), id, to, withNotes),
});
