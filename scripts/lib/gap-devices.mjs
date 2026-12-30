// Where a known gap or a fault exists: a list of device projects, browsers and form factors, such as
// `['webkit', 'mobile-chrome']`. It holds on a project that matches any name of the list; without a
// list it holds everywhere. The same list is written in
//   - the spec's arm:      knownGap('LOCAL-12', 'why', { on: ['webkit'] })
//   - the registry's cell: LOCAL-12 (webkit)
//   - a fault run:         "on": ["webkit"]
// and read here by the arm, the known-gap lane, lint-suite (known-gap-devices), cited-status, the
// test-management manifest and the fault lane.
//
// `tablet` names a device project and a form factor; it is the form factor, so it covers the landscape
// project too. `device:tablet` is the project alone, and the prefix works for any project.
//
// A project here is `{ name, browser, formFactor }`, as scripts/lib/devices.mjs gives it. No I/O.

const DEVICE_PREFIX = 'device:';

/** The annotation of a result where the case's gap does not exist, so a pass there is expected. */
export const GAP_ELSEWHERE = 'known-gap-elsewhere';

const matches = (name, project) =>
  name.startsWith(DEVICE_PREFIX)
    ? name.slice(DEVICE_PREFIX.length) === project.name
    : [project.name, project.browser, project.formFactor].includes(name);

/** Whether a gap with this list exists on the project; a gap without a list exists on every one. */
export const existsOn = (on, project) => !on || on.some((name) => matches(name, project));

/** What is wrong with a list over the `catalog` of projects, one message per problem. */
export function deviceListProblems(on, catalog) {
  if (!Array.isArray(on) || on.length === 0 || on.some((name) => typeof name !== 'string'))
    return ['the list of devices must name at least one device project, browser or form factor'];
  return on
    .filter((name) => !catalog.some((project) => matches(name, project)))
    .map((name) => `"${name}" is not a device project, a browser or a form factor`);
}

/** A list as text; `everywhere` without one. */
export const describeDevices = (on) => (on ? on.join(', ') : 'everywhere');

/** Whether two lists name the same devices, in any order. */
export const sameDevices = (a, b) =>
  describeDevices(a && [...new Set(a)].sort()) === describeDevices(b && [...new Set(b)].sort());

/** The list of several arms of one case: everywhere when one of them has no list. */
export const joinDevices = (lists) =>
  lists.length === 0 || lists.some((on) => !on) ? null : [...new Set(lists.flat())];

const DEFECT = /([^,()\s][^,()]*?)\s*(?:\(([^()]*)\))?\s*(?:,|$)/g;

/** The keys of a registry's Defect cell, `[{ key, on }]`: `LOCAL-3 (webkit, mobile), LOCAL-7`. */
export function parseDefects(cell) {
  return [...String(cell ?? '').matchAll(DEFECT)].map(([, key, list]) => ({
    key: key.trim(),
    on:
      list === undefined
        ? null
        : list
            .split(',')
            .map((name) => name.trim())
            .filter(Boolean),
  }));
}

/** The device project of a pack's Playwright project, `<pack>-<device>` or with a locale after it. */
export function deviceOfProject(project, pack, catalog) {
  const rest = project.slice(pack.length + 1);
  return [...catalog]
    .sort((a, b) => b.name.length - a.name.length)
    .find(({ name }) => rest === name || rest.startsWith(`${name}-`));
}
