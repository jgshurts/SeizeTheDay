import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";

interface SharedItem {
  id: string;
  label: string;
  isDone: boolean;
}

interface SharedList {
  name: string;
  sharedBy: string;
  bannerColor: string | null;
  items: SharedItem[];
}

const REFRESH_MS = 10_000;

// What someone sees from a shared link: one list, check and uncheck only. It
// calls fetch itself rather than using lib/api, which would send a signed-in
// visitor's session along and react to auth failures.
export function SharedListPage({ token }: { token: string }) {
  const [list, setList] = useState<SharedList | null>(null);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // Ticks still being saved; a refresh meanwhile would show the old state.
  const saving = useRef(0);
  const changes = useRef(0);

  const load = useCallback(async () => {
    const before = changes.current;
    try {
      const res = await fetch("/api/shared-list", { headers: { "X-List-Token": token } });
      if (res.status === 404) return setGone(true);
      if (!res.ok) throw new Error();
      const loaded = await res.json();
      if (saving.current || changes.current !== before) return;
      setList(loaded);
      setError(null);
    } catch {
      setError("Couldn't load the list.");
    }
  }, [token]);

  // Others may be ticking the same list, so keep up while it's on screen.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") load();
    };
    load();
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  // The button spins; the automatic refreshes stay quiet.
  async function refreshNow() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  async function toggle(item: SharedItem) {
    const setDone = (isDone: boolean) =>
      setList((prev) => prev && { ...prev, items: prev.items.map((i) => (i.id === item.id ? { ...i, isDone } : i)) });
    setDone(!item.isDone);
    setError(null);
    saving.current++;
    changes.current++;
    try {
      const res = await fetch(`/api/shared-list/items/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "X-List-Token": token },
        body: JSON.stringify({ isDone: !item.isDone }),
      });
      if (!res.ok) throw new Error();
    } catch {
      setDone(item.isDone);
      setError("Couldn't save that change.");
    } finally {
      saving.current--;
    }
  }

  // The app's banner, in the sharer's color once the list has loaded.
  const banner = (
    <div
      className={`px-4 py-3 ${list?.bannerColor ? "border-b border-black/15" : "border-b border-emerald-800 bg-emerald-600"}`}
      style={list?.bannerColor ? { backgroundColor: list.bannerColor } : undefined}
    >
      <p className="mx-auto max-w-md text-lg font-semibold text-white">Seize the Day</p>
    </div>
  );

  if (gone) {
    return (
      <>
        {banner}
        <p className="p-6 text-center text-slate-600">This link no longer works.</p>
      </>
    );
  }

  return (
    <>
      {banner}
      <main className="mx-auto max-w-md p-4">
        {list && <p className="mb-3 text-sm text-slate-500">{list.sharedBy} has shared this list with you</p>}
        <header className="mb-3 flex items-start gap-2">
          <h1 className="min-w-0 flex-1 break-words text-lg font-semibold text-slate-800">{list?.name ?? "List"}</h1>
          <button
            type="button"
            onClick={refreshNow}
            disabled={refreshing}
            aria-label="Refresh list"
            title="Refresh list"
            // Padded to a finger-sized target.
            className="-mt-1.5 shrink-0 rounded p-2.5 text-slate-500 hover:bg-slate-100"
          >
            <RefreshCw size={18} className={refreshing ? "animate-spin" : ""} />
          </button>
        </header>
        {error && (
          <p role="alert" className="mb-2 text-sm text-red-600">
            {error}
          </p>
        )}
        {!list && !error && <p className="text-sm text-slate-400">Loading...</p>}
        {list?.items.length === 0 && <p className="text-sm text-slate-400">No items yet.</p>}
        <ul>
          {list?.items.map((item) => (
            <li key={item.id} className="border-t border-slate-100">
              {/* The whole row toggles: there's nothing else to tap here. */}
              <label className="flex cursor-pointer items-center gap-3 py-3">
                <input type="checkbox" checked={item.isDone} onChange={() => toggle(item)} className="h-5 w-5 shrink-0" />
                <span className={`min-w-0 break-words ${item.isDone ? "text-slate-400 line-through" : "text-slate-800"}`}>
                  {item.label}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
