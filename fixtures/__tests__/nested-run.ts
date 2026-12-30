// Runs a suite of fixtures/__fixtures__/nested/ in a Playwright process of its own and returns what
// its report says of each case.

import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { REPO_ROOT } from '../../helpers/config';

interface JsonSuite {
  suites?: JsonSuite[];
  specs?: {
    title: string;
    tests: {
      status: string;
      annotations: { type: string; description?: string }[];
      results: { status: string; errors: { message?: string }[] }[];
    }[];
  }[];
}

export interface NestedResult {
  /** `expected`, `unexpected` or `skipped`: what the run makes of the case. */
  verdict: string;
  /** How the case itself ended. */
  status: string;
  /** Its errors in the order the report gives them. */
  errors: string[];
  annotations: { type: string; description?: string }[];
}

export interface NestedRun {
  results: Map<string, NestedResult>;
  /** The whole report, to look for what must not be in it. */
  output: string;
}

export function runNested(
  suite: string,
  { env, args = [] }: { env: Record<string, string>; args?: string[] },
): Promise<NestedRun> {
  // The outer runner's own variables would make the inner one a worker of it. Where the browsers are
  // is kept: the official Playwright image has them outside the default folder.
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        !/^(TEST_|PW_|PLAYWRIGHT_|FORCE_COLOR)/.test(name) || name === 'PLAYWRIGHT_BROWSERS_PATH',
    ),
  );
  const child = spawn(
    process.execPath,
    [
      join(REPO_ROOT, 'node_modules', '@playwright', 'test', 'cli.js'),
      'test',
      '--config',
      join(REPO_ROOT, 'fixtures', '__fixtures__', 'nested', 'playwright.config.ts'),
      suite,
      ...args,
    ],
    { cwd: REPO_ROOT, env: { ...inherited, ...env }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let output = '';
  let problems = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (problems += chunk));
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', () => {
      try {
        const results = new Map<string, NestedResult>();
        const walk = (node: JsonSuite) => {
          node.suites?.forEach(walk);
          for (const spec of node.specs ?? [])
            for (const test of spec.tests) {
              const last = test.results.at(-1);
              results.set(spec.title, {
                verdict: test.status,
                status: last?.status ?? 'none',
                errors: (last?.errors ?? []).map((e) => stripVTControlCharacters(e.message ?? '')),
                annotations: test.annotations,
              });
            }
        };
        walk(JSON.parse(output.slice(output.indexOf('{'))) as JsonSuite);
        resolve({ results, output });
      } catch (cause) {
        reject(new Error(`the nested run gave no report: ${problems || output}`, { cause }));
      }
    });
  });
}
