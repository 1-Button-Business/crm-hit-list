// Talks to the little server on your computer and keeps the screen in sync.
import { useCallback, useEffect, useRef, useState } from "react";
import type { ComponentType, ReactNode } from "react";
import type { ImportResult } from "../shared/logic.ts";
import type { Db, Person, Settings, Touch, TouchKind } from "../shared/types.ts";

/** True only on the online demo. Your own CRM always talks to its server. */
export const DEMO = import.meta.env.VITE_DEMO === "1";

type Backend = <T>(method: string, path: string, body?: unknown) => Promise<T>;

/**
 * Where this CRM is running. Your own copy leaves this alone.
 * The hosted site swaps in its own backend and a few extra buttons before the app loads.
 */
/** ownSite: the hosted screens, but on the member's own web address with their own database (hub OWNER_EMAIL mode). */
/** screens: extra pages the hosted site adds to the menu. personExtra: an extra card on a person's page. connectionsExtra: the hosted site's own top card on Connections. */
export type HostScreen = { path: string; label: string; icon: ComponentType<{ size?: number; className?: string }>; render: () => ReactNode };
export const host: { hosted: boolean; ownSite: boolean; backend: Backend | null; settingsExtra: (() => ReactNode) | null; todayExtra: (() => ReactNode) | null; screens: HostScreen[]; personExtra: ((person: Person) => ReactNode) | null; connectionsExtra: (() => ReactNode) | null } = { hosted: false, ownSite: false, backend: null, settingsExtra: null, todayExtra: null, screens: [], personExtra: null, connectionsExtra: null };

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (host.backend) return host.backend<T>(method, path, body);
  if (DEMO) return (await import("./demoStore.ts")).demoCall<T>(method, path, body);
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Can't reach your CRM. Is the window that ran `npm start` still open?");
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? "That did not save. Try again.");
  return data;
}

export type Actions = {
  addPerson: (p: Partial<Person>) => Promise<Person>;
  updatePerson: (id: string, p: Partial<Person>) => Promise<Person>;
  removePerson: (id: string) => Promise<unknown>;
  addTouch: (personId: string, kind: TouchKind, body: string, followUpOn?: string) => Promise<Touch>;
  removeTouch: (id: string) => Promise<unknown>;
  updateSettings: (s: Partial<Settings>) => Promise<Settings>;
  importPeople: (rows: Partial<Person>[]) => Promise<ImportResult>;
  /** Save conversations that came from a connection. Doubles are skipped. */
  importTouches: (rows: Omit<Touch, "id">[]) => Promise<{ added: number; skipped: number }>;
};

export function useDb() {
  const [db, setDb] = useState<Db | null>(null);
  const [error, setError] = useState("");
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try { setDb(await call<Db>("GET", "db")); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load your CRM."); }
    finally { busy.current = false; }
  }, []);

  useEffect(() => {
    void refresh();
    // Re-check every few seconds so changes Claude makes show up on their own.
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, 5000);
    window.addEventListener("focus", refresh);
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [refresh]);

  const then = async <T,>(p: Promise<T>) => { const out = await p; await refresh(); return out; };
  const actions: Actions = {
    addPerson: (p) => then(call("POST", "people", p)),
    updatePerson: (id, p) => then(call("PATCH", `people/${id}`, p)),
    removePerson: (id) => then(call("DELETE", `people/${id}`, {})),
    addTouch: (personId, kind, body, followUpOn) => then(call("POST", "touches", { personId, kind, body, followUpOn })),
    removeTouch: (id) => then(call("DELETE", `touches/${id}`, {})),
    updateSettings: (s) => then(call("PATCH", "settings", s)),
    importPeople: (rows) => then(call("POST", "import", rows)),
    importTouches: (rows) => then(call("POST", "conversations", rows)),
  };
  return { db, error, refresh, actions };
}
