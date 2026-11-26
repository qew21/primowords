export const PLAYBACK_FOLLOW_POSITION = 0.35;
export const PLAYBACK_FOLLOW_TOLERANCE = 8;

// Window measurements are authoritative for variable-height and bilingual rows.
// A tall row moves nearer the top so more of its text stays above the player.
export function playbackFollowOffset({ offset, rowTop, rowHeight, viewportHeight, contentHeight }: {
  offset: number;
  rowTop: number;
  rowHeight: number;
  viewportHeight: number;
  contentHeight: number;
}): number | null {
  if (![offset, rowTop, rowHeight, viewportHeight, contentHeight].every(Number.isFinite)
    || rowHeight <= 0 || viewportHeight <= 0 || contentHeight <= 0) return null;
  const targetTop = Math.min(viewportHeight * PLAYBACK_FOLLOW_POSITION,
    Math.max(8, viewportHeight - rowHeight - 8));
  const maximum = Math.max(0, contentHeight - viewportHeight);
  return Math.min(maximum, Math.max(0, offset + rowTop - targetTop));
}
