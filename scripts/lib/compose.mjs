// The containers of a project (ADR 0020): those of the lanes, in docker/compose.yml, and the
// application of each pack that runs one locally, in apps/<pack>/service/compose.yml. Docker Compose
// reads them together, so a lane's container reaches an application by its service name.
//
// What a pack's file holds is found by name and profile, never declared elsewhere:
//
//   <pack>           the application, with a port published on 127.0.0.1; every service without a
//                    profile starts with it (a database, a mail catcher)
//   <pack>-explore   profile `explore`: the copy a writing exploratory session runs on (ADR 0013)
//   <pack>-scan      profile `zap`: the copy the ZAP lane scans (ADR 0011)
//
// The compose project is named after `project.name` of qa-config, so two projects on one machine
// start different containers. COMPOSE_PROJECT_NAME, when set, wins, as it does for Docker.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { packVariable, readConfig } from './qa-config.mjs';

/** The compose file of the lanes. It comes first: Compose resolves relative paths from its folder. */
export const LANES_FILE = 'docker/compose.yml';

/** A pack's compose file, relative to the repository root. */
export const packComposeFile = (pack) => `apps/${pack}/service/compose.yml`;

/** Whether the pack brings an application this machine can start. */
export const hasService = (root, pack) => existsSync(join(root, packComposeFile(pack)));

/** The folders of `apps/`, sorted: none in a project that has no pack yet. */
export function packNames(root) {
  const apps = join(root, 'apps');
  if (!existsSync(apps)) return [];
  return readdirSync(apps, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/** Every compose file of the project, the lanes' first. */
export function composeFiles(root) {
  const packs = packNames(root);
  const lanes = existsSync(join(root, LANES_FILE)) ? [LANES_FILE] : [];
  return [...lanes, ...packs.filter((pack) => hasService(root, pack)).map(packComposeFile)];
}

const servicesOf = (root, file) => parse(readFileSync(join(root, file), 'utf8'))?.services ?? {};

/** The services of every compose file, by name; a name in two files is refused. */
export function composeServices(root) {
  const services = {};
  const owner = {};
  for (const file of composeFiles(root))
    for (const [name, service] of Object.entries(servicesOf(root, file))) {
      if (owner[name])
        throw new Error(`the service "${name}" is in ${owner[name]} and in ${file}; rename one.`);
      owner[name] = file;
      services[name] = service;
    }
  return services;
}

/** The services a pack's application is made of: those of its file outside any profile. */
export function packServices(root, pack) {
  const all = Object.entries(servicesOf(root, packComposeFile(pack)));
  const names = all.filter(([, service]) => !service?.profiles?.length).map(([name]) => name);
  if (!names.includes(pack))
    throw new Error(`${packComposeFile(pack)} has no service "${pack}", the application itself.`);
  return names;
}

/** Where a container of the project reaches the pack's application: `http://<pack>:<port>`. */
export function serviceUrl(root, pack) {
  const [port] = servicesOf(root, packComposeFile(pack))[pack]?.ports ?? [];
  const inside = /^(?:127\.0\.0\.1:)?\d+:(\d+)$/.exec(String(port ?? ''))?.[1];
  if (!inside) throw new Error(`${packComposeFile(pack)}: "${pack}" publishes no port.`);
  return `http://${pack}:${inside}`;
}

/** The compose project's name. */
export function composeProject(root, env = process.env) {
  return env.COMPOSE_PROJECT_NAME || readConfig(root).config.project.name;
}

/** `compose -p <project> -f <file> ...`, before a command; `project` for a disposable one. */
export function composeBase(root, project = composeProject(root)) {
  return ['compose', '-p', project, ...composeFiles(root).flatMap((file) => ['-f', file])];
}

/**
 * The variables a lane's container gets by name from this process, when they are set: where each
 * pack is, its accounts, and the report's path. A name alone puts no value on a command line.
 */
export function laneVariables(packs, env = process.env) {
  const names = Object.entries(packs).flatMap(([pack, entry]) => [
    packVariable(pack, 'BASE_URL'),
    ...Object.values(entry.actors ?? {}).flatMap((actor) => [
      actor.username_env,
      actor.password_env,
    ]),
  ]);
  return [...new Set([...names, 'QA_JSON_REPORT'])].filter((name) => name && env[name]);
}

/** The `docker` arguments that run a script of the repository in the lanes' Playwright image. */
export function laneContainerArgs(root, [script, ...args], { packs, env = process.env }) {
  return [
    ...composeBase(root, composeProject(root, env)),
    'run',
    '--rm',
    ...laneVariables(packs, env).flatMap((name) => ['-e', name]),
    'playwright',
    'node',
    script,
    ...args,
  ];
}
