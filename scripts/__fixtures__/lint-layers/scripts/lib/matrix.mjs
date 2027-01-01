import { openScope } from './scoped-client.mjs';

// A check outside scripts/security/ is known by the client it imports.
export const open = (root, pack) => openScope({ root, pack, check: 'authorization' });
export const ping = () => fetch('https://qa.demo.test/'); // expect-finding: unscoped-request
