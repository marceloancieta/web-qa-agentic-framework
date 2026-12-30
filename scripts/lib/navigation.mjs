// Which calls of a pack's code open or load a page again: Playwright's own (`page.goto`, `reload`,
// `goBack`, `goForward`), a method of one of the pack's classes that makes such a call, and a
// function the pack exports that does. A method is known by its class, so `menu.open()` is not taken
// for `catalog.open()`. A receiver whose class the file does not show (a fixture, a destructured
// value) is not a navigation.

import { ts } from './corpus.mjs';

const PAGE_NAVIGATION = new Set(['goto', 'reload', 'goBack', 'goForward']);

function visit(node, fn) {
  fn(node);
  ts.forEachChild(node, (child) => visit(child, fn));
}

/** The class each variable, parameter and property of a file holds, by name, where it is written. */
function classesOf(sourceFile) {
  const classes = new Map();
  visit(sourceFile, (node) => {
    if (!ts.isVariableDeclaration(node) && !ts.isParameter(node) && !ts.isPropertyDeclaration(node))
      return;
    if (!ts.isIdentifier(node.name)) return;
    const { type, initializer } = node;
    if (type && ts.isTypeReferenceNode(type)) classes.set(node.name.text, type.typeName.getText());
    else if (initializer && ts.isNewExpression(initializer))
      classes.set(node.name.text, initializer.expression.getText());
  });
  return classes;
}

function enclosingClass(node) {
  let at = node.parent;
  while (at && !ts.isClassDeclaration(at)) at = at.parent;
  return at?.name?.text ?? null;
}

/**
 * Whether a call of `sourceFile` navigates: `(call) => boolean`. `known` holds the pack's own
 * navigations, `Class.method` or a function's name (`packNavigations`).
 */
export function navigationReader(sourceFile, known = new Set()) {
  const classes = classesOf(sourceFile);
  return (call) => {
    const callee = call.expression;
    if (ts.isIdentifier(callee)) return known.has(callee.text);
    if (!ts.isPropertyAccessExpression(callee)) return false;
    const method = callee.name.text;
    const on = callee.expression;
    let owner = null;
    if (on.kind === ts.SyntaxKind.ThisKeyword) owner = enclosingClass(call);
    else if (ts.isNewExpression(on)) owner = on.expression.getText();
    else if (ts.isIdentifier(on)) owner = classes.get(on.text) ?? null;
    else if (ts.isPropertyAccessExpression(on)) owner = classes.get(on.name.text) ?? null;
    // `goto` and its like are the page's own, unless the receiver is one of the pack's classes.
    if (PAGE_NAVIGATION.has(method) && (owner === null || owner === 'Page')) return true;
    return owner !== null && known.has(`${owner}.${method}`);
  };
}

/** The navigations a pack's pages, components and flows declare, followed through each other. */
export function packNavigations(sourceFiles) {
  const known = new Set();
  const bodies = sourceFiles.flatMap((sourceFile) => {
    const found = [];
    visit(sourceFile, (node) => {
      if (!node.body || !node.name) return;
      if (ts.isFunctionDeclaration(node)) found.push({ name: node.name.text, node, sourceFile });
      if (ts.isMethodDeclaration(node) && enclosingClass(node))
        found.push({ name: `${enclosingClass(node)}.${node.name.getText()}`, node, sourceFile });
    });
    return found;
  });
  for (let before = -1; before !== known.size;) {
    before = known.size;
    for (const { name, node, sourceFile } of bodies) {
      const navigates = navigationReader(sourceFile, known);
      visit(node.body, (child) => {
        if (ts.isCallExpression(child) && navigates(child)) known.add(name);
      });
    }
  }
  return known;
}
