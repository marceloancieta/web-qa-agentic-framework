// Types for scripts/lib/setting-holds.mjs.

/** A setting that is to be put back. A record that cannot be read has only its file. */
export interface PendingSetting {
  file: string;
  environment?: string;
  pack?: string;
  role?: string;
  setting?: string;
  /** The title of the case that changed it. */
  by?: string;
  run?: string;
  token?: string;
  since?: string;
}

export interface AccountHold {
  token: string;
  release(): void;
}

export const SETTINGS_DIR: string;
export const HEARTBEAT_MS: number;
export const STALE_MS: number;
export function accountId(baseUrl: string, username: string): string;
export function pendingFile(dir: string, account: string, setting: string): string;
export function holdAccount(
  dir: string,
  account: string,
  by: string,
): (AccountHold & { refusal?: undefined }) | { refusal: string };
export function recordPending(
  dir: string,
  account: string,
  record: Required<Omit<PendingSetting, 'file' | 'since' | 'run'>> & { run?: string },
): () => void;
export function pendingOf(dir: string, account: string, setting: string): PendingSetting | null;
export function leftoverSettings(
  dir: string,
  where: { environment: string; pack: string },
): PendingSetting[];
export function leftoverText(record: PendingSetting): string;
