// Types for scripts/lib/production.mjs.

import type { WriteMode } from './write-policy.mjs';

export interface ProductionException {
  reason: string;
  allowed_by: string;
  /** The last day it holds, YYYY-MM-DD. */
  expires: string;
}

interface Asked {
  production: boolean;
  writes: WriteMode;
  exception?: ProductionException | null;
}

export const PRODUCTION_ANNOTATION: string;
export function isProduction(name: string, entry?: { production?: boolean }): boolean;
export function productionWriteProblem(asked: Asked, today?: string): string | null;
export function productionWriteNote(
  asked: Asked & { environment: string; pack: string },
): string | null;
