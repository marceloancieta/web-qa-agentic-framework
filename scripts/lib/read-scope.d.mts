export interface ReadScope {
  origin: string;
  writes?: 'none' | 'allowed';
  sessionWrites?: readonly string[];
  readOrigins?: readonly string[];
}
export type ReadDecision =
  | { allow: true }
  | { allow: false; reason: 'origin'; origin: string }
  | { allow: false; reason: 'write'; write: string };
export function normalizePath(path: string): string;
export function requestDecision(
  request: { method: string; url: string },
  scope: ReadScope,
): ReadDecision;
export function requestName(request: { method: string; url: string }, origin: string): string;
export function socketOrigin(url: string): string;
export function readOriginProblems(origins: unknown): string[];
export function blockedOriginsNote(origins: readonly string[], pack: string): string | null;
