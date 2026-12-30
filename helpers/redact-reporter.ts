// The last reporter of every run: once all the others have written their output, it hides what the
// workers remembered (helpers/run-secrets.ts: secrets, and the evidence patterns of the packs that
// ran) in the run's artifacts - each project's output folder and whatever the configured reporters
// write - and then deletes the record. A run with a file it could not redact fails, and loses the file.

import { dirname, resolve } from 'node:path';
import type { FullConfig, Reporter } from '@playwright/test/reporter';
import { redactArtifacts } from './redact-artifacts';
import { forgetRunSecrets, runKeyedValues, runPatterns, runSecrets } from './run-secrets';

/** Where each reporter writes when its options and the environment name no other place. */
const DEFAULTS: Record<string, string> = {
  html: 'playwright-report',
  blob: 'blob-report',
  'allure-playwright': 'allure-results',
};
const PATH_OPTIONS = ['outputFolder', 'outputDir', 'outputFile', 'resultsDir'];

/** The variables that send a built-in reporter somewhere else; they win over its options. */
const redirections = (reporter: string): string[] => {
  const prefix = `PLAYWRIGHT_${reporter.toUpperCase()}`;
  return [`${prefix}_OUTPUT_DIR`, `${prefix}_OUTPUT_FILE`, `${prefix}_REPORT`];
};

/** Every folder and file a run writes evidence to. */
export function evidenceRoots(
  config: Pick<FullConfig, 'configFile' | 'rootDir' | 'reporter' | 'projects'>,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const base = config.configFile ? dirname(config.configFile) : config.rootDir;
  const written = config.reporter.flatMap(([name, options]) => {
    const given = (options ?? {}) as Record<string, unknown>;
    const own = PATH_OPTIONS.map((option) => given[option]).filter(
      (path): path is string => typeof path === 'string',
    );
    const elsewhere = redirections(name).flatMap((variable) => env[variable] ?? []);
    return [
      ...[...own, DEFAULTS[name] ?? []].flat().map((path) => resolve(base, path)),
      // Playwright reads these from the folder the run was started in.
      ...elsewhere.filter(Boolean).map((path) => resolve(path)),
    ];
  });
  return [...new Set([...config.projects.map((project) => project.outputDir), ...written])];
}

export default class RedactReporter implements Reporter {
  private roots: string[] = [];

  onBegin(config: FullConfig): void {
    this.roots = evidenceRoots(config);
  }

  async onExit(): Promise<void> {
    const hidden = { secrets: runSecrets(), keyed: runKeyedValues(), patterns: runPatterns() };
    const { redacted, failed } = redactArtifacts(this.roots, hidden);
    forgetRunSecrets();
    if (redacted.length > 0) {
      console.log(`redact: hid secret or personal values in ${redacted.length} artifact(s).`);
    }
    if (failed.length > 0) {
      console.error(
        `redact: the run fails, since ${failed.length} artifact(s) could not be redacted and may ` +
          `have held secrets:\n  ${failed.join('\n  ')}`,
      );
      // Playwright has settled the run's status by now, and exits with it: change it on the way out.
      process.once('exit', () => (process.exitCode ||= 1));
    }
  }

  printsToStdio(): boolean {
    return false;
  }
}
