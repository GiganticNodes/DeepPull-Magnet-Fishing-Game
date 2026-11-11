import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

import {
  TRANSACTION_GAS_CAP,
  contractErrorName,
  createNodeDecryption,
  deepPullGameAbi,
  seasonInstances,
  type NodeDecryption,
} from '@deeppull/fhe-client/node';
import {
  CAST_RESULT,
  LOCATIONS,
  MIN_CAST_INTERVAL_SECONDS,
  forClass,
  isCastResult,
  shopItemBySku,
  unpackOutcomeWord,
} from '@deeppull/game-data';
import {
  formatEther,
  isAddress,
  isAddressEqual,
  parseEventLogs,
  type Hash,
  type PrivateKeyAccount,
  type TransactionReceipt,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { signerFor, smokeSessionKey, type Signer } from './accounts.ts';
import { readHcuLimits, type HcuLimits } from './hcu-limits.ts';
import {
  SMOKE_STAGES,
  SMOKE_USAGE,
  UsageError,
  parseSmokeOptions,
  type SmokeOptions,
  type SmokeStage,
} from './options.ts';
import { count, describeError, runScript } from './output.ts';
import {
  SHORE_CELLS,
  SMOKE_LAKE,
  SMOKE_TOOL,
  SMOKE_VEHICLE,
  TOWN_ID,
  gasMoney,
  isContainerCode,
  missingResults,
  pickCell,
  purchaseCandidates,
  tallyResult,
  type CellState,
  type ResultTally,
} from './smoke-plan.ts';
import {
  RESULT_LABEL,
  renderSmokeReport,
  type CastCycle,
  type GasSample,
  type PurchaseMeasurement,
  type SmokeMeasurements,
} from './smoke-report.ts';
import {
  openSeason,
  waitForChainTime,
  type SeasonContext,
  type WriteArgs,
  type WriteName,
} from './season.ts';

/**
 * The Sepolia smoke test (PRD sections 12.9 and 21): one funded wallet registers with a session
 * key, travels, casts until every result has appeared or the cast budget is spent, opens a cast
 * record, sells, and buys with the two step purchase. Every gameplay move is sent by the session
 * key, like the client does. It measures gas per function and the cast cycle (send, mine,
 * decrypt), reads the HCU limits of the chain, and writes `packages/contracts/SEPOLIA.md`.
 *
 *   pnpm --filter @deeppull/contracts test:sepolia --game <address of a smoke season>
 *   pnpm --filter @deeppull/contracts smoke:local --season dev --fast-clock
 *
 * On the local node the same flow runs and the report is printed, never written, so a
 * rehearsal cannot overwrite the Sepolia results. The smoke test never plays the live or the
 * showcase season of Sepolia: it would take a place and leave a player there.
 */

/** A smoke session key may play for one day; a later run renews it. */
const SMOKE_SESSION_SECONDS = 24 * 60 * 60;

/** A session key whose session ends within this many seconds is renewed first. */
const SESSION_RENEW_MARGIN_SECONDS = 60 * 60;

/** Transactions at the cap of gas the session key receives at a time. */
const GAS_MONEY_TRANSACTIONS = 4;

/** Contract errors that only mean "not yet": the script waits a moment and asks again. */
const WAIT_ERRORS = new Set(['NotArrived', 'CastTooSoon', 'CellCoolingDown']);
const WAIT_ATTEMPTS = 20;
const WAIT_SECONDS = 3;

/** Purchases the contract refuses for public reasons: the next candidate is tried. */
const SKIP_PURCHASE_ERRORS = new Set(['PrerequisiteMissing', 'UnknownSku', 'InvalidQuantity']);

/** Recorded seasons of Sepolia the smoke test must never play. */
const PROTECTED_SEASONS = new Set(['live', 'showcase']);

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

function seconds(milliseconds: number): string {
  return `${(milliseconds / 1_000).toFixed(1)} s`;
}

function locationName(id: number): string {
  return LOCATIONS.find((location) => location.id === id)?.name ?? `location ${id}`;
}

/**
 * Refuses the seasons of the submission on Sepolia: by name before anything is read, and by
 * address once the game is known.
 */
function refuseProtectedSeason(options: SmokeOptions, game: `0x${string}` | undefined): void {
  if (options.network !== 'sepolia') return;
  const { target } = options;
  if (target.kind === 'season' && PROTECTED_SEASONS.has(target.season)) {
    throw new UsageError(
      `The smoke test never plays the ${target.season} season. Deploy a short smoke season and pass its address with --game (docs/runbooks/sepolia-smoke.md).`,
    );
  }
  if (game === undefined) return;
  // The built bindings and the deployment records on disk: a season deployed a moment ago is
  // protected before anybody ran pnpm build.
  const recorded = [
    ...seasonInstances.filter((instance) => instance.network === 'sepolia'),
    ...recordedSepoliaSeasons(),
  ];
  const protectedGame = recorded.find(
    (instance) => PROTECTED_SEASONS.has(instance.season) && isAddressEqual(instance.game, game),
  );
  if (protectedGame !== undefined) {
    throw new UsageError(
      `${game} is the ${protectedGame.season} season. The smoke test never plays it.`,
    );
  }
}

/** A smoke season lasts hours; anything longer than this on Sepolia is refused. */
const MAX_SMOKE_SEASON_SECONDS = 24 * 60 * 60;

/** The seasons recorded in `packages/contracts/deployments/sepolia/`, read from disk. */
function recordedSepoliaSeasons(): { season: string; game: `0x${string}` }[] {
  const manifest = fileURLToPath(import.meta.resolve('@deeppull/contracts/package.json'));
  const directory = path.join(path.dirname(manifest), 'deployments', 'sepolia');
  if (!existsSync(directory)) return [];
  const seasons: { season: string; game: `0x${string}` }[] = [];
  for (const name of readdirSync(directory)) {
    if (!name.endsWith('.json')) continue;
    const record = JSON.parse(readFileSync(path.join(directory, name), 'utf8')) as {
      season?: unknown;
      game?: unknown;
    };
    if (typeof record.game === 'string' && isAddress(record.game)) {
      seasons.push({
        season: typeof record.season === 'string' ? record.season : name.replace(/\.json$/, ''),
        game: record.game,
      });
    }
  }
  return seasons;
}

/** The smoke test of one wallet. */
class SmokeRun {
  readonly gas: GasSample[] = [];
  readonly cycles: CastCycle[] = [];
  readonly stages: SmokeStage[] = [];
  results: ResultTally = new Map();
  contentDecryptMs: number | undefined;
  purchase: PurchaseMeasurement | undefined;
  readonly season: SeasonContext;
  readonly options: SmokeOptions;
  readonly wallet: PrivateKeyAccount;
  readonly session: PrivateKeyAccount;
  readonly decryption: NodeDecryption;

  constructor(
    season: SeasonContext,
    options: SmokeOptions,
    wallet: PrivateKeyAccount,
    session: PrivateKeyAccount,
    decryption: NodeDecryption,
  ) {
    this.season = season;
    this.options = options;
    this.wallet = wallet;
    this.session = session;
    this.decryption = decryption;
  }

  log(line: string): void {
    console.log(line);
  }

  record(functionName: string, receipt: TransactionReceipt): void {
    this.gas.push({
      functionName,
      gasUsed: receipt.gasUsed,
      effectiveGasPrice: receipt.effectiveGasPrice,
    });
  }

  /** Lets the chain clock pass a little: a pause on Sepolia, a jump on a fast local clock. */
  async pause(): Promise<void> {
    if (this.options.fastClock) {
      await this.season.advanceClock(WAIT_SECONDS);
    } else {
      await sleep(WAIT_SECONDS * 1_000);
    }
  }

  async waitUntil(timestamp: number): Promise<void> {
    await waitForChainTime(this.season, timestamp, this.options.fastClock);
  }

  /** The gas money of the session key covers one more transaction at the cap, or is topped up. */
  async ensureGasMoney(): Promise<void> {
    const { publicClient } = this.season;
    const fees = await publicClient.estimateFeesPerGas();
    const balance = await publicClient.getBalance({ address: this.session.address });
    if (balance >= TRANSACTION_GAS_CAP * fees.maxFeePerGas) return;
    const value = gasMoney(TRANSACTION_GAS_CAP, fees.maxFeePerGas, GAS_MONEY_TRANSACTIONS);
    const hash = await this.season.transfer(this.wallet, this.session.address, value);
    await this.season.mined(hash);
    this.log(`Sent ${formatEther(value)} ETH of gas money to the session key: ${hash}.`);
  }

  /** Prepares a session move; a rule that only means "not yet" is waited out. */
  async prepareMove<TName extends WriteName>(functionName: TName, args: WriteArgs<TName>) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.season.prepare(this.session, functionName, args);
      } catch (error) {
        const errorName = contractErrorName(error);
        if (errorName === undefined || !WAIT_ERRORS.has(errorName) || attempt >= WAIT_ATTEMPTS) {
          throw error;
        }
        await this.pause();
      }
    }
  }

  /** Sends a gameplay move from the session key and records its gas. */
  async move<TName extends WriteName>(
    functionName: TName,
    args: WriteArgs<TName>,
  ): Promise<{ readonly hash: Hash; readonly receipt: TransactionReceipt }> {
    await this.ensureGasMoney();
    const hash = await this.season.send(await this.prepareMove(functionName, args));
    const receipt = await this.season.mined(hash);
    this.record(functionName, receipt);
    return { hash, receipt };
  }

  profile() {
    return this.season.read('getPlayer', [this.wallet.address]);
  }

  /** Registers the wallet with the session key, or renews the session of an earlier run. */
  async register(): Promise<void> {
    const profile = await this.profile();
    const now = await this.season.chainTime();
    const expiry = BigInt(now + SMOKE_SESSION_SECONDS);
    if (!profile.registered) {
      const fees = await this.season.publicClient.estimateFeesPerGas();
      const value = gasMoney(TRANSACTION_GAS_CAP, fees.maxFeePerGas, GAS_MONEY_TRANSACTIONS);
      const prepared = await this.season.prepare(
        this.wallet,
        'register',
        [this.session.address, expiry],
        value,
      );
      const hash = await this.season.send(prepared);
      this.record('register', await this.season.mined(hash));
      this.log(
        `Registered ${this.wallet.address} with the session key ${this.session.address} and ${formatEther(value)} ETH of gas money: ${hash}.`,
      );
      return;
    }
    const active =
      isAddressEqual(profile.sessionKey, this.session.address) &&
      Number(profile.sessionExpiry) > now + SESSION_RENEW_MARGIN_SECONDS;
    if (active) {
      this.log(`${this.wallet.address} is registered already, with an active session key.`);
      return;
    }
    const hash = await this.season.send(
      await this.season.prepare(this.wallet, 'setSession', [this.session.address, expiry]),
    );
    this.record('setSession', await this.season.mined(hash));
    this.log(`Renewed the session key ${this.session.address}: ${hash}.`);
  }

  /** Travels to a location with the starter car, through Town when needed, and waits to arrive. */
  async goTo(destination: number): Promise<void> {
    let profile = await this.profile();
    await this.waitUntil(Number(profile.arrivalTime));
    if (profile.location === destination) return;
    if (profile.location !== TOWN_ID && destination !== TOWN_ID) {
      await this.goTo(TOWN_ID);
      profile = await this.profile();
    }
    // The vehicle changes in Town only.
    const vehicle = profile.location === TOWN_ID ? SMOKE_VEHICLE : profile.vehicleClass;
    const { hash } = await this.move('travel', [destination, vehicle]);
    const arrival = Number((await this.profile()).arrivalTime);
    this.log(
      `Traveling to ${locationName(destination)}: ${hash}. Arrival at block time ${arrival}.`,
    );
    await this.waitUntil(arrival);
  }

  /** The state of every shore cell of the player's Village Pond lakebed. */
  async shoreCells(): Promise<CellState[]> {
    const cells: CellState[] = [];
    for (const cell of SHORE_CELLS) {
      const [generated, lastCastAt] = await this.season.read('cellStatus', [
        this.wallet.address,
        SMOKE_LAKE,
        cell,
      ]);
      cells.push({ cell, generated, lastCastAt: Number(lastCastAt) });
    }
    return cells;
  }

  /** Casts until every result appeared or the budget is spent; then opens one record. */
  async castAndOpen(): Promise<void> {
    await this.goTo(SMOKE_LAKE);
    const cells = await this.shoreCells();
    const interval = forClass(MIN_CAST_INTERVAL_SECONDS, SMOKE_TOOL);
    let lastCastAt = Number((await this.profile()).lastCastAt);
    let container: bigint | undefined;
    let caught: bigint | undefined;
    let first: bigint | undefined;

    for (let cast = 1; cast <= this.options.casts; cast += 1) {
      if (missingResults(this.results).length === 0) break;
      const pick = pickCell(cells, await this.season.nextBlockTime());
      const intervalEnd = lastCastAt === 0 ? 0 : lastCastAt + interval;
      await this.waitUntil(Math.max(pick.readyAt, intervalEnd));
      await this.ensureGasMoney();

      const started = performance.now();
      const prepared = await this.prepareMove('cast', [pick.cell, SMOKE_TOOL]);
      const hash = await this.season.send(prepared);
      const sent = performance.now();
      const receipt = await this.season.mined(hash);
      const minedAt = performance.now();
      const [event] = parseEventLogs({
        abi: deepPullGameAbi,
        eventName: 'Cast',
        logs: receipt.logs,
      });
      if (event === undefined) throw new Error(`Cast ${hash} emitted no Cast event.`);
      const recordId = event.args.recordId;
      const record = await this.season.read('getRecord', [this.wallet.address, recordId]);
      const [resultCode = 0n, outcome = 0n] = await this.decryption.decryptOwn([
        record.result,
        record.outcome,
      ]);
      const decrypted = performance.now();

      this.record('cast', receipt);
      this.cycles.push({
        sendMs: sent - started,
        mineMs: minedAt - sent,
        decryptMs: decrypted - minedAt,
      });
      this.results = tallyResult(this.results, resultCode);
      const result = Number(resultCode);
      lastCastAt = Number(record.timestamp);
      const index = cells.findIndex((state) => state.cell === pick.cell);
      cells[index] = { cell: pick.cell, generated: true, lastCastAt };

      first ??= recordId;
      if (result === CAST_RESULT.caught) {
        caught ??= recordId;
        if (isContainerCode(unpackOutcomeWord(outcome).code)) container ??= recordId;
      }
      const label = isCastResult(result) ? RESULT_LABEL[result] : 'unknown';
      this.log(
        `Cast ${cast} of ${this.options.casts} at cell ${pick.cell}: ${label}. ${hash}, gas ${count(receipt.gasUsed)}. Send ${seconds(sent - started)}, mine ${seconds(minedAt - sent)}, decrypt ${seconds(decrypted - minedAt)}.`,
      );
    }

    const missing = missingResults(this.results);
    this.log(
      missing.length === 0
        ? 'Every result appeared.'
        : `Results that did not appear within the budget: ${missing.map((result) => RESULT_LABEL[result]).join(', ')}.`,
    );

    // Any record can be opened, at the same cost whatever it holds; a container is preferred.
    const target = container ?? caught ?? first;
    if (target === undefined) return;
    const { hash } = await this.move('openContainer', [target]);
    const started = performance.now();
    const record = await this.season.read('getRecord', [this.wallet.address, target]);
    await this.decryption.decryptOwn([record.contentCode]);
    this.contentDecryptMs = performance.now() - started;
    this.log(
      `Opened record ${target}${container === undefined ? ' (no container was caught)' : ' (a container)'}: ${hash}. Content decrypted in ${seconds(this.contentDecryptMs)}.`,
    );
  }

  /** Drives back to Town and sells the cargo of the starter car. */
  async sell(): Promise<void> {
    await this.goTo(TOWN_ID);
    const { hash } = await this.move('sellCargo', [SMOKE_VEHICLE]);
    this.log(`Sold the cargo of the starter car: ${hash}.`);
  }

  /** Finalizes a pending purchase with the KMS proof of its success flag. */
  async finalizePending(): Promise<
    { readonly paid: boolean; readonly proveMs: number } | undefined
  > {
    const [exists, purchaseId, , , okHandle] = await this.season.read('pendingPurchaseOf', [
      this.wallet.address,
    ]);
    if (!exists) return undefined;
    const proving = performance.now();
    const proof = await this.decryption.provePublicValues([okHandle]);
    const proveMs = performance.now() - proving;
    const { hash, receipt } = await this.move('finalizePurchase', [
      this.wallet.address,
      purchaseId,
      proof.abiEncodedCleartexts,
      proof.decryptionProof,
    ]);
    const [event] = parseEventLogs({
      abi: deepPullGameAbi,
      eventName: 'PurchaseFinalized',
      logs: receipt.logs,
    });
    if (event === undefined) throw new Error(`${hash} emitted no PurchaseFinalized event.`);
    this.log(
      `Finalized purchase ${purchaseId}: ${event.args.success ? 'paid' : 'not paid'}. ${hash}.`,
    );
    return { paid: event.args.success, proveMs };
  }

  /** The two step purchase of PRD 8.8, sent by the session key. */
  async buy(): Promise<void> {
    if ((await this.finalizePending()) !== undefined) {
      this.log('That purchase was left pending by an earlier run.');
    }
    const [coins = 0n] = await this.decryption.decryptOwn([
      await this.season.read('coinsOf', [this.wallet.address]),
    ]);
    const choice = await this.choosePurchase(coins);
    if (choice === undefined) {
      this.log('No purchase is open to this player.');
      return;
    }
    const { sku, prepared } = choice;
    await this.ensureGasMoney();
    const started = performance.now();
    const hash = await this.season.send(prepared);
    this.record('requestPurchase', await this.season.mined(hash));
    this.log(`Requested ${shopItemBySku(sku).label}: ${hash}.`);
    const settled = await this.finalizePending();
    if (settled === undefined) throw new Error('The purchase was not pending after its request.');
    this.purchase = {
      sku,
      label: shopItemBySku(sku).label,
      paid: settled.paid,
      totalMs: performance.now() - started,
      proveMs: settled.proveMs,
    };
  }

  /** The first candidate purchase whose public prerequisites the contract accepts. */
  async choosePurchase(coins: bigint) {
    for (const sku of purchaseCandidates(coins)) {
      try {
        return { sku, prepared: await this.prepareMove('requestPurchase', [sku, 1]) };
      } catch (error) {
        const errorName = contractErrorName(error);
        if (errorName === undefined || !SKIP_PURCHASE_ERRORS.has(errorName)) throw error;
      }
    }
    return undefined;
  }

  measurements(
    hcu: HcuLimits | { readonly error: string },
    blockGasLimit: bigint,
  ): SmokeMeasurements {
    return {
      ranAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      networkName: this.season.network.name,
      chainId: this.season.network.chain.id,
      seasonLabel: this.season.label,
      game: this.season.game,
      wallet: this.wallet.address,
      blockGasLimit,
      hcu,
      castBudget: this.options.casts,
      stages: this.stages,
      gas: this.gas,
      cycles: this.cycles,
      results: this.results,
      contentDecryptMs: this.contentDecryptMs,
      purchase: this.purchase,
    };
  }
}

/** `packages/contracts/SEPOLIA.md`, found through the package of the contracts. */
function sepoliaReportPath(): string {
  const manifest = fileURLToPath(import.meta.resolve('@deeppull/contracts/package.json'));
  return path.join(path.dirname(manifest), 'SEPOLIA.md');
}

let signer: Signer | undefined;
let sessionKey: `0x${string}` | undefined;

await runScript(
  async () => {
    const options = parseSmokeOptions(process.argv.slice(2));
    refuseProtectedSeason(options, undefined);
    signer = signerFor(options.network, options.localAccount);
    sessionKey = smokeSessionKey(signer.privateKey);
    const wallet = privateKeyToAccount(signer.privateKey);
    const session = privateKeyToAccount(sessionKey);
    const season = await openSeason(options, signer);
    refuseProtectedSeason(options, season.game);
    if (
      options.network === 'sepolia' &&
      season.seasonEnd - season.seasonStart > MAX_SMOKE_SEASON_SECONDS
    ) {
      throw new UsageError(
        `${season.game} runs for more than a day. The smoke test plays a short smoke season only (docs/runbooks/sepolia-smoke.md).`,
      );
    }

    console.log(`Smoke test of ${season.label}: game ${season.game}.`);
    const now = await season.chainTime();
    if (now < season.seasonStart || now >= season.seasonEnd) {
      console.log('The season is not running: the smoke test plays a running season only.');
      return 1;
    }
    if (!(await season.read('tablesReady', []))) {
      console.log('The lake zone tables of this season are not initialized.');
      return 1;
    }
    const balance = await season.publicClient.getBalance({ address: wallet.address });
    console.log(
      `Wallet ${wallet.address} holds ${formatEther(balance)} ETH. Cast budget: ${options.casts}.`,
    );

    let hcu: HcuLimits | { readonly error: string };
    try {
      hcu = await readHcuLimits(
        season.publicClient,
        season.network.fheChain.aclContractAddress,
        season.game,
      );
      console.log(
        `HCU limits: ${count(hcu.perBlock)} per block, ${count(hcu.perTransaction)} per transaction, ${count(hcu.depthPerTransaction)} of depth (${hcu.version}).`,
      );
    } catch (error) {
      hcu = { error: describeError(error, [signer.rpcUrl, signer.privateKey, sessionKey]) };
      console.log(`The HCU limits could not be read: ${hcu.error}`);
    }
    const block = await season.publicClient.getBlock({ blockTag: 'latest' });

    const decryption = createNodeDecryption({
      network: season.network,
      account: wallet,
      contract: season.game,
    });
    const run = new SmokeRun(season, options, wallet, session, decryption);
    const stages: Readonly<Record<SmokeStage, () => Promise<void>>> = {
      register: () => run.register(),
      cast: () => run.castAndOpen(),
      sell: () => run.sell(),
      buy: () => run.buy(),
    };
    try {
      for (const stage of SMOKE_STAGES) {
        await stages[stage]();
        run.stages.push(stage);
        if (stage === options.until) break;
      }
    } catch (error) {
      console.log('\nThe smoke test stopped early. What it measured so far:\n');
      console.log(renderSmokeReport(run.measurements(hcu, block.gasLimit)));
      throw error;
    } finally {
      decryption.dispose();
    }

    const report = renderSmokeReport(run.measurements(hcu, block.gasLimit));
    if (season.network.name === 'sepolia') {
      const file = sepoliaReportPath();
      await writeFile(file, `${report}\n`, 'utf8');
      console.log(`\nWrote ${file}.`);
    } else {
      console.log(`\nA rehearsal on the local node writes no file. The report:\n\n${report}`);
    }
    return 0;
  },
  SMOKE_USAGE,
  () => [signer?.rpcUrl, signer?.privateKey, sessionKey],
);
