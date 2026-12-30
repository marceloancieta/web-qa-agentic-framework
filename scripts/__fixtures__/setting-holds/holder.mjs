// A process that changes a setting and waits to be killed, or tries to and says why it may not:
// scripts/__tests__/setting-holds.test.mjs starts it. Arguments: the folder, the account.
import { holdAccount, recordPending } from '../../lib/setting-holds.mjs';

const [dir, account] = process.argv.slice(2);
const hold = holdAccount(dir, account, `case of ${process.pid}`);
if (hold.refusal) {
  console.log(JSON.stringify({ refusal: hold.refusal }));
} else {
  recordPending(dir, account, {
    environment: 'shared',
    pack: 'shop',
    role: 'user',
    setting: 'theme',
    by: `case of ${process.pid}`,
    token: hold.token,
  });
  console.log(JSON.stringify({ held: true }));
  setInterval(() => undefined, 1_000);
}
