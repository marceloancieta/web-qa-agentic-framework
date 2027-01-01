// Types for scripts/lib/untrusted-headers.mjs.

export interface UntrustedHeader {
  /** A group of the core's list, or `pack` for one the pack adds. */
  group: string;
  name: string;
  /** `{path}` stands for the path asked for. */
  value: string;
  source: string;
  /** It names the path to serve, so it is sent with the address of the front page. */
  rewrites: boolean;
}

export interface UntrustedHeaderSettings {
  off?: string[];
  add?: Pick<UntrustedHeader, 'name' | 'value' | 'source'>[];
}

export const UNTRUSTED_HEADERS: Record<string, string[][]>;
export function untrustedHeaderProblems(settings: unknown): string[];
export function untrustedHeaders(settings?: UntrustedHeaderSettings): UntrustedHeader[];
