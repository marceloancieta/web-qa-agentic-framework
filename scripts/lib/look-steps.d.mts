export interface LookStep {
  action: 'click' | 'hover' | 'fill' | 'select' | 'press';
  role?: string;
  name?: string;
  value?: string;
}
export const STEP_HELP: string;
export function parseStep(text: string): LookStep;
