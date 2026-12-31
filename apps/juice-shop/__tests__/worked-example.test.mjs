// Juice Shop is the worked example: what scaffold-app writes for a new pack is what this one holds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { planOptions, scaffoldFiles } from '../../../scripts/scaffold-app.mjs';

const plan = planOptions({ name: 'book-store', 'base-url': 'http://localhost:8080/' });

for (const spec of ['specs/a11y/sweep.spec.ts', 'specs/security/headers.spec.ts'])
  test(`the skeleton of a new pack writes ${spec} as this pack has it`, () => {
    const written = Object.fromEntries(scaffoldFiles(plan))[`apps/book-store/${spec}`];
    const worked = readFileSync(join(import.meta.dirname, '..', spec), 'utf8');
    assert.equal(written.replace("'book-store'", "'juice-shop'"), worked.replace(/\r\n/g, '\n'));
  });
