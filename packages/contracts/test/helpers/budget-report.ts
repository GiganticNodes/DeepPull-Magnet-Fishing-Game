/**
 * Builds `HCU.md` and `GAS.md` from the measurements of `test/budget/budget.test.ts` and checks
 * them against the budgets of PRD sections 12.7 and 12.8.
 */

import { MAIN_PROGRESSION } from '@deeppull/game-data';

/** Protocol and network limits a transaction or a contract has to stay within. */
export const LIMITS = {
  /** Total HCU per transaction: `MAX_HCU_PER_TX` in `@fhevm/host-contracts-cleartext`. */
  hcu: 20_000_000,
  /** Sequential HCU depth per transaction: `MAX_HCU_DEPTH_PER_TX` in the same package. */
  hcuDepth: 5_000_000,
  /** Gas per transaction: EIP-7825, `EIP_7825_TRANSACTION_GAS_CAP` in Hardhat. */
  transactionGas: 16_777_216n,
  /** Code size of a deployed contract in bytes: EIP-170. */
  contractBytes: 24_576,
} as const;

/** One measured transaction. */
export interface Sample {
  readonly gas: bigint;
  /** Total HCU of the transaction. */
  readonly hcu: number;
  /** Largest sequential HCU depth of the transaction. */
  readonly depth: number;
}

/** The HCU a function may use, as a share of the two limits. */
export interface BudgetRule {
  readonly text: string;
  /** Largest share of the total limit, and of the depth limit unless that has its own share. */
  readonly maxShare: number;
  readonly maxDepthShare?: number;
}

/** The budget rules of PRD 12.7. */
export const RULES = {
  /** `cast` and a 5 x 5 `scan` stay below half of both limits. */
  half: { text: 'Below 50% of both limits', maxShare: 0.5 },
  container: { text: 'Below 30% of both limits', maxShare: 0.3 },
  scanSmall: { text: 'Below 20% of both limits', maxShare: 0.2 },
  /** The 16 bit remainder alone is a tenth of the depth limit. */
  treasureMap: {
    text: 'Below 10% of the total limit and 20% of the depth limit',
    maxShare: 0.1,
    maxDepthShare: 0.2,
  },
  /** Listed as constant and small. */
  constant: { text: 'Constant, below 5% of both limits', maxShare: 0.05 },
  /** One time setup of a season. */
  setup: { text: 'Below 5% of both limits', maxShare: 0.05 },
  none: { text: 'No FHE operation', maxShare: 0 },
} as const satisfies Record<string, BudgetRule>;

/** One function in one public state, measured once or for several encrypted outcomes. */
export interface BudgetRow {
  readonly fn: string;
  readonly state: string;
  readonly rule: BudgetRule;
  readonly samples: readonly Sample[];
}

/** One deployed contract. */
export interface ContractSize {
  readonly name: string;
  readonly bytes: number;
  readonly gas: bigint;
}

/** One kind of transaction of a full progression. */
export interface ProgressionLine {
  readonly label: string;
  readonly count: number;
  readonly gasEach: bigint;
}

export interface BudgetReport {
  /** Exact versions of the packages the measurement ran on. */
  readonly versions: {
    readonly hardhat: string;
    readonly plugin: string;
    readonly solidity: string;
  };
  readonly rows: readonly BudgetRow[];
  readonly contracts: readonly ContractSize[];
  /** Gas of the 12 `initLakeZone` transactions together. */
  readonly tableSetupGas: bigint;
  readonly progression: readonly ProgressionLine[];
}

const group = (value: number | bigint): string => value.toLocaleString('en-US');
const share = (value: number, limit: number): string => `${((100 * value) / limit).toFixed(1)}%`;
const maxOf = (values: readonly bigint[]): bigint =>
  values.reduce((highest, value) => (value > highest ? value : highest), 0n);
const minOf = (values: readonly bigint[]): bigint =>
  values.reduce((lowest, value) => (value < lowest ? value : lowest), values[0] ?? 0n);

/** The highest gas a row measured. */
export function maxGas(row: BudgetRow): bigint {
  return maxOf(row.samples.map((sample) => sample.gas));
}

function gasRange(row: BudgetRow): string {
  const gas = row.samples.map((sample) => sample.gas);
  const lowest = minOf(gas);
  const highest = maxOf(gas);
  return lowest === highest ? group(highest) : `${group(lowest)} to ${group(highest)}`;
}

function table(header: readonly string[], lines: readonly (readonly string[])[]): string {
  const render = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;
  return [render(header), render(header.map(() => '---')), ...lines.map(render)].join('\n');
}

/**
 * Every way the measurements break a budget: an empty list means all functions and contracts are
 * within their limits.
 */
export function budgetViolations(report: BudgetReport): string[] {
  const violations: string[] = [];
  for (const row of report.rows) {
    const name = `${row.fn} (${row.state})`;
    const [first] = row.samples;
    if (first === undefined) {
      violations.push(`${name}: not measured`);
      continue;
    }
    for (const sample of row.samples) {
      // Constant work: one public state, one amount of FHE work.
      if (sample.hcu !== first.hcu || sample.depth !== first.depth) {
        violations.push(
          `${name}: HCU ${sample.hcu} at depth ${sample.depth} differs from ${first.hcu} at depth ${first.depth}`,
        );
      }
      if (sample.gas >= LIMITS.transactionGas) {
        violations.push(`${name}: ${group(sample.gas)} gas reaches the transaction gas cap`);
      }
    }
    if (first.hcu > row.rule.maxShare * LIMITS.hcu) {
      violations.push(`${name}: ${group(first.hcu)} HCU breaks "${row.rule.text}"`);
    }
    if (first.depth > (row.rule.maxDepthShare ?? row.rule.maxShare) * LIMITS.hcuDepth) {
      violations.push(`${name}: HCU depth ${group(first.depth)} breaks "${row.rule.text}"`);
    }
  }
  for (const contract of report.contracts) {
    if (contract.bytes > LIMITS.contractBytes) {
      violations.push(`${contract.name}: ${group(contract.bytes)} bytes of code exceed the limit`);
    }
  }
  return violations;
}

const HEADER =
  'Written by `pnpm --filter @deeppull/contracts test:budget`. Do not edit this file by hand.';

/** The content of `HCU.md`. It depends on the FHE operations only, so it is the same on every run. */
export function renderHcuReport(report: BudgetReport): string {
  const withFhe = report.rows.filter((row) => (row.samples[0]?.hcu ?? 0) > 0);
  const withoutFhe = [
    ...new Set(report.rows.filter((row) => !withFhe.includes(row)).map((row) => `\`${row.fn}\``)),
  ];
  const constantWork = withFhe
    .filter((row) => row.samples.length > 1)
    .map((row) => `- \`${row.fn}\`: ${row.state} (${row.samples.length} transactions).`);

  return `# HCU budget

${HEADER}

Homomorphic Complexity Units (HCU) are the FHE cost that the Zama Protocol charges a transaction. The numbers below come from the FHEVM mock of \`@fhevm/hardhat-plugin-v3\` ${report.versions.plugin} with \`@fhevm/solidity\` ${report.versions.solidity}: the plugin adds up the price of every FHE operation a transaction performed. HCU depends on the operations and never on the encrypted values, so a transaction costs the same on Sepolia as long as Sepolia uses the same price list.

## Limits

${table(
  ['Limit', 'Value', 'Source'],
  [
    [
      'Total HCU per transaction',
      group(LIMITS.hcu),
      '`MAX_HCU_PER_TX` in `@fhevm/host-contracts-cleartext`',
    ],
    [
      'Sequential HCU depth per transaction',
      group(LIMITS.hcuDepth),
      '`MAX_HCU_DEPTH_PER_TX` in the same package',
    ],
    [
      'HCU per block',
      'Not limited on the mock',
      'The Sepolia value is still to be read from the deployed HCU limit contract (PRD section 21, item 1)',
    ],
  ],
)}

## Functions

${table(
  ['Function', 'Public state', 'Total HCU', 'Of the limit', 'Depth', 'Of the limit', 'Budget rule'],
  withFhe.map((row) => {
    const hcu = row.samples[0]?.hcu ?? 0;
    const depth = row.samples[0]?.depth ?? 0;
    return [
      `\`${row.fn}\``,
      row.state,
      group(hcu),
      share(hcu, LIMITS.hcu),
      group(depth),
      share(depth, LIMITS.hcuDepth),
      row.rule.text,
    ];
  }),
)}

Every row is within its budget rule: the measurement test fails otherwise, and this file is only written when it passes.

Functions that perform no FHE operation: ${withoutFhe.join(', ')}.

## Constant work

For a given public state, a function does the same FHE work whatever the encrypted values are. These rows were measured with several encrypted outcomes, and every transaction of a row produced the same total and the same depth:

${constantWork.join('\n')}
`;
}

/** The content of `GAS.md`. Gas on the mock depends on the values, so it changes between runs. */
export function renderGasReport(report: BudgetReport): string {
  const cap = Number(LIMITS.transactionGas);
  const deploymentGas = report.contracts.reduce((sum, contract) => sum + contract.gas, 0n);
  const progressionGas = report.progression.reduce(
    (sum, line) => sum + BigInt(line.count) * line.gasEach,
    0n,
  );
  const transactions = report.progression.reduce((sum, line) => sum + line.count, 0);
  const etherAtOneGwei = (Number(progressionGas) / 1e9).toFixed(2);

  return `# Gas budget

${HEADER}

Measured on the simulated network of Hardhat ${report.versions.hardhat} with the FHEVM cleartext mock of \`@fhevm/hardhat-plugin-v3\` ${report.versions.plugin}. The mock writes the cleartext of every FHE result into storage, so gas on the mock depends on the values a transaction happens to produce and changes a little from run to run. Where several outcomes were measured, the table shows the range. These numbers size the budget. They are not Sepolia measurements: gas on Sepolia is recorded here once a season is deployed there (PRD section 21, item 2).

## Limit

A transaction may use at most ${group(LIMITS.transactionGas)} gas (EIP-7825). Hardhat applies the same cap on the simulated network from the Osaka hardfork on (\`EIP_7825_TRANSACTION_GAS_CAP\`).

## Functions

${table(
  ['Function', 'Public state', 'Gas', 'Of the cap'],
  report.rows.map((row) => [
    `\`${row.fn}\``,
    row.state,
    gasRange(row),
    share(Number(maxGas(row)), cap),
  ]),
)}

## Contracts

A deployed contract may hold at most ${group(LIMITS.contractBytes)} bytes of code (EIP-170).

${table(
  ['Contract', 'Code size in bytes', 'Of the limit', 'Deployment gas'],
  report.contracts.map((contract) => [
    `\`${contract.name}\``,
    group(contract.bytes),
    share(contract.bytes, LIMITS.contractBytes),
    group(contract.gas),
  ]),
)}

Deploying one season costs ${group(deploymentGas + report.tableSetupGas)} gas: ${group(deploymentGas)} for the contracts above and ${group(report.tableSetupGas)} for the 12 \`initLakeZone\` transactions.

## Gas of a full progression

An estimate for funding session keys and judge wallets. The counts are the medians of \`tools/economy-sim\` (PRD section 21, item 8) and the ${MAIN_PROGRESSION.length} purchases of the main progression, with one fuel purchase per round trip as an assumption. Every count is multiplied by the highest gas measured above.

${table(
  ['Transaction', 'Count', 'Gas each', 'Gas'],
  [
    ...report.progression.map((line) => [
      line.label,
      group(line.count),
      group(line.gasEach),
      group(BigInt(line.count) * line.gasEach),
    ]),
    ['Total', group(transactions), '', group(progressionGas)],
  ],
)}

At a gas price of 1 gwei this is ${etherAtOneGwei} ETH, and the cost scales with the gas price. Detector scans, treasure maps, missions, cosmetics, and museum exhibits are optional and not part of this estimate.
`;
}
