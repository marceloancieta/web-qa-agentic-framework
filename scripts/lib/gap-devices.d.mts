// Types for the parts of scripts/lib/gap-devices.mjs that helpers/ uses.

export interface GapProject {
  name: string;
  browser: string;
  formFactor: string;
}

export const GAP_ELSEWHERE: string;
export function existsOn(on: readonly string[] | null, project: GapProject): boolean;
export function deviceListProblems(on: unknown, catalog: GapProject[]): string[];
export function describeDevices(on: readonly string[] | null): string;
