import { Panel } from '@deeppull/ui';

/** What the panel says, in three columns. It follows PRD section 7 and the ACL matrix. */
const COLUMNS = [
  {
    title: 'Secret',
    lines: [
      'What lies in every cell of the lakebed',
      'What your magnet pulls up: the item, its weight, and its value',
      'What is inside a container',
      'Your coins, your cargo, your treasure maps, and your detector signals',
      'Your score, until the season ends',
    ],
  },
  {
    title: 'Public',
    lines: [
      'The rules, the odds tables, the prices, and the contract code',
      'Where and when each angler casts, and with which magnet',
      'Vehicles, upgrades, fuel, and where each angler is',
      'That someone sold, opened, scanned, or used a map, but never what it gave them',
      'Finds an angler chooses to show at the museum',
    ],
  },
  {
    title: 'Who can read what',
    lines: [
      'Nobody can read a lakebed cell, not even the makers of the game.',
      'Only you can decrypt your catches, coins, and signals, after one signature from your wallet.',
      'The session key in your browser sends your moves, but it can never decrypt anything.',
      'When the season ends, every score and every cast is revealed, so anyone can check each result.',
    ],
  },
] as const;

/**
 * "How the secret lakebed works" (PRD 8.19 and 14): what the Zama Protocol keeps encrypted,
 * what everyone can see, and who can decrypt what.
 */
export function SecretLakebed() {
  return (
    <Panel title="How the secret lakebed works">
      <p>
        The lakebed lives on chain, encrypted with fully homomorphic encryption. The contract
        computes on the encrypted cells without ever seeing them, so nobody can peek at the good
        spots or replay a cast until it pays.
      </p>
      <div className="dp-explainer">
        {COLUMNS.map((column) => (
          <section key={column.title} className="dp-explainer__column">
            <h3 className="dp-section">{column.title}</h3>
            <ul className="dp-explainer__list">
              {column.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Panel>
  );
}
