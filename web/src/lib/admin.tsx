// Shared state for the admin panel, kept deliberately small:
//   - `version`: bumped after every action. Every useApi() call re-fetches when it changes,
//     so after "+4 hours" or "Pause", every number on screen is fresh. No cache library needed.
//   - `flash`: the green/red banner showing what the server said.
import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { api } from './api';

type Flash = { text: string; error: boolean } | null;
const AdminContext = createContext<{
  version: number;
  flash: Flash;
  setFlash: (f: Flash) => void;
  act: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
}>(null!);

export function AdminProvider({ children }: { children: ReactNode }) {
  const [version, setVersion] = useState(0);
  const [flash, setFlash] = useState<Flash>(null);

  /** Run an action: show the server's message (or error), then refresh everything on screen. */
  async function act<T>(fn: () => Promise<T>): Promise<T | undefined> {
    try {
      const result: any = await fn();
      if (result?.message) setFlash({ text: result.message, error: false });
      return result;
    } catch (e: any) {
      setFlash({ text: e.message, error: true });
      return undefined;
    } finally {
      setVersion((v) => v + 1);
    }
  }

  // Banners disappear on their own after a few seconds.
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 6000);
    return () => clearTimeout(t);
  }, [flash]);

  return <AdminContext.Provider value={{ version, flash, setFlash, act }}>{children}</AdminContext.Provider>;
}

export const useAdmin = () => useContext(AdminContext);

/** Load JSON from the API. Re-loads when the path changes or after any admin action. */
export function useApi<T = any>(path: string) {
  const ctx = useContext(AdminContext);
  const version = ctx?.version ?? 0;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true; // ignore answers that arrive after the page moved on
    api<T>(path)
      .then((d) => live && (setData(d), setError(null)))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [path, version]);
  return { data, error };
}
