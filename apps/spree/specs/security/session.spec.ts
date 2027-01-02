// The life of a session (GATE-21): what a stolen token is still good for after a logout, a password
// change or its own end, and what another site can do with it. The checks are those of
// helpers/session-life.ts, sent inside the pack's security scope (ADR 0022); api/session-life.ts says
// how the session travels. Not registry cases, so the titles carry no case id. Each check takes an
// account of its own.

import { join } from 'node:path';
import { generatedPassword } from '../../../../helpers/actors';
import { REPO_ROOT } from '../../../../helpers/config';
import { attachJson } from '../../../../helpers/evidence';
import { linkMatching } from '../../../../helpers/mail-catcher';
import {
  checkCrossOrigin,
  checkExpiry,
  checkLogout,
  checkNewId,
  checkPasswordChange,
  judgeSessions,
  loadKnownSessions,
  sessionReport,
  type SessionFinding,
  type SessionRun,
} from '../../../../helpers/session-life';
import { openScope } from '../../../../scripts/lib/scoped-client.mjs';
import { sessionLife } from '../../api/session-life';
import { test } from '../../fixtures';
import { RESET_LINK, RESET_SUBJECT } from '../../flows/password-reset';

const CHECKS: Record<string, (run: SessionRun) => Promise<SessionFinding[]>> = {
  'is refused after the logout': checkLogout,
  'is refused after a password change': (run) => checkPasswordChange(run, generatedPassword()),
  'is new at every login': checkNewId,
  'has an end': checkExpiry,
  'makes no change for another site': checkCrossOrigin,
};

test.describe('session', { tag: ['@regression', '@security', '@desktop-only'] }, () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'the server answers every engine alike',
  );

  for (const [name, check] of Object.entries(CHECKS)) {
    test(`a session ${name}`, async ({ qa, app, sessions, redaction, mail }, testInfo) => {
      const { account } = await sessions.fresh('staff');
      if (!account) throw new Error('A fresh staff has an account.');
      const scope = openScope({ root: REPO_ROOT, pack: qa.pack, check: 'session' });
      const life = sessionLife(account, async () => {
        const message = await mail.waitForMessage(account.username, { subject: RESET_SUBJECT });
        return new URL(linkMatching(message, RESET_LINK)).searchParams.get('token') ?? '';
      });
      const found = await check({ send: scope.send, baseUrl: scope.baseUrl, life });
      const findings = judgeSessions(found, loadKnownSessions(join(app.dir, 'session-known.json')));
      await attachJson(testInfo, 'session', findings, redaction);
      const report = sessionReport(findings);
      if (report) throw new Error(report);
    });
  }
});
