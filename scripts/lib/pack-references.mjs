// What a pack's code names of its application: every locator by role or label and every route or
// title its pages, components, flows and specs write, and which tests reach each one. It is read
// from the source, through the TypeScript program and its symbols; nothing runs.
//
// The code is divided into units: a class member, a function or constant of a file, a test, or a
// container (a file or a describe, which also holds its hooks). A unit uses the units its
// identifiers refer to, so a test reaches the locator of a page object through the member it calls
// and not by importing the file.
//
// A value is followed through constants (imported ones too), object literals, templates, `+`,
// conditionals, `slice` and `new RegExp`. Anything else, such as a parameter or the result of a
// call, leaves a HOLE: the value is known only when the test runs, and nobody guesses it here.

import { existsSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { classifyCall, testsIn, ts } from './corpus.mjs';

/** Stands in a text for a part that only a run knows: a private-use character no page shows. */
export const HOLE = '\uE000';
const UNKNOWN = [{ text: HOLE }];
/** More alternatives than this (conditionals inside a template) are one unknown value. */
const MAX_ALTERNATIVES = 16;
const MAX_DEPTH = 20;

function sourcesUnder(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourcesUnder(path);
    return /(?<!\.d)\.ts$/.test(entry.name) ? [path] : [];
  });
}

/** The program over a pack's files and what they import, with the repository's own options. */
function packProgram(root, pack) {
  const config = join(root, 'tsconfig.json');
  const json = existsSync(config) ? ts.readConfigFile(config, ts.sys.readFile).config : null;
  const { options } = ts.convertCompilerOptionsFromJson(json?.compilerOptions ?? {}, root);
  return ts.createProgram(sourcesUnder(join(root, 'apps', pack)), { ...options, noEmit: true });
}

/** What an identifier refers to, through imports and `{ shorthand }` properties. */
function symbolOf(checker, node) {
  const symbol = ts.isShorthandPropertyAssignment(node.parent)
    ? checker.getShorthandAssignmentValueSymbol(node.parent)
    : checker.getSymbolAtLocation(node);
  return symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
}

const isConst = (declaration) =>
  ts.isVariableDeclaration(declaration) &&
  ts.isIdentifier(declaration.name) &&
  ts.isVariableDeclarationList(declaration.parent) &&
  Boolean(declaration.parent.flags & ts.NodeFlags.Const);

const isReadonlyProperty = (declaration) =>
  ts.isPropertyDeclaration(declaration) &&
  Boolean(ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Readonly);

/** An expression without its parentheses, type assertions and `Object.freeze`. */
function bare(node) {
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
  )
    return bare(node.expression);
  if (ts.isCallExpression(node) && node.expression.getText() === 'Object.freeze')
    return node.arguments[0] ? bare(node.arguments[0]) : node;
  return node;
}

/** The property `name` of an object literal: its assignment, shorthand included, or undefined. */
const propertyOf = (object, name) =>
  object.properties.find(
    (property) =>
      property.name &&
      (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) &&
      property.name.text === name,
  );

/** Every text made of one alternative of each part, or UNKNOWN past MAX_ALTERNATIVES. */
function joined(parts) {
  let texts = [''];
  for (const values of parts) {
    texts = texts.flatMap((start) => values.map((value) => start + (value.text ?? HOLE)));
    if (texts.length > MAX_ALTERNATIVES) return UNKNOWN;
  }
  return [...new Set(texts)].map((text) => ({ text }));
}

/**
 * The values an expression can have: `{ text }`, which may hold HOLEs, or `{ source, flags }` for a
 * regular expression, whose source may hold them too.
 */
function valuesOf(checker, baseUrl) {
  const declarationOf = (node) => symbolOf(checker, node)?.valueDeclaration;
  /** The object literal a constant holds, for `PRODUCT.name`. */
  const objectOf = (node) => {
    const declaration = ts.isIdentifier(node) ? declarationOf(node) : undefined;
    if (!declaration || !isConst(declaration) || !declaration.initializer) return null;
    const value = bare(declaration.initializer);
    return ts.isObjectLiteralExpression(value) ? value : null;
  };

  const evaluate = (expression, depth = 0) => {
    if (!expression || depth > MAX_DEPTH) return UNKNOWN;
    const node = bare(expression);
    const next = (child) => evaluate(child, depth + 1);
    if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) return [{ text: node.text }];
    if (ts.isRegularExpressionLiteral(node)) {
      const end = node.text.lastIndexOf('/');
      return [{ source: node.text.slice(1, end), flags: node.text.slice(end + 1) }];
    }
    if (ts.isTemplateExpression(node)) {
      return joined([
        [{ text: node.head.text }],
        ...node.templateSpans.flatMap((span) => [
          next(span.expression),
          [{ text: span.literal.text }],
        ]),
      ]);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken)
      return joined([next(node.left), next(node.right)]);
    if (ts.isConditionalExpression(node)) return [...next(node.whenTrue), ...next(node.whenFalse)];
    if (ts.isNewExpression(node) && node.expression.getText() === 'RegExp') {
      const [pattern, flags] = node.arguments ?? [];
      const withFlags = flags ? next(flags) : [{ text: '' }];
      if (withFlags.length !== 1 || (withFlags[0].text ?? HOLE).includes(HOLE)) return UNKNOWN;
      return next(pattern).map((value) => ({
        source: value.source ?? value.text,
        flags: withFlags[0].text,
      }));
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'slice' &&
      node.arguments.length === 1 &&
      ts.isNumericLiteral(node.arguments[0])
    ) {
      const from = Number(node.arguments[0].text);
      return next(node.expression.expression).map(({ text }) =>
        text === undefined || text.slice(0, from).includes(HOLE)
          ? { text: HOLE }
          : { text: text.slice(from) },
      );
    }
    if (ts.isPropertyAccessExpression(node)) {
      const property = propertyOf(objectOf(node.expression) ?? { properties: [] }, node.name.text);
      if (property && ts.isPropertyAssignment(property)) return next(property.initializer);
      if (property && ts.isShorthandPropertyAssignment(property)) return next(property.name);
      const declaration = declarationOf(node.name);
      if (declaration && isReadonlyProperty(declaration) && declaration.initializer)
        return next(declaration.initializer);
      // The address of the pack, which the environment names: `${qa.baseUrl}/#/basket`.
      if (node.name.text === 'baseUrl') return [{ text: baseUrl }];
      return UNKNOWN;
    }
    if (ts.isIdentifier(node)) {
      const declaration = declarationOf(node);
      return declaration && isConst(declaration) && declaration.initializer
        ? next(declaration.initializer)
        : UNKNOWN;
    }
    return UNKNOWN;
  };
  return evaluate;
}

/** What one call names, or null: `{ kind, ... }` with the values of its arguments. */
function referenceOf(call, evaluate) {
  if (!ts.isPropertyAccessExpression(call.expression)) return null;
  const method = call.expression.name.text;
  const [first, second] = call.arguments;
  if (!first) return null;
  if (['goto', 'waitForURL', 'toHaveURL'].includes(method))
    return { kind: 'route', method, routes: evaluate(first) };
  if (method === 'toHaveTitle') return { kind: 'title', titles: evaluate(first) };
  if (method === 'toHaveAttribute')
    return second && evaluate(first).some(({ text }) => text === 'href')
      ? { kind: 'route', method, routes: evaluate(second) }
      : null;
  if (method !== 'getByRole' && method !== 'getByLabel') return null;
  const options = second && bare(second);
  const known = !options || ts.isObjectLiteralExpression(options);
  const spread = known && options?.properties.some((property) => ts.isSpreadAssignment(property));
  /** An option's values: undefined when it is not given, UNKNOWN when nobody can tell. */
  const option = (name) => {
    if (!known) return UNKNOWN;
    const property = options && propertyOf(options, name);
    if (!property) return spread ? UNKNOWN : undefined;
    if (ts.isShorthandPropertyAssignment(property)) return evaluate(property.name);
    return ts.isPropertyAssignment(property) ? evaluate(property.initializer) : UNKNOWN;
  };
  /** `exact` as written: true, false, or null when it is computed. */
  const exact = () => {
    if (!known || spread) return null;
    const property = options && propertyOf(options, 'exact');
    if (!property) return false;
    const value = ts.isPropertyAssignment(property) ? bare(property.initializer).kind : null;
    if (value === ts.SyntaxKind.TrueKeyword) return true;
    return value === ts.SyntaxKind.FalseKeyword ? false : null;
  };
  return method === 'getByLabel'
    ? { kind: 'element', roles: null, names: evaluate(first), exact: exact() }
    : {
        kind: 'element',
        roles: evaluate(first),
        names: option('name'),
        level: option('level'),
        exact: exact(),
      };
}

/** The units of one file, each with the identifiers and the calls written in it. */
function readFile(sourceFile, file, unitOfDeclaration) {
  const tests = new Map(testsIn(sourceFile).map((test) => [test.call, test]));
  const units = [];
  const add = (name, details = {}) => {
    const unit = { file, name, identifiers: [], calls: [], uses: new Set(), ...details };
    units.push(unit);
    return unit;
  };
  const nameOf = (node) => (node.name ? node.name.getText(sourceFile) : 'default');

  const visitClass = (node) => {
    const owner = nameOf(node);
    const unit = add(owner, { owner: node });
    unitOfDeclaration.set(node, unit);
    const members = new Map();
    for (const member of node.members.filter((entry) => entry.name)) {
      const own = add(`${owner}.${nameOf(member)}`, { owner: node });
      unitOfDeclaration.set(member, own);
      members.set(nameOf(member), own);
    }
    for (const member of node.members) {
      const own = unitOfDeclaration.get(member);
      if (own) ts.forEachChild(member, (child) => visit(child, own, false));
      else if (ts.isConstructorDeclaration(member)) {
        for (const statement of member.body?.statements ?? []) {
          // `this.submit = page.getByRole(...)` belongs to the property, not to every use of the class.
          const target =
            ts.isExpressionStatement(statement) &&
            ts.isBinaryExpression(statement.expression) &&
            ts.isPropertyAccessExpression(statement.expression.left) &&
            statement.expression.left.expression.kind === ts.SyntaxKind.ThisKeyword
              ? members.get(statement.expression.left.name.text)
              : undefined;
          if (target) visit(statement.expression.right, target, false);
          else visit(statement, unit, false);
        }
      } else visit(member, unit, false);
    }
    node.heritageClauses?.forEach((clause) => visit(clause, unit, false));
  };

  // `top` is true at the level of a file or a describe, where a declaration is a unit of its own.
  const visit = (node, unit, top) => {
    if (ts.isImportDeclaration(node) || ts.isTypeNode(node)) return;
    if (ts.isIdentifier(node)) unit.identifiers.push(node);
    if (ts.isClassDeclaration(node)) {
      visitClass(node);
      return;
    }
    if (top && (ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node))) {
      const own = add(nameOf(node), { container: unit });
      unitOfDeclaration.set(node, own);
      ts.forEachChild(node, (child) => visit(child, own, false));
      return;
    }
    if (ts.isCallExpression(node)) {
      const { kind } = classifyCall(node);
      if (kind === 'describe') {
        const own = add('describe', { container: unit });
        node.arguments.forEach((argument) => visit(argument, own, true));
        return;
      }
      if (kind === 'test') {
        const { id, title } = tests.get(node) ?? {};
        const written = node.arguments[0]?.getText(sourceFile) ?? '';
        const own = add(title || written, { container: unit, test: true, id: id ?? null });
        ts.forEachChild(node, (child) => visit(child, own, false));
        return;
      }
      unit.calls.push(node);
    }
    ts.forEachChild(node, (child) => visit(child, unit, top));
  };
  const whole = add(file);
  ts.forEachChild(sourceFile, (child) => visit(child, whole, true));
  return units;
}

const lineOf = (node) => {
  const sourceFile = node.getSourceFile();
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
};

/** The units `start` leads to over `next`, itself included. */
export function reach(start, next) {
  const seen = new Set([start]);
  for (const unit of seen) for (const other of next(unit)) seen.add(other);
  return seen;
}

/**
 * Read a pack: `{ units, references }`. A reference is what `referenceOf` returns with `unit`,
 * `file`, `line` and `code`; a unit knows what it `uses`, what it is `usedBy`, its `container` and,
 * for a class member, its `owner`. `baseUrl` stands for `qa.baseUrl` in the code.
 */
export function packReferences({ root, pack, baseUrl }) {
  const program = packProgram(root, pack);
  const checker = program.getTypeChecker();
  const evaluate = valuesOf(checker, baseUrl.replace(/\/+$/, ''));
  const prefix = `apps/${pack}/`;
  const unitOfDeclaration = new Map();
  const units = program
    .getSourceFiles()
    .filter((source) => !source.isDeclarationFile && !source.fileName.includes('/node_modules/'))
    .flatMap((source) =>
      readFile(source, relative(root, source.fileName).replace(/\\/g, '/'), unitOfDeclaration),
    );
  for (const unit of units) unit.usedBy = new Set();
  const connect = (unit, used) => {
    if (!used || used === unit) return;
    unit.uses.add(used);
    used.usedBy.add(unit);
  };
  for (const unit of units) {
    // What a file or a describe does outside its tests (its hooks) is part of each test in it.
    if (unit.test || unit.name === 'describe') connect(unit, unit.container);
    for (const identifier of unit.identifiers) {
      for (const declaration of symbolOf(checker, identifier)?.declarations ?? [])
        connect(unit, unitOfDeclaration.get(declaration));
    }
  }
  const references = units
    .filter((unit) => unit.file.startsWith(prefix))
    .flatMap((unit) =>
      unit.calls.flatMap((call) => {
        const found = referenceOf(call, evaluate);
        if (!found) return [];
        const code = `${call.expression.name.text}(${call.arguments
          .map((argument) => argument.getText())
          .join(', ')})`.replace(/\s+/g, ' ');
        return [{ ...found, unit, file: unit.file, line: lineOf(call.expression.name), code }];
      }),
    );
  return { units, references };
}
