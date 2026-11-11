import { shopItemBySku } from '@deeppull/game-data';
import { Button, Notice, Spinner } from '@deeppull/ui';

import { usePurchases } from '../../chain/PurchaseProvider.tsx';
import { isBusy } from '../../chain/transaction-machine.ts';

/**
 * The one progress indicator of a purchase. A purchase takes two transactions and a public
 * decryption in between; the player sees one action that runs and then succeeds or not.
 */
export function PurchaseStatus() {
  const { state, last, stuck, resume } = usePurchases();

  if (isBusy(state)) {
    const paying = state.phase === 'preparing' || state.phase === 'pending';
    return <Spinner label={paying ? 'Paying at the counter' : 'Checking the payment'} />;
  }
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
  if (state.phase === 'done' && last !== undefined) {
    const label = shopItemBySku(last.sku).label;
    return last.paid ? (
      <Notice tone="success">Bought: {label}.</Notice>
    ) : (
      <Notice tone="warning">
        Not enough coins for: {label}. Nothing was taken from your balance.
      </Notice>
    );
  }
  return null;
}
