import { Badge, Button, LockIcon, Row, RowList } from '@deeppull/ui';

import { usePurchases } from '../../chain/PurchaseProvider.tsx';
import { isBusy } from '../../chain/transaction-machine.ts';
import { formatCoins } from '../../lib/format.ts';
import type { Offer } from '../../systems/shop-offers.ts';
import { ShopItemThumb } from '../thumbs.tsx';
import './counter.css';

export interface OfferListProps {
  readonly offers: readonly Offer[];
  /** The decrypted balance of the player, when it is known. */
  readonly coins: bigint | undefined;
  /** Names the list for assistive technology. */
  readonly label: string;
  /** The label of the buy button. Default: `Buy`. */
  readonly action?: string;
}

/** One thing a counter sells: its price, and a button when it can be bought now. */
function OfferRow({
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
  const owned = offer.state === 'owned';
  const locked = offer.state === 'locked';

  return (
    <Row
      media={
        <ShopItemThumb
          item={offer.item}
          dimmed={locked}
          badge={locked ? <LockIcon /> : undefined}
        />
      }
      label={offer.item.label}
      meta={
        locked
          ? 'Locked'
          : !owned && short !== undefined
            ? `Need ${formatCoins(short)} more`
            : undefined
      }
      value={owned ? <Badge tone="good">Owned</Badge> : formatCoins(price)}
      unit={owned ? undefined : 'coins'}
      action={
        offer.state === 'available' ? (
          <Button
            tone="quiet"
            busy={isBusy(purchases.state)}
            disabled={short !== undefined}
            aria-label={`${action}: ${offer.item.label}`}
            onClick={() => {
              purchases.buy(offer.item.sku, offer.quantity);
            }}
          >
            {action}
          </Button>
        ) : undefined
      }
    />
  );
}

/** The offers of a counter as rows: price on the right, a quiet buy button at the end. */
export function OfferList({ offers, coins, label, action = 'Buy' }: OfferListProps) {
  return (
    <RowList label={label}>
      {offers.map((offer) => (
        <OfferRow key={offer.item.sku} offer={offer} coins={coins} action={action} />
      ))}
    </RowList>
  );
}
