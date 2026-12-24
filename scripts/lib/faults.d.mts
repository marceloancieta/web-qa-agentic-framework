// Types for the parts of scripts/lib/faults.mjs that helpers/ and fixtures/ use.

export function standInValue(standIn: Record<string, string>): string;
export function standInFor(role: string, value: string | undefined): string;
