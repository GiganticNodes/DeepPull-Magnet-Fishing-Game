import { shopItemBySku } from '@deeppull/game-data';
import { Button, Notice } from '@deeppull/ui';

import { usePurchases } from '../../chain/PurchaseProvider.tsx';

/**
 * What a counter says about the purchase flow: only a failure, with the way to finish a
 * purchase that waits between its two steps, or a refused payment. While a purchase runs, the
 * transaction chip and the busy buy button show it; once it is paid, the row shows it owned.
 */
export function PurchaseStatus() {
  const { state, last, stuck, resume } = usePurchases();

  if (state.phase === 'failed' && state.failure !== undefined) {
    return (
      <div className="dp-stack">
        <Notice tone="error">
          {state.failure.message} {state.failure.hint}
        </Notice>
        {stuck ? (
          <Button tone="quiet" onClick={resume}>
            Finish the purchase
          </Button>
        ) : null}
      </div>
    );
  }
  if (state.phase === 'done' && last !== undefined && !last.paid) {
    return (
      <Notice tone="error">
        Not enough coins for the {shopItemBySku(last.sku).label}. Nothing was paid.
      </Notice>
    );
  }
  return null;
}
