import { test } from '../fixtures';
import { knownGap } from '../../../helpers/case-meta';
import { intermittentGap } from '../../../helpers/intermittent-gap';

const terms = { until: '2999-12-31', limit: 3 };

test('TC-GAPS-13 armed for a defect that comes and goes @regression @intermittent-gap', async () => {
  await intermittentGap('BUG-1', 'comes late', { error: 'rows' }, { until: '2999-12-31', limit: 3 });
});

test('TC-GAPS-14 the same on one engine @regression @intermittent-gap', async () => {
  await intermittentGap('BUG-1', 'comes late', { error: 'rows' }, { until: '2999-12-31', limit: 3, on: ['webkit'] });
});

test('TC-GAPS-15 the tag without the arm @regression @intermittent-gap', async () => { // expect-finding: intermittent-gap
  // intermittentGap('BUG-1', 'in a comment')
});

test('TC-GAPS-16 the arm without the tag @regression', async () => {
  await intermittentGap('BUG-1', 'comes late', { error: 'rows' }, { until: '2999-12-31', limit: 3 }); // expect-finding: intermittent-gap
});

test('TC-GAPS-17 a day that does not exist @regression @intermittent-gap', async () => {
  await intermittentGap('BUG-1', 'comes late', { error: 'rows' }, { until: '2999-02-31', limit: 3 }); // expect-finding: intermittent-gap
});

test('TC-GAPS-18 no limit @regression @intermittent-gap', async () => {
  await intermittentGap('BUG-1', 'comes late', { error: 'rows' }, { until: '2999-12-31' }); // expect-finding: intermittent-gap
});

test('TC-GAPS-19 terms from a constant @regression @intermittent-gap', async () => {
  await intermittentGap('BUG-1', 'comes late', { error: 'rows' }, terms); // expect-finding: intermittent-gap, known-gap-devices
});

test('TC-GAPS-20 both arms in one case @regression @known-gap @intermittent-gap', async () => {
  await intermittentGap('BUG-1', 'comes late', { error: 'rows' }, { until: '2999-12-31', limit: 3 }); // expect-finding: intermittent-gap
  test.fail(true, await knownGap('BUG-1', 'stays open'));
});

test('TC-GAPS-21 another list of devices than the cell @regression @intermittent-gap', async () => {
  await intermittentGap('BUG-1', 'comes late', { error: 'rows' }, { until: '2999-12-31', limit: 3, on: ['webkit'] }); // expect-finding: known-gap-devices
});
