import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../../lib/api";
import { ConfirmDeleteButton } from "../ConfirmDeleteButton";

type Scope = "read" | "full" | "ingest";
type TokenStatus = { exists: boolean; createdAt: string | null; lastUsedAt: string | null };
type Statuses = Record<Scope, TokenStatus>;

const SCOPES: { scope: Scope; title: string; blurb: string }[] = [
  { scope: "read", title: "Read-only token", blurb: "Can look at your tasks, notes and projects, but change nothing." },
  {
    scope: "full",
    title: "Full-access token",
    blurb: "Can read, create, edit and delete your tasks and notes. Can't manage tokens or users.",
  },
  {
    scope: "ingest",
    title: "Ingest token",
    blurb:
      "Create-only, for an agent that reads untrusted input such as email. Can add tasks and notes and use the MCP endpoint; can't edit, delete or read back individual items.",
  },
];

function when(iso: string | null) {
  return iso ? new Date(iso).toLocaleString() : null;
}

// Integration tokens (see server routes/auth.ts). A token's secret is only
// ever returned when it's created, so it's held here just long enough to be
// copied and is dropped as soon as another token is made or the tab closes.
export function ApiTokensSection() {
  const [statuses, setStatuses] = useState<Statuses | null>(null);
  const [fresh, setFresh] = useState<{ scope: Scope; token: string } | null>(null);
  const [confirmingScope, setConfirmingScope] = useState<Scope | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatuses(await api.get<Statuses>("/auth/api-tokens"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load API tokens");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function generate(scope: Scope) {
    setError(null);
    setCopied(false);
    setConfirmingScope(null);
    setBusy(true);
    try {
      const { token } = await api.post<{ token: string }>(`/auth/api-tokens/${scope}`);
      setFresh({ scope, token });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create token");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(scope: Scope) {
    setError(null);
    try {
      await api.delete(`/auth/api-tokens/${scope}`);
      if (fresh?.scope === scope) setFresh(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to revoke token");
    }
  }

  async function copy(token: string) {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="mt-8 max-w-xl space-y-3 border-t border-slate-200 pt-6">
      <h3 className="font-medium text-slate-700">API tokens</h3>
      <p className="text-sm text-slate-500">
        For scripts and other apps. Send one as <code>Authorization: Bearer &lt;token&gt;</code>. A token can
        only be seen when it's created; generating a new one replaces the old one immediately.
      </p>
      {error && <p className="text-sm text-red-600">{error}</p>}

      {fresh && (
        <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm">
          <p className="font-medium text-amber-900">
            New {{ read: "read-only", full: "full-access", ingest: "ingest" }[fresh.scope]} token. Copy it now — it won't be shown
            again.
          </p>
          <div className="mt-2 flex items-center gap-2">
            <input
              readOnly
              value={fresh.token}
              onFocus={(e) => e.target.select()}
              aria-label="New API token"
              className="min-w-0 flex-1 rounded border border-amber-300 bg-white px-2 py-1 font-mono text-xs"
            />
            <button
              type="button"
              onClick={() => copy(fresh.token)}
              className="rounded bg-indigo-600 px-3 py-1 text-xs text-white hover:bg-indigo-700"
            >
              {copied ? "Copied" : "Copy"}
            </button>
            <button
              type="button"
              onClick={() => setFresh(null)}
              className="text-xs text-slate-500 underline hover:text-slate-700"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {SCOPES.map(({ scope, title, blurb }) => {
        const status = statuses?.[scope];
        return (
          <div key={scope} className="rounded border border-slate-200 p-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-700">{title}</div>
                <div className="text-xs text-slate-500">{blurb}</div>
                <div className="mt-1 text-xs text-slate-400">
                  {!status
                    ? "Loading…"
                    : status.exists
                      ? `Created ${when(status.createdAt)} · ${
                          status.lastUsedAt ? `last used ${when(status.lastUsedAt)}` : "never used"
                        }`
                      : "Not created"}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                {confirmingScope === scope ? (
                  <span className="flex items-center gap-2 text-xs text-red-600">
                    Replace it?
                    <button
                      type="button"
                      onClick={() => generate(scope)}
                      className="font-medium underline hover:text-red-800"
                    >
                      Yes
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingScope(null)}
                      className="font-medium text-slate-500 underline hover:text-slate-700"
                    >
                      No
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={busy || !status}
                    onClick={() => (status?.exists ? setConfirmingScope(scope) : generate(scope))}
                    className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {status?.exists ? "Regenerate" : "Generate"}
                  </button>
                )}
                {status?.exists && <ConfirmDeleteButton label={`Revoke ${title}`} onConfirm={() => revoke(scope)} />}
              </div>
            </div>
          </div>
        );
      })}
    </section>
  );
}
