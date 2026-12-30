// What Spree needs beyond starting its containers (FUT-01), for `npm run app:up -- --pack spree` and
// `npm run ci:pack -- --pack spree` (scripts/lib/app-service.mjs).
//
// 1. Starts `spree` with the services it depends on (`spree-db`, and `mailpit`, the mail catcher
//    every email of Spree goes to) and waits until they are healthy, unless `spree` and `mailpit`
//    already are: a running Spree keeps its data and its sessions. A start gives
//    SPREE_SECRET_KEY_BASE a new random value, so no key is kept in the repository.
// 2. Signs the admin actor in Spree's terms: the admin user of the configured variables exists, has
//    the admin role of the default store, has the password of its variable and is not locked out.
//    The variable names come from the `admin` actor of the pack in qa-config.
// 3. Loads Spree's sample data (products, orders, configuration) when the store has no product,
//    which is the case only after a start from an empty database.
//
// The values reach the container as environment variables of `docker compose exec`, never as
// arguments, which process lists and logs keep. On a CI agent whose environment has no admin
// variables, the admin is the placeholder `admin@example.test` with a password generated for the run
// (`runEnv`).

import { randomBytes } from 'node:crypto';
import { credential } from '../../../scripts/lib/env.mjs';
import { exitCodeOf, spawnFailure } from '../../../scripts/lib/spawn.mjs';

export const PACK = 'spree';
export const ACTOR = 'admin';
export const SERVICE = 'spree';
/** The mail catcher Spree sends to (FUT-07); a Spree started without it would send nowhere. */
export const MAIL_SERVICE = 'mailpit';

/** The names of the variables that hold the admin's email and password, from the pack's actor. */
export function adminVariables(entry) {
  const actor = entry?.actors?.[ACTOR];
  if (actor?.account !== 'existing' || !actor.username_env || !actor.password_env) {
    throw new Error(
      `the ${PACK} pack needs an "${ACTOR}" actor with "account": "existing", "username_env" and "password_env" in qa-config.`,
    );
  }
  return { email: actor.username_env, password: actor.password_env };
}

/** The admin's address on a CI agent that names none: a reserved domain, never a person's. */
export const PLACEHOLDER_ADMIN = 'admin@example.test';

/** A password for a run's admin: random, long, with every character class Spree may ask for. */
export function runPassword() {
  return `Qa-${randomBytes(18).toString('base64url')}-9a`;
}

/**
 * The environment of a run on a CI agent, which starts an empty Spree whose admin can be anyone the
 * run decides: `env` with the admin's variables filled when they are empty (the placeholder
 * address, a password generated for the run and held in memory only), and which were filled. `env`
 * itself is left as it is; a value it has, such as a local `.env`'s, is kept.
 */
export function runEnv(env, entry, password = runPassword) {
  const names = adminVariables(entry);
  const filled = [];
  const next = { ...env };
  if (!next[names.email]?.trim()) {
    next[names.email] = PLACEHOLDER_ADMIN;
    filled.push(names.email);
  }
  if (!next[names.password]?.trim()) {
    next[names.password] = password();
    filled.push(names.password);
  }
  return { env: next, filled };
}

// Runs in the container with `bin/rails runner`. It reads the admin from SPREE_UP_ADMIN_EMAIL and
// SPREE_UP_ADMIN_PASSWORD and prints one line: `spree-up {"admin":"...","sample_data":...}`.
export const RUNNER = `
email = ENV.fetch('SPREE_UP_ADMIN_EMAIL')
password = ENV.fetch('SPREE_UP_ADMIN_PASSWORD')
store = Spree::Store.default
admin = Spree.admin_user_class.find_or_initialize_by(email: email)
state = admin.new_record? ? 'created' : 'kept'
unless admin.persisted? && admin.valid_password?(password)
  state = 'password set' if state == 'kept'
  admin.password = password
  admin.password_confirmation = password
  admin.save!
end
if admin.respond_to?(:failed_attempts) && (admin.failed_attempts.to_i > 0 || admin.locked_at)
  admin.update_columns(failed_attempts: 0, locked_at: nil)
  state += ', unlocked'
end
role = Spree::Role.default_admin_role(store)
admin.add_role(role.name, store)
loaded = false
if Spree::Product.count.zero?
  Rails.application.load_tasks
  Rake::Task['spree:load_sample_data'].invoke
  loaded = true
end
puts 'spree-up ' + { admin: state, sample_data: loaded, products: Spree::Product.count }.to_json
`;

/**
 * Make Spree ready: `{ code, lines }`. `io` holds what touches Docker, replaced in the tests:
 * `healthy()` whether the service runs and is healthy, `up(env)` starts it and waits (exit code),
 * `prepare(env)` runs RUNNER (`{ code, stdout }`), `key()` a new secret key base.
 */
export function spreeUp({ env, entry, io }) {
  let names;
  let values;
  try {
    names = adminVariables(entry);
    values = {
      SPREE_UP_ADMIN_EMAIL: credential(env, names.email, `The ${PACK} pack's ${ACTOR} actor`),
      SPREE_UP_ADMIN_PASSWORD: credential(env, names.password, `The ${PACK} pack's ${ACTOR} actor`),
    };
  } catch (error) {
    return { code: 2, lines: [error.message] };
  }
  const lines = [];
  if (io.healthy()) {
    lines.push(`${SERVICE} is already running and healthy; it keeps its data.`);
  } else {
    const code = io.up({ SPREE_SECRET_KEY_BASE: env.SPREE_SECRET_KEY_BASE || io.key() });
    if (code !== 0)
      return { code: 1, lines: [...lines, `${SERVICE} did not start or become healthy.`] };
    lines.push(`${SERVICE} started and is healthy.`);
  }
  const prepared = io.prepare(values);
  const summary = /^spree-up (\{.*\})$/m.exec(prepared.stdout ?? '')?.[1];
  if (prepared.code !== 0 || !summary) {
    return {
      code: 1,
      lines: [...lines, `preparing ${SERVICE} failed (the admin or the sample data).`],
    };
  }
  const { admin, sample_data: loaded, products } = JSON.parse(summary);
  lines.push(
    `admin of ${names.email}: ${admin}.`,
    loaded
      ? `sample data loaded: ${products} products.`
      : `sample data already there: ${products} products.`,
  );
  return { code: 0, lines };
}

/** The Docker side: `compose` runs one `docker compose` command of the project. */
export function dockerIo(compose, env) {
  return {
    healthy: () =>
      [SERVICE, MAIL_SERVICE].every((service) => {
        const run = compose(['ps', '--format', '{{.Health}}', service]);
        return run.status === 0 && run.stdout.trim() === 'healthy';
      }),
    up: (extra) => {
      const run = compose(['up', '-d', '--wait', SERVICE], {
        stdio: 'inherit',
        env: { ...env, ...extra },
      });
      const failure = spawnFailure(run);
      if (failure) console.error(`spree: docker compose up ${failure}`);
      return exitCodeOf(run);
    },
    prepare: (values) => {
      const names = Object.keys(values).flatMap((name) => ['-e', name]);
      const run = compose(['exec', '-T', ...names, SERVICE, 'bin/rails', 'runner', RUNNER], {
        env: { ...env, ...values },
        maxBuffer: 16 * 1024 * 1024,
      });
      if (run.status !== 0) console.error(run.stderr?.split('\n').slice(-15).join('\n'));
      return { code: exitCodeOf(run), stdout: run.stdout ?? '' };
    },
    key: () => randomBytes(64).toString('hex'),
  };
}

/** Start Spree and make it ready: `{ code, lines }`. */
export const up = ({ env, entry, compose }) => spreeUp({ env, entry, io: dockerIo(compose, env) });
