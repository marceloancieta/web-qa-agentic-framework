// Types for scripts/lib/tags.mjs.

export const LAYER_TAGS: string[];
export const DIMENSIONS: Record<
  'responsive' | 'perf' | 'security' | 'layout' | 'navigation' | 'a11y' | 'content',
  string
>;
export const DIMENSION_TAGS: string[];
export const HANDLING_TAGS: string[];
export const TAGS: string[];
export const VISUAL_TAG: string;
export const A11Y_SWEEP_TAG: string;
export const WEB_VITALS_TAG: string;
export const ACCESS_SWEEP_TAG: string;
export const MOCKED_TAG: string;
export const KNOWN_GAP_TAG: string;
export const INTERMITTENT_TAG: string;
export const QUARANTINE_TAG: string;
export const DESTRUCTIVE_TAG: string;
export const DESKTOP_ONLY_TAG: string;
export const MOBILE_ONLY_TAG: string;
export const NOT_WEBKIT_TAG: string;
export const E2E_TAG: string;
export const I18N_TAG: string;
export const DESTRUCTIVE_LANE_ENV: string;
export const FLAKE_LANE_ENV: string;
export const VISUAL_LANE_ENV: string;
export const A11Y_SWEEP_LANE_ENV: string;
export const WEB_VITALS_LANE_ENV: string;
export const ACCESS_SWEEP_LANE_ENV: string;
export const FAULT_LANE_ENV: string;
export function projectTagFilter(
  formFactor: 'desktop' | 'tablet' | 'mobile',
  env?: Record<string, string | undefined>,
  engine?: 'chromium' | 'firefox' | 'webkit',
  options?: { locale?: boolean },
): { grep?: RegExp; grepInvert: RegExp };
