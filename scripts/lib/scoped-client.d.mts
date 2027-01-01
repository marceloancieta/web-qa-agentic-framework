// Types for scripts/lib/scoped-client.mjs.

export interface ScopedAnswer {
  status: number;
  url: string;
  headers: Headers;
  text: string;
}

export interface ScopedRequest {
  headers?: Record<string, string>;
  body?: string;
  /** False returns the redirect itself. */
  redirect?: boolean;
  timeoutMs?: number;
}

export type ScopedSend = (
  method: string,
  address: string,
  options?: ScopedRequest,
) => Promise<ScopedAnswer>;

export interface OpenScope {
  environment: string;
  pack: string;
  check: string;
  baseUrl: string;
  /** The requests that left, per host. */
  sent: Record<string, number>;
  send: ScopedSend;
}

export class ScopeRefusal extends Error {}
export const MAX_REDIRECTS: number;
export function openScope(options: {
  root: string;
  pack: string;
  check: string;
  env?: Record<string, string | undefined>;
  today?: string;
  fetchImpl?: typeof fetch;
}): OpenScope;
