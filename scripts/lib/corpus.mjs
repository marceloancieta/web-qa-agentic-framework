// Reading specs through the TypeScript syntax tree instead of regular expressions, so a call inside
// a comment or a string is never mistaken for code. Linters and status reports share these helpers.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { INTERMITTENT_CALL } from './intermittent-gaps.mjs';

export { ts };

const CASE_ID = /^(TC-[A-Z][A-Z0-9]*-\d{2,3})\b/;

/**
 * The tests a spec declares, in source order: `{ call, title, id, tags }`, where `tags` include
 * those of the describes around the test and `id` is the case id the title starts with, or null.
 */
export function testsIn(sourceFile) {
  const tests = [];
  const walk = (node, inherited) => {
    if (ts.isCallExpression(node)) {
      const { kind } = classifyCall(node);
      if (kind === 'describe') {
        const tags = [...inherited, ...tagsOf(node)];
        node.arguments.forEach((argument) => walk(argument, tags));
        return;
      }
      if (kind === 'test') {
        const title = literalText(node.arguments[0]) ?? '';
        tests.push({
          call: node,
          title,
          id: CASE_ID.exec(title)?.[1] ?? null,
          tags: [...new Set([...inherited, ...tagsOf(node)])],
        });
        return;
      }
    }
    ts.forEachChild(node, (child) => walk(child, inherited));
  };
  walk(sourceFile, []);
  return tests;
}

const GAP_CALLS = ['knownGap', INTERMITTENT_CALL];

/** The `on` list of a gap's call: null without one, undefined when it is not literal. */
function devicesOf(options, others = []) {
  if (!options) return null;
  if (!ts.isObjectLiteralExpression(options)) return undefined;
  const list = options.properties.find((property) => property.name?.getText() === 'on');
  const isKnown = (property) => others.includes(property.name?.getText());
  if (!list) return options.properties.every(isKnown) ? null : undefined;
  if (!ts.isPropertyAssignment(list) || !ts.isArrayLiteralExpression(list.initializer))
    return undefined;
  const names = list.initializer.elements.map(literalText);
  return names.includes(null) ? undefined : names;
}

/**
 * The literal terms of an `intermittentGap` call, `{ until, limit }`: a term that is missing or comes
 * from an expression is undefined.
 */
function termsOf(options) {
  const valueOf = (name) =>
    options && ts.isObjectLiteralExpression(options)
      ? options.properties.find((property) => property.name?.getText() === name)?.initializer
      : undefined;
  const limit = valueOf('limit');
  return {
    until: literalText(valueOf('until')) ?? undefined,
    limit: limit && ts.isNumericLiteral(limit) ? Number(limit.text) : undefined,
  };
}

/**
 * The `knownGap(...)` and `intermittentGap(...)` calls under a node, `{ call, name, at, key, on }`, and
 * the `terms` of the second: `at` is the node of the key (the
 * call itself without one), `key` is null when an expression gives it, and `on` the devices the gap
 * is limited to (scripts/lib/gap-devices.mjs), null without a list and undefined when the list is
 * not literal.
 */
export function knownGapCalls(node) {
  const calls = [];
  const walk = (child) => {
    if (
      ts.isCallExpression(child) &&
      ts.isIdentifier(child.expression) &&
      GAP_CALLS.includes(child.expression.text)
    ) {
      const name = child.expression.text;
      const isIntermittent = name === INTERMITTENT_CALL;
      const key = child.arguments[0];
      const options = child.arguments[isIntermittent ? 3 : 2];
      calls.push({
        call: child,
        name,
        at: key ?? child,
        key: literalText(key),
        on: devicesOf(options, isIntermittent ? ['until', 'limit'] : []),
        ...(isIntermittent ? { terms: termsOf(options) } : {}),
      });
    }
    ts.forEachChild(child, walk);
  };
  walk(node);
  return calls;
}

/** The spec files under `dir`, as paths that start with `rel`. */
export function specFilesUnder(dir, rel) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return specFilesUnder(path, `${rel}/${entry.name}`);
    return entry.name.endsWith('.spec.ts') ? [`${rel}/${entry.name}`] : [];
  });
}

/**
 * Every test of every pack's specs (or one pack's): `{ pack, file, line, title, id, tags, gaps }`,
 * where `gaps` are its `knownGap` and `intermittentGap` calls, `{ line, name, key, on, terms }`
 * (`knownGapCalls`).
 */
export function specCases(root, pack = null) {
  const apps = join(root, 'apps');
  if (!existsSync(apps)) return [];
  const packs = pack
    ? [pack]
    : readdirSync(apps, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name);
  return packs.sort().flatMap((name) =>
    specFilesUnder(join(apps, name, 'specs'), `apps/${name}/specs`).flatMap((file) => {
      const text = readFileSync(join(root, file), 'utf8');
      const sourceFile = ts.createSourceFile(
        file,
        text,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS,
      );
      const lineOf = (node) =>
        sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
      return testsIn(sourceFile).map(({ call, title, id, tags }) => ({
        pack: name,
        file,
        line: lineOf(call),
        title,
        id,
        tags,
        gaps: knownGapCalls(call).map(({ at, name: helper, key, on, terms }) => ({
          line: lineOf(at),
          name: helper,
          key,
          on,
          ...(terms ? { terms } : {}),
        })),
      }));
    }),
  );
}

const TEST_MODIFIERS = new Set(['only', 'skip', 'fixme', 'fail', 'slow']);
const DESCRIBE_MODIFIERS = new Set(['only', 'skip', 'fixme', 'serial', 'parallel']);
const HOOKS = new Set(['beforeAll', 'beforeEach', 'afterAll', 'afterEach']);

/** The text of a string literal, or null when the expression is computed. */
export function literalText(node) {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return null;
}

const TITLE_TAG = /(?:^|\s)(@[a-z][\w-]*)/g;

/** The tags a test or describe call declares, in its title or in its `{ tag }` details. */
export function tagsOf(call) {
  const title = literalText(call.arguments[0]) ?? '';
  const tags = new Set([...title.matchAll(TITLE_TAG)].map((match) => match[1]));
  for (const argument of call.arguments) {
    if (!ts.isObjectLiteralExpression(argument)) continue;
    for (const property of argument.properties) {
      if (!ts.isPropertyAssignment(property) || property.name.getText() !== 'tag') continue;
      const value = property.initializer;
      for (const element of ts.isArrayLiteralExpression(value) ? value.elements : [value]) {
        const text = literalText(element);
        if (text) tags.add(text);
      }
    }
  }
  return [...tags];
}

/**
 * What a call is to Playwright's `test`: `{ kind, modifier }` with kind `test`, `describe`, `hook`
 * or `other`. `test('t', fn)`, `test.skip('t', fn)`, `test.describe.serial('d', fn)` and
 * `test.beforeEach(fn)` are recognised; `test.skip(condition, reason)` inside a body is not a test.
 */
export function classifyCall(call) {
  const chain = [];
  let callee = call.expression;
  while (ts.isPropertyAccessExpression(callee)) {
    chain.unshift(callee.name.text);
    callee = callee.expression;
  }
  const other = { kind: 'other', modifier: null };
  if (!ts.isIdentifier(callee) || callee.text !== 'test') return other;
  const [first, second = null] = chain;
  if (first === undefined) return { kind: 'test', modifier: null };
  if (first === 'describe') {
    return second === null || DESCRIBE_MODIFIERS.has(second)
      ? { kind: 'describe', modifier: second }
      : other;
  }
  if (HOOKS.has(first)) return { kind: 'hook', modifier: first };
  if (chain.length === 1 && TEST_MODIFIERS.has(first)) {
    const declaresTest =
      literalText(call.arguments[0]) !== null && call.arguments.some((a) => ts.isFunctionLike(a));
    return { kind: declaresTest ? 'test' : 'other', modifier: first };
  }
  return other;
}
