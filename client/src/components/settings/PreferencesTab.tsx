import { useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { api, ApiError } from "../../lib/api";
import type { User } from "../../types";

const INTERVALS = [1, 2, 3, 4];

function exampleFor(interval: number): string {
  return [0, 1, 2, 3, 4].map((i) => (i + 1) * interval).join(", ") + ", ...";
}

export function PreferencesTab() {
  const { user, updateUser } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!user) return null;

  async function save(renumberInterval: number) {
    setError(null);
    setSaving(true);
    try {
      updateUser(await api.patch<User>("/users/me/preferences", { renumberInterval }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save preference");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="mb-1 text-sm font-semibold text-slate-700">Renumber interval</h3>
        <p className="mb-2 text-sm text-slate-500">
          The starting number and spacing of priorities: used when a day is renumbered (the Renumber
          button, and after tasks are moved onto a day) and for the number given to a new task.
        </p>
        <div className="space-y-1">
          {INTERVALS.map((n) => (
            <label key={n} className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="radio"
                name="renumber-interval"
                checked={user.renumberInterval === n}
                disabled={saving}
                onChange={() => save(n)}
              />
              <span className="w-4 font-medium">{n}</span>
              <span className="text-slate-500">{exampleFor(n)}</span>
            </label>
          ))}
        </div>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}
