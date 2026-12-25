import { useEffect, useState } from "react";
import { api, ApiError } from "../lib/api";
import { ADD_BUTTON_CLASS } from "./ColumnHeader";

// The owner's view of a list's link: copy it, send it, or turn it off.
export function ShareListPanel({ taskId, onDone }: { taskId: string; onDone: () => void }) {
  const [link, setLink] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const url = `/tasks/${taskId}/share`;

  useEffect(() => {
    let cancelled = false;
    api
      .post<{ token: string }>(url)
      .then(({ token }) => !cancelled && setLink(`${window.location.origin}/#list=${token}`))
      .catch((err) => !cancelled && setMessage(err instanceof ApiError ? err.message : "Couldn't create the link."));
    return () => {
      cancelled = true;
    };
  }, [url]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link!);
      setMessage("Link copied.");
    } catch {
      // No clipboard outside https; the field is selectable instead.
      setMessage("Select the link to copy it.");
    }
  }

  async function stop() {
    try {
      await api.delete(url);
      onDone();
    } catch {
      setMessage("Couldn't stop sharing.");
    }
  }

  return (
    <div className="mx-2 mb-2 rounded border border-slate-200 bg-slate-50 p-2 text-sm">
      <p className="mb-2 text-slate-600">
        Anyone with this link can see the list and check items off. It stops working after 7 days, or when the task is
        completed.
      </p>
      {link && (
        <>
          <input
            readOnly
            value={link}
            aria-label="Share link"
            onFocus={(e) => e.target.select()}
            className="mb-2 w-full rounded border border-slate-300 bg-white px-2 py-1 text-base md:text-sm"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={copy} className={ADD_BUTTON_CLASS}>
              Copy
            </button>
            {"share" in navigator && (
              // Rejects if the share sheet is dismissed, which needs no message.
              <button type="button" onClick={() => navigator.share({ url: link }).catch(() => {})} className={ADD_BUTTON_CLASS}>
                Send...
              </button>
            )}
            <button type="button" onClick={stop} className="px-2 py-1 text-red-600">
              Stop sharing
            </button>
            <button type="button" onClick={onDone} className="ml-auto px-2 py-1 text-slate-600">
              Done
            </button>
          </div>
        </>
      )}
      {!link && (
        <button type="button" onClick={onDone} className="px-2 py-1 text-slate-600">
          Done
        </button>
      )}
      {message && (
        <p role="status" className="mt-2 text-slate-600">
          {message}
        </p>
      )}
    </div>
  );
}
