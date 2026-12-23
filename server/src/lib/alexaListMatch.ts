import { normalizeName } from "./alexaPhrases";

export interface ListCandidate {
  id: bigint;
  description: string;
}

// Which task did the speaker mean by `spokenName`? `candidates` are the
// speaker's unfinished tasks for today and the next seven days, earliest
// first. An exact name wins; failing that, the earliest task containing the
// spoken words. Null when none of them should be taken as the list.
export function matchListTask(spokenName: string, candidates: ListCandidate[]): ListCandidate | null {
  const wanted = normalizeName(spokenName);
  // "the list" normalizes to nothing, which every description would contain.
  if (!wanted) return null;

  const exact = candidates.find((c) => normalizeName(c.description) === wanted);
  // The padding spaces restrict a partial match to whole words, so "pack"
  // doesn't find "backpack".
  const partial = () => candidates.find((c) => ` ${normalizeName(c.description)} `.includes(` ${wanted} `));
  return exact ?? partial() ?? null;
}
