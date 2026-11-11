import { isEmptyHandle, type HandleDecryption } from '@deeppull/fhe-client/node';
import {
  CELL_COOLDOWN_SECONDS,
  isLakeId,
  isToolClass,
  lakeById,
  travelSeconds,
  vehicleByClass,
  type LakeId,
} from '@deeppull/game-data';
import { BaseError, InsufficientFundsError, formatEther, zeroAddress, type Hex } from 'viem';

import { sleep, type ChainClock } from './clock.ts';
import { forVehicle, parsePlayer, type PlayerFacts, type SecretFacts } from './facts.ts';
import {
  castRecordId,
  purchaseSuccess,
  revertOf,
  type Game,
  type RecordRead,
  type Revert,
} from './game.ts';
import { Knowledge } from './knowledge.ts';
import { describeError, type Logger } from './log.ts';
import { BOT_ASSUMPTIONS, decide, type BotAction, type Situation } from './policy.ts';
import { describeKit, describePlace, describeProgress, locationName } from './report.ts';
import { labelOf, type TargetStage } from './targets.ts';

/**
 * One wallet playing to its target stage: observe the chain, let the policy choose, perform
 * the move, learn from what it decrypts, and again. It resumes from chain state after a
 * restart: the profile, the pending purchase, and the hold are read back, and the records of
 * the current hold are decrypted again to find the containers that wait to be opened.
 */

/** How a run of one wallet ended. */
export type RunEnd = 'done' | 'seasonOver' | 'stopped' | 'outOfGas' | 'failed';

export interface WalletBotOptions {
  readonly game: Game;
  /** Decryption for this wallet only: it reads nothing another wallet owns. */
  readonly decryption: HandleDecryption;
  readonly clock: ChainClock;
  readonly target: TargetStage;
  readonly plan: readonly number[];
  readonly log: Logger;
}

/** Handles decrypted in one request at most. */
const DECRYPT_BATCH = 24;

/** Records read from the chain at the same time. */
const READ_BATCH = 20;

/** The newest records the restart looks at to rebuild the hold. */
const RECOVERY_LIMIT = 400;

/** Decrypted values kept for handles that may be read again. */
const VALUE_CACHE_LIMIT = 256;

/** Failures in a row after which the wallet stops. */
const MAX_FAILURES = 6;

/** Purchases in a row the balance did not cover after which the wallet stops. */
const MAX_UNPAID = 3;

/** A record a node behind the receipt returns empty is read again this often. */
const RECORD_READ_ATTEMPTS = 10;

const NO_SECRET: SecretFacts = {
  coins: 0n,
  cargoGrams: [0n, 0n, 0n, 0n],
  cargoValue: [0n, 0n, 0n, 0n],
  maps: 0n,
};

/** Reverts that only say the bot came a moment too early: it waits and decides again. */
const TIMING_REVERTS = new Set(['NotArrived', 'CastTooSoon', 'CellCoolingDown', 'NoScanCharge']);

/** Reverts of an opening that mean the record is not in a hold or not openable any more. */
const UNOPENABLE_REVERTS = new Set(['RecordSold', 'AlreadyOpened', 'UnknownRecord']);

/** Reads the flag anew: an await in between may have changed it. */
function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

class RunEnded extends Error {
  readonly end: RunEnd;

  constructor(end: RunEnd) {
    super(`The run ended: ${end}.`);
    this.name = 'RunEnded';
    this.end = end;
  }
}

export class WalletBot {
  private readonly knowledge = new Knowledge();
  /** Decrypted values by handle. Memory only, and only values this wallet may read. */
  private values = new Map<Hex, bigint>();
  private failures = 0;
  private unpaid = 0;
  private lastWait = '';
  private readonly salt: number;
  private readonly options: WalletBotOptions;

  constructor(options: WalletBotOptions) {
    this.options = options;
    this.salt = Number(BigInt(options.game.address) % 9_973n);
  }

  private get game(): Game {
    return this.options.game;
  }

  private get log(): Logger {
    return this.options.log;
  }

  /** Plays until the target is reached, the season is over, or the signal aborts. */
  async run(signal: AbortSignal): Promise<RunEnd> {
    try {
      const balance = await this.game.balance();
      this.log.info(
        `playing to ${this.options.target} from ${this.game.address}, ${formatEther(balance)} ETH for gas`,
      );
      await this.recover();
    } catch (error) {
      if (signal.aborted) return 'stopped';
      this.log.warn(`could not read the wallet back from the chain: ${describeError(error)}`);
      return 'failed';
    }

    while (!signal.aborted) {
      let action: BotAction | undefined;
      try {
        const situation = await this.observe();
        action = decide(situation);
        if (action.kind === 'done') {
          this.finish(situation);
          return 'done';
        }
        if (action.kind === 'seasonOver') {
          this.log.info('the season is over: nothing more to play');
          return 'seasonOver';
        }
        await this.perform(action, situation, signal);
        this.failures = 0;
      } catch (error) {
        // The signal may have aborted while the move ran.
        if (isAborted(signal)) return 'stopped';
        if (error instanceof RunEnded) return error.end;
        let end: RunEnd | undefined;
        try {
          end = await this.recoverFrom(error, action, signal);
        } catch (recoveryError) {
          // The pause before the next try was cut short by Ctrl+C, or reading the chain to
          // recover failed: the first ends the run quietly, the second counts as one failure.
          if (isAborted(signal)) return 'stopped';
          end = this.countFailure(action, describeError(recoveryError));
        }
        if (end !== undefined) return end;
      }
    }
    return 'stopped';
  }

  /** Reads the chain and decrypts what changed since the last look. */
  private async observe(): Promise<Situation> {
    const [now, season, raw, pending] = await Promise.all([
      this.options.clock.now(),
      this.game.season(),
      this.game.player(),
      this.game.pendingPurchase(),
    ]);
    const player = parsePlayer(raw);
    return {
      now,
      season,
      player,
      secret: player === undefined ? NO_SECRET : await this.secrets(),
      pendingPurchase: pending !== undefined,
      plan: this.options.plan,
      knowledge: this.knowledge,
      salt: this.salt,
    };
  }

  /** The decrypted balance, holds, and map counter of the wallet. */
  private async secrets(extra: readonly Hex[] = []): Promise<SecretFacts> {
    const handles = await this.game.secretHandles();
    const clear = await this.decrypt([
      handles.coins,
      handles.maps,
      ...handles.cargoGrams,
      ...handles.cargoValue,
      ...extra,
    ]);
    const at = (index: number): bigint => clear[index] ?? 0n;
    return {
      coins: at(0),
      maps: at(1),
      cargoGrams: [at(2), at(3), at(4), at(5)],
      cargoValue: [at(6), at(7), at(8), at(9)],
    };
  }

  /**
   * Decrypts handles the wallet may read, in their order. A handle is decrypted once: its value
   * never changes, and a new value gets a new handle. An empty handle is zero.
   */
  private async decrypt(handles: readonly Hex[]): Promise<bigint[]> {
    const missing = [
      ...new Set(handles.filter((handle) => !isEmptyHandle(handle) && !this.values.has(handle))),
    ];
    if (this.values.size + missing.length > VALUE_CACHE_LIMIT) this.values = new Map();
    for (let start = 0; start < missing.length; start += DECRYPT_BATCH) {
      const batch = missing.slice(start, start + DECRYPT_BATCH);
      const clear = await this.options.decryption.decryptOwn(batch);
      batch.forEach((handle, index) => {
        this.values.set(handle, clear[index] ?? 0n);
      });
    }
    return handles.map((handle) => (isEmptyHandle(handle) ? 0n : (this.values.get(handle) ?? 0n)));
  }

  /** Reads records in parallel pages, newest first, until `keep` refuses one. */
  private async readBack(
    count: bigint,
    keep: (record: RecordRead) => boolean,
  ): Promise<[bigint, RecordRead][]> {
    const kept: [bigint, RecordRead][] = [];
    const oldest = count > BigInt(RECOVERY_LIMIT) ? count - BigInt(RECOVERY_LIMIT) : 0n;
    for (let top = count; top > oldest; top -= BigInt(READ_BATCH)) {
      const ids: bigint[] = [];
      for (let id = top - 1n; id >= oldest && id > top - 1n - BigInt(READ_BATCH); id -= 1n) {
        ids.push(id);
      }
      const records = await Promise.all(ids.map((id) => this.game.record(id)));
      for (const [index, record] of records.entries()) {
        const id = ids[index];
        if (id === undefined || !keep(record)) return kept;
        kept.push([id, record]);
      }
    }
    return kept;
  }

  /**
   * Rebuilds the knowledge after a restart from the records of the current holds: the casts
   * since the last sale. The bot sells every hold in Town, so these are the newest records.
   */
  private async recover(): Promise<void> {
    const player = parsePlayer(await this.game.player());
    if (player === undefined) return;
    const count = await this.game.recordCount();
    const inHold = (record: RecordRead): boolean =>
      isToolClass(record.vehicleClass) &&
      !isEmptyHandle(record.result) &&
      record.cargoEpoch === forVehicle(player.cargoEpoch, record.vehicleClass, -1);
    const records = (await this.readBack(count, inHold)).reverse();
    const clear = await this.decrypt(
      records.flatMap(([, record]) => [record.result, record.outcome]),
    );
    for (const [index, [recordId, record]] of records.entries()) {
      if (!isLakeId(record.lakeId) || !isToolClass(record.vehicleClass)) continue;
      this.knowledge.learnCast({
        lakeId: record.lakeId,
        cell: record.cellIndex,
        at: record.timestamp,
        recordId,
        vehicleClass: record.vehicleClass,
        capacityGrams: record.capacityGrams,
        result: Number(clear[index * 2] ?? 0n),
        outcomeWord: clear[index * 2 + 1] ?? 0n,
      });
      if (record.opened) this.knowledge.dropRecord(recordId);
    }
    this.log.info(
      `resumed at ${describePlace(player)}: ${describeProgress(this.options.target, this.options.plan, player)}, ` +
        `${records.length} records in the hold`,
    );
  }

  private async perform(action: BotAction, situation: Situation, signal: AbortSignal) {
    const { player } = situation;
    switch (action.kind) {
      case 'wait':
        await this.wait(action.until, action.reason, situation.now, signal);
        return;
      case 'register': {
        const receipt = await this.game.send('register', [zeroAddress, 0n]);
        this.log.info(`registered for the season, tx ${receipt.transactionHash}`);
        return;
      }
      case 'settlePurchase':
        await this.settle();
        return;
      case 'buy':
        await this.buy(action.sku, action.quantity);
        return;
      case 'done':
      case 'seasonOver':
        return;
    }
    // Every other move needs a registered player who has arrived.
    if (player === undefined) throw new Error('The policy moved an unregistered wallet.');
    switch (action.kind) {
      case 'travel': {
        const receipt = await this.game.send('travel', [action.destination, action.vehicleClass]);
        this.log.info(
          `travel to ${locationName(action.destination)} with the ${vehicleByClass(action.vehicleClass).name}, ` +
            `${travelSeconds(player.location, action.destination)} s on the road, tx ${receipt.transactionHash}`,
        );
        return;
      }
      case 'tow': {
        const receipt = await this.game.send('towToTown', []);
        this.log.info(`towed back to Town, tx ${receipt.transactionHash}`);
        return;
      }
      case 'cast':
        await this.cast(action.cell, action.toolClass, player, situation.now);
        return;
      case 'open': {
        const receipt = await this.game.send('openContainer', [action.recordId]);
        this.knowledge.dropRecord(action.recordId);
        this.log.info(`opened record ${action.recordId}, tx ${receipt.transactionHash}`);
        return;
      }
      case 'useMap': {
        const lakeId = this.lakeOf(player);
        const receipt = await this.game.send('useTreasureMap', [action.cell]);
        this.knowledge.mapPlaced(lakeId, action.cell);
        this.log.info(
          `used a treasure map on cell ${action.cell} of ${lakeById(lakeId).name}, tx ${receipt.transactionHash}`,
        );
        return;
      }
      case 'sell': {
        const receipt = await this.game.send('sellCargo', [action.vehicleClass]);
        this.knowledge.sold(action.vehicleClass);
        this.log.info(
          `sold the cargo of the ${vehicleByClass(action.vehicleClass).name}, tx ${receipt.transactionHash}`,
        );
        return;
      }
    }
  }

  private lakeOf(player: PlayerFacts): LakeId {
    if (!isLakeId(player.location)) throw new Error('The policy cast outside a lake.');
    return player.location;
  }

  /** Waits in chain time. Only waits a person would notice are logged. */
  private async wait(until: number, reason: string, now: number, signal: AbortSignal) {
    const key = `${reason}:${until}`;
    if (reason !== 'interval' && key !== this.lastWait) {
      this.log.info(`waiting ${until - now} s (${reason})`);
    }
    this.lastWait = key;
    await this.options.clock.waitUntil(until, signal);
  }

  private async cast(
    cell: number,
    toolClass: PlayerFacts['vehicleClass'],
    player: PlayerFacts,
    now: number,
  ) {
    const lakeId = this.lakeOf(player);
    const lake = lakeById(lakeId);
    // The bot's memory of the cooldowns can be old: in the shared lake anyone may have cast
    // here, and after a restart the memory is empty. The chain has the last word.
    const lastCastAt = await this.game.cellLastCastAt(lakeId, cell, lake.shared);
    if (lastCastAt !== undefined) {
      this.knowledge.noteCast(lakeId, cell, lastCastAt);
      if (now < lastCastAt + CELL_COOLDOWN_SECONDS) return;
    }

    const receipt = await this.game.send('cast', [cell, toolClass]);
    const recordId = castRecordId(receipt);
    const record = await this.readRecord(recordId);
    // The result, the outcome word, and the new balance and hold are decrypted in one request.
    const handles = [record.result, record.outcome];
    await this.secrets(handles);
    const [result, outcomeWord] = await this.decrypt(handles);
    if (!isToolClass(record.vehicleClass))
      throw new RangeError('The cast record names no vehicle.');
    this.knowledge.learnCast({
      lakeId,
      cell,
      at: record.timestamp,
      recordId,
      vehicleClass: record.vehicleClass,
      capacityGrams: record.capacityGrams,
      result: Number(result ?? 0n),
      outcomeWord: outcomeWord ?? 0n,
    });
    this.log.info(
      `cast at ${lake.name} cell ${cell} with the ${vehicleByClass(toolClass).toolName}, ` +
        `record ${recordId}, tx ${receipt.transactionHash}`,
    );
  }

  /** Reads a record this wallet has just written, again while the node lags behind. */
  private async readRecord(recordId: bigint): Promise<RecordRead> {
    for (let attempt = 1; ; attempt += 1) {
      const record = await this.game.record(recordId);
      if (!isEmptyHandle(record.result)) return record;
      if (attempt >= RECORD_READ_ATTEMPTS)
        throw new Error(`Record ${recordId} is not readable yet.`);
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  }

  private async buy(sku: number, quantity: number): Promise<void> {
    const receipt = await this.game.send('requestPurchase', [sku, quantity]);
    const units = quantity === 1 ? '' : ` x ${quantity}`;
    this.log.info(`asked to buy ${labelOf(sku)}${units}, tx ${receipt.transactionHash}`);
    await this.settle();
  }

  /** Proves the success flag of the pending purchase with the KMS and finalizes it. */
  private async settle(): Promise<void> {
    const pending = await this.game.pendingPurchase();
    if (pending === undefined) return;
    const proof = await this.options.decryption.provePublicValues([pending.ok]);
    let paid: boolean | undefined;
    try {
      const receipt = await this.game.send('finalizePurchase', [
        this.game.address,
        pending.purchaseId,
        proof.abiEncodedCleartexts,
        proof.decryptionProof,
      ]);
      paid = purchaseSuccess(receipt);
      const label = labelOf(pending.sku);
      this.log.info(
        `${paid === true ? 'bought' : 'could not pay for'} ${label}, tx ${receipt.transactionHash}`,
      );
    } catch (error) {
      // Anyone may finalize a purchase: when someone else did, it is settled all the same.
      if (revertOf(error)?.name !== 'NoSuchPurchase') throw error;
      return;
    }
    this.unpaid = paid === false ? this.unpaid + 1 : 0;
    if (this.unpaid >= MAX_UNPAID) {
      this.log.warn('three purchases in a row were not covered by the balance: stopping');
      throw new RunEnded('failed');
    }
    const player = parsePlayer(await this.game.player());
    if (paid === true && player !== undefined) {
      this.log.info(
        `progress ${describeProgress(this.options.target, this.options.plan, player)}: ${describeKit(player)}`,
      );
    }
  }

  private finish(situation: Situation): void {
    const { player } = situation;
    if (player === undefined) return;
    this.log.info(
      `target ${this.options.target} reached at ${describePlace(player)}: ${describeKit(player)}`,
    );
  }

  /**
   * Handles a failed move. A revert that says the bot came too early is a wait; an opening the
   * contract refuses drops the record; the end of the season ends the run. Anything else is
   * tried again after a pause, and too many failures in a row stop the wallet.
   */
  private async recoverFrom(
    error: unknown,
    action: BotAction | undefined,
    signal: AbortSignal,
  ): Promise<RunEnd | undefined> {
    if (
      error instanceof BaseError &&
      error.walk((cause) => cause instanceof InsufficientFundsError)
    ) {
      this.log.warn(`${this.game.address} holds too little ETH for gas: top it up and run again`);
      return 'outOfGas';
    }
    const revert = revertOf(error);
    if (revert !== undefined) {
      const handled = await this.onRevert(revert, action, signal);
      if (handled !== false) return handled;
    }
    const reason = revert === undefined ? describeError(error) : `reverted with ${revert.name}`;
    const end = this.countFailure(action, reason);
    if (end !== undefined) return end;
    await sleep(Math.min(60_000, 5_000 * 2 ** (this.failures - 1)), signal);
    return undefined;
  }

  /** Counts one failed move; too many in a row stop the wallet. */
  private countFailure(action: BotAction | undefined, reason: string): RunEnd | undefined {
    this.failures += 1;
    this.log.warn(`${action?.kind ?? 'reading the chain'} failed (${this.failures}): ${reason}`);
    if (this.failures >= MAX_FAILURES) {
      this.log.warn(`${MAX_FAILURES} failures in a row: stopping this wallet`);
      return 'failed';
    }
    return undefined;
  }

  /**
   * @returns The end of the run, undefined to go on, or false when the revert is unexpected.
   */
  private async onRevert(
    revert: Revert,
    action: BotAction | undefined,
    signal: AbortSignal,
  ): Promise<RunEnd | undefined | false> {
    if (revert.name === 'SeasonEnded') return 'seasonOver';
    if (revert.name === 'GamePaused') {
      const now = await this.options.clock.now();
      await this.wait(now + BOT_ASSUMPTIONS.pausePollSeconds, 'paused', now, signal);
      return undefined;
    }
    if (TIMING_REVERTS.has(revert.name)) {
      const readyAt = Number(revert.args[0] ?? 0n);
      if (revert.name === 'CellCoolingDown' && action?.kind === 'cast') {
        const player = parsePlayer(await this.game.player());
        if (player !== undefined && isLakeId(player.location)) {
          this.knowledge.noteCooling(player.location, action.cell, readyAt);
        }
        return undefined;
      }
      const now = await this.options.clock.now();
      if (readyAt > now) await this.wait(readyAt, 'interval', now, signal);
      return undefined;
    }
    if (UNOPENABLE_REVERTS.has(revert.name) && action?.kind === 'open') {
      this.knowledge.dropRecord(action.recordId);
      return undefined;
    }
    // Someone else settled the purchase, or one waits to be settled: the policy sees it next.
    if (revert.name === 'NoSuchPurchase' || revert.name === 'PurchasePending') return undefined;
    return false;
  }
}
