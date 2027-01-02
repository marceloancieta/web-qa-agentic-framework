/** What scripts/race-lane.mjs decided, handed to the run as JSON in RACES_ENV. */
export const RACES_ENV = 'QA_RACES_PLAN';

export interface RacesPlan {
  pack: string;
  /** `anonymous`, or a role of the pack's actors. */
  role: string;
  route: string;
  device: string;
  delayMs: number;
  limitMs: number;
  /** The absolute file the result is written to. */
  file: string;
}

export function racesPlan(env: NodeJS.ProcessEnv = process.env): RacesPlan {
  const text = env[RACES_ENV];
  if (!text) throw new Error('The race sweep is started with `npm run lanes:races`.');
  return JSON.parse(text) as RacesPlan;
}
