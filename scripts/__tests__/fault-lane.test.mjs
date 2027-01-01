import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  caseGrep,
  faultEnvironment,
  judgeRun,
  loadDeclarations,
  planFaultLane,
  runFaultLane,
  selectedCases,
  selectRuns,
} from '../fault-lane.mjs';
import { REPO_ROOT } from '../lib/cli.mjs';
import { deviceProjects } from '../lib/devices.mjs';
import { faultRunProblems, parseFaults, standInFor, standInValue } from '../lib/faults.mjs';
import { faultRunReasons } from '../quality-gate.mjs';

const CATALOG = deviceProjects(REPO_ROOT);
const RUN = {
  name: 'broken-cart',
  why: 'Remove does nothing.',
  stand_in: { customer: 'broken' },
  fails: { 'TC-CART-04': 'the row stays' },
  passes: ['TC-CART-01'],
};
const TESTS = [
  { id: 'TC-CART-01', tags: ['@smoke'] },
  { id: 'TC-CART-04', tags: ['@regression'] },
  { id: 'TC-CART-05', tags: ['@regression', '@known-gap'] },
];
const parse = (...runs) => parseFaults(JSON.stringify({ runs }, null, 2), 'apps/shop/faults.json');
const messages = ({ problems }) => problems.map((p) => p.message).join('\n');

test('a declaration is read with the line of each run and case', () => {
  const { runs, problems } = parse(RUN, { ...RUN, name: 'other' });
  assert.deepEqual(problems, []);
  assert.deepEqual(
    runs.map((run) => run.name),
    ['broken-cart', 'other'],
  );
  assert.equal(runs[0].line, 4);
  assert.equal(runs[0].lineOf('TC-CART-04'), 10);
  assert.ok(runs[1].lineOf('TC-CART-04') > runs[1].line, 'the second run has lines of its own');
});

test('a declaration that breaks its format is refused with the reason', () => {
  assert.match(messages(parseFaults('{')), /not JSON/);
  assert.match(messages(parseFaults('{"runs": []}')), /at least one run/);
  assert.match(messages(parseFaults('[]')), /at least one run/);
  const cases = [
    [{ name: 'Broken Cart' }, /`name` must be/],
    [{ why: ' ' }, /`why` must say/],
    [{ stand_in: {} }, /`stand_in` must map/],
    [{ stand_in: { customer: 'customer' } }, /stands in for itself/],
    [{ stand_in: { customer: 'a,b=c' } }, /not an actor name/],
    [{ fails: {} }, /`fails` must name/],
    [{ fails: ['TC-CART-04'] }, /`fails` must name|not a case id/],
    [{ fails: { 'TC-CART-04': '' } }, /must say what it notices/],
    [{ fails: { 'cart 4': 'x' } }, /"cart 4" is not a case id/],
    [{ passes: [] }, /`passes` must name a case that still passes/],
    [{ passes: ['TC-CART-04'] }, /cannot both fail and pass/],
    [{ passes: ['TC-CART-01', 'TC-CART-01'] }, /listed twice/],
    [{ expected: 1 }, /unknown key "expected"/],
  ];
  for (const [change, expected] of cases) {
    const parsed = parse({ ...RUN, ...change });
    assert.match(messages(parsed), expected, JSON.stringify(change));
    assert.deepEqual(parsed.runs, [], 'a broken run is never started');
  }
  assert.match(messages(parse(RUN, RUN)), /used twice/);
});

test('a run names only actors and cases that exist and can be judged', () => {
  const [run] = parse({ ...RUN, passes: ['TC-CART-01', 'TC-CART-05', 'TC-CART-09'] }).runs;
  const found = faultRunProblems(run, { tests: TESTS, actors: ['customer'], source: 'x.json' });
  assert.deepEqual(
    found.map((p) => p.message.replace(/^run "broken-cart": /, '').split(':')[0]),
    [
      'actor "broken" is not one of the pack\'s actors in x.json',
      'TC-CART-05 is @known-gap and cannot be in a fault run',
      "TC-CART-09 has no test in the pack's specs",
    ],
  );
  const [nowhere] = parse({ ...RUN, on: ['safari'] }).runs;
  const actors = ['customer', 'broken'];
  const devices = faultRunProblems(nowhere, { tests: TESTS, actors, catalog: CATALOG });
  assert.match(devices[0].message, /`on`: "safari" is not a device project/);
  const [sound] = parse(RUN).runs;
  assert.deepEqual(faultRunProblems(sound, { tests: TESTS, actors: ['customer', 'broken'] }), []);
});

test('an actor only the configuration of this machine has is a problem that names both files', () => {
  const [run] = parse(RUN).runs;
  const found = (localActors) =>
    faultRunProblems(run, {
      tests: TESTS,
      actors: [],
      source: 'qa-config.example.json',
      local: { source: 'qa-config.json', actors: localActors },
    }).map((problem) => problem.message);
  const [customer, broken] = found(['broken']);
  assert.match(broken, /in qa-config\.example\.json: \(none\)\. qa-config\.json has it, but/);
  assert.match(broken, /the one every checkout has: add the actor there$/);
  assert.match(customer, /\(none\)$/, 'one that no file has is only missing');
});

test('the stand-in replaces only the actor it names, and only in a fault run', () => {
  const value = standInValue({ customer: 'broken', admin: 'other' });
  assert.equal(standInFor('customer', value), 'broken');
  assert.equal(standInFor('admin', value), 'other');
  assert.equal(standInFor('broken', value), 'broken');
  assert.equal(standInFor('customer', undefined), 'customer');
  assert.equal(standInFor('customer', ''), 'customer');
  assert.throws(() => standInFor('customer', 'broken'), /<actor>=<stand-in>/);
});

test('the lane takes its own options and no other of Playwright', () => {
  assert.deepEqual(planFaultLane(['--', '--pack', 'shop', '--run=a', '--workers', '2']), {
    packs: ['shop'],
    runs: ['a'],
    projects: [],
    forwarded: ['--workers=2'],
  });
  for (const option of ['--retries=2', '--reporter=json', '--grep=x', 'specs/cart'])
    assert.ok(planFaultLane([option]).refusal, option);
});

test('the grep takes the declared ids, never a longer one', () => {
  const grep = new RegExp(caseGrep(['TC-CART-01', 'TC-CART-10']), 'i');
  assert.ok(grep.test('apps/shop cart.spec.ts TC-CART-01 adds @smoke'));
  assert.ok(!grep.test('TC-CART-101 other'));
  assert.ok(!grep.test('X-TC-CART-01 other'));
});

const ENVIRONMENT = {
  source: 'qa-config.example.json',
  name: 'local',
  packs: {
    shop: {
      base_url: 'http://localhost:1',
      actors: {
        customer: { account: 'provisioned' },
        broken: { account: 'existing', username_env: 'SHOP_BROKEN_USER', password_env: 'SHOP_PW' },
      },
    },
  },
};
const SET = { SHOP_BROKEN_USER: 'someone', SHOP_PW: 'something' };
const declared = (...runs) => [{ pack: 'shop', faults: parse(...runs), tests: TESTS }];
const choose = (args, over = {}) =>
  selectRuns(planFaultLane(args), {
    packs: ['shop', 'shop-admin'],
    declared: declared(RUN),
    environment: ENVIRONMENT,
    env: SET,
    ...over,
  });

test('the runs are chosen by pack and name; what does not exist is refused', () => {
  assert.equal(choose([]).runs.length, 1);
  assert.equal(
    choose(['--run', 'b'], { declared: declared(RUN, { ...RUN, name: 'b' }) }).runs[0].run.name,
    'b',
  );
  assert.match(choose(['--run', 'b']).refusals[0], /no fault run "b": broken-cart/);
  assert.match(choose(['--pack', 'nope']).refusals[0], /no pack "nope"/);
  assert.match(choose(['--pack', 'shop-admin']).refusals[1], /declares no fault run/);
  assert.match(
    choose([], { declared: declared({ ...RUN, stand_in: { customer: 'ghost' } }) }).refusals[0],
    /faults\.json:\d+ .*actor "ghost" is not one/,
  );
});

test('a pack the environment lacks is left out, or refused when asked for', () => {
  const { shop } = ENVIRONMENT.packs;
  const environment = { ...ENVIRONMENT, name: 'ci', packs: { 'shop-admin': shop } };
  const all = choose([], { environment });
  assert.deepEqual(all.runs, []);
  assert.equal(all.notes.length, 1);
  assert.match(all.notes[0], /^left out, with no entry in app\.environments\.ci\.packs .*: shop$/);
  for (const args of [
    ['--pack', 'shop'],
    ['--project', 'shop-*'],
  ])
    assert.match(
      choose(args, { environment }).refusals[0],
      /has no app\.environments\.ci\.packs\.shop/,
    );
  const none = choose([], { environment: { ...environment, packs: {} } });
  assert.match(none.refusals[0], /configures none of the repository's packs/);
});

test('a variable that is not set is named, and no value is', () => {
  const { refusals } = choose([], { env: { SHOP_PW: 'never-shown', SHOP_BROKEN_USER: ' ' } });
  assert.equal(refusals.length, 1);
  assert.match(refusals[0], /Actor "broken" of shop needs .* SHOP_BROKEN_USER, which is not set/);
  assert.doesNotMatch(refusals[0], /never-shown/);
});

const DESKTOP = 'shop-desktop-chromium';
const ASSERTION = 'Error: expect(locator).toHaveText(expected) failed';

/** One test of a JSON report; `status` is its attempt's. */
const ran = (id, status, { message, project = DESKTOP, outcome, file, expectedStatus } = {}) => ({
  title: `${id} does something @regression`,
  file: 'apps/shop/specs/cart.spec.ts',
  tags: ['regression'],
  tests: [
    {
      projectName: project,
      status: outcome ?? (status === 'passed' ? 'expected' : 'unexpected'),
      expectedStatus: expectedStatus ?? 'passed',
      annotations: [],
      results: [
        {
          status,
          errors: message
            ? [{ message, location: { file: file ?? 'apps/shop/specs/cart.spec.ts', line: 9 } }]
            : [],
          attachments: [],
        },
      ],
    },
  ],
});
const reportOf = (...specs) => ({ suites: [{ title: 'cart.spec.ts', specs }] });
const PAIRS = [
  { id: 'TC-CART-01', project: DESKTOP },
  { id: 'TC-CART-04', project: DESKTOP },
];
const [DECLARED] = parse(RUN).runs;
const judge = (report, pairs = PAIRS) => judgeRun(DECLARED, pairs, report);
const control = ran('TC-CART-01', 'passed');
const detection = ran('TC-CART-04', 'failed', { message: ASSERTION });

test('a run passes when the expected case failed by its assertion and the control passed', () => {
  const verdict = judge(reportOf(control, detection));
  assert.equal(verdict.ok, true);
  assert.deepEqual(verdict.lines, [
    `detected: TC-CART-04 (${DESKTOP}): the row stays`,
    `  the assertion: ${ASSERTION} at apps/shop/specs/cart.spec.ts:9`,
    `still passing, as declared: TC-CART-01 (${DESKTOP})`,
  ]);
});

test('a case that stops failing no longer detects its fault, on any one project', () => {
  const none = judge(reportOf(control, ran('TC-CART-04', 'passed')));
  assert.equal(none.ok, false);
  assert.match(none.lines[0], /no longer detects its fault: TC-CART-04/);
  const phone = 'shop-mobile-chrome';
  const both = judge(
    reportOf(
      control,
      detection,
      ran('TC-CART-01', 'passed', { project: phone }),
      ran('TC-CART-04', 'passed', { project: phone }),
    ),
    [...PAIRS, ...PAIRS.map(({ id }) => ({ id, project: phone }))],
  );
  assert.equal(both.ok, false);
  assert.ok(both.lines.includes(`no longer detects its fault: TC-CART-04 (${phone})`));
});

test('a failure that is not an assertion of the case proves nothing', () => {
  const failures = {
    connection: { message: 'Error: page.goto: net::ERR_CONNECTION_REFUSED at x' },
    locator: { message: 'TimeoutError: locator.click: Timeout 1000ms exceeded.' },
    fixture: { message: ASSERTION, file: 'fixtures/index.ts' },
    unknown: { message: 'Error: something else' },
    // A defect candidate of the triage, and still not an assertion the case makes.
    health: {
      message: 'Error: The page health guard found 1 problem(s):\n  console-error: boom',
      file: 'fixtures/index.ts',
    },
  };
  for (const [name, options] of Object.entries(failures)) {
    const verdict = judge(reportOf(control, ran('TC-CART-04', 'failed', options)));
    assert.equal(verdict.ok, false, name);
    assert.match(verdict.lines.at(-1), /proves nothing: TC-CART-04 .*own assertion/, name);
  }
  const timeout = judge(reportOf(control, ran('TC-CART-04', 'timedOut', { message: ASSERTION })));
  assert.equal(timeout.ok, false, 'the test ran out of time while an assertion waited');
  assert.match(timeout.lines.at(-1), /\(timedOut\)/);
  const flaky = judge(
    reportOf(control, ran('TC-CART-04', 'failed', { message: ASSERTION, outcome: 'flaky' })),
  );
  assert.equal(flaky.ok, false, 'a flaky result');
  const armed = judge(
    reportOf(
      control,
      ran('TC-CART-04', 'failed', {
        message: ASSERTION,
        outcome: 'expected',
        expectedStatus: 'failed',
      }),
    ),
  );
  assert.match(armed.lines.at(-1), /expects its own failure/);
  assert.equal(armed.ok, false);
});

test('a control that fails, or is missing, takes the proof away', () => {
  const broken = judge(reportOf(ran('TC-CART-01', 'failed', { message: ASSERTION }), detection));
  assert.equal(broken.ok, false);
  assert.match(broken.lines.at(-1), /TC-CART-01 .* must pass here and did not/);
  const alone = judge(reportOf(detection), PAIRS.slice(1));
  assert.equal(alone.ok, false);
  assert.ok(alone.lines.some((l) => /TC-CART-01 is not selected/.test(l)));
  assert.ok(alone.lines.some((l) => /runs no case that must pass/.test(l)));
});

test('a skipped or absent case, a preflight and an outside error prove nothing', () => {
  const skipped = judge(reportOf(control, ran('TC-CART-04', 'skipped', { outcome: 'skipped' })));
  assert.equal(skipped.ok, false);
  assert.match(skipped.lines.at(-1), /did not run: TC-CART-04/);
  const absent = judge(reportOf(control));
  assert.match(absent.lines.at(-1), /did not run: TC-CART-04/);
  const preflight = ran('the application answers', 'failed', {
    message: 'Error: does not answer',
    project: 'preflight-shop',
  });
  const down = judge(reportOf(preflight));
  assert.equal(down.ok, false);
  assert.match(down.lines[0], /preflight-shop\) failed: environment/);
  const outside = judge({ ...reportOf(control, detection), errors: [{ message: 'teardown' }] });
  assert.equal(outside.ok, false);
  assert.match(outside.lines.at(-1), /errors outside any test: 1/);
});

const LISTING = [
  'Listing tests:',
  `  [preflight-shop] › fixtures/preflight.setup.ts:29:6 › the application answers`,
  `  [${DESKTOP}] › apps/shop/specs/cart.spec.ts:5:1 › the cart › TC-CART-01 adds @smoke`,
  `  [${DESKTOP}] › apps/shop/specs/cart.spec.ts:9:1 › TC-CART-04 removes @regression`,
  '  [shop-admin-desktop-chromium] › apps/shop-admin/specs/a.spec.ts:5:1 › TC-CART-04 other @smoke',
].join('\n');

test('the listing gives the declared cases, under a describe too', () => {
  const listed = [
    { project: 'a', title: 'x.spec.ts:1:1 › the cart › TC-CART-01 adds' },
    { project: 'a', title: 'x.spec.ts:2:1 › mentions TC-CART-04' },
  ];
  assert.deepEqual(selectedCases(listed, ['TC-CART-01', 'TC-CART-04']), [
    { project: 'a', id: 'TC-CART-01' },
  ]);
});

function fakeIo({ report, listing = LISTING, status = 1, over = {} } = {}) {
  const lines = [];
  const calls = [];
  return {
    lines,
    calls,
    root: REPO_ROOT,
    env: { ...SET, QA_JSON_REPORT: 'reports/playwright.json' },
    out: { log: (line) => lines.push(line), error: (line) => lines.push(line) },
    playwright(args, env) {
      calls.push({ args, env });
      return args.includes('--list')
        ? { status: 0, stdout: listing, stderr: '' }
        : { status, signal: null };
    },
    readJson: () => report ?? null,
    remove: () => {},
    packs: () => ['shop', 'shop-admin'],
    declared: () => declared(RUN),
    environment: () => ENVIRONMENT,
    ...over,
  };
}
const lane = (io, args = []) => runFaultLane(planFaultLane(args), io);

test('the lane passes on the expected failures, on the projects of its own pack only', () => {
  const io = fakeIo({ report: reportOf(control, detection) });
  assert.equal(lane(io), 0, io.lines.join('\n'));
  const [, run] = io.calls;
  assert.deepEqual(
    run.args.filter((arg) => arg.startsWith('--project')),
    [`--project=${DESKTOP}`],
  );
  assert.ok(run.args.includes('--retries=0'));
  assert.equal(run.env.QA_FAULT_STAND_INS, 'customer=broken');
});

test('a run that names its devices takes only their projects, and says so when there is none', () => {
  const listing = [DESKTOP, 'shop-mobile-safari']
    .flatMap((project) =>
      ['TC-CART-01 adds', 'TC-CART-04 removes'].map(
        (title) => `  [${project}] › cart.spec.ts:1:1 › ${title}`,
      ),
    )
    .join('\n');
  const over = (on) => ({ declared: () => declared({ ...RUN, on }) });
  const io = fakeIo({ report: reportOf(control, detection), listing, over: over(['chromium']) });
  assert.equal(lane(io), 0, io.lines.join('\n'));
  assert.deepEqual(
    io.calls[1].args.filter((arg) => arg.startsWith('--project')),
    [`--project=${DESKTOP}`],
  );
  const absent = fakeIo({ listing, over: over(['firefox']) });
  assert.equal(lane(absent), 1);
  assert.equal(absent.calls.length, 1, 'nothing ran');
  assert.match(absent.lines.at(-1), /none of its cases .*its fault exists on firefox only/);
});

test('the lane fails when Playwright was cut short, wrote no report or selected nothing', () => {
  const cut = fakeIo({ report: reportOf(control, detection), status: 130 });
  assert.equal(lane(cut), 1);
  assert.ok(cut.lines.some((line) => /did not finish \(exit 130\)/.test(line)));
  assert.equal(lane(fakeIo()), 1);
  const empty = fakeIo({ listing: 'Listing tests:\nTotal: 0 tests' });
  assert.equal(lane(empty), 1);
  assert.equal(empty.calls.length, 1, 'nothing ran');
});

test('the lane says so when nothing is declared, and runs nothing when it refuses', () => {
  const none = fakeIo({ over: { declared: () => [] } });
  assert.equal(lane(none), 0);
  assert.match(none.lines.at(-1), /declares a fault run; nothing ran/);
  const refused = fakeIo({ over: { env: {} } });
  assert.equal(lane(refused), 2);
  assert.equal(lane(refused, ['--retries=1']), 2);
  assert.equal(refused.calls.length + none.calls.length, 0);
});

test('every run is judged, and one that fails fails the lane', () => {
  const reports = [reportOf(control, ran('TC-CART-04', 'passed')), reportOf(control, detection)];
  const io = fakeIo({
    over: {
      declared: () => declared(RUN, { ...RUN, name: 'second' }),
      readJson: () => reports.shift(),
    },
  });
  assert.equal(lane(io), 1);
  assert.ok(io.lines.some((line) => /shop\/second: every expected case failed/.test(line)));
});

test('the results of a fault run reach neither the quality gate nor test management', () => {
  const env = faultEnvironment(DECLARED, join('reports', 'faults', 'shop-broken-cart'), {
    QA_JSON_REPORT: 'reports/playwright.json',
    QA_BLOB_REPORT: '1',
    QA_JUNIT_REPORT: 'junit.xml',
    QA_RETRIES: '2',
    QA_DESTRUCTIVE: '1',
  });
  assert.deepEqual(Object.keys(env).sort(), [
    'PLAYWRIGHT_HTML_OUTPUT_DIR',
    'QA_FAULT_STAND_INS',
    'QA_JSON_REPORT',
  ]);
  assert.match(env.QA_JSON_REPORT, /faults[\\/]shop-broken-cart[\\/]report\.json$/);

  // helpers/__tests__/run-options.spec.ts checks that such a run writes no Allure results.
  const report = { config: { metadata: { runId: 'a', standIns: 'customer=broken' } }, suites: [] };
  assert.match(faultRunReasons([report])[0], /fault run \(customer=broken\)/);
  assert.deepEqual(faultRunReasons([{ config: { metadata: { runId: 'a' } } }, {}]), []);
  const file = join(mkdtempSync(join(tmpdir(), 'fault-gate-')), 'report.json');
  writeFileSync(file, JSON.stringify(report));
  const gate = spawnSync(
    process.execPath,
    [join(REPO_ROOT, 'scripts', 'quality-gate.mjs'), '--report', file],
    { encoding: 'utf8' },
  );
  assert.equal(gate.status, 1);
  assert.match(gate.stderr, /report refused: it is of a fault run/);
});

test('no CI gate reads the fault reports', () => {
  for (const file of ['.github/workflows/ci.yml', 'Jenkinsfile'])
    assert.doesNotMatch(
      readFileSync(join(REPO_ROOT, file), 'utf8'),
      /reports\/faults|lanes:faults/,
    );
});

test("the repository's own declarations are sound", () => {
  for (const { faults } of loadDeclarations()) assert.deepEqual(faults.problems, []);
});
