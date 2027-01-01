#!/usr/bin/env node
// Layer linter: the boundaries of ADR 0005, read through the TypeScript syntax tree. Each rule names
// the exact shape it reports and stays quiet on anything computed, so it never guesses.
//
//   core-imports-pack
//     A core file (`helpers/`, `fixtures/` or `scripts/`, outside `__fixtures__/`) whose literal
//     relative import resolves into `apps/`: `import`, `export ... from`, `import()` or
//     `require()`. The core serves every pack and knows none of them; it reads pack files by path.
//   spec-builds-locator
//     A spec (`apps/<pack>/specs/**/*.spec.ts`) that calls a method building a locator or querying
//     the DOM: `locator`, the `getBy*` family, `frameLocator`, `$`, `$$`, `$eval`, `$$eval`,
//     `waitForSelector`. Locators belong to page objects and components, which the spec asserts on.
//   spec-routes-network
//     A spec that calls `route`, `routeFromHAR`, `routeWebSocket` or `unroute`. Network handlers
//     belong to the pack's `mocks/`, which the spec calls by name.
//   spec-sends-request
//     A spec that sends HTTP itself: the `request` fixture destructured in a test or hook, `request`
//     imported from `@playwright/test`, an HTTP package, a call to `fetch` in a file that declares
//     no `fetch` of its own, or `request.newContext()` (also as `<x>.request.newContext()`). State
//     is prepared and checked through the pack's `api/` clients.
//   page-object-asserts
//     A page object, component or flow (`apps/<pack>/{pages,components,flows}/**`) that imports
//     `expect` from `@playwright/test` or calls `expect(...)`. They locate and act; assertions stay
//     in specs, where they retry.
//   fixture-asserts
//     A fixture file (a pack's `apps/<pack>/fixtures.ts`, or the core `fixtures/` outside its
//     tests: `__tests__/`, `*.spec.ts`, `*.setup.ts`) that calls `expect(...)` outside a function
//     named `expect<Name>`. Fixtures prepare and clean up; a fixture that offers specs an assertion
//     (`visual.expectToMatch`) keeps the call in a function so named, which the spec calls on
//     purpose. Importing and re-exporting `expect` for the specs is not a call.
//   builder-drives-page
//     A builder (`apps/<pack>/builders/**`) that imports `Page`, `Locator`, `FrameLocator` or
//     `BrowserContext` from `@playwright/test`, or calls a locator method of spec-builds-locator or a
//     page action: `goto`, `click`, `dblclick`, `tap`, `press`, `pressSequentially`, `check`,
//     `uncheck`, `selectOption`, `setInputFiles`, `hover`, `dragTo`. Builders produce data; `fill`,
//     `type` and `focus` alone are not reported, since `Array.prototype.fill` is data too.
//   mock-asserts
//     A mock (`apps/<pack>/mocks/**`, outside `__tests__/`) that imports `expect` from
//     `@playwright/test` or calls `expect(...)`. Mocks answer requests; what the page did with the
//     answer is the spec's to assert. The unit tests of the mocks assert like any test.
//   unguarded-context
//     Any code of a pack (`apps/**`, outside `__tests__/`) that opens a browser context or an API
//     client by itself: `<x>.newContext()`, `<browser>.newPage()`, `launch()` or
//     `launchPersistentContext()`. The write guard covers only what the core opens (ADR 0019), so a
//     write from one of these would leave in any environment. Contexts come from the fixtures and
//     `actor`; another API client comes from `openApi`, which a provider's methods receive, or from
//     `newApiContext`. `context.newPage()` stays in its guarded context and is not reported.
//   unscoped-request
//     An active security check that sends by other means than the scoped client (ADR 0022): a file
//     that imports `scoped-client`, or any file of `scripts/security/` (outside `__tests__/`), with
//     an HTTP package, a call to `fetch` it does not declare, or `<x>.newContext()`. Such a request
//     would leave the hosts and the rate of the scope unseen.
//
// Usage:
//   node scripts/lint-layers.mjs [--root <dir>]   the repository, or another tree
//   node scripts/lint-layers.mjs --self-test      exact check against the fixture tree
// Exit codes: 0 clean; 1 findings or an inexact self-test; 2 the linter could not run.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from './lib/cli.mjs';
import { classifyCall, literalText, ts } from './lib/corpus.mjs';
import { finding, report, selfTest } from './lib/lint.mjs';

export const TOOL = 'lint-layers';
export const FIXTURES = join(import.meta.dirname, '__fixtures__', 'lint-layers');
export const RULES = [
  'core-imports-pack',
  'spec-builds-locator',
  'spec-routes-network',
  'spec-sends-request',
  'page-object-asserts',
  'fixture-asserts',
  'builder-drives-page',
  'mock-asserts',
  'unguarded-context',
  'unscoped-request',
];

const CORE_DIRS = ['helpers', 'fixtures', 'scripts'];
const CODE_FILE = /\.(?:ts|mts|cts|js|mjs|cjs)$/;
const SPEC_FILE = /^apps\/[^/]+\/specs\/.+\.spec\.ts$/;
const PAGE_LAYER_FILE = /^apps\/[^/]+\/(?:pages|components|flows)\/.+\.ts$/;
const FIXTURE_FILE = /^(?:apps\/[^/]+\/fixtures\.ts|fixtures\/.+\.[cm]?[jt]s)$/;
const TESTS_DIR = /(?:^|\/)__tests__\//;
const TEST_FILE = /\.(?:spec|setup)\.[cm]?[jt]s$/;
const BUILDER_FILE = /^apps\/[^/]+\/builders\/.+\.ts$/;
const PACK_FILE = /^apps\/[^/]+\/.+/;
const MOCK_FILE = /^apps\/[^/]+\/mocks\/.+\.ts$/;
const ASSERTION_FUNCTION = /^expect[A-Z]/;
const PAGE_TYPES = new Set(['Page', 'Locator', 'FrameLocator', 'BrowserContext']);
const PAGE_ACTIONS = new Set([
  'goto',
  'click',
  'dblclick',
  'tap',
  'press',
  'pressSequentially',
  'check',
  'uncheck',
  'selectOption',
  'setInputFiles',
  'hover',
  'dragTo',
]);
const LOCATOR_METHODS = new Set([
  'locator',
  'getByRole',
  'getByLabel',
  'getByText',
  'getByTestId',
  'getByPlaceholder',
  'getByAltText',
  'getByTitle',
  'frameLocator',
  '$',
  '$$',
  '$eval',
  '$$eval',
  'waitForSelector',
]);
const ROUTING_METHODS = new Set(['route', 'routeFromHAR', 'routeWebSocket', 'unroute']);
const HTTP_PACKAGES = new Set([
  'axios',
  'got',
  'node-fetch',
  'undici',
  'superagent',
  'ky',
  'http',
  'https',
  'node:http',
  'node:https',
]);

/** Code files under `root/dir`, as forward-slash paths relative to `root`. */
function codeFiles(root, dir) {
  const here = join(root, dir);
  if (!existsSync(here)) return [];
  return readdirSync(here, { withFileTypes: true }).flatMap((entry) => {
    if (['node_modules', '__fixtures__', '.git'].includes(entry.name)) return [];
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return codeFiles(root, path);
    return CODE_FILE.test(entry.name) ? [path] : [];
  });
}

function visit(node, fn) {
  fn(node);
  ts.forEachChild(node, (child) => visit(child, fn));
}

/** Every literal module specifier in a file, with the node that holds it. */
function moduleSpecifiers(sourceFile) {
  const found = [];
  visit(sourceFile, (node) => {
    const declaration = ts.isImportDeclaration(node) || ts.isExportDeclaration(node);
    if (declaration && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      found.push({ node, specifier: node.moduleSpecifier.text });
      return;
    }
    if (!ts.isCallExpression(node)) return;
    const dynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
    const required = ts.isIdentifier(node.expression) && node.expression.text === 'require';
    const specifier = literalText(node.arguments[0]);
    if ((dynamicImport || required) && specifier !== null) found.push({ node, specifier });
  });
  return found;
}

/** Names bound from `@playwright/test` imports, by imported name. */
function playwrightImports(sourceFile) {
  const imports = [];
  visit(sourceFile, (node) => {
    if (!ts.isImportSpecifier(node)) return;
    const declaration = node.parent.parent.parent;
    if (literalText(declaration.moduleSpecifier) !== '@playwright/test') return;
    imports.push({ node, imported: (node.propertyName ?? node.name).text });
  });
  return imports;
}

/** Names the file declares itself: functions, variables, parameters and import bindings. */
function declaredNames(sourceFile) {
  const names = new Set();
  visit(sourceFile, (node) => {
    const declares =
      ts.isFunctionDeclaration(node) ||
      ts.isVariableDeclaration(node) ||
      ts.isParameter(node) ||
      ts.isImportSpecifier(node) ||
      ts.isImportClause(node) ||
      ts.isNamespaceImport(node);
    if (declares && node.name && ts.isIdentifier(node.name)) names.add(node.name.text);
  });
  return names;
}

/** The name of the method a call invokes (`a.b.locator(...)` is `locator`), or null. */
function calledMethod(call) {
  const callee = call.expression;
  return ts.isPropertyAccessExpression(callee) ? callee.name.text : null;
}

function coreImportsPack(sourceFile, file, add) {
  for (const { node, specifier } of moduleSpecifiers(sourceFile)) {
    if (!specifier.startsWith('.')) continue;
    const target = posix.normalize(posix.join(posix.dirname(file), specifier));
    if (target === 'apps' || target.startsWith('apps/')) {
      add(
        'core-imports-pack',
        node,
        `imports "${specifier}" from an app pack; the core reads pack files by path, never by import`,
      );
    }
  }
}

function specRules(sourceFile, add) {
  const viaClients = "prepare and check state through the pack's api/ clients";
  for (const { node, specifier } of moduleSpecifiers(sourceFile)) {
    if (HTTP_PACKAGES.has(specifier)) {
      add('spec-sends-request', node, `imports "${specifier}"; ${viaClients}`);
    }
  }
  for (const { node, imported } of playwrightImports(sourceFile)) {
    if (imported === 'request') {
      add('spec-sends-request', node, `imports the Playwright request API; ${viaClients}`);
    }
  }
  const declared = declaredNames(sourceFile);
  visit(sourceFile, (node) => {
    if (!ts.isCallExpression(node)) return;
    const method = calledMethod(node);
    if (method && LOCATOR_METHODS.has(method)) {
      add(
        'spec-builds-locator',
        node,
        `calls ${method}(); locators belong to page objects and components`,
      );
    }
    if (method && ROUTING_METHODS.has(method)) {
      add('spec-routes-network', node, `calls ${method}(); call a handler of the pack's mocks/`);
    }
    if (method === 'newContext') {
      // `request.newContext()` or `<x>.request.newContext()`; `browser.newContext()` is a page.
      const owner = node.expression.expression;
      const ownerName = ts.isPropertyAccessExpression(owner) ? owner.name : owner;
      if (ts.isIdentifier(ownerName) && ownerName.text === 'request') {
        add('spec-sends-request', node, `opens a request context; ${viaClients}`);
      }
    }
    const callee = node.expression;
    if (ts.isIdentifier(callee) && callee.text === 'fetch' && !declared.has('fetch')) {
      add('spec-sends-request', node, `calls fetch(); ${viaClients}`);
    }
    const { kind } = classifyCall(node);
    if (kind !== 'test' && kind !== 'hook') return;
    for (const callback of node.arguments.filter((argument) => ts.isFunctionLike(argument))) {
      const fixtures = callback.parameters[0]?.name;
      if (!fixtures || !ts.isObjectBindingPattern(fixtures)) continue;
      for (const element of fixtures.elements) {
        const name = element.propertyName ?? element.name;
        if (ts.isIdentifier(name) && name.text === 'request') {
          add('spec-sends-request', element, `uses the request fixture; ${viaClients}`);
        }
      }
    }
  });
}

/** Whether a call is `expect(...)`, `expect.soft(...)`, `expect(...).not.toX()` and the like. */
function isExpectCall(node) {
  if (!ts.isCallExpression(node)) return false;
  let callee = node.expression;
  while (ts.isPropertyAccessExpression(callee) || ts.isCallExpression(callee)) {
    callee = callee.expression;
  }
  return ts.isIdentifier(callee) && callee.text === 'expect';
}

/** The outermost call of a chain: `expect(x).not.toBe(y)` once, not once per link. */
function chainHead(node) {
  let head = node;
  while (
    (ts.isPropertyAccessExpression(head.parent) && head.parent.expression === head) ||
    (ts.isCallExpression(head.parent) && head.parent.expression === head)
  ) {
    head = head.parent;
  }
  return head;
}

/** The name a function is declared or assigned under, or null for an anonymous one. */
function functionName(fn) {
  if (fn.name && ts.isIdentifier(fn.name)) return fn.name.text;
  const { parent } = fn;
  const named =
    ts.isVariableDeclaration(parent) ||
    ts.isPropertyAssignment(parent) ||
    ts.isPropertyDeclaration(parent);
  return named && ts.isIdentifier(parent.name) ? parent.name.text : null;
}

/** Whether a node sits inside a function named `expect<Name>`. */
function inAssertionFunction(node) {
  for (let up = node.parent; up; up = up.parent) {
    if (ts.isFunctionLike(up) && ASSERTION_FUNCTION.test(functionName(up) ?? '')) return true;
  }
  return false;
}

/** Each `expect` import and `expect(...)` call of a layer that never asserts. */
function layerAsserts(sourceFile, add, rule, reason, { imports = true, allowed = () => false }) {
  if (imports) {
    for (const { node, imported } of playwrightImports(sourceFile)) {
      if (imported === 'expect') add(rule, node, `imports expect; ${reason}`);
    }
  }
  const reported = new Set();
  visit(sourceFile, (node) => {
    if (!isExpectCall(node) || allowed(node)) return;
    const head = chainHead(node);
    if (reported.has(head)) return;
    reported.add(head);
    add(rule, node, `calls expect(); ${reason}`);
  });
}

function pageObjectAsserts(sourceFile, add) {
  const reason = 'page objects, components and flows locate and act; assert in the spec';
  layerAsserts(sourceFile, add, 'page-object-asserts', reason, {});
}

function fixtureAsserts(sourceFile, add) {
  const reason =
    'fixtures prepare and clean up; an assertion a fixture offers lives in a function named expect<Name>';
  layerAsserts(sourceFile, add, 'fixture-asserts', reason, {
    imports: false,
    allowed: inAssertionFunction,
  });
}

function mockAsserts(sourceFile, add) {
  const reason = 'mocks answer requests; assert what the page did in the spec';
  layerAsserts(sourceFile, add, 'mock-asserts', reason, {});
}

function builderDrivesPage(sourceFile, add) {
  const reason = 'builders produce data; pages and components drive the page';
  for (const { node, imported } of playwrightImports(sourceFile)) {
    if (PAGE_TYPES.has(imported))
      add('builder-drives-page', node, `imports ${imported}; ${reason}`);
  }
  visit(sourceFile, (node) => {
    if (!ts.isCallExpression(node)) return;
    const method = calledMethod(node);
    if (method && (LOCATOR_METHODS.has(method) || PAGE_ACTIONS.has(method))) {
      add('builder-drives-page', node, `calls ${method}(); ${reason}`);
    }
  });
}

/** Whether an expression is a browser: `browser`, `<x>.browser`, `<x>.browser()`, also with `!`. */
function isBrowser(node) {
  if (ts.isNonNullExpression(node)) return isBrowser(node.expression);
  const named = ts.isCallExpression(node) ? node.expression : node;
  const name = ts.isPropertyAccessExpression(named) ? named.name : named;
  return ts.isIdentifier(name) && name.text === 'browser';
}

function unguardedContext(sourceFile, add) {
  const reason =
    'the write guard covers only what the core opens; use the fixtures, actor(), openApi or newApiContext';
  visit(sourceFile, (node) => {
    if (!ts.isCallExpression(node)) return;
    const method = calledMethod(node);
    const opens =
      ['newContext', 'launch', 'launchPersistentContext'].includes(method) ||
      (method === 'newPage' && isBrowser(node.expression.expression));
    if (opens) add('unguarded-context', node, `calls ${method}(); ${reason}`);
  });
}

const SCOPED_CLIENT = /(?:^|\/)scoped-client(?:\.mjs)?$/;
const SECURITY_FILE = /^scripts\/security\//;

function unscopedRequest(sourceFile, file, add) {
  const specifiers = moduleSpecifiers(sourceFile);
  if (!SECURITY_FILE.test(file) && !specifiers.some((s) => SCOPED_CLIENT.test(s.specifier))) return;
  const reason = 'an active check sends only through the client openScope returns';
  for (const { node, specifier } of specifiers)
    if (HTTP_PACKAGES.has(specifier))
      add('unscoped-request', node, `imports "${specifier}"; ${reason}`);
  const declared = declaredNames(sourceFile);
  visit(sourceFile, (node) => {
    if (!ts.isCallExpression(node)) return;
    const callee = node.expression;
    if (ts.isIdentifier(callee) && callee.text === 'fetch' && !declared.has('fetch'))
      add('unscoped-request', node, `calls fetch(); ${reason}`);
    if (calledMethod(node) === 'newContext')
      add('unscoped-request', node, `calls newContext(); ${reason}`);
  });
}

/** Findings for one file, by its path relative to the tree root; at most one per line and rule. */
export function lintFile(text, file) {
  const core = CORE_DIRS.includes(file.split('/')[0]);
  const spec = SPEC_FILE.test(file);
  const pageLayer = PAGE_LAYER_FILE.test(file);
  const fixture = FIXTURE_FILE.test(file) && !TESTS_DIR.test(file) && !TEST_FILE.test(file);
  const builder = BUILDER_FILE.test(file);
  const mock = MOCK_FILE.test(file) && !TESTS_DIR.test(file);
  const pack = PACK_FILE.test(file) && !TESTS_DIR.test(file);
  if (!core && !pack) return [];
  const kind = /\.[cm]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const seen = new Map();
  const add = (rule, node, message) => {
    const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
    const key = `${line}:${rule}`;
    if (!seen.has(key)) seen.set(key, finding(rule, file, line, message));
  };
  if (core) coreImportsPack(sourceFile, file, add);
  if (spec) specRules(sourceFile, add);
  if (pageLayer) pageObjectAsserts(sourceFile, add);
  if (fixture) fixtureAsserts(sourceFile, add);
  if (builder) builderDrivesPage(sourceFile, add);
  if (mock) mockAsserts(sourceFile, add);
  if (pack) unguardedContext(sourceFile, add);
  if (!TESTS_DIR.test(file)) unscopedRequest(sourceFile, file, add);
  return [...seen.values()];
}

/** Every core file and every code file of a pack under `root`. */
export function lintLayers(root = REPO_ROOT) {
  return [...CORE_DIRS, 'apps']
    .flatMap((dir) => codeFiles(root, dir))
    .flatMap((file) => lintFile(readFileSync(join(root, file), 'utf8'), file));
}

function main() {
  const { values } = parseArgs({
    options: { 'self-test': { type: 'boolean', default: false }, root: { type: 'string' } },
  });
  if (values['self-test']) {
    process.exitCode = selfTest(TOOL, FIXTURES, lintLayers(FIXTURES));
    return;
  }
  process.exitCode = report(TOOL, lintLayers(resolve(values.root ?? REPO_ROOT)));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main();
  } catch (error) {
    console.error(`${TOOL}: ${error.message}`);
    process.exitCode = 2;
  }
}
