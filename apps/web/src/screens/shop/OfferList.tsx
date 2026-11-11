import { Badge, Button, Card } from '@deeppull/ui';

import { usePurchases } from '../../chain/PurchaseProvider.tsx';
import { isBusy } from '../../chain/transaction-machine.ts';
import { formatCoins } from '../../lib/format.ts';
import type { Offer } from '../../systems/shop-offers.ts';

export interface OfferListProps {
  readonly offers: readonly Offer[];
  /** The decrypted balance of the player, when it is known. */
  readonly coins: bigint | undefined;
  /** The label of the buy button. Default: `Buy`. */
  readonly action?: string;
}

/** One thing a counter sells: its price, and a button when it can be bought now. */
function OfferCard({
  offer,
  coins,
  action,
}: {
  readonly offer: Offer;
  readonly coins: bigint | undefined;
  readonly action: string;
}) {
  const purchases = usePurchases();
  const price = BigInt(offer.price);
  // The balance is checked here so that a request the chain would refuse is rare (PRD 8.8).
  // The chain decides: it compares the encrypted balance with the price.
  const short = coins !== undefined && coins < price ? price - coins : undefined;

  return (
    <Card title={offer.item.label} subtitle={`${formatCoins(price)} coins`} level={4}>
      {offer.state === 'owned' ? <Badge tone="good">Owned</Badge> : null}
      {offer.state === 'locked' ? <Badge>Not available yet</Badge> : null}
      {offer.state === 'available' ? (
        <div className="dp-stack">
          <Button
            busy={isBusy(purchases.state)}
            disabled={short !== undefined}
            aria-label={`${action}: ${offer.item.label}`}
            onClick={() => {
              purchases.buy(offer.item.sku, offer.quantity);
            }}
          >
            {action}
          </Button>
          {short === undefined ? null : <span>You need {formatCoins(short)} more coins.</span>}
        </div>
      ) : null}
    </Card>
  );
}

/** The offers of a counter as cards. */
export function OfferList({ offers, coins, action = 'Buy' }: OfferListProps) {
  return (
    <div className="dp-cards">
      {offers.map((offer) => (
        <OfferCard key={offer.item.sku} offer={offer} coins={coins} action={action} />
      ))}
    </div>
  );
}
