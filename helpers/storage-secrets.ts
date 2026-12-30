// The values a saved session carries that no evidence may hold: those its cookies, local storage,
// session storage and API headers keep under a secret or an identity key (helpers/redact.ts), also
// inside a value that is JSON. The core reads them from every session it opens, so a session saved
// earlier hides its values without the pack naming them.
//
// Where each value is hidden depends on how much it says on its own:
//
//   everywhere      a value no other text would hold by chance: a token, an email, an account number.
//   beside its key  a value that is also an ordinary text ("true", "7", "customer", "Bearer", an
//                   address without a query). Hidden everywhere, it would blank words the evidence
//                   needs, so it is hidden only next to the key it was stored under
//                   (`"consent":"true"`, `consent=true`) and stays readable anywhere else.

import type { SignedIn } from './actors';
import { classifier, jsonIn, type RedactionPolicy, type Treatment } from './redact';
import { MINIMUM_LENGTH, rememberKeyedValue, rememberSecret } from './run-secrets';

export interface StoredValue {
  key: string;
  value: string;
  /** Hidden wherever it appears; otherwise only beside its key. */
  everywhere: boolean;
}

/** One word as people write it: letters of one case, or a capital first. */
const WORD = /^(?:\p{Lu}?\p{Ll}{0,14}|\p{Lu}{1,15})$/u;
const ADDRESS = /^https?:\/\/[^?#@\s]*$/i;

const words = (value: string): string[] => value.split(/[-_.\s]+/);

/** Whether a value stands on its own as the one it is, and may be hidden wherever it appears. */
export function isDistinctive(value: string, treatment: Treatment, isText = true): boolean {
  if (value.length < MINIMUM_LENGTH || ADDRESS.test(value)) return false;
  // `maria.perez` identifies a person under an identity key; `not-started` or `openid profile`
  // under a secret one is a state or a scope. A single word is ordinary under both.
  const parts = words(value);
  if (parts.every((part) => WORD.test(part))) return treatment === 'identity' && parts.length > 1;
  // A number beside a token is a lifetime or a count; under an identity key it is an id.
  return isText || treatment === 'identity';
}

/** `Bearer <token>`: the token is the secret, with or without its scheme. */
const SCHEME = /^(?:Bearer|Basic|Token|JWT)\s+(\S+)$/i;

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

const NAMES = ['name', 'key', 'k'] as const;
const VALUES = ['value', 'v'] as const;

/** The `[name, value]` of a storage entry: a cookie or local storage pair, an IndexedDB record. */
function entryOf(node: object): [string, unknown] | null {
  const record = node as Record<string, unknown>;
  const name = NAMES.map((key) => record[key]).find((value) => typeof value === 'string');
  const value = VALUES.find((key) => key in record);
  return typeof name === 'string' && value ? [name, record[value]] : null;
}

/** Every value the session keeps under a secret or an identity key of the policy. */
export function storedValues(
  signedIn: Pick<SignedIn, 'storageState' | 'sessionStorage' | 'apiHeaders'>,
  policy: Pick<RedactionPolicy, 'secretKeys' | 'identityFields'> = {},
): StoredValue[] {
  const classify = classifier(policy);
  const found = new Map<string, StoredValue>();

  const add = (key: string, value: string, everywhere: boolean) => {
    if (value === '') return;
    const id = JSON.stringify([everywhere ? '' : key, value]);
    if (!found.has(id)) found.set(id, { key, value, everywhere });
  };

  const visit = (key: string, value: unknown, inherited: Treatment): void => {
    const own = classify(key);
    const treatment = own === 'keep' ? inherited : own;
    if (value === null || value === undefined) return;
    if (typeof value === 'object') return walk(key, value, treatment);
    const text = String(value);
    const inner = typeof value === 'string' ? (jsonIn(value) ?? jsonIn(decoded(value))) : undefined;
    if (inner) {
      if (treatment !== 'keep') add(key, text, text.length >= MINIMUM_LENGTH);
      return walk(key, inner, treatment);
    }
    if (treatment === 'keep') return;
    add(key, text, isDistinctive(text, treatment, typeof value === 'string'));
    const token = SCHEME.exec(text)?.[1];
    if (token) add(key, token, isDistinctive(token, treatment));
  };

  const walk = (key: string, node: object, treatment: Treatment): void => {
    if (Array.isArray(node)) {
      for (const item of node) visit(key, item, treatment);
      return;
    }
    const entry = entryOf(node);
    if (entry) visit(entry[0], entry[1], treatment);
    for (const [name, child] of Object.entries(node)) visit(name, child, treatment);
  };

  // The state's own members (`cookies`, a cookie's domain) are not keys of the application.
  const { cookies, origins } = signedIn.storageState;
  for (const { name, value } of cookies) visit(name, value, 'keep');
  for (const origin of origins) {
    for (const { name, value } of origin.localStorage) visit(name, value, 'keep');
    // IndexedDB, which Playwright saves when asked to and its types leave out.
    walk('', (origin as { indexedDB?: object[] }).indexedDB ?? [], 'keep');
  }
  const tabs = (signedIn.sessionStorage ?? []).map(({ items }) => items);
  for (const entries of [...tabs, signedIn.apiHeaders ?? {}])
    for (const [name, value] of Object.entries(entries)) visit(name, value, 'keep');
  return [...found.values()];
}

/** The values an answer of the application holds under a secret or an identity key, as above. */
export function answeredValues(
  body: unknown,
  policy: Pick<RedactionPolicy, 'secretKeys' | 'identityFields'> = {},
): StoredValue[] {
  const items = { '': body } as Record<string, string>;
  return storedValues(
    { storageState: { cookies: [], origins: [] }, sessionStorage: [{ origin: '', items }] },
    policy,
  );
}

/** Hide a session's values: from what is attached from now on, and from the run's artifacts. */
export function rememberSession(
  signedIn: SignedIn,
  policy: RedactionPolicy & { knownSecrets: string[] },
  dir?: string,
): void {
  for (const { key, value, everywhere } of storedValues(signedIn, policy)) {
    if (everywhere) {
      policy.knownSecrets.push(value);
      rememberSecret(value, { dir });
    } else rememberKeyedValue({ key, value }, dir);
  }
}
