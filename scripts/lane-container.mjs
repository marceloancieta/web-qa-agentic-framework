#!/usr/bin/env node
/**
 * Runs a lane inside the pinned Playwright image (ADR 0009), in the project's compose network:
 *
 *   node scripts/lane-container.mjs scripts/visual-lane.mjs [the lane's options]
 *
 * The container gets the variables of the configured packs that this process holds (their addresses
 * and accounts) by name, so no value is written into a command line. What it reads from the mounted
 * local env file it reads itself.
 *
 * Exit codes: the lane's own; 2 when no script is named or the configuration cannot be read.
 */

import { spawnSync } from 'node:child_process';
import { REPO_ROOT } from './lib/cli.mjs';
import { laneContainerArgs } from './lib/compose.mjs';
import { activeEnvironment } from './lib/qa-config.mjs';
import { exitCodeOf, spawnFailure } from './lib/spawn.mjs';

function main() {
  const command = process.argv.slice(2);
  if (!command[0]?.startsWith('scripts/')) {
    console.error('usage: node scripts/lane-container.mjs scripts/<lane>.mjs [options]');
    return 2;
  }
  let args;
  try {
    args = laneContainerArgs(REPO_ROOT, command, { packs: activeEnvironment(REPO_ROOT).packs });
  } catch (error) {
    console.error(`lane-container: ${error.message}`);
    return 2;
  }
  const run = spawnSync('docker', args, { cwd: REPO_ROOT, stdio: 'inherit' });
  const failure = spawnFailure(run);
  if (failure) console.error(`lane-container: ${failure}`);
  return exitCodeOf(run);
}

process.exitCode = main();
