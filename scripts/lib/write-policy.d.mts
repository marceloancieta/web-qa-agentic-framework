// Types for scripts/lib/write-policy.mjs.

/** `all`: every write; `declared`: the pack's two lists; `none`: only its `always` list. */
export type WriteMode = 'all' | 'declared' | 'none';

export interface DeclaredWrite {
  method: string;
  path: string;
  reason: string;
}

export interface PackWrites {
  always?: DeclaredWrite[];
  declared?: DeclaredWrite[];
}

export const READ_METHODS: ReadonlySet<string>;
export const WRITE_LISTS: readonly string[];
export function isWrite(method: string): boolean;
export function writeMode(allowWrites: unknown): WriteMode;
export function allowedWrites(mode: WriteMode, writes?: PackWrites): DeclaredWrite[] | null;
export function pathPattern(path: string): string;
export function writeAllowed(
  entries: readonly DeclaredWrite[],
  method: string,
  path: string,
): boolean;
export function writeListProblems(writes: unknown): string[];
