import type { LookStep } from '../../scripts/lib/look-steps.mjs';

/** What scripts/look.mjs decided, handed to the run as JSON in LOOK_ENV. */
export const LOOK_ENV = 'QA_LOOK_PLAN';

export interface LookPlan {
  pack: string;
  role: string | null;
  route: string;
  device: string;
  headed: boolean;
  steps: { text: string; step: LookStep }[];
  /** The absolute folder the look is kept in. */
  dir: string;
}

export function lookPlan(env: NodeJS.ProcessEnv = process.env): LookPlan {
  const text = env[LOOK_ENV];
  if (!text) throw new Error('A look is started with `npm run app:look`.');
  return JSON.parse(text) as LookPlan;
}
