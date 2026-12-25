export interface ShareDates {
  sharedAt: Date;
  // The day the list's task is planned for (midnight UTC).
  datePlanned: Date;
  // When the task was marked complete, or null while it's open.
  completedAt: Date | null;
}

export const SHARE_DAYS = 7;

// Should a shared link have stopped working by `now`? It does once the task is
// marked complete, or SHARE_DAYS after the list was shared. The owner can also
// turn a link off by hand, whatever this says.
export function isShareExpired(share: ShareDates, now: Date): boolean {
  const MS_PER_DAY = 1000 * 60 * 60 * 24;
  return share.completedAt !== null || (now.getTime() - share.sharedAt.getTime()) / MS_PER_DAY > SHARE_DAYS;
}
