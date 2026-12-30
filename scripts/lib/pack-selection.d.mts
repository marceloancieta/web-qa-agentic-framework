// Types for the part of scripts/lib/pack-selection.mjs that playwright.config.ts uses.

export const LANE_PACKS_ENV: string;
export function runPacks(packs: string[], env?: Record<string, string | undefined>): string[];
