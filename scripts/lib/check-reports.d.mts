// Types for scripts/lib/check-reports.mjs.

export type CheckName = 'page-health' | 'accessibility' | 'security-headers' | 'web-vitals';
export const CHECKS: readonly CheckName[];
export function checkOf(message: string): CheckName | null;
export function reported(name: CheckName, message: string): string[];
