// The parts only the hosted site has: the 1BB clients screen and the sharing card for the two founders,
// and the stages editor for every member. The rules live on the server (convex/shared.ts, convex/crm.ts).
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { useEffect, useRef, useState } from "react";
import { api } from "../convex/_generated/api";
import { config } from "../../crm.config.ts";
import type { Stage } from "../../presets/types.ts";
import type { Person, TouchKind } from "../../shared/types.ts";
import { useCrm } from "../../src/crm.ts";
import { kindLabel } from "../../src/dialogs.tsx";
import { Button, Card, Chip, Dialog, Empty, Field, btnClass, plural, useOnce } from "../../src/ui.tsx";

const why = (e: unknown) => (e instanceof ConvexError && typeof e.data === "string" ? e.data : "That did not go through. Check your internet and try again.");
const shortDay = (d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
/** "2026-11-21" is a calendar day, so read it as local time, not UTC. */
const dayText = (ymd: string) => { const [y, m, d] = ymd.split("-").map(Number); return shortDay(new Date(y!, m! - 1, d!)); };
const lastText = (kind: string, at: string) => (at ? `${kindLabel(kind as TouchKind)}, ${shortDay(new Date(at))}` : "No contact logged");

/** The founders' shared view: every 1BB client either of them holds, and where each one stands. */
export function SharedClients() {
  const list = useQuery(api.shared.list);
  const { today } = useCrm();
  if (list === undefined) return <p role="status" className="text-soft">Loading 1BB clients</p>;
  if (list.length === 0) {
    return (
      <Empty title="No shared 1BB clients yet">
        <p>When you or the other founder saves a person whose email is on the 1BB member list, they show up here for both of you.</p>
        <a className={btnClass()} href="#/people">Open {config.peopleWord.toLowerCase()}</a>
      </Empty>
    );
  }
  const isDue = (r: (typeof list)[number]) => r.entries.some((e) => e.followUpOn && e.followUpOn <= today);
  // People who need a follow-up come first.
  const rows = [...list].sort((a, b) => Number(isDue(b)) - Number(isDue(a)));
  const both = rows.filter((r) => r.entries.length > 1).length;
  const due = rows.filter(isDue).length;
  return (
    <Card className="rise">
      <div className="grid gap-4">
        <p className="text-soft">Shared between the 1BB founders. Only people on the 1BB member list are here. Notes stay private unless their owner shares them.</p>
        <dl className="grid grid-cols-3 gap-2">
          {([["Shared", rows.length, false], ["In both CRMs", both, false], ["Need a follow-up", due, due > 0]] as const).map(([label, n, hot]) => (
            <div key={label} className="grid content-start gap-1 rounded-xl bg-raised p-3">
              <dt className="text-sm font-semibold text-soft">{label}</dt>
              <dd className={`text-2xl font-semibold tabular-nums ${hot ? "text-warn" : ""}`}>{n}</dd>
            </div>
          ))}
        </dl>
        <ul className="grid gap-4">
          {rows.map((r) => (
            <li key={r.email} className="grid gap-2 border-t border-line pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="min-w-0 text-xl font-semibold break-words">{r.name}{r.company && <span className="text-base font-normal text-soft"> · {r.company}</span>}</h2>
                {r.entries.length > 1 && <Chip tone="good">In both CRMs</Chip>}
              </div>
              <ul className="grid gap-2">
                {r.entries.map((e, i) => (
                  <li key={i} className="grid gap-2 rounded-xl bg-raised p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-soft">{e.mine ? "Your client" : `${e.owner}'s client`}</p>
                      <Chip>{e.stage}</Chip>
                    </div>
                    <p>
                      Last contact: {lastText(e.lastKind, e.lastAt)} · {e.followUpOn
                        ? <span className={e.followUpOn <= today ? "font-semibold text-warn" : undefined}>Follow up {dayText(e.followUpOn)}{e.followUpOn < today ? " (overdue)" : e.followUpOn === today ? " (due today)" : ""}</span>
                        : "No follow-up set"}
                    </p>
                    {e.personId && <a className={`${btnClass()} justify-self-start`} href={`#/person/${e.personId}`} aria-label={`Open in my CRM: ${r.name}`}>Open in my CRM</a>}
                    {!e.mine && e.history && (
                      <details>
                        <summary className="min-h-12 cursor-pointer py-3 font-semibold underline">{e.owner}'s notes on {r.name}</summary>
                        <div className="grid gap-2">
                          {e.about && <p className="break-words whitespace-pre-wrap">{e.about}</p>}
                          {e.history.length === 0 && !e.about && <p className="text-soft">No notes yet.</p>}
                          <ol className="grid gap-2">
                            {e.history.map((h, j) => (
                              <li key={j} className="border-t border-line pt-2">
                                <p className="text-sm text-soft">{lastText(h.kind, h.at)}</p>
                                {h.body && <p className="break-words whitespace-pre-wrap">{h.body}</p>}
                              </li>
                            ))}
                          </ol>
                        </div>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

/** The founders' shared board: every person either of them put on it, in stage columns. You move only your own cards. */
export function SharedBoard() {
  const board = useQuery(api.shared.board);
  const setStage = useMutation(api.shared.setStage);
  const { today, say } = useCrm();
  const [moving, moveOnce] = useOnce();
  if (board === undefined) return <p role="status" className="text-soft">Loading the shared board</p>;
  if (board.total === 0) {
    return (
      <Empty title="The shared board is empty">
        <p>Open a {config.personWord} and turn on "On the shared board". You and the other founder both see them here, in their stage.</p>
        <a className={btnClass()} href="#/people">Open {config.peopleWord.toLowerCase()}</a>
      </Empty>
    );
  }
  const move = (id: string, name: string, stage: string) => moveOnce(async () => {
    try { const out = await setStage({ id, stage }); say(`${name} moved to ${out.stage}`); }
    catch (e) { say(why(e), "warn"); }
  });
  const due = board.columns.flatMap((c) => c.cards).filter((c) => c.followUpOn && c.followUpOn <= today).length;
  return (
    <div className="grid gap-4">
      <p className="text-soft">{plural(board.total, config.personWord)} on the board{due > 0 ? `, ${due} need a follow-up` : ""}. Each card says whose it is. You can move your own; open one to hand it over.</p>
      <div className="-mx-3 overflow-x-auto px-3 pb-2 sm:mx-0 sm:px-0" tabIndex={0} role="region" aria-label="Shared board, scroll sideways for more stages">
        <div className="flex gap-4">
          {board.columns.map((col) => (
            <section key={col.label} className="grid min-w-60 flex-1 content-start gap-2 rounded-2xl border border-line bg-surface p-3">
              <h2 className="flex items-center justify-between px-1 text-base">{col.label}<span className="text-sm text-soft">{col.cards.length}</span></h2>
              {col.cards.length === 0 && <p className="rounded-xl border border-dashed border-line p-3 text-sm text-soft">Nobody here</p>}
              {col.cards.map((c, i) => (
                <article key={`${c.owner}-${c.personId || i}-${c.name}`} className="grid gap-2 rounded-xl bg-raised p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    {c.personId ? <a href={`#/person/${c.personId}`} className="min-w-0 font-semibold break-words hover:text-accent">{c.name}</a> : <p className="min-w-0 font-semibold break-words">{c.name}</p>}
                    <Chip tone={c.mine ? "good" : "plain"}>{c.owner === "You" ? "Yours" : c.owner}</Chip>
                  </div>
                  {c.company && <p className="text-sm text-soft break-words">{c.company}</p>}
                  <p className="text-sm">{lastText(c.lastKind, c.lastAt)}</p>
                  <p className="text-sm">{c.followUpOn
                    ? <span className={c.followUpOn <= today ? "font-semibold text-warn" : undefined}>Follow up {dayText(c.followUpOn)}{c.followUpOn < today ? " (overdue)" : c.followUpOn === today ? " (due today)" : ""}</span>
                    : <span className="text-soft">No follow-up set</span>}</p>
                  {c.mine && (
                    <select aria-label={`Move ${c.name} to another stage`} disabled={moving} className="select h-12 rounded-xl border border-line bg-surface px-3 text-base text-ink" value=""
                      onChange={(e) => e.target.value && void move(c.personId, c.name, e.target.value)}>
                      <option value="">Move to</option>
                      {board.stages.filter((s) => s.label !== c.stage).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                    </select>
                  )}
                  {!c.mine && c.history && (
                    <details>
                      <summary className="min-h-12 cursor-pointer py-3 text-sm font-semibold underline">{c.owner}'s notes</summary>
                      <div className="grid gap-2 text-sm">
                        {c.about && <p className="break-words whitespace-pre-wrap">{c.about}</p>}
                        <ol className="grid gap-2">
                          {c.history.map((h, j) => (
                            <li key={j} className="border-t border-line pt-2">
                              <p className="text-soft">{lastText(h.kind, h.at)}</p>
                              {h.body && <p className="break-words whitespace-pre-wrap">{h.body}</p>}
                            </li>
                          ))}
                        </ol>
                      </div>
                    </details>
                  )}
                </article>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

function Switch({ label, hint, checked, busy, onChange }: { label: string; hint: string; checked: boolean; busy?: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className={`flex min-h-12 items-start gap-3 rounded-xl bg-raised p-4 ${busy ? "cursor-wait opacity-50" : "cursor-pointer"}`} aria-busy={busy || undefined}>
      <input type="checkbox" className="mt-1 size-5 shrink-0 accent-[var(--accent)]" checked={checked} disabled={busy} onChange={(e) => onChange(e.target.checked)} />
      <span className="grid gap-1"><span className="font-semibold">{label}</span><span className="text-soft">{hint}</span></span>
    </label>
  );
}

/** On a person's page, for the founders only: what the other founder sees, and the hand-off. */
export function PersonSharing({ person }: { person: Person }) {
  const info = useQuery(api.shared.forPerson, { id: person.id });
  const setSharing = useMutation(api.shared.setSharing);
  const handOff = useMutation(api.shared.handOff);
  const { say } = useCrm();
  const [to, setTo] = useState<{ id: string; name: string } | null>(null);
  const [withNotes, setWithNotes] = useState(false);
  const [busy, once] = useOnce();
  const [flipping, flipOnce] = useOnce();
  if (!info) return null; // not a founder, or still loading
  const first = person.name.split(" ")[0];
  const names = info.others.map((o) => o.name).join(" and ") || "The other founder";
  // One change at a time: a second tap waits until the first one is saved.
  const flip = (flags: { keepPrivate?: boolean; shareNotes?: boolean; onBoard?: boolean }, done: string) => flipOnce(async () => {
    try { await setSharing({ id: person.id, ...flags }); say(done); }
    catch (e) { say(why(e), "warn"); }
  });
  const send = () => once(async () => {
    if (!to) return;
    try {
      const out = await handOff({ id: person.id, to: to.id, withNotes });
      say(out.added ? `${first} is now in ${out.to}'s CRM` : `${out.to} already had ${first}. Tagged as from you.`);
      setTo(null);
    } catch (e) { say(why(e), "warn"); }
  });

  const seen = !info.keepPrivate && (info.oneBb || info.onBoard);
  return (
    <Card title="1BB sharing" action={<Chip tone={seen ? "good" : "plain"}>{info.keepPrivate ? "Kept private" : seen ? "Shared" : "Only you"}</Chip>}>
      <div className="grid gap-4">
        <p className="text-soft">
          {info.keepPrivate ? `${names} cannot see ${first}.`
            : seen ? `${names} can see ${first}'s stage, last contact and next follow-up${info.oneBb ? ", because they are on the 1BB member list" : ""}.`
            : `Only you can see ${first}.`}
        </p>
        {!info.keepPrivate && <Switch label="On the shared board" hint={`Show ${first} on the board you and ${names} both see.`} checked={info.onBoard} busy={flipping}
          onChange={(on) => void flip({ onBoard: on }, on ? `${first} is on the shared board` : `${first} is off the shared board`)} />}
        {(info.oneBb || info.onBoard || info.keepPrivate) && <Switch label="Keep private" hint={`Hide ${first} from the other founder completely, board included.`} checked={info.keepPrivate} busy={flipping}
          onChange={(on) => void flip({ keepPrivate: on }, on ? `${first} is private now` : `${first} is visible again. Your notes stay private.`)} />}
        {seen && <Switch label="Share my notes" hint={`Let the other founder read your pinned note and history for ${first}. Only this one person.`} checked={info.shareNotes} busy={flipping}
          onChange={(on) => void flip({ shareNotes: on }, on ? "Your notes are shared" : "Your notes are private again")} />}

        {info.others.length === 0
          ? <p className="text-soft">Nobody to hand {first} to yet. The other founder has to sign in to the CRM first.</p>
          : <div className="flex flex-wrap gap-2">{info.others.map((o) => <Button key={o.id} onClick={() => { setWithNotes(false); setTo(o); }}>Hand to {o.name}</Button>)}</div>}
      </div>

      <Dialog open={to !== null} onClose={() => setTo(null)} title={`Hand ${first} to ${to?.name ?? ""}?`}>
        <p className="text-soft">{to?.name} gets a copy of {first} with their contact details, tags and next follow-up. Your copy stays in your CRM. If {to?.name} already has {first}, their copy is tagged as from you.</p>
        <Switch label="Send my notes and history too" hint="Your pinned note and every entry in their history. Off means contact details only." checked={withNotes} onChange={setWithNotes} />
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setTo(null)}>Cancel</Button>
          <Button kind="primary" disabled={busy} onClick={() => void send()}>{busy ? "Handing over" : `Yes, hand to ${to?.name ?? ""}`}</Button>
        </div>
      </Dialog>
    </Card>
  );
}

const MAX_STAGES = 12;
type Row = Stage & { key: number };
let nextKey = 0;
const rowsFrom = (stages: Stage[]): Row[] => stages.map((s) => ({ ...s, key: nextKey++ }));
/** Edits not saved yet. Kept here so a trip to another screen and back does not lose them. */
let draft: Row[] | null = null;

/** Settings: rename, reorder, add or remove your pipeline stages. */
export function StagesCard() {
  const save = useMutation(api.crm.setStages);
  const { db } = useCrm();
  const [rows, setRows] = useState<Row[]>(() => draft ?? rowsFrom(config.stages));
  const [adding, setAdding] = useState("");
  const [addProblem, setAddProblem] = useState("");
  const [problem, setProblem] = useState("");
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, once] = useOnce();
  const noteRef = useRef<HTMLParagraphElement>(null);
  const addRef = useRef<HTMLDivElement>(null);
  // After a save or an undo the buttons go quiet, so keyboard focus moves to the line that says what happened.
  useEffect(() => { if (note) noteRef.current?.focus(); }, [note]);

  const dirty = JSON.stringify(rows.map(({ id, label }) => [id, label])) !== JSON.stringify(config.stages.map(({ id, label }) => [id, label]));
  const change = (next: Row[]) => { setRows(next); draft = next; setProblem(""); setNote(""); };
  const reset = (stages: Stage[], said: string) => { const next = rowsFrom(stages); setRows(next); draft = null; setProblem(""); setNote(said); };
  const move = (i: number, by: number) => { const next = [...rows]; [next[i], next[i + by]] = [next[i + by]!, next[i]!]; change(next); };
  const inStage = (id: string) => db.people.filter((p) => p.stage === id).length;
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const clash = (r: Row) => r.label.trim() !== "" && rows.some((x) => x.key !== r.key && same(x.label, r.label));
  // Stages being removed that still hold people. Those people move to the first stage on save.
  const emptied = config.stages.filter((s) => !rows.some((r) => r.id === s.id) && inStage(s.id) > 0);
  const moving = emptied.reduce((n, s) => n + inStage(s.id), 0);

  function remove(r: Row) {
    change(rows.filter((x) => x.key !== r.key));
    addRef.current?.querySelector("input")?.focus();
  }
  function add() {
    const label = adding.trim();
    if (!label) return;
    if (rows.some((r) => same(r.label, label))) return setAddProblem("You already have a stage with that name.");
    change([...rows, { id: "", label, key: nextKey++ }]);
    setAdding("");
  }
  function trySave() {
    if (rows.some((r) => !r.label.trim())) return setProblem("Give every stage a name.");
    if (rows.some(clash)) return setProblem("Two stages have the same name. Rename one of the marked ones.");
    if (moving > 0) return setAsking(true);
    void submit();
  }
  const submit = () => once(async () => {
    try {
      const out = await save({ stages: rows.map(({ id, label, rest }) => ({ ...(id ? { id } : {}), label, ...(rest ? { rest } : {}) })) });
      setAsking(false);
      reset(out.stages, "Stages saved.");
    } catch (e) { setAsking(false); setProblem(why(e)); }
  });

  return (
    <Card title="Your stages" action={dirty ? <Chip tone="warn">Not saved yet</Chip> : undefined}>
      <div className="grid gap-4">
        <p className="text-soft">The steps a {config.personWord} moves through on your Pipeline. Rename one and everyone in it stays put. Remove one and its people move to your first stage.</p>
        <ol className="grid gap-4">
          {rows.map((r, i) => (
            <li key={r.key} className="grid items-end gap-2 sm:grid-cols-[minmax(0,24rem)_auto] sm:justify-start">
              <Field label={`Stage ${i + 1} · ${r.id ? plural(inStage(r.id), config.personWord) : "new"}`} value={r.label} maxLength={40} error={clash(r) ? "Same name as another stage" : undefined}
                onChange={(e) => change(rows.map((x) => (x.key === r.key ? { ...x, label: e.target.value } : x)))} />
              <div className="flex gap-2">
                <Button disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${r.label} up`}>Up</Button>
                <Button disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${r.label} down`}>Down</Button>
                <Button disabled={rows.length <= 2} onClick={() => remove(r)} aria-label={`Remove ${r.label}`}>Remove</Button>
              </div>
            </li>
          ))}
        </ol>
        {rows.length <= 2 && <p className="text-soft">Keep at least 2 stages. Add another one before you remove these.</p>}
        {rows.length < MAX_STAGES && (
          <form className="grid items-end gap-2 sm:grid-cols-[minmax(0,24rem)_auto] sm:justify-start" onSubmit={(e) => { e.preventDefault(); add(); }}>
            <div ref={addRef}><Field label="Add a stage" placeholder="Discovery call" value={adding} maxLength={40} error={addProblem || undefined} onChange={(e) => { setAdding(e.target.value); setAddProblem(""); }} /></div>
            <Button type="submit" disabled={!adding.trim()}>Add</Button>
          </form>
        )}
        {problem && <p role="alert" className="font-semibold text-warn">{problem}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={busy || !dirty} onClick={trySave}>{busy ? "Saving" : "Save stages"}</Button>
          {dirty && <Button kind="quiet" disabled={busy} onClick={() => reset(config.stages, "Changes undone.")}>Undo changes</Button>}
          <p ref={noteRef} tabIndex={-1} role="status" className="font-semibold text-good outline-none">{note}</p>
        </div>
      </div>

      <Dialog open={asking} onClose={() => setAsking(false)} title={`Move ${plural(moving, config.personWord)} to ${rows[0]?.label ?? "your first stage"}?`}>
        <p className="text-soft">You removed {emptied.map((s) => `${s.label} (${inStage(s.id)})`).join(", ")}. {moving === 1 ? "That person moves" : "Those people move"} to {rows[0]?.label}. This cannot be undone in one step.</p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setAsking(false)}>Keep editing</Button>
          <Button disabled={busy} onClick={() => void submit()}>{busy ? "Saving" : "Yes, save stages"}</Button>
        </div>
      </Dialog>
    </Card>
  );
}
