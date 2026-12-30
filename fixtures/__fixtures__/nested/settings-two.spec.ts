import { meetAndChange } from './settings-meeting';
import { test } from './fake-pack';

test('two', ({ settings, actor }) => meetAndChange(settings, actor));
