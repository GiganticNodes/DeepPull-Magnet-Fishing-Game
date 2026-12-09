import { LockIcon, MossTuft } from '@deeppull/ui';
import { useId, useState, type ReactNode } from 'react';

import { EyeIcon, KeyIcon } from '../icons.tsx';

interface Fact {
  readonly key: 'secret' | 'public' | 'readers';
  readonly title: string;
  readonly icon: ReactNode;
  readonly lines: readonly string[];
}

/** What the three icons open. It follows PRD section 7 and the ACL matrix. */
const LAKEBED_FACTS: readonly Fact[] = [
  {
    key: 'secret',
    title: 'Secret',
    icon: <LockIcon />,
    lines: [
      'Every cell of the lakebed: the contract computes on it without seeing it',
      'What your magnet pulls up, and what a container holds',
      'Your coins, cargo, treasure maps, and detector signals',
      'Your score, until the season ends',
    ],
  },
  {
    key: 'public',
    title: 'Public',
    icon: <EyeIcon />,
    lines: [
      'The rules, the odds, the prices, and the contract code',
      'Where and when each angler casts, and with which magnet',
      'That someone sold, opened, or scanned, never what it gave them',
      'Finds an angler chooses to show at the museum',
    ],
  },
  {
    key: 'readers',
    title: 'Who reads what',
    icon: <KeyIcon />,
    lines: [
      'Nobody can read a lakebed cell, not even the makers of the game',
      'Only your wallet decrypts your catches and coins',
      'The session key plays for you but decrypts nothing',
      'After the season, every cast is revealed for anyone to check',
    ],
  },
];

/**
 * "How the secret lakebed works" (PRD 8.19 and 14) as three stone tiles on a sand slab: what the
 * Zama Protocol keeps encrypted, what everyone can see, and who can decrypt what. Each one opens
 * its details; the open one stands raised on a gold plate.
 */
export function SecretLakebed() {
  const titleId = useId();
  const detailsId = useId();
  const [shown, setShown] = useState<Fact['key']>();
  const fact = LAKEBED_FACTS.find((candidate) => candidate.key === shown);

  return (
    <section
      className="dp-secrets dp-slab dp-slab--lg dp-slab--riveted dp-on-sand"
      aria-labelledby={titleId}
    >
      <MossTuft className="dp-secrets__moss" size={34} variant={2} />
      <h2 id={titleId} className="dp-secrets__title dp-slab dp-slab--md dp-stone--brick">
        How the secret lakebed works
      </h2>
      <div className="dp-secrets__choices">
        {LAKEBED_FACTS.map((candidate) => {
          const open = candidate.key === shown;
          return (
            <button
              key={candidate.key}
              type="button"
              className={
                open ? 'dp-secrets__choice dp-tile dp-tile--selected' : 'dp-secrets__choice dp-tile'
              }
              aria-expanded={open}
              aria-controls={detailsId}
              onClick={() => {
                setShown((current) => (current === candidate.key ? undefined : candidate.key));
              }}
            >
              {candidate.icon}
              <span>{candidate.title}</span>
            </button>
          );
        })}
      </div>
      <ul id={detailsId} className="dp-secrets__details" hidden={fact === undefined}>
        {fact?.lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </section>
  );
}
