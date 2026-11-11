import { COSMETICS, cosmeticSku, shopItemBySku } from '@deeppull/game-data';
import { Sheet } from '@deeppull/ui';

import { usePlay } from '../../app/PlayContext.tsx';
import { useCoins } from '../../chain/use-secrets.ts';
import { offerFor } from '../../systems/shop-offers.ts';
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

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Market stall"
      help="Looks are public and never change your luck."
    >
      <PurchaseStatus />
      <section className="dp-shelf" aria-label="For sale">
        <h3 className="dp-section">For sale</h3>
        <OfferList label="For sale" offers={offers} coins={coins.value} />
      </section>
      <Wardrobe />
    </Sheet>
  );
}
