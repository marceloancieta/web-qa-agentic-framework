// How the pack of the nested suites reads and restores its one setting, which the server of
// fixtures/__tests__/settings-verdict.spec.ts keeps.
import type { APIRequestContext } from '@playwright/test';
import type { SharedSetting } from '../../../helpers/shared-settings';

export interface Preferences {
  theme: string;
  alerts: { mail: boolean; phones: string[] };
}

export const preferences: SharedSetting<Preferences> = {
  name: 'preferences',
  async read({ api }) {
    return (await (await api.get('setting')).json()) as Preferences;
  },
  async restore({ api }, saved) {
    await api.put('setting', { data: saved });
  },
};

export const change = (api: APIRequestContext, data: Preferences) => api.put('setting', { data });
