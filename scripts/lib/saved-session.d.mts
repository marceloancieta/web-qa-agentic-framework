// Types for scripts/lib/saved-session.mjs.

export interface SavedSessionSettings {
  /** How long the application keeps a session, in minutes. */
  lasts_minutes: number;
  /** How much of it a run needs; the preflight refuses a session with less left. Default: 60. */
  run_minutes?: number;
  /** The route the login ends on, so `session:save` knows the person is signed in. */
  signed_in_path?: string;
  /** Other origins whose cookies and storage belong to the session, such as the API's. */
  origins?: string[];
}
export interface StoredItems {
  origin: string;
  items: Record<string, string>;
}
export interface SavedSession {
  storageState: { cookies: never[]; origins: never[] };
  sessionStorage: StoredItems[];
  endsAt: string;
}
export const DEFAULT_RUN_MINUTES: number;
export function savedSessionPath(
  authDir: string,
  environment: string,
  pack: string,
  role: string,
): string;
export function saveCommand(pack: string, role: string): string;
export function savedSessionProblems(settings: unknown): string[];
export function readSavedSession(options: {
  authDir: string;
  environment: string;
  pack: string;
  role: string;
  settings: SavedSessionSettings | undefined;
  /** Also ask for the time a whole run needs (`run_minutes`). */
  forRun?: boolean;
  now?: number;
}): { session: SavedSession; problem: null } | { session: null; problem: string };
export function ownState<C extends { domain: string }, O extends { origin: string }>(
  state: { cookies?: C[]; origins?: O[] },
  sessionStorage: StoredItems[],
  allowed: string[],
): { cookies: C[]; origins: O[]; sessionStorage: StoredItems[] };
export function writeSavedSession(options: {
  authDir: string;
  environment: string;
  pack: string;
  role: string;
  state: object;
  now?: Date;
}): void;
