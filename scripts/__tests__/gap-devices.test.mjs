import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REPO_ROOT } from '../lib/cli.mjs';
import { deviceProjects } from '../lib/devices.mjs';
import {
  deviceListProblems,
  deviceOfProject,
  existsOn,
  joinDevices,
  parseDefects,
  sameDevices,
} from '../lib/gap-devices.mjs';

const CATALOG = deviceProjects(REPO_ROOT);
const on = (list) => CATALOG.filter((project) => existsOn(list, project)).map((p) => p.name);

test('a list holds on the projects that match any of its names; no list holds on all', () => {
  assert.deepEqual(on(['desktop-firefox']), ['desktop-firefox']);
  assert.deepEqual(on(['firefox', 'mobile-chrome']), ['desktop-firefox', 'mobile-chrome']);
  assert.ok(on(['webkit']).includes('mobile-safari'));
  assert.ok(!on(['webkit']).includes('mobile-chrome'));
  assert.deepEqual(on(['tablet']), ['tablet', 'tablet-landscape'], 'the form factor');
  assert.deepEqual(on(['device:tablet']), ['tablet'], 'the project alone');
  assert.deepEqual(
    on(null),
    CATALOG.map((p) => p.name),
  );
});

test('a list names something that exists', () => {
  assert.deepEqual(deviceListProblems(['webkit', 'mobile', 'device:tablet'], CATALOG), []);
  assert.match(deviceListProblems(['webkit', 'safari'], CATALOG)[0], /^"safari" is not/);
  assert.equal(deviceListProblems(['device:webkit'], CATALOG).length, 1, 'a browser is no project');
  for (const broken of [[], 'webkit', null, [1]])
    assert.match(deviceListProblems(broken, CATALOG)[0], /must name at least one/);
});

test('a Defect cell gives its keys, each with its devices', () => {
  assert.deepEqual(parseDefects(''), []);
  assert.deepEqual(parseDefects('LOCAL-3'), [{ key: 'LOCAL-3', on: null }]);
  assert.deepEqual(parseDefects('LOCAL-3 (webkit, mobile), #7,LOCAL-9(tablet)'), [
    { key: 'LOCAL-3', on: ['webkit', 'mobile'] },
    { key: '#7', on: null },
    { key: 'LOCAL-9', on: ['tablet'] },
  ]);
  assert.deepEqual(parseDefects('LOCAL-3 ()'), [{ key: 'LOCAL-3', on: [] }]);
});

test('lists compare in any order and join; one arm without a list holds everywhere', () => {
  assert.ok(sameDevices(['a', 'b'], ['b', 'a', 'a']));
  assert.ok(sameDevices(null, null));
  assert.ok(!sameDevices(['a'], null));
  assert.deepEqual(joinDevices([['a'], ['b', 'a']]), ['a', 'b']);
  assert.equal(joinDevices([['a'], null]), null);
  assert.equal(joinDevices([]), null);
});

test("a pack's project gives its device, by the longest name, with or without a locale", () => {
  const device = (project) => deviceOfProject(project, 'shop', CATALOG)?.name;
  assert.equal(device('shop-mobile-chrome'), 'mobile-chrome');
  assert.equal(device('shop-mobile-chrome-landscape'), 'mobile-chrome-landscape');
  assert.equal(device('shop-mobile-chrome-ar-sa'), 'mobile-chrome');
  assert.equal(device('shop-admin'), undefined);
});
