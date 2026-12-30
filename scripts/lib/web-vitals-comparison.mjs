// Web vitals of a run against those of an earlier one (ADR 0018), for the quality gate.
//
// A measurement is what the `vitals` fixture attaches to a test as `web vitals <route>`: the medians
// of its visits, with the environment, the pack, the route, the role and the budget. The device
// project is the test's own. Two measurements are compared only when environment, pack, route, role,
// kind of session (ADR 0021) and device project agree, metric by metric.
//
// A metric got worse when it grew by more than `review_above_pct` of the previous value and by more
// than its `min_change`. The second condition is what gives small values a meaning: a CLS from 0.001
// to 0.002 doubled, and says nothing. From a previous value of 0 there is no share, so `min_change`
// alone decides.

export const ATTACHMENT_PREFIX = 'web vitals ';

/** The metrics: their name in the attached medians, in a budget and `min_change`, and on screen. */
export const METRICS = [
  { value: 'lcpMs', setting: 'lcp_ms', label: 'LCP', unit: ' ms' },
  { value: 'cls', setting: 'cls', label: 'CLS', unit: '' },
  { value: 'inpMs', setting: 'inp_ms', label: 'INP', unit: ' ms' },
];

const isText = (value) => typeof value === 'string' && value !== '';
const isValue = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/**
 * The measurements of a report's tests: `{ measurements, unnamed }`. `read` returns an attachment's
 * JSON or null. `unnamed` counts the attachments that do not say what they measured, as those
 * written before the fixture recorded the environment, so nothing can be compared with them.
 */
export function measurementsOf(tests, read) {
  const measurements = [];
  let unnamed = 0;
  for (const test of tests) {
    for (const attachment of test.attachments) {
      if (!attachment.name?.startsWith(ATTACHMENT_PREFIX)) continue;
      const data = read(attachment);
      const { environment, pack, route, role, session = 'form' } = data ?? {};
      if (![environment, pack, route, role, test.project].every(isText) || !data.medians) {
        unnamed += 1;
        continue;
      }
      measurements.push({
        environment,
        pack,
        route,
        role,
        session,
        project: test.project,
        passed: test.status === 'expected' || test.status === 'flaky',
        medians: data.medians,
        budget: data.budget ?? {},
      });
    }
  }
  return { measurements, unnamed };
}

const keyOf = (m) =>
  JSON.stringify([m.environment, m.pack, m.route, m.role, m.session ?? 'form', m.project]);
const nameOf = (m) => `${m.route} [${m.project}${m.role === 'anonymous' ? '' : `, ${m.role}`}]`;

/** The measurements by key, and the names of those a run made more than once (`--repeat-each`). */
function byKey(measurements) {
  const found = new Map();
  const repeated = new Map();
  for (const measurement of measurements) {
    const key = keyOf(measurement);
    if (found.has(key)) repeated.set(key, nameOf(measurement));
    found.set(key, measurement);
  }
  for (const key of repeated.keys()) found.delete(key);
  return { found, repeated };
}

/** Whether a metric went from `before` to `now` by more than the share and the smallest change. */
export function gotWorse(before, now, { sharePct, minChange }) {
  // Rounded, so 0.17 - 0.1 is 0.07 and not a hair more.
  const change = Math.round((now - before) * 1e6) / 1e6;
  if (change <= minChange) return false;
  return before === 0 || (change / before) * 100 > sharePct;
}

const changeText = (before, now) =>
  before === 0 ? 'from 0' : `+${Math.round(((now - before) / before) * 100)}%`;

/**
 * Compare a run's measurements with an earlier run's under qa-config `quality_gate.web_vitals`:
 * `{ compared, worse, fresh, gone, unusable }`. `compared` counts metrics; the others are lines for
 * a person: `worse` with both values, `fresh` what the earlier run did not measure, `gone` what only
 * it measured, `unusable` what one of the runs gives no single passing value for.
 */
export function compareVitals(current, previous, { review_above_pct: sharePct, min_change: min }) {
  const now = byKey(current);
  const before = byKey(previous);
  const result = { compared: 0, worse: [], fresh: [], gone: [], unusable: [] };
  for (const name of new Map([...before.repeated, ...now.repeated]).values())
    result.unusable.push(`${name}: measured more than once in a run`);
  for (const [key, measurement] of now.found) {
    if (before.repeated.has(key)) continue;
    const name = nameOf(measurement);
    const earlier = before.found.get(key);
    if (!earlier) {
      result.fresh.push(name);
      continue;
    }
    if (!earlier.passed) {
      result.unusable.push(`${name}: its test failed in the previous run`);
      continue;
    }
    for (const { value, setting, label, unit } of METRICS) {
      const was = earlier.medians[value];
      const is = measurement.medians[value];
      if (!isValue(is)) continue;
      if (!isValue(was)) {
        result.fresh.push(`${name} ${label}`);
        continue;
      }
      result.compared += 1;
      if (!gotWorse(was, is, { sharePct, minChange: min[setting] })) continue;
      const budget = measurement.budget[setting];
      const place =
        budget === undefined
          ? 'no budget'
          : `${is > budget ? 'over its budget of' : 'budget'} ${budget}${unit}`;
      result.worse.push(
        `${name} ${label} ${was}${unit} → ${is}${unit} (${changeText(was, is)}, ${place})`,
      );
    }
  }
  for (const [key, measurement] of before.found)
    if (!now.found.has(key) && !now.repeated.has(key)) result.gone.push(nameOf(measurement));
  return result;
}

/**
 * The `web_vitals` check of the quality gate, `{ name, verdict, detail }`: REVIEW when a metric got
 * worse, PASS when none did, SKIPPED when nothing could be compared. Never FAIL: a budget fails a
 * page in the lane itself. `previous` is `{ run, measurements }`, or `{ reason }` when there is no
 * earlier run to compare with.
 */
export function vitalsCheck(current, previous, settings) {
  const check = (verdict, detail) => ({ name: 'web_vitals', verdict, detail });
  if (current.length === 0) return check('SKIPPED', 'no web vitals measurement in the run');
  if (previous.reason) return check('SKIPPED', `no comparison: ${previous.reason}`);
  const environments = (list) => [...new Set(list.map((m) => m.environment))].sort().join(', ');
  const [ours, theirs] = [environments(current), environments(previous.measurements)];
  if (!current.some((m) => previous.measurements.some((p) => p.environment === m.environment)))
    return check(
      'SKIPPED',
      `no comparison: the previous run measured environment ${theirs}, this one ${ours}`,
    );
  const { compared, worse, fresh, gone, unusable } = compareVitals(
    current,
    previous.measurements,
    settings,
  );
  const notes = [
    ...(fresh.length ? [`new, not compared: ${fresh.join(', ')}`] : []),
    ...(gone.length ? [`no longer measured: ${gone.join(', ')}`] : []),
    ...(unusable.length ? [`not compared: ${unusable.join(', ')}`] : []),
  ];
  const against = `${compared} metric(s) compared with run ${previous.run ?? '(no id)'}`;
  if (compared === 0) return check('SKIPPED', ['no comparison', ...notes].join('; '));
  const verdict = worse.length
    ? `worse by more than ${settings.review_above_pct}%: ${worse.join(', ')}`
    : `none worse by more than ${settings.review_above_pct}% and its smallest change`;
  return check(worse.length ? 'REVIEW' : 'PASS', [`${against}; ${verdict}`, ...notes].join('; '));
}
