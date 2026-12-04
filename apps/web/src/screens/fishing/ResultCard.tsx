import { Card } from '@deeppull/ui';

import { formatCell } from '../../lib/format.ts';
import type { DecryptedCatch } from '../../state/player-store.ts';
import { CatalogThumb } from '../thumbs.tsx';
import { resultText } from './result-text.ts';

/**
 * The result of one cast: what came up, or why nothing did (PRD 14). A catch or a hazard shows
 * its picture next to the words; it is the player's own decrypted result, named in the title.
 */
export function ResultCard({ decrypted }: { readonly decrypted: DecryptedCatch }) {
  const { view } = decrypted;
  const text = resultText(view);
  const entry = view.kind === 'caught' || view.kind === 'hazard' ? view.entry : undefined;
  return (
    <Card
      title={text.title}
      subtitle={`Cell ${formatCell(decrypted.cell)}`}
      {...(text.tier === undefined ? {} : { tier: text.tier })}
    >
      {entry === undefined ? (
        text.detail
      ) : (
        <span className="dp-result">
          <CatalogThumb code={entry.code} name={entry.name} size="md" />
          <span>{text.detail}</span>
        </span>
      )}
    </Card>
  );
}
