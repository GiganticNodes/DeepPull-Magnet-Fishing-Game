import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  SeasonScriptStop,
  parsePendingSeason,
  serializePendingSeason,
  type PendingSeason,
  type SeasonName,
} from './season-window.ts';

/**
 * The files of a season deployment. `deployments/<network>/<season>.json` records a deployed
 * season for `@deeppull/fhe-client`, which reads every file of that folder in its codegen
 * (`packages/fhe-client/src/codegen/`). A season is deployed once: an existing record is never
 * replaced (CLAUDE.md sections 7 and 16).
 */

/** Networks a season is deployed to: Sepolia, or the local node for a rehearsal. */
export const DEPLOY_NETWORKS = ['sepolia', 'localhost'] as const;

export type DeployNetwork = (typeof DEPLOY_NETWORKS)[number];

export function isDeployNetwork(value: string): value is DeployNetwork {
  return (DEPLOY_NETWORKS as readonly string[]).includes(value);
}

/** `packages/contracts/deployments`, the folder `@deeppull/fhe-client` reads. */
export const DEPLOYMENTS_ROOT = path.join(import.meta.dirname, '..', 'deployments');

/** The file name of the window a deployment was started with, inside its Ignition folder. */
export const PENDING_SEASON_FILE = 'season-window.json';

/**
 * One deployed season instance. The fields and their order are the ones `parseDeployment` of
 * `@deeppull/fhe-client` reads; that codegen also checks the chain id against its network.
 */
export interface SeasonDeploymentRecord {
  readonly season: SeasonName;
  readonly network: DeployNetwork;
  readonly chainId: number;
  /** Address of the `DeepPullGame` instance. */
  readonly game: `0x${string}`;
  /** First second of the season, Unix time. */
  readonly seasonStart: number;
  /** First second after the season, Unix time. */
  readonly seasonEnd: number;
  readonly playerCap: number;
  /** Event queries start here: the latest block when the deployment started. */
  readonly deployBlock: number;
}

/** Path of the record of a season on a network. */
export function deploymentFile(
  network: DeployNetwork,
  season: SeasonName,
  root: string = DEPLOYMENTS_ROOT,
): string {
  return path.join(root, network, `${season}.json`);
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

function alreadyDeployed(
  file: string,
  network: DeployNetwork,
  season: SeasonName,
): SeasonScriptStop {
  const advice =
    network === 'sepolia'
      ? 'A season instance is immutable and is deployed once (CLAUDE.md sections 7 and 16). A rule change is a new season with an ADR, never a second deployment over this one.'
      : 'A local node that was restarted has forgotten that season: delete the file to rehearse again.';
  return new SeasonScriptStop(
    `The ${season} season is already deployed on ${network}: ${file} exists. Nothing was sent. ${advice}`,
  );
}

/** Throws when the record of the season exists, before anything is sent to the network. */
export async function refuseExistingDeployment(
  file: string,
  network: DeployNetwork,
  season: SeasonName,
): Promise<void> {
  if (await exists(file)) throw alreadyDeployed(file, network, season);
}

/** The record of a deployed season, from the window it was deployed with. */
export function deploymentRecord(
  pending: PendingSeason,
  network: DeployNetwork,
  chainId: number,
  game: `0x${string}`,
): SeasonDeploymentRecord {
  return {
    season: pending.season,
    network,
    chainId,
    game,
    seasonStart: Number(pending.seasonStart),
    seasonEnd: Number(pending.seasonEnd),
    playerCap: pending.playerCap,
    deployBlock: Number(pending.deployBlock),
  };
}

/**
 * Writes the record of a deployed season. The file is created exclusively, so a record that
 * appeared in the meantime, for example from a second run, is never overwritten.
 */
export async function writeDeploymentRecord(
  file: string,
  record: SeasonDeploymentRecord,
): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  try {
    await writeFile(file, `${JSON.stringify(record, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
      throw alreadyDeployed(file, record.network, record.season);
    }
    throw error;
  }
}

/** The window a deployment was started with, or undefined when it has not been started. */
export async function readPendingSeason(
  file: string,
  season: SeasonName,
): Promise<PendingSeason | undefined> {
  if (!(await exists(file))) return undefined;
  return parsePendingSeason(await readFile(file, 'utf8'), season, file);
}

/** Keeps the window of a deployment before its first transaction is sent. */
export async function writePendingSeason(file: string, pending: PendingSeason): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, serializePendingSeason(pending), 'utf8');
}
