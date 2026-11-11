import { Card } from '@deeppull/ui';

import { formatCell } from '../../lib/format.ts';
import type { DecryptedCatch } from '../../state/player-store.ts';
import { resultText } from './result-text.ts';

/** The result of one cast: what came up, or why nothing did (PRD 14). */
export function ResultCard({ decrypted }: { readonly decrypted: DecryptedCatch }) {
  const text = resultText(decrypted.view);
  return (
    <Card
      title={text.title}
      subtitle={`Cell ${formatCell(decrypted.cell)}`}
      {...(text.tier === undefined ? {} : { tier: text.tier })}
    >
      {text.detail}
    </Card>
  );
}
