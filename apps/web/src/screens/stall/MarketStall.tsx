import { COSMETICS, cosmeticSku, shopItemBySku } from '@deeppull/game-data';
import { Notice, Sheet } from '@deeppull/ui';

import { usePlay } from '../../app/PlayContext.tsx';
import { useCoins } from '../../chain/use-secrets.ts';
import { formatCoins } from '../../lib/format.ts';
import { offerFor, shortOfCheapest } from '../../systems/shop-offers.ts';
import type { SheetPanelProps } from '../panels.ts';
import { OfferList } from '../shop/OfferList.tsx';
import { PurchaseStatus } from '../shop/PurchaseStatus.tsx';
import { Wardrobe } from '../wardrobe/Wardrobe.tsx';

/**
 * The street vendor's stall in the town square: hats, vests, and boots (PRD 8.18), and the
 * wardrobe next to it. A purchase is the two step flow of PRD 8.8, shown as one action.
 */
export function MarketStall({ open, onClose }: SheetPanelProps) {
  const { profile } = usePlay();
  const coins = useCoins();
  const offers = COSMETICS.filter((cosmetic) => cosmetic.seller === 'streetVendor').map(
    (cosmetic) => offerFor(profile, shopItemBySku(cosmeticSku(cosmetic.id))),
  );
  // With the 50 starting coins nothing here is affordable yet (PRD 8.18): say so once.
  const short = shortOfCheapest(offers, coins.value);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Market stall"
      className="dp-counter"
      help="Looks are public and never change your luck."
    >
      <PurchaseStatus />
      {short !== undefined ? (
        <Notice>
          You need {formatCoins(short)} more coins for the cheapest item here. Sell a haul at the
          merchant to earn them.
        </Notice>
      ) : null}
      <section className="dp-shelf" aria-label="For sale">
        <h3 className="dp-section">For sale</h3>
        <OfferList label="For sale" offers={offers} coins={coins.value} />
      </section>
      <Wardrobe />
    </Sheet>
  );
}
