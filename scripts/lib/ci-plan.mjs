// What a pipeline runs (ADR 0020): the packs of the active environment of qa-config, each with the
// shards and lanes of its `ci` entry. The GitHub workflow builds its matrices from this and the
// Jenkinsfile its loops, so neither names a pack and adding one is configuring it. It reads files
// with Node alone: the workflow's plan job installs nothing.
import { join } from 'node:path';
import { activeEnvironment } from './qa-config.mjs';

/** The lanes a change may run, in the order one agent runs them: the one that restarts goes last. */
export const CHANGE_LANES = ['a11y', 'visual', 'access', 'web-vitals', 'destructive'];
/** The scan is a job of its own: it starts its copy and is judged by its exit code (ADR 0011). */
export const SCAN_LANE = 'zap';
/** The lanes of the weekly run. */
export const WEEKLY_LANES = ['flake', 'lighthouse', 'zap-active'];
/** The lane whose reports a later run is compared with (ADR 0018). */
export const COMPARED_LANE = 'web-vitals';

export const SUITE_REPORT = 'reports/playwright.json';

/** The report of a lane over one pack. */
export const laneReport = (lane, pack) => `reports/lanes/${lane}-${pack}.json`;

/**
 * The work of an environment's `packs`, by the name of the job that does it. `suite` is
 * `{ pack, shard, total }`, `lane` is `{ pack, lane }`, `zap`, `flake`, `lighthouse`
 * and `attack` (the active scan) are `{ pack }`, and `report` lists the files the quality gate has to find. A job with nothing to do
 * has an empty list.
 */
export function ciPlan(packs) {
  const names = Object.keys(packs);
  const has = (pack, list, lane) => (packs[pack].ci?.[list] ?? []).includes(lane);
  const running = (list, lane) =>
    names.filter((pack) => has(pack, list, lane)).map((pack) => ({ pack }));
  const suite = names.flatMap((pack) => {
    const total = packs[pack].ci?.shards ?? 1;
    return Array.from({ length: total }, (_, index) => ({ pack, shard: index + 1, total }));
  });
  const lane = CHANGE_LANES.flatMap((name) =>
    running('lanes', name).map(({ pack }) => ({ pack, lane: name })),
  );
  return {
    suite,
    lane,
    zap: running('lanes', SCAN_LANE),
    flake: running('weekly', 'flake'),
    lighthouse: running('weekly', 'lighthouse'),
    attack: running('weekly', 'zap-active'),
    report:
      suite.length === 0
        ? []
        : [SUITE_REPORT, ...lane.map((entry) => laneReport(entry.lane, entry.pack))],
  };
}

/** One entry of a plan as a line: `shop 1/4`, `shop a11y`, `shop`, or the report's path. */
export function planLine(entry) {
  if (typeof entry === 'string') return entry;
  const { pack, lane, shard, total } = entry;
  if (shard) return `${pack} ${shard}/${total}`;
  return lane ? `${pack} ${lane}` : pack;
}

/** What a pack's `ci` asks for that its entry or its application cannot give, as messages. */
export function ciProblems(at, pack, entry, { services = {} } = {}) {
  const { lanes = [], weekly = [] } = entry.ci ?? {};
  const problems = [];
  if (lanes.includes('destructive') && !entry.recovery)
    problems.push(`${at}.ci runs the destructive lane, which needs ${at}.recovery`);
  const scans = [SCAN_LANE, 'zap-active'].filter((lane) => [...lanes, ...weekly].includes(lane));
  for (const lane of services[`${pack}-scan`] ? [] : scans)
    problems.push(
      `${at}.ci runs the ${lane} lane, which needs the service ${pack}-scan in apps/${pack}/service/compose.yml`,
    );
  if (weekly.includes('lighthouse') && !entry.performance?.lighthouse)
    problems.push(`${at}.ci runs the lighthouse lane, which needs ${at}.performance.lighthouse`);
  return problems;
}

/** The reports the active environment's plan asks for, under `folder`; null without a folder. */
export function plannedReports(folder, root, env = process.env) {
  if (folder === undefined) return null;
  const { report } = ciPlan(activeEnvironment(root, env).packs);
  if (report.length === 0) throw new Error('the environment plans no run, so there is no report');
  return report.map((file) => join(folder, file));
}
