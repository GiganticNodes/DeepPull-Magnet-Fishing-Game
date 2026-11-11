import { TRANSACTION_GAS_CAP } from '@deeppull/fhe-client/node';
import {
  CAST_CYCLE_TARGET_SECONDS,
  CAST_RESULT,
  CAST_RESULTS,
  forClass,
  type CastResult,
} from '@deeppull/game-data';
import { formatEther, type Address } from 'viem';

import { HCU_LIMIT_SOURCE, type HcuLimits } from './hcu-limits.ts';
import { count } from './output.ts';
import { SMOKE_TOOL, summarize, type ResultTally, type Summary } from './smoke-plan.ts';

/**
 * The measurements of a smoke test as Markdown. On Sepolia the script writes them to
 * `packages/contracts/SEPOLIA.md`; a rehearsal on the local node prints them only.
 */

/** Names of the cast results as PRD section 8.4 lists them. */
export const RESULT_LABEL: Readonly<Record<CastResult, string>> = {
  [CAST_RESULT.empty]: 'Empty',
  [CAST_RESULT.caught]: 'Caught',
  [CAST_RESULT.hazard]: 'Hazard',
  [CAST_RESULT.cargoFull]: 'Cargo Full',
  [CAST_RESULT.stuckAlmost]: 'Stuck: Almost',
  [CAST_RESULT.stuckHeavy]: 'Stuck: Heavy',
  [CAST_RESULT.stuckImmovable]: 'Stuck: Immovable',
};

/** One mined transaction of the smoke test. */
export interface GasSample {
  readonly functionName: string;
  readonly gasUsed: bigint;
  /** What the sender paid per gas. */
  readonly effectiveGasPrice: bigint;
}

/** The phases of one cast, in milliseconds. */
export interface CastCycle {
  /** From the start of the cast to the transaction hash: the gas estimate, signing, sending. */
  readonly sendMs: number;
  /** From the hash to the mined receipt. */
  readonly mineMs: number;
  /** From the receipt to the decrypted result and outcome: two handles. */
  readonly decryptMs: number;
}

/** A finished two step purchase. */
export interface PurchaseMeasurement {
  readonly sku: number;
  readonly label: string;
  readonly paid: boolean;
  /** From sending `requestPurchase` to the mined `finalizePurchase`. */
  readonly totalMs: number;
  /** The public decryption of the success flag with its KMS proof. */
  readonly proveMs: number;
}

export interface SmokeMeasurements {
  /** ISO date and time of the run. */
  readonly ranAt: string;
  readonly networkName: string;
  readonly chainId: number;
  readonly seasonLabel: string;
  readonly game: Address;
  readonly wallet: Address;
  readonly blockGasLimit: bigint;
  /** The limits, or why they could not be read. */
  readonly hcu: HcuLimits | { readonly error: string };
  readonly castBudget: number;
  readonly stages: readonly string[];
  readonly gas: readonly GasSample[];
  readonly cycles: readonly CastCycle[];
  readonly results: ResultTally;
  readonly contentDecryptMs: number | undefined;
  readonly purchase: PurchaseMeasurement | undefined;
}

/** An amount of wei in ETH with six decimals. */
function ether(wei: bigint): string {
  return Number(formatEther(wei)).toFixed(6);
}

function percentOfCap(gas: number): string {
  return `${((gas / Number(TRANSACTION_GAS_CAP)) * 100).toFixed(1)}%`;
}

function seconds(milliseconds: number): string {
  return `${(milliseconds / 1_000).toFixed(1)} s`;
}

function secondsRow(name: string, summary: Summary | undefined): string {
  if (summary === undefined) return `| ${name} | none | | | |`;
  return `| ${name} | ${seconds(summary.median)} | ${seconds(summary.min)} | ${seconds(summary.max)} | ${summary.count} |`;
}

function gasRows(samples: readonly GasSample[]): string[] {
  const names = [...new Set(samples.map((sample) => sample.functionName))];
  return names.map((name) => {
    const own = samples.filter((sample) => sample.functionName === name);
    const summary = summarize(own.map((sample) => Number(sample.gasUsed)));
    if (summary === undefined) return `| \`${name}\` | 0 | | | | |`;
    const paid = own.reduce((sum, sample) => sum + sample.gasUsed * sample.effectiveGasPrice, 0n);
    const meanCost = paid / BigInt(own.length);
    return `| \`${name}\` | ${summary.count} | ${count(Math.round(summary.median))} | ${count(summary.min)} to ${count(summary.max)} | ${percentOfCap(summary.max)} | ${ether(meanCost)} |`;
  });
}

function hcuSection(hcu: SmokeMeasurements['hcu']): string[] {
  if ('error' in hcu) {
    return ['## HCU limits', '', `The limits could not be read: ${hcu.error}`, ''];
  }
  return [
    '## HCU limits',
    '',
    '| Limit | Value |',
    '| --- | --- |',
    `| Per block, for callers outside the whitelist | ${count(hcu.perBlock)} |`,
    `| Per transaction | ${count(hcu.perTransaction)} |`,
    `| Sequential depth per transaction | ${count(hcu.depthPerTransaction)} |`,
    `| The game is on the block limit whitelist | ${hcu.gameWhitelisted ? 'yes' : 'no'} |`,
    '',
    `\`HCULimit\` at ${hcu.hcuLimit} reports ${hcu.version}; the FHEVM executor is ${hcu.executor} and the ACL ${hcu.acl}.`,
    '',
    `Source: ${HCU_LIMIT_SOURCE}`,
    '',
  ];
}

export function renderSmokeReport(m: SmokeMeasurements): string {
  const target = forClass(CAST_CYCLE_TARGET_SECONDS, SMOKE_TOOL);
  const totals = m.cycles.map((cycle) => cycle.sendMs + cycle.mineMs + cycle.decryptMs);
  const castsDone = [...m.results.values()].reduce((sum, value) => sum + value, 0);

  const lines = [
    '# Sepolia measurements',
    '',
    'Written by `pnpm --filter @deeppull/contracts test:sepolia`. Do not edit this file by hand.',
    '',
    `Run at ${m.ranAt} on ${m.networkName} (chain ${m.chainId}) against ${m.seasonLabel} (${m.game}) by the wallet ${m.wallet}, with a session key sending every gameplay move. Stages: ${m.stages.join(', ')}.`,
    '',
    '## Gas',
    '',
    `A transaction may use at most ${count(TRANSACTION_GAS_CAP)} gas (EIP-7825). The latest block had a gas limit of ${count(m.blockGasLimit)}.`,
    '',
    '| Function | Transactions | Median gas | Range | Largest of the cap | Mean cost in ETH |',
    '| --- | --- | --- | --- | --- | --- |',
    ...gasRows(m.gas),
    '',
    ...hcuSection(m.hcu),
    '## Cast cycle',
    '',
    `The target for a rope cast is ${target} s for the whole cycle (PRD section 8.2). Decrypting covers the result and the outcome word: two handles in one user decryption.`,
    '',
    '| Phase | Median | Fastest | Slowest | Casts |',
    '| --- | --- | --- | --- | --- |',
    secondsRow('Send (estimate, sign, submit)', summarize(m.cycles.map((cycle) => cycle.sendMs))),
    secondsRow('Mine', summarize(m.cycles.map((cycle) => cycle.mineMs))),
    secondsRow('Decrypt', summarize(m.cycles.map((cycle) => cycle.decryptMs))),
    secondsRow('Whole cycle', summarize(totals)),
    '',
  ];
  if (m.contentDecryptMs !== undefined) {
    lines.push(
      `Decrypting the content code after \`openContainer\` took ${seconds(m.contentDecryptMs)}.`,
      '',
    );
  }

  lines.push(
    '## Results',
    '',
    `${count(castsDone)} casts of at most ${count(m.castBudget)}, with the rope at Village Pond. Results are counted only: which cell held what stays private.`,
    '',
    '| Result | Casts |',
    '| --- | --- |',
    ...CAST_RESULTS.map(
      (result) => `| ${RESULT_LABEL[result]} | ${count(m.results.get(result) ?? 0)} |`,
    ),
    '',
  );

  if (m.purchase !== undefined) {
    lines.push(
      '## Purchase',
      '',
      `${m.purchase.label} (SKU ${m.purchase.sku}): ${m.purchase.paid ? 'paid' : 'not covered by the balance, finalized as unpaid'}. Both steps took ${seconds(m.purchase.totalMs)}, of which ${seconds(m.purchase.proveMs)} for the public decryption of the success flag with its KMS proof.`,
      '',
    );
  }
  return lines.join('\n');
}
