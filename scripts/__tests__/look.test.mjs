// The command of a look (scripts/look.mjs): its steps, what it refuses before a browser starts, and
// what it prints. What the look does to a page is in helpers/__tests__/look.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib/cli.mjs';
import { parseStep } from '../lib/look-steps.mjs';
import { activeEnvironment, packVariable } from '../lib/qa-config.mjs';
import { planLook, summary } from '../look.mjs';

test('a step names one action on one control', () => {
  assert.deepEqual(parseStep('click button "Filters"'), {
    action: 'click',
    role: 'button',
    name: 'Filters',
  });
  assert.deepEqual(parseStep(String.raw`hover link "The \"new\" one"`), {
    action: 'hover',
    role: 'link',
    name: 'The "new" one',
  });
  assert.deepEqual(parseStep('fill searchbox "Find with" with juice with ice'), {
    action: 'fill',
    role: 'searchbox',
    name: 'Find with',
    value: 'juice with ice',
  });
  assert.deepEqual(parseStep('select combobox "Sort by" option Price (low)'), {
    action: 'select',
    role: 'combobox',
    name: 'Sort by',
    value: 'Price (low)',
  });
  assert.deepEqual(parseStep('press Escape'), { action: 'press', value: 'Escape' });
  for (const wrong of ['click "Filters"', 'click button Filters', 'drag row "1"', 'press', ''])
    assert.throws(() => parseStep(wrong), /a step is one of/, wrong);
});

test('a look is planned from the pack and the environment, or refused with what to do', () => {
  const root = mkdtempSync(join(tmpdir(), 'look-'));
  try {
    mkdirSync(join(root, 'helpers'));
    cpSync(
      join(REPO_ROOT, 'helpers', 'device-projects.json'),
      join(root, 'helpers', 'device-projects.json'),
    );
    mkdirSync(join(root, 'apps', 'shop'), { recursive: true });
    writeFileSync(
      join(root, 'apps', 'shop', 'app.json'),
      JSON.stringify({ name: 'shop', app_map: { routes: ['/'], exclude: ['^/logout'] } }),
    );
    writeFileSync(
      join(root, 'qa-config.json'),
      JSON.stringify({
        app: {
          default_environment: 'local',
          environments: {
            [process.env.QA_ENV || 'local']: {
              packs: {
                shop: {
                  base_url: 'http://127.0.0.1:9',
                  actors: {
                    customer: { account: 'provisioned' },
                    guest: { session: 'simulated' },
                  },
                },
              },
            },
          },
        },
      }),
    );
    const plan = (...args) =>
      planLook(['--pack', 'shop', ...args], { root, now: new Date('2026-12-30T10:20:30Z') });
    assert.deepEqual(plan('--route', '/orders', '--step', 'press Tab'), {
      pack: 'shop',
      role: null,
      route: '/orders',
      device: 'desktop-chromium',
      headed: false,
      steps: [{ text: 'press Tab', step: { action: 'press', value: 'Tab' } }],
      dir: join(root, 'reports', 'look', '2026-12-30T102030-shop'),
    });
    assert.equal(plan('--route', '/orders', '--actor', 'guest').role, 'guest');
    assert.equal(plan('--route', '/orders', '--actor', 'anonymous').role, null);
    assert.throws(() => plan('--route', '/orders', '--actor', 'customer'), /no signed-in state/);
    assert.throws(() => plan('--route', '/orders', '--actor', 'boss'), /the roles are customer, g/);
    assert.throws(() => plan('--route', '/logout'), /app_map\.exclude/);
    assert.throws(() => plan('--route', 'https://elsewhere.test/'), /a path inside/);
    assert.throws(() => plan('--route', '//elsewhere.test/'), /a path inside/);
    assert.throws(() => plan('--route', 'C:/Program Files/Git/orders'), /MSYS_NO_PATHCONV/);
    assert.throws(() => plan('--route', '/', '--device', 'watch'), /no device project/);
    assert.throws(() => plan('--route', '/', '--step', 'save'), /a step is one of/);
    assert.throws(() => plan(), /are required/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the summary names what was blocked and why the look stopped', () => {
  const result = {
    pack: 'shop',
    environment: 'local',
    role: 'customer',
    session: 'saved',
    device: 'desktop-chromium',
    views: [{ after: 'open /', route: '/', title: 'Shop', tree: '01.aria.yml', picture: '01.png' }],
    requests: [],
    blocked_writes: ['PUT /api/orders/:id'],
    blocked_origins: ['https://api.shop.test'],
    redirected_to: [],
    unanswered: [],
    not_followed: [],
  };
  const text = summary(result, 'reports/look/x').join('\n');
  assert.match(text, /as customer \(saved session\)/);
  assert.match(text, /none sent:\n {4}PUT \/api\/orders\/:id/);
  assert.match(text, /app_map\.read_origins/);
  assert.doesNotMatch(text, /stopped|redirect|simulated/);
  assert.match(summary({ ...result, error: 'why' }, 'x').join('\n'), /stopped: why/);
});

// The whole command, so what only a run loads (the pack's own fixtures) is loaded here too.
const packs = Object.keys(activeEnvironment(REPO_ROOT).packs ?? {}).filter((pack) =>
  existsSync(join(REPO_ROOT, 'apps', pack, 'fixtures.ts')),
);
const noPack = packs.length === 0 && 'this project has no configured pack';
test(
  'the command looks at a page of a pack and prints what it kept',
  { skip: noPack },
  async () => {
    const hits = [];
    const server = createServer((request, response) => {
      hits.push(`${request.method} ${request.url}`);
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(
        '<!doctype html><title>Shop</title><h1>Shop</h1>' +
          `<button onclick="fetch('/saved', { method: 'POST' }).catch(() => {})">Save</button>`,
      );
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const [pack] = packs;
    const kept = join(REPO_ROOT, 'reports', 'look');
    const before = new Set(existsSync(kept) ? readdirSync(kept) : []);
    try {
      const args = ['--pack', pack, '--route', '/a-page', '--step', 'click button "Save"'];
      const run = spawn(process.execPath, [join(REPO_ROOT, 'scripts', 'look.mjs'), ...args], {
        env: {
          ...process.env,
          [packVariable(pack, 'BASE_URL')]: `http://127.0.0.1:${server.address().port}`,
        },
      });
      let said = '';
      for (const stream of [run.stdout, run.stderr]) stream.on('data', (chunk) => (said += chunk));
      const code = await new Promise((resolve) => run.on('close', resolve));
      assert.equal(code, 0, said);
      assert.match(said, /open \/a-page: \/a-page "Shop" {2}01\.aria\.yml, 01\.png/);
      assert.match(said, /none sent:\n {4}POST \/saved/);
      assert.ok(hits.includes('GET /a-page'));
      assert.ok(!hits.some((hit) => hit.startsWith('POST')), 'the write reached the server');
    } finally {
      server.closeAllConnections();
      server.close();
      for (const name of existsSync(kept) ? readdirSync(kept) : [])
        if (!before.has(name) && name.endsWith(`-${pack}`))
          rmSync(join(kept, name), { recursive: true, force: true });
    }
  },
);
