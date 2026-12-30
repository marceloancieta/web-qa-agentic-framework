import { meetAndChange } from './settings-meeting';
import { test } from './fake-pack';

test('one', ({ settings, actor }) => meetAndChange(settings, actor));
