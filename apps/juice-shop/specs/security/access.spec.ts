// The authorization sweep (`@access-sweep`, selected only by the access lane): every route and API
// call of the app maps, as each role and without a session, against access.json. Not registry cases,
// so the titles carry no case id. helpers/access-sweep.ts asks and judges.

import { accessPlan, accessReport, sweepCall, sweepRoute } from '../../../../helpers/access-sweep';
import { ANONYMOUS_ACTOR, REPO_ROOT } from '../../../../helpers/config';
import { newApiContext } from '../../../../helpers/api-context';
import { attachJson } from '../../../../helpers/evidence';
import { openScope } from '../../../../scripts/lib/scoped-client.mjs';
import { BasketApi } from '../../api/basket-api';
import { CheckoutApi } from '../../api/checkout-api';
import { anAddress } from '../../builders/address-builder';
import { aCard } from '../../builders/card-builder';
import { test } from '../../fixtures';

const plan = accessPlan('juice-shop');

test.describe('access', { tag: ['@regression', '@access-sweep', '@desktop-only'] }, () => {
  // A route refused, or opened without the steps before it, may log errors that belong to the cases
  // of its feature, which run with the guard on.
  test.use({
    pageHealth: { off: 'the sweep checks who gets in; page health belongs to the feature cases' },
  });
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'the server answers every engine alike',
  );

  for (const problem of plan.problems) {
    test(`cannot plan: ${problem}`, () => {
      throw new Error(problem);
    });
  }

  for (const target of plan.calls) {
    test(`access ${target.row.call}`, async ({
      qa,
      sessions,
      redaction,
      playwright,
      writeGuard,
      stockedProduct,
    }, testInfo) => {
      const signedInAs = async (role: string) => (await sessions.get(role)).signedIn;
      const scope = { root: REPO_ROOT, pack: qa.pack };

      // An object of the role's own account, created through the API, for the calls that take an id.
      const owned = new Map<string, string>();
      const create = async (call: string, role: string): Promise<string | null> => {
        const { apiHeaders, sessionStorage } = await signedInAs(role);
        const basketId = Number(sessionStorage?.[0]?.items.bid);
        if (call === 'GET /rest/basket/*') return `/rest/basket/${basketId}`;
        const api = await newApiContext(
          playwright,
          { baseURL: `${qa.baseUrl}/`, extraHTTPHeaders: apiHeaders },
          writeGuard,
        );
        try {
          const checkout = new CheckoutApi(api);
          const addressId = async () => (await checkout.addAddress(anAddress())).id;
          const paymentId = async () => (await checkout.addCard(aCard())).id;
          if (call === 'GET /api/Addresss/*') return `/api/Addresss/${await addressId()}`;
          if (call === 'GET /api/Cards/*') return `/api/Cards/${await paymentId()}`;
          if (call !== 'GET /rest/track-order/*') return null;
          await new BasketApi(api, basketId).add(stockedProduct.id);
          const order = await checkout.placeOrder(basketId, {
            addressId: await addressId(),
            paymentId: await paymentId(),
            deliveryMethodId: 1,
          });
          return `/rest/track-order/${order}`;
        } finally {
          await api.dispose();
        }
      };

      const findings = await sweepCall(target, {
        ...openScope({ ...scope, check: 'authorization' }),
        sendUntrusted: openScope({ ...scope, check: 'untrusted-headers' }).send,
        plan,
        sessionOf: async (role) => (role === ANONYMOUS_ACTOR ? null : signedInAs(role)),
        otherOf: async (role) => (await sessions.fresh(role)).signedIn,
        ownedBy: async (role, { call }) => {
          const key = `${role} ${call}`;
          const address = owned.get(key) ?? (await create(call, role));
          if (address) owned.set(key, address);
          return address;
        },
      });
      await attachJson(testInfo, 'access', findings, redaction);
      const report = accessReport(findings);
      if (report) throw new Error(report);
    });
  }

  for (const row of plan.routes) {
    test(`access ${row.route}`, async ({ actor, redaction }, testInfo) => {
      const findings = [];
      for (const role of [ANONYMOUS_ACTOR, ...plan.roles]) {
        const { page } = await actor(role);
        findings.push(await sweepRoute(page, row, role, plan));
      }
      await attachJson(testInfo, 'access', findings, redaction);
      const report = accessReport(findings);
      if (report) throw new Error(report);
    });
  }
});
