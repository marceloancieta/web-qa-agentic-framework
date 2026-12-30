#!/usr/bin/env node
// Harness linter: defects in how a pack's code drives the browser and the runner, the kind that
// make a case flaky, brittle or pass without checking anything. Every rule reads the TypeScript
// syntax tree and names the exact shape it reports; anything computed is left alone.
//
// In specs, pages, components and flows (`apps/<pack>/{specs,pages,components,flows}/**`):
//   fixed-wait            `waitForTimeout(...)` or `setTimeout(...)`. Wait for what the user would
//                         see instead: a web-first assertion, a URL, a response.
// In every layer that builds locators (the same folders plus `mocks/`), on a literal selector
// passed to `locator`, `$`, `$$`, `$eval`, `$$eval`, `waitForSelector` or `frameLocator`:
//   xpath-locator         a selector that starts with `/`, `(/`, `..` or `xpath=` (ADR 0007).
//   positional-selector   `:nth-child(`, `:nth-of-type(`, `:nth-match(` or `nth=` in a selector,
//                         or a `.nth(...)` call, without a comment on its line or the two above
//                         saying why the position is the identity.
// In pages, components and flows:
//   css-without-reason    a literal selector passed to `locator(...)` without a comment on its
//                         line or the two above: role, label, test id or text come first.
//   text-without-exact    `getByText('<literal>')` without an `exact` option; a regular
//                         expression is a deliberate choice and passes.
// In specs, pages, components and flows:
//   repeated-navigation   a `toPass`, an `expect.poll` or a loop that opens or reloads a page again
//                         until something holds, without a comment on its line or the two above: a
//                         page that works at the second load passes. A page object's method counts
//                         when it navigates (scripts/lib/navigation.mjs). A loop over data is not a
//                         repetition: a `for...of` that uses its item, or a counter the navigation
//                         takes as an argument.
// In specs (`apps/<pack>/specs/**/*.spec.ts`):
//   soft-before-arm       `expect.soft(...)` before `test.fail(...)` in the same test: the soft
//                         failure is recorded, then the arm turns the whole test into a pass.
//   optional-assertion    an assertion that only runs in one branch of an `if` whose other branch
//                         asserts nothing, or inside a `catch`; when the branch is not taken the
//                         case passes without checking anything. Device differences go in tags.
//   wide-allowance        `allowConsole` or `allowRequests` in the `test.use` of a file or a describe
//                         without a comment (a tracker key or a reason) beside it: on the line of
//                         the call or of the option, or the two above. `allowErrors` carries a reason
//                         in each entry.
//   allowance-hides-claim such an allowance, `allowErrors` included, over a case whose title claims
//                         that there is no console error, no failed request or no uncaught error.
//                         A reason does not excuse it: the page health guard is what proves the
//                         claim. Give the case a describe with `pageHealth: {}`.
//   uncounted-list        `toContainText` with a list while no assertion of the same test counts the
//                         same locator (`toHaveCount`, `toHaveText` with a list, or `count()`): the
//                         list may be a part of the elements, so a repeated row passes.
//   unknown-tag           a tag on a test or describe that the taxonomy (scripts/lib/tags.mjs)
//                         does not define.
//   layer-tag             a test without exactly one of @smoke, @sanity, @regression (on itself
//                         or on a describe around it).
//   destructive-isolation a @destructive test in a file that also declares tests without it; the
//                         destructive lane runs such a case alone, followed by the recovery.
//
// Usage:
//   node scripts/lint-harness.mjs [--root <dir>]   the repository, or another tree
//   node scripts/lint-harness.mjs --self-test      exact check against the fixture tree
// Exit codes: 0 clean; 1 findings or an inexact self-test; 2 the linter could not run.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from './lib/cli.mjs';
import { classifyCall, literalText, tagsOf, testsIn, ts } from './lib/corpus.mjs';
import { finding, report, selfTest } from './lib/lint.mjs';
import { navigationReader, packNavigations } from './lib/navigation.mjs';
import { DESTRUCTIVE_TAG, LAYER_TAGS, TAGS } from './lib/tags.mjs';

export const TOOL = 'lint-harness';
export const FIXTURES = join(import.meta.dirname, '__fixtures__', 'lint-harness');
export const RULES = [
  'fixed-wait',
  'xpath-locator',
  'positional-selector',
  'css-without-reason',
  'text-without-exact',
  'repeated-navigation',
  'wide-allowance',
  'allowance-hides-claim',
  'uncounted-list',
  'soft-before-arm',
  'optional-assertion',
  'unknown-tag',
  'layer-tag',
  'destructive-isolation',
];

const LAYER_FILE = /^apps\/[^/]+\/(specs|pages|components|flows|mocks)\/.+\.ts$/;
const DECLARES = /^apps\/[^/]+\/(pages|components|flows)\//;
const SELECTOR_METHODS = new Set([
  'locator',
  '$',
  '$$',
  '$eval',
  '$$eval',
  'waitForSelector',
  'frameLocator',
]);
const XPATH = /^\s*(?:\(?\/|\.\.|xpath=)/;
const POSITIONAL = /:nth-(?:child|of-type|match)\(|\bnth=/;

function visit(node, fn) {
  fn(node);
  ts.forEachChild(node, (child) => visit(child, fn));
}

const methodOf = (call) =>
  ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : null;
const calleeName = (call) => (ts.isIdentifier(call.expression) ? call.expression.text : null);

/** Whether `expect(...)`, `expect.soft(...)` or `expect.poll(...)` starts this call chain. */
function isExpectCall(call) {
  let callee = call.expression;
  while (ts.isPropertyAccessExpression(callee)) callee = callee.expression;
  return ts.isIdentifier(callee) && callee.text === 'expect';
}

function containsExpect(node) {
  let found = false;
  visit(node, (child) => {
    if (ts.isCallExpression(child) && isExpectCall(child)) found = true;
  });
  return found;
}

function containsThrow(node) {
  let found = false;
  visit(node, (child) => {
    if (ts.isThrowStatement(child)) found = true;
  });
  return found;
}

const MARKER = /^\/\/\s*expect-finding/;
const commentCache = new WeakMap();

/** The comments of a file by the line they start on; a `//` inside a string or a pattern is none. */
function commentsByLine(sourceFile) {
  const cached = commentCache.get(sourceFile);
  if (cached) return cached;
  const text = sourceFile.getFullText();
  const byLine = new Map();
  const seen = new Set();
  const add = ({ pos, end }) => {
    if (seen.has(pos)) return;
    seen.add(pos);
    const { line } = sourceFile.getLineAndCharacterOfPosition(pos);
    byLine.set(line, [...(byLine.get(line) ?? []), text.slice(pos, end)]);
  };
  const walk = (node) => {
    const children = node.getChildren(sourceFile);
    if (children.length > 0) return children.forEach(walk);
    ts.getLeadingCommentRanges(text, node.getFullStart())?.forEach(add);
    ts.getTrailingCommentRanges(text, node.getEnd())?.forEach(add);
  };
  walk(sourceFile);
  commentCache.set(sourceFile, byLine);
  return byLine;
}

/**
 * Whether a comment gives a reason for `node`: on its own line, or on one of the two lines above
 * (a comment over a getter sits above its signature). A self-test marker is not a reason.
 */
function hasReason(sourceFile, node) {
  const lines = sourceFile.getFullText().split(/\r?\n/);
  const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line;
  if ((commentsByLine(sourceFile).get(line) ?? []).some((text) => !MARKER.test(text))) return true;
  return [lines[line - 1], lines[line - 2]].some((text) => /^\s*(?:\/\/|\*|\/\*)/.test(text ?? ''));
}

function layerRules(sourceFile, layer, add) {
  const locates = layer !== 'mocks';
  visit(sourceFile, (node) => {
    if (!ts.isCallExpression(node)) return;
    const method = methodOf(node);
    const name = calleeName(node);
    if (locates && (method === 'waitForTimeout' || name === 'setTimeout')) {
      add(
        'fixed-wait',
        node,
        `${method ?? name}() waits a fixed time; wait for what the user would see`,
      );
    }
    if (method && SELECTOR_METHODS.has(method)) {
      const selector = literalText(node.arguments[0]);
      if (selector !== null && XPATH.test(selector)) {
        add(
          'xpath-locator',
          node,
          `"${selector}" is XPath; locate by role, label, test id or text`,
        );
      } else if (selector !== null && POSITIONAL.test(selector) && !hasReason(sourceFile, node)) {
        add(
          'positional-selector',
          node,
          `"${selector}" locates by position; say why, or locate by identity`,
        );
      } else if (
        selector !== null &&
        method === 'locator' &&
        ['pages', 'components', 'flows'].includes(layer) &&
        !hasReason(sourceFile, node)
      ) {
        add(
          'css-without-reason',
          node,
          `CSS "${selector}" needs a comment saying why role, label, test id and text do not work`,
        );
      }
    }
    if (method === 'nth' && !hasReason(sourceFile, node)) {
      add('positional-selector', node, 'nth() locates by position; say why, or locate by identity');
    }
    if (
      method === 'getByText' &&
      literalText(node.arguments[0]) !== null &&
      ['pages', 'components', 'flows'].includes(layer)
    ) {
      const options = node.arguments[1];
      const exact =
        options &&
        ts.isObjectLiteralExpression(options) &&
        options.properties.some((property) => property.name?.getText() === 'exact');
      if (!exact)
        add('text-without-exact', node, 'getByText with a string needs a deliberate exact option');
    }
  });
}

const isNamed = (property, name) => property.name?.getText() === name;

/** The names a loop declares for each round: the item of a `for...of`, the counter of a `for`. */
function loopNames(loop) {
  const names = [];
  if (loop.initializer && ts.isVariableDeclarationList(loop.initializer))
    visit(loop.initializer, (node) => {
      if (
        (ts.isVariableDeclaration(node) || ts.isBindingElement(node)) &&
        ts.isIdentifier(node.name)
      )
        names.push(node.name.text);
    });
  return names;
}

function uses(node, names) {
  let found = false;
  visit(node, (child) => {
    if (ts.isIdentifier(child) && names.includes(child.text)) found = true;
  });
  return found;
}

/** The navigations under `node` that run again with it; those of a test declared there run once. */
function navigationsIn(node, navigates) {
  const found = [];
  const walk = (child) => {
    if (ts.isCallExpression(child)) {
      if (classifyCall(child).kind === 'test') return;
      if (navigates(child)) found.push(child);
    }
    ts.forEachChild(child, walk);
  };
  walk(node);
  return found;
}

function navigationRules(sourceFile, navigates, add) {
  const check = (at, repeated, what, excused = () => false) => {
    if (!repeated || hasReason(sourceFile, at)) return;
    if (navigationsIn(repeated, navigates).some((call) => !excused(call)))
      add(
        'repeated-navigation',
        at,
        `${what} opens or reloads the page again; a page that fails once then passes. Wait for what it shows, or say why`,
      );
  };
  visit(sourceFile, (node) => {
    if (ts.isWhileStatement(node) || ts.isDoStatement(node))
      check(node, node.statement, 'this loop');
    if (ts.isForStatement(node)) {
      const names = loopNames(node);
      check(node, node.statement, 'this loop', (call) =>
        call.arguments.some((argument) => uses(argument, names)),
      );
    }
    if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
      if (!uses(node.statement, loopNames(node))) check(node, node.statement, 'this loop');
    }
    if (!ts.isCallExpression(node)) return;
    const method = methodOf(node);
    if (method === 'toPass') check(node, node.expression, 'this toPass');
    if (method === 'poll' && isExpectCall(node)) check(node, node.arguments[0], 'this poll');
  });
}

/** The value of an expression, through a constant of the file and `as const`. */
function valueOf(sourceFile, node) {
  let value = node;
  if (value && ts.isIdentifier(value)) {
    const name = value.text;
    value = undefined;
    visit(sourceFile, (child) => {
      if (ts.isVariableDeclaration(child) && child.name.getText() === name && !value)
        value = child.initializer;
    });
  }
  while (value && (ts.isAsExpression(value) || ts.isSatisfiesExpression(value)))
    value = value.expression;
  return value;
}

// "no", then any other things there are none of ("no broken image, failed request or ..."): "without
// a session a failed request shows a message" denies the session only.
const NONE = String.raw`\b(?:no|without|free of|zero)\s+(?:[\w-]+(?:\s+[\w-]+){0,2}\s*(?:,|\b(?:or|and|nor)\b)\s*)*(?:(?:an?|any|or|and|nor)\s+)*`;
/** What each allowance excuses, and the titles that claim there is none of it. */
const ALLOWANCES = {
  allowConsole: new RegExp(
    String.raw`${NONE}\b(?:console (?:errors?|messages?)|errors? in the console)\b`,
    'i',
  ),
  allowRequests: new RegExp(
    String.raw`${NONE}\b(?:failed (?:requests?|calls?)|requests? (?:that )?fail(?:s|ed)?)\b`,
    'i',
  ),
  allowErrors: new RegExp(String.raw`${NONE}\buncaught (?:exceptions?|errors?)\b`, 'i'),
};

/** The allowances of a `test.use({ pageHealth })` call, `{ name, at }`; null when it sets none. */
function allowancesOf(sourceFile, call) {
  if (call.expression.getText() !== 'test.use') return null;
  const options = valueOf(sourceFile, call.arguments[0]);
  if (!options || !ts.isObjectLiteralExpression(options)) return null;
  const health = options.properties.find((property) => isNamed(property, 'pageHealth'));
  if (!health) return null;
  const value = valueOf(
    sourceFile,
    ts.isShorthandPropertyAssignment(health) ? health.name : health.initializer,
  );
  if (!value || !ts.isObjectLiteralExpression(value)) return [];
  return value.properties
    .filter((property) => {
      if (!(property.name?.getText() in ALLOWANCES)) return false;
      const list = property.initializer;
      return !(list && ts.isArrayLiteralExpression(list) && list.elements.length === 0);
    })
    .map((property) => ({ name: property.name.getText(), at: property }));
}

/**
 * The allowances of whole files and describes. The nearest `test.use` around a case is the one that
 * holds for it: Playwright replaces the option, it does not add to it.
 */
function allowanceRules(sourceFile, add) {
  const walk = (scope, inherited) => {
    let current = inherited;
    const inside = [];
    const collect = (node) => {
      if (ts.isCallExpression(node)) {
        const { kind } = classifyCall(node);
        if (kind === 'describe' || kind === 'test') {
          inside.push({ kind, node });
          return;
        }
        const allowances = allowancesOf(sourceFile, node);
        if (allowances) {
          current = allowances;
          for (const { name, at } of allowances) {
            if (name === 'allowErrors') continue;
            if (!hasReason(sourceFile, node) && !hasReason(sourceFile, at))
              add(
                'wide-allowance',
                at,
                `${name} covers every case of this file or describe; write its tracker key or its reason beside it`,
              );
          }
        }
      }
      ts.forEachChild(node, collect);
    };
    ts.forEachChild(scope, collect);
    for (const { kind, node } of inside) {
      if (kind === 'describe') {
        walk(node, current);
        continue;
      }
      const title = literalText(node.arguments[0]) ?? '';
      for (const { name, at } of current) {
        if (ALLOWANCES[name].test(title))
          add(
            'allowance-hides-claim',
            at,
            `${name} covers "${title.split(' ')[0]}", whose title claims there is nothing to allow; give that case a describe with pageHealth: {}`,
          );
      }
    }
  };
  walk(sourceFile, []);
}

/** The assertion a matcher call belongs to: `{ matcher, subject, negated }`, or null. */
function assertionOf(call) {
  const matcher = methodOf(call);
  if (!matcher) return null;
  let negated = false;
  let on = call.expression.expression;
  while (ts.isPropertyAccessExpression(on)) {
    if (on.name.text === 'not') negated = true;
    on = on.expression;
  }
  if (!ts.isCallExpression(on) || !isExpectCall(on)) return null;
  const text = (node) => node?.getText().replace(/\s+/g, '') ?? '';
  return { matcher, subject: text(on.arguments[0]), negated };
}

function isList(sourceFile, node) {
  const value = valueOf(sourceFile, node);
  if (!value) return false;
  return (
    ts.isArrayLiteralExpression(value) ||
    (ts.isCallExpression(value) && ['map', 'filter'].includes(methodOf(value)))
  );
}

function listRules(sourceFile, body, add) {
  const lists = [];
  const counted = new Set();
  visit(body, (node) => {
    if (!ts.isCallExpression(node)) return;
    const assertion = assertionOf(node);
    if (!assertion || assertion.negated) return;
    const { matcher, subject } = assertion;
    const list = isList(sourceFile, node.arguments[0]);
    if (matcher === 'toContainText' && list) lists.push({ node, subject });
    if (matcher === 'toHaveCount' || (matcher === 'toHaveText' && list)) counted.add(subject);
    const count = /^(?:\(\)=>)?(?:await)?(.+)\.count\(\)$/.exec(subject)?.[1];
    if (count && ['toBe', 'toEqual', 'toStrictEqual'].includes(matcher)) counted.add(count);
  });
  for (const { node, subject } of lists) {
    if (!counted.has(subject))
      add(
        'uncounted-list',
        node,
        'toContainText with a list passes when a row is repeated; check the number with toHaveCount, or use toHaveText',
      );
  }
}

function specRules(sourceFile, add) {
  allowanceRules(sourceFile, add);
  const known = new Set(TAGS);
  visit(sourceFile, (node) => {
    if (!ts.isCallExpression(node)) return;
    const { kind } = classifyCall(node);
    if (kind !== 'test' && kind !== 'describe') return;
    for (const tag of tagsOf(node)) {
      if (!known.has(tag))
        add('unknown-tag', node, `${tag} is not in the tag taxonomy (scripts/lib/tags.mjs)`);
    }
  });

  const tests = testsIn(sourceFile);
  for (const { call, tags } of tests) {
    const layers = [...new Set(tags.filter((tag) => LAYER_TAGS.includes(tag)))];
    if (layers.length !== 1) {
      add(
        'layer-tag',
        call,
        `has ${layers.length ? layers.join(', ') : 'no layer tag'}; a case needs exactly one of ${LAYER_TAGS.join(', ')}`,
      );
    }
    const body = call.arguments.find((argument) => ts.isFunctionLike(argument));
    if (body) bodyRules(body, add);
    if (body) listRules(sourceFile, body, add);
  }
  const destructive = tests.filter(({ tags }) => tags.includes(DESTRUCTIVE_TAG));
  if (destructive.length > 0 && destructive.length < tests.length) {
    for (const { call } of destructive) {
      add(
        'destructive-isolation',
        call,
        'a @destructive case shares its file with other cases; move it to a file of its own',
      );
    }
  }
}

function bodyRules(body, add) {
  const softs = [];
  let armedAt = null;
  visit(body, (node) => {
    if (ts.isCallExpression(node)) {
      if (isExpectCall(node) && methodOf(node) === 'soft' && armedAt === null) softs.push(node);
      const { kind, modifier } = classifyCall(node);
      if (kind === 'other' && modifier === 'fail' && armedAt === null) armedAt = node;
    }
    if (ts.isIfStatement(node)) {
      const thenAsserts = containsExpect(node.thenStatement);
      const elseAsserts = node.elseStatement ? containsExpect(node.elseStatement) : false;
      if (thenAsserts !== elseAsserts) {
        add(
          'optional-assertion',
          node,
          'only one branch of this if asserts; when the other runs, nothing is checked',
        );
      }
    }
    if (
      ts.isCatchClause(node) &&
      containsExpect(node.block) &&
      !containsThrow(node.parent.tryBlock)
    ) {
      add(
        'optional-assertion',
        node,
        'an assertion in a catch runs only if the call throws; use expect(...).rejects',
      );
    }
  });
  if (armedAt) {
    for (const soft of softs) {
      add('soft-before-arm', soft, 'a soft assertion before test.fail() is swallowed by the arm');
    }
  }
}

const parse = (text, file) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

/**
 * Findings for one file, by its path relative to the tree root; at most one per line and rule.
 * `navigations` are the ones the pack's page objects and flows declare (`packNavigations`).
 */
export function lintFile(text, file, navigations = new Set()) {
  const match = LAYER_FILE.exec(file);
  if (!match) return [];
  const layer = match[1];
  const sourceFile = parse(text, file);
  const seen = new Map();
  const add = (rule, node, message) => {
    const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
    const key = `${line}:${rule}`;
    if (!seen.has(key)) seen.set(key, finding(rule, file, line, message));
  };
  layerRules(sourceFile, layer, add);
  if (layer !== 'mocks')
    navigationRules(sourceFile, navigationReader(sourceFile, navigations), add);
  if (layer === 'specs' && file.endsWith('.spec.ts')) specRules(sourceFile, add);
  return [...seen.values()];
}

function codeFiles(root, dir) {
  const here = join(root, dir);
  if (!existsSync(here)) return [];
  return readdirSync(here, { withFileTypes: true }).flatMap((entry) => {
    if (['node_modules', '__fixtures__'].includes(entry.name)) return [];
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return codeFiles(root, path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

/** Every pack file under `root/apps`. */
export function lintHarness(root = REPO_ROOT) {
  const packs = Map.groupBy(codeFiles(root, 'apps'), (file) => file.split('/')[1]);
  return [...packs.values()].flatMap((paths) => {
    const files = paths.map((file) => ({ file, text: readFileSync(join(root, file), 'utf8') }));
    const navigations = packNavigations(
      files.filter(({ file }) => DECLARES.test(file)).map(({ file, text }) => parse(text, file)),
    );
    return files.flatMap(({ file, text }) => lintFile(text, file, navigations));
  });
}

function main() {
  const { values } = parseArgs({
    options: { 'self-test': { type: 'boolean', default: false }, root: { type: 'string' } },
  });
  if (values['self-test']) {
    process.exitCode = selfTest(TOOL, FIXTURES, lintHarness(FIXTURES));
    return;
  }
  process.exitCode = report(TOOL, lintHarness(resolve(values.root ?? REPO_ROOT)));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main();
  } catch (error) {
    console.error(`${TOOL}: ${error.message}`);
    process.exitCode = 2;
  }
}
