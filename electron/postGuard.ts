/**
 * The dev-build guard of `post-time-entry` (CLAUDE.md §1 rule 2): a build that is not the packaged app shares the real
 * database and API key, so it must never log time to Easy8, unless someone sets `DRIP_ALLOW_API_WRITES=1` on purpose.
 * Kept in its own file so a test can pin it; `main.ts` asks it first, before any request is built.
 */
export const POST_BLOCKED_MESSAGE = 'Blocked: posting time entries is disabled in dev builds';

export function postBlocked(isPackaged: boolean, env: Record<string, string | undefined>): boolean {
  return !isPackaged && env.DRIP_ALLOW_API_WRITES !== '1';
}
