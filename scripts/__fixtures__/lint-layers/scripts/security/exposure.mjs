import https from 'node:https'; // expect-finding: unscoped-request
import { openScope } from '../lib/scoped-client.mjs';

export async function check(root, pack, playwright) {
  const scope = openScope({ root, pack, check: 'exposure' });
  await scope.send('GET', '/server-status');
  await fetch('https://qa.demo.test/server-status'); // expect-finding: unscoped-request
  await playwright.request.newContext(); // expect-finding: unscoped-request
  return https;
}
