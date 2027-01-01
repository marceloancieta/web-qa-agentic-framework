// Types for scripts/lib/access-table.mjs.

export interface KnownAccess {
  key: string;
  /** Who gets in and should not: roles of the table, `anonymous` or `others`. */
  roles: string[];
  expires: string;
}

interface AccessRow {
  access: 'public' | string[];
  known?: KnownAccess;
  why?: string;
}

export interface CallRow extends AccessRow {
  call: string;
  others?: Outcome;
  example?: string;
  allowed_with?: number[];
  refused_with?: number[];
  body?: unknown;
}

export interface RouteRow extends AccessRow {
  route: string;
  lands?: string;
}

export interface AccessTable {
  roles: string[];
  calls?: CallRow[];
  routes?: RouteRow[];
}

export interface AccessMap {
  routes?: { route: string; api_calls?: string[] }[];
}

export type Outcome = 'allowed' | 'refused';
export type Verdict = 'ok' | 'open' | 'known' | 'expired' | 'fixed' | 'closed' | 'unclear';

export const ACCESS_FILE: string;
export const ANONYMOUS: string;
export function tableProblems(table: unknown, actors: readonly string[]): string[];
export function expected(row: CallRow | RouteRow, role: string): Outcome;
export function rowOf(table: AccessTable, list: 'calls', name: string): CallRow | undefined;
export function rowOf(table: AccessTable, list: 'routes', name: string): RouteRow | undefined;
export function mapped(maps: readonly AccessMap[]): { routes: string[]; calls: string[] };
export function coverage(
  table: AccessTable,
  maps: readonly AccessMap[],
): { missing: string[]; gone: string[] };
export function addressOf(
  table: AccessTable,
  row: CallRow,
  maps: readonly AccessMap[],
): string | null;
export function outcomeOf(
  answer: { status: number; location?: string | null },
  options?: {
    loginPath?: string;
    hides?: boolean;
    row?: Pick<CallRow, 'allowed_with' | 'refused_with'>;
  },
): Outcome | 'unclear';
export function judge(
  row: CallRow | RouteRow,
  role: string,
  outcome: Outcome | 'unclear',
  today?: string,
): { verdict: Verdict; key?: string };
