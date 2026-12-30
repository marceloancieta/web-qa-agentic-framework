import { test } from '../fixtures';
import { knownGap } from '../../../helpers/case-meta';

const engines = ['webkit'];

test('TC-GAPS-01 the same list in both, in another order @regression @known-gap', async () => {
  test.fail(...(await knownGap('BUG-1', 'stays open', { on: ['webkit', 'mobile'] })));
});

test('TC-GAPS-02 everywhere in both, beside another key @regression @known-gap', async () => {
  test.fail(true, await knownGap('BUG-1', 'stays open on webkit'));
});

test('TC-GAPS-03 the cell gives no list @regression @known-gap', async () => {
  test.fail(...(await knownGap('BUG-1', 'stays open', { on: ['webkit'] }))); // expect-finding: known-gap-devices
});

test('TC-GAPS-04 the cell gives another list @regression @known-gap', async () => {
  test.fail(...(await knownGap('BUG-1', 'stays open', { on: ['mobile'] }))); // expect-finding: known-gap-devices
});

test('TC-GAPS-05 the arm gives no list @regression @known-gap', async () => {
  test.fail(true, await knownGap('BUG-1', 'stays open')); // expect-finding: known-gap-devices
});

test('TC-GAPS-06 a name that is no device @regression @known-gap', async () => {
  test.fail(...(await knownGap('BUG-1', 'stays open', { on: ['safari'] }))); // expect-finding: known-gap-devices
});

test('TC-GAPS-07 a device the case leaves out @regression @known-gap @mobile-only', async () => {
  test.fail(...(await knownGap('BUG-1', 'stays open', { on: ['desktop'] }))); // expect-finding: known-gap-devices
});

test('TC-GAPS-08 the list is a constant @regression @known-gap', async () => {
  test.fail(...(await knownGap('BUG-1', 'stays open', { on: engines }))); // expect-finding: known-gap-devices
});

test('TC-GAPS-09 the test does not arm the gap @regression', async () => {
  // test.fail(...(await knownGap('BUG-1', 'in a comment', { on: ['webkit'] })));
});

test('TC-GAPS-10 the cell does not cite the key @regression @known-gap', async () => {
  test.fail(...(await knownGap('BUG-1', 'stays open', { on: ['webkit'] }))); // expect-finding: known-gap-devices
});

test('TC-GAPS-11 two arms of one key are one list @regression @known-gap', async () => {
  test.fail(...(await knownGap('BUG-1', 'stays open', { on: ['webkit'] })));
  test.fail(...(await knownGap('BUG-1', 'stays open', { on: ['device:tablet'] })));
});
