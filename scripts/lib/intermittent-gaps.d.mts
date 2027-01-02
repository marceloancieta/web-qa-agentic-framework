// Types for the parts of scripts/lib/intermittent-gaps.mjs that helpers/ uses.

export interface AppearanceCount {
  appearances: number;
  executions: number;
  runsWith: number;
  runs: number;
}

export const INTERMITTENT_ANNOTATION: string;
export const INTERMITTENT_LABEL: string;
export const INTERMITTENT_OVER: string;
export function termProblems(terms?: { until?: unknown; limit?: unknown }): string[];
export function isExpired(until: string, today?: string): boolean;
export function intermittentLabel(key: string, appeared: boolean): string;
export function countAppearances(
  results: readonly object[],
  of: { identity: string; key: string; current?: { run?: string; appeared: boolean } },
): AppearanceCount;
export function intermittentNote(note: {
  key: string;
  why: string;
  appeared: boolean;
  until: string;
  limit: number;
  count: AppearanceCount;
}): string;
