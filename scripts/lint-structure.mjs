#!/usr/bin/env node
/**
 * `npm run lint:structure`: the structure of every route the app maps of a pack record. The axe
 * tags the accessibility sweep runs report neither a page without headings or a `main` landmark
 * nor a site that gives every page one title, so this reads the maps, with no browser.
 *
 *   no-title        the page has no title (WCAG 2.4.2).
 *   shared-title    another page of the pack has the same title: a tab, a history entry or a screen
 *                   reader cannot tell them apart (WCAG 2.4.2).
 *   no-h1           the page shows no level 1 heading.
 *   no-main         the page has no `main` landmark to jump to.
 *   fixed-entry     an entry of structure-known.json excuses nothing any more: remove it.
 *   baseline-shape  structure-known.json or `app_map.same_page` breaks its format.
 *
 * Two addresses of one page share their title rightly. The pack's app.json names them in
 * `app_map.same_page`, a list of groups of routes, where `*` stands for any text without a slash:
 *   "same_page": [["/", "/login"], ["/orders/*"]]
 *
 * `apps/<pack>/structure-known.json` holds the known findings, `{ rule, route, key, expires }`,
 * with a tracker key and the day the entry stops excusing (`YYYY-MM-DD`); route `*` is every route.
 * A pack without that file is not checked, and the output says so: a project that updates the
 * framework turns the check on by writing `[]` there.
 *
 * It judges what the maps hold, so it is as current as they are: `npm run app:drift` says when
 * they are not.
 *
 * Exit codes: 0 clean; 1 findings; 2 a map or a manifest that cannot be read.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT } from './lib/cli.mjs';
import { finding, report } from './lib/lint.mjs';

export const TOOL = 'lint-structure';
export const BASELINE = 'structure-known.json';
export const PAGE_RULES = ['no-title', 'shared-title', 'no-h1', 'no-main'];

const MAP = /^app-map(?:\.[a-z][a-z0-9-]*)?\.json$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const FIELDS = ['rule', 'route', 'key', 'expires'];

/** The line of `text` that holds the nth entry with this field and value, 1 when none does. */
function lineOf(text, field, value, nth = 0) {
  const wanted = `"${field}": ${JSON.stringify(value)}`;
  const lines = text.split(/\r?\n/);
  const at = lines.flatMap((line, index) => (line.includes(wanted) ? [index + 1] : []));
  return at[nth] ?? 1;
}

/** What is wrong with `app_map.same_page`, one sentence each. */
export function samePageProblems(groups) {
  if (groups === undefined) return [];
  if (!Array.isArray(groups)) return ['app_map.same_page must be a list of groups of routes'];
  return groups.flatMap((group, index) => {
    const at = `app_map.same_page group ${index}`;
    if (!Array.isArray(group) || group.some((r) => typeof r !== 'string' || !r.startsWith('/')))
      return [`${at} must be a list of routes that start with /`];
    return group.length < 2 && !group.some((route) => route.includes('*'))
      ? [`${at} names one address only, which is the same page as nothing`]
      : [];
  });
}

const pattern = (route) =>
  new RegExp(`^${route.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`);

/** A function that says whether two routes are declared as addresses of one page. */
export function samePage(groups = []) {
  const compiled = groups.map((group) => group.map(pattern));
  const inGroup = (group, route) => group.some((expression) => expression.test(route));
  return (a, b) => a === b || compiled.some((group) => inGroup(group, a) && inGroup(group, b));
}

/** What is wrong with the entries of a baseline, `{ index, message }`. */
export function baselineProblems(entries) {
  if (!Array.isArray(entries)) return [{ index: 0, message: `${BASELINE} must be a list` }];
  return entries.flatMap((entry, index) => {
    const missing = FIELDS.filter((field) => typeof entry?.[field] !== 'string' || !entry[field]);
    const messages = missing.map((field) => `entry ${index} has no ${field}`);
    if (entry?.rule && !PAGE_RULES.includes(entry.rule))
      messages.push(`entry ${index} has an unknown rule "${entry.rule}"`);
    if (entry?.expires && !DATE.test(entry.expires))
      messages.push(`entry ${index} expires is not YYYY-MM-DD`);
    return messages.map((message) => ({ index, message }));
  });
}

/**
 * The findings of the pages of one pack, before its baseline: `{ rule, file, route, message }`.
 * `pages` holds one entry per route of each map, with the `file` it comes from.
 */
export function structureGaps(pages, isSamePage = samePage()) {
  const gaps = [];
  for (const { file, route, title = '', headings = [], landmarks = [] } of pages) {
    const add = (rule, message) => gaps.push({ rule, file, route, message: `${route} ${message}` });
    if (title.trim() === '') add('no-title', 'has no title');
    else {
      const others = [
        ...new Set(
          pages
            .filter((page) => page.title === title && !isSamePage(page.route, route))
            .map((page) => page.route),
        ),
      ];
      const rest = others.length > 1 ? ` and ${others.length - 1} more` : '';
      if (others.length > 0)
        add('shared-title', `has the title of ${others[0]}${rest}: "${title}"`);
    }
    if (!headings.some((heading) => heading.startsWith('h1 ')))
      add('no-h1', 'has no level 1 heading');
    if (!landmarks.some((landmark) => /^main\b/.test(landmark)))
      add('no-main', 'has no main landmark');
  }
  return gaps;
}

/** Split the gaps by the baseline: the ones to report, how many are known, the entries not used. */
export function compareStructure(gaps, entries, today = new Date().toISOString().slice(0, 10)) {
  const used = new Set();
  const reported = [];
  let known = 0;
  for (const gap of gaps) {
    const covering = entries.filter(
      (entry) => entry.rule === gap.rule && (entry.route === '*' || entry.route === gap.route),
    );
    covering.forEach((entry) => used.add(entry));
    if (covering.some((entry) => entry.expires >= today)) known += 1;
    else {
      const [expired] = covering;
      reported.push(
        expired
          ? { ...gap, message: `${gap.message} (${expired.key} expired ${expired.expires})` }
          : gap,
      );
    }
  }
  return { reported, known, unused: entries.filter((entry) => !used.has(entry)) };
}

function readJson(root, file) {
  const text = readFileSync(join(root, file), 'utf8');
  try {
    return { text, value: JSON.parse(text) };
  } catch (error) {
    throw new Error(`cannot read ${file}: ${error.message}`, { cause: error });
  }
}

/** Check one pack: `{ findings, known }`, or null when it has no baseline file. */
export function checkPack(root, pack, today) {
  const dir = `apps/${pack}`;
  const baselineFile = `${dir}/${BASELINE}`;
  if (!existsSync(join(root, baselineFile))) return null;
  const baseline = readJson(root, baselineFile);
  const manifestFile = `${dir}/app.json`;
  const manifest = existsSync(join(root, manifestFile))
    ? readJson(root, manifestFile)
    : { text: '', value: {} };
  const groups = manifest.value.app_map?.same_page;
  const shape = [
    ...baselineProblems(baseline.value).map(({ message }) =>
      finding('baseline-shape', baselineFile, 1, message),
    ),
    ...samePageProblems(groups).map((message) =>
      finding('baseline-shape', manifestFile, 1, message),
    ),
  ];
  if (shape.length > 0) return { findings: shape, known: 0 };

  const docs = join(root, dir, 'docs');
  const maps = existsSync(docs) ? readdirSync(docs).filter((name) => MAP.test(name)) : [];
  const texts = new Map();
  const pages = maps.sort().flatMap((name) => {
    const file = `${dir}/docs/${name}`;
    const { text, value } = readJson(root, file);
    texts.set(file, text);
    if (!Array.isArray(value.routes)) throw new Error(`${file} lists no routes`);
    return value.routes.map((page) => ({ ...page, file }));
  });
  const { reported, known, unused } = compareStructure(
    structureGaps(pages, samePage(groups)),
    baseline.value,
    today,
  );
  return {
    known,
    findings: [
      ...reported.map(({ rule, file, route, message }) =>
        finding(rule, file, lineOf(texts.get(file), 'route', route), message),
      ),
      ...unused.map((entry) => {
        const nth = baseline.value
          .filter((other) => other.key === entry.key)
          .findIndex((other) => other === entry);
        const line = lineOf(baseline.text, 'key', entry.key, nth);
        const message = `${entry.key}: no page has ${entry.rule} on ${entry.route} any more; remove the entry`;
        return finding('fixed-entry', baselineFile, line, message);
      }),
    ],
  };
}

/** Check every pack under `root`; prints the packs it leaves out and the known findings. */
export function run(root = REPO_ROOT, { today, out = console } = {}) {
  const apps = join(root, 'apps');
  const packs = existsSync(apps)
    ? readdirSync(apps, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
    : [];
  const findings = [];
  for (const pack of packs) {
    const result = checkPack(root, pack, today);
    if (!result) out.log(`${TOOL}: ${pack} is not checked: it has no apps/${pack}/${BASELINE}.`);
    else {
      if (result.known > 0)
        out.log(`${TOOL}: ${pack} has ${result.known} known finding(s), each with a tracker key.`);
      findings.push(...result.findings);
    }
  }
  return report(TOOL, findings, out);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = run();
  } catch (error) {
    console.error(`${TOOL}: ${error.message}`);
    process.exitCode = 2;
  }
}
