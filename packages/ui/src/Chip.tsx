import type { ReactNode } from 'react';

import { AlertIcon, CheckIcon } from './icons/index.tsx';

export type ChipTone = 'running' | 'done' | 'failed';

export interface ChipProps {
  /** `running` while the chain action runs, then how it ended. */
  readonly tone?: ChipTone | undefined;
  /** The action in a few words, with the same verb as its button: `Casting`, `Sold`. */
  readonly children: ReactNode;
}

function ChipMark({ tone }: { readonly tone: ChipTone }) {
  if (tone === 'done') return <CheckIcon />;
  if (tone === 'failed') return <AlertIcon />;
  return <span className="dp-chip__ring" aria-hidden="true" />;
}

/**
 * The transaction chip of the HUD, the only pill of the interface. It is not a live region
 * itself: the HUD keeps one live region in the page and puts the chip inside it.
 */
export function Chip({ tone = 'running', children }: ChipProps) {
  return (
    <span className={`dp-chip dp-chip--${tone}`}>
      <ChipMark tone={tone} />
      <span>{children}</span>
    </span>
  );
}
