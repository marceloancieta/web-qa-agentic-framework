// The fault declarations of a pack, `apps/<pack>/faults.json` (ADR 0017): runs of the pack's own cases
// against behaviour of its application that is wrong on purpose. Each run names the account that
// shows the fault, the cases that must fail there and the cases that must still pass.
//
//   {
//     "runs": [
//       {
//         "name": "broken-cart",
//         "why": "what is wrong for this account, and where that was read",
//         "stand_in": { "customer": "broken-customer" },
//         "on": ["webkit"],
//         "fails": { "TC-CART-04": "what the case must notice" },
//         "passes": ["TC-CART-01"]
//       }
//     ]
//   }
//
// `stand_in` maps an actor the specs ask for to the actor signed in instead. `passes` is required:
// a case that passes for the stand-in shows that it can sign in and that the application works
// around the fault, so a failure beside it is the fault and not a run that was broken anyway.
//
// `on` is optional: the devices the fault exists on, as device projects, browsers or form factors
// (scripts/lib/gap-devices.mjs). The run then takes only the projects it names.
//
// `npm run lint:suite` (rule fault-run) checks a declaration without a browser, and the lane
// (scripts/fault-lane.mjs) checks it again against the active environment. No I/O here: helpers/
// loads this module too.

import { deviceListProblems } from './gap-devices.mjs';
import {
  A11Y_SWEEP_TAG,
  ACCESS_SWEEP_TAG,
  DESTRUCTIVE_TAG,
  I18N_TAG,
  INTERMITTENT_TAG,
  KNOWN_GAP_TAG,
  QUARANTINE_TAG,
  VISUAL_TAG,
  WEB_VITALS_TAG,
} from './tags.mjs';

export const FAULTS_FILE = 'faults.json';

const RUN_KEYS = ['name', 'why', 'stand_in', 'on', 'fails', 'passes'];
const RUN_NAME = /^[a-z][a-z0-9-]*$/;
const ACTOR_NAME = /^[A-Za-z0-9_-]+$/;
const CASE_ID = /^TC-[A-Z][A-Z0-9]*-\d{2,3}$/;

/** Tags whose cases a fault run cannot judge, each with the reason. */
const UNSUITABLE = {
  [KNOWN_GAP_TAG]: 'it already fails for its open issue, so its failure would prove nothing here',
  [INTERMITTENT_TAG]:
    'it fails at times for its open issue, so its failure would prove nothing here',
  [QUARANTINE_TAG]: 'it is confirmed flaky',
  [DESTRUCTIVE_TAG]: 'only the destructive lane runs it',
  [VISUAL_TAG]: 'only the visual lane runs it, in the pinned container',
  [A11Y_SWEEP_TAG]: 'only the a11y lane runs it',
  [WEB_VITALS_TAG]: 'only the web vitals lane runs it',
  [ACCESS_SWEEP_TAG]: 'only the access lane runs it',
  [I18N_TAG]: 'only the locale projects run it',
};

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim() !== '';

/** The first line at or after `from` (1-based) that holds `key` as a JSON string, or `from`. */
function lineOf(lines, key, from = 1) {
  const index = lines.findIndex((line, i) => i + 1 >= from && line.includes(JSON.stringify(key)));
  return index < 0 ? from : index + 1;
}

/**
 * A declaration from its text: `{ file, runs, problems }`. A run is `{ name, why, standIn, on,
 * fails, passes, line, lineOf }`, with `on` null for every device, `fails` as `{ <case id>: <what it must notice> }`; a problem is
 * `{ line, message }`. A run with a problem of its own shape is left out of `runs`.
 */
export function parseFaults(text, file = FAULTS_FILE) {
  const problems = [];
  const add = (line, message) => problems.push({ line, message });
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return { file, runs: [], problems: [{ line: 1, message: `not JSON: ${error.message}` }] };
  }
  if (!isObject(data) || !Array.isArray(data.runs) || data.runs.length === 0) {
    add(1, '`runs` must list at least one run');
    return { file, runs: [], problems };
  }
  for (const key of Object.keys(data).filter((k) => k !== 'runs')) add(1, `unknown key "${key}"`);
  const lines = text.split(/\r?\n/);
  const runs = [];
  const names = new Set();
  let from = 1;
  for (const [index, raw] of data.runs.entries()) {
    const run = isObject(raw) ? raw : {};
    if (!RUN_NAME.test(run.name ?? '')) {
      add(from, `run ${index + 1}: \`name\` must be lower-case words joined by hyphens`);
      continue;
    }
    const line = lineOf(lines, run.name, from);
    const before = problems.length;
    const say = (key, message) => add(lineOf(lines, key, line), `run "${run.name}": ${message}`);
    if (names.has(run.name)) say(run.name, 'the name is used twice');
    names.add(run.name);
    for (const key of Object.keys(run).filter((k) => !RUN_KEYS.includes(k)))
      say(key, `unknown key "${key}"`);
    if (!isText(run.why)) say('why', '`why` must say what is wrong on purpose');
    const standIns = isObject(run.stand_in) ? Object.entries(run.stand_in) : [];
    if (standIns.length === 0) say('stand_in', '`stand_in` must map an actor to its stand-in');
    for (const [actor, standIn] of standIns) {
      if (!ACTOR_NAME.test(actor) || !ACTOR_NAME.test(standIn))
        say(actor, `\`stand_in\` maps "${actor}" to something that is not an actor name`);
      else if (actor === standIn) say(actor, `actor "${actor}" stands in for itself`);
    }
    const fails = isObject(run.fails) ? Object.entries(run.fails) : [];
    if (fails.length === 0) say('fails', '`fails` must name the cases that detect the fault');
    for (const [id, notices] of fails) {
      if (!CASE_ID.test(id)) say(id, `"${id}" is not a case id`);
      else if (!isText(notices)) say(id, `${id} must say what it notices`);
    }
    const passes = Array.isArray(run.passes) ? run.passes : [];
    if (passes.length === 0)
      say(
        'passes',
        '`passes` must name a case that still passes: without one, a run where nothing works ' +
          'looks like a fault detected',
      );
    for (const [at, id] of passes.entries()) {
      if (!CASE_ID.test(id ?? '')) say('passes', `"${id}" is not a case id`);
      else if (passes.indexOf(id) !== at) say('passes', `${id} is listed twice`);
      else if (fails.some(([failing]) => failing === id))
        say('passes', `${id} cannot both fail and pass`);
    }
    if (problems.length === before) {
      runs.push({
        name: run.name,
        why: run.why,
        standIn: run.stand_in,
        on: run.on ?? null,
        fails: run.fails,
        passes,
        line,
        lineOf: (key) => lineOf(lines, key, line),
      });
    }
    from = line + 1;
  }
  return { file, runs, problems };
}

/**
 * What a well-formed run names that does not exist or cannot be judged, `[{ line, message }]`.
 * `tests` are the pack's (`specCases`), `actors` the actor names of its qa-config entry and
 * `catalog` the device projects. `local` is the machine's own configuration, `{ source, actors }`: an
 * actor only it has is still a problem, and the message says why.
 */
export function faultRunProblems(run, { tests, actors, catalog, source = 'qa-config', local }) {
  const problems = [];
  const say = (key, message) =>
    problems.push({ line: run.lineOf(key), message: `run "${run.name}": ${message}` });
  if (run.on)
    for (const message of deviceListProblems(run.on, catalog)) say('on', `\`on\`: ${message}`);
  for (const pair of Object.entries(run.standIn)) {
    for (const actor of pair.filter((name) => !actors.includes(name)))
      say(
        actor,
        `actor "${actor}" is not one of the pack's actors in ${source}: ${actors.join(', ') || '(none)'}` +
          (local?.actors.includes(actor)
            ? `. ${local.source} has it, but that file stays on this machine and ${source} is the one every checkout has: add the actor there`
            : ''),
      );
  }
  for (const id of [...Object.keys(run.fails), ...run.passes]) {
    const found = tests.filter((test) => test.id === id);
    if (found.length === 0) say(id, `${id} has no test in the pack's specs`);
    for (const [tag, reason] of Object.entries(UNSUITABLE)) {
      if (found.some((test) => test.tags.includes(tag)))
        say(id, `${id} is ${tag} and cannot be in a fault run: ${reason}`);
    }
  }
  return problems;
}

/** The value of the lane variable for a run's stand-ins: `standard=broken,admin=other`. */
export function standInValue(standIn) {
  return Object.entries(standIn)
    .map((pair) => pair.join('='))
    .join(',');
}

/**
 * The actor to sign in when a spec asks for `role`: its stand-in in a fault run, `role` itself in
 * every other. `value` is the lane variable (`FAULT_LANE_ENV`).
 */
export function standInFor(role, value) {
  if (!value) return role;
  for (const entry of value.split(',')) {
    const [actor, standIn, ...rest] = entry.split('=');
    if (!actor || !standIn || rest.length)
      throw new Error(`The stand-ins must read <actor>=<stand-in>, got "${entry}".`);
    if (actor === role) return standIn;
  }
  return role;
}
