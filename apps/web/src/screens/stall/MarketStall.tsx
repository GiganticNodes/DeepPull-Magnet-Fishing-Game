import { COSMETICS, cosmeticSku, shopItemBySku } from '@deeppull/game-data';
import { Panel } from '@deeppull/ui';

import { usePlay } from '../../app/PlayContext.tsx';
import { useCoins } from '../../chain/use-secrets.ts';
import { offerFor } from '../../systems/shop-offers.ts';
import { OfferList } from '../shop/OfferList.tsx';
import { Wardrobe } from '../wardrobe/Wardrobe.tsx';

/**
 * The street vendor's stall in the town square: hats, vests, and boots (PRD 8.18). A purchase
 * is the two step flow of PRD 8.8, shown as one action. The wardrobe sits next to it.
 */
export function MarketStall() {
  const { profile } = usePlay();
  const coins = useCoins();
  const offers = COSMETICS.filter((cosmetic) => cosmetic.seller === 'streetVendor').map(
    (cosmetic) => offerFor(profile, shopItemBySku(cosmeticSku(cosmetic.id))),
  );

  return (
    <>
      <Panel title="Market stall">
        <p>Hats, vests, and boots for a day at the lake. They change your look, never your luck.</p>
        <OfferList offers={offers} coins={coins.value} />
      </Panel>
      <Wardrobe />
    </>
  );
}
