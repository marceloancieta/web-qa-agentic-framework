// A known defect that appears only sometimes (ADR 0023): what an arm must say, how one execution is
// recorded, and how often the defect appeared. The arm itself is `intermittentGap` in
// helpers/intermittent-gap.ts; lint-suite, the test-management manifest, the triage and the quality
// gate read the same words from here.
//
// An execution is one attempt of a case on one device project. A run has many of them, so both are
// counted: "3 of 24 executions, in 2 of 4 runs". No I/O.

import { isDate } from './production.mjs';

export const INTERMITTENT_CALL = 'intermittentGap';

/** The annotation of an armed case, one per arm: `intermittentNote`'s text. */
export const INTERMITTENT_ANNOTATION = 'intermittent-gap';

/** The label an armed case's result carries, `LOCAL-94 appeared` or `LOCAL-94 absent`. */
export const INTERMITTENT_LABEL = 'intermittent_gap';

/** How the error of a case past its limit or its date starts; the triage reads it. */
export const INTERMITTENT_OVER = 'Intermittent gap over its terms: ';

/** What is wrong with the terms `{ until, limit }` of an arm, one message per problem. */
export function termProblems({ until, limit } = {}) {
  return [
    ...(typeof until === 'string' && isDate(until)
      ? []
      : ['`until` is the last day it holds, written YYYY-MM-DD']),
    ...(Number.isInteger(limit) && limit >= 1
      ? []
      : ['`limit` is how many appearances are accepted, a whole number of 1 or more']),
  ];
}

/** Whether the last day of an arm has passed. */
export const isExpired = (until, today = new Date().toISOString().slice(0, 10)) => until < today;

export const intermittentLabel = (key, appeared) => `${key} ${appeared ? 'appeared' : 'absent'}`;

const labelOf = (result, name) => result.labels?.find((label) => label.name === name)?.value;

/** The keys whose defect appeared in one Allure result. */
export const appearedIn = (result) =>
  (result.labels ?? [])
    .filter(({ name, value }) => name === INTERMITTENT_LABEL && / appeared$/.test(value))
    .map(({ value }) => value.replace(/ appeared$/, ''));

/**
 * How often the defect `key` appeared in the executions of the case `identity` among these Allure
 * results: `{ appearances, executions, runsWith, runs }`. An execution without the arm's label did
 * not run to the arm, or ran before it existed, and is not counted. `current` is the execution that
 * is ending, `{ run, appeared }`, which has no result yet.
 */
export function countAppearances(results, { identity, key, current }) {
  const executions = [
    ...results
      .filter((result) => result.testCaseId === identity)
      .flatMap((result) =>
        (result.labels ?? [])
          .filter(({ name, value }) => name === INTERMITTENT_LABEL && value.startsWith(`${key} `))
          .map(({ value }) => ({
            run: labelOf(result, 'run') ?? '',
            appeared: value === intermittentLabel(key, true),
          })),
      ),
    ...(current ? [{ run: current.run ?? '', appeared: current.appeared }] : []),
  ];
  const seen = executions.filter(({ appeared }) => appeared);
  const runsOf = (list) => new Set(list.map(({ run }) => run)).size;
  return {
    appearances: seen.length,
    executions: executions.length,
    runsWith: runsOf(seen),
    runs: runsOf(executions),
  };
}

const countText = ({ appearances, executions, runsWith, runs }) =>
  `${appearances} of ${executions} execution(s), in ${runsWith} of ${runs} run(s)`;

/** The annotation of one execution: what happened in it, the arm's terms and the count so far. */
export const intermittentNote = ({ key, why, appeared, until, limit, count }) =>
  `${intermittentLabel(key, appeared)} (limit ${limit}, until ${until}): ${why}. ` +
  `Seen in ${countText(count)} recorded in this folder.`;

/** An annotation read back, `{ key, appeared, limit, until }`, or null for other text. */
export function readNote(text) {
  const match = /^(\S+) (appeared|absent) \(limit (\d+), until (\d{4}-\d{2}-\d{2})\): /.exec(
    text ?? '',
  );
  return (
    match && {
      key: match[1],
      appeared: match[2] === 'appeared',
      limit: Number(match[3]),
      until: match[4],
    }
  );
}

/**
 * The armed cases of a run, `[{ id, key, limit, until, appearances, executions, over }]`, from
 * `entries` of `{ id, annotations }`, one per execution. `over` says that the run alone passed the
 * limit: in CI each shard counts its own executions, and only the merged report has them all.
 */
export function gapsOfRun(entries) {
  const gaps = new Map();
  for (const { id, annotations } of entries) {
    for (const { type, description } of annotations) {
      const note = type === INTERMITTENT_ANNOTATION ? readNote(description) : null;
      if (!note) continue;
      const { key, limit, until, appeared } = note;
      const name = `${id} ${key}`;
      const gap = gaps.get(name) ?? { id, key, limit, until, appearances: 0, executions: 0 };
      gap.executions += 1;
      if (appeared) gap.appearances += 1;
      gaps.set(name, gap);
    }
  }
  return [...gaps.values()].map((gap) => ({ ...gap, over: gap.appearances > gap.limit }));
}
