import {
  SKU_FAMILY,
  fuelSku,
  shopItemBySku,
  vehicleByClass,
  type PurchasableClass,
  type SkuFamily,
} from '@deeppull/game-data';
import { Button, Card, Meter, Panel } from '@deeppull/ui';

import { usePlay } from '../../app/PlayContext.tsx';
import { usePurchases } from '../../chain/PurchaseProvider.tsx';
import { isBusy } from '../../chain/transaction-machine.ts';
import { useCoins } from '../../chain/use-secrets.ts';
import { formatCoins, formatPercent } from '../../lib/format.ts';
import { offerFor, offersOf, tankShare } from '../../systems/shop-offers.ts';
import { ownedVehicles } from '../../systems/travel.ts';
import { OfferList } from '../shop/OfferList.tsx';

/** The shelves of the workshop, in the order a player grows into them. */
const SHELVES: readonly { readonly title: string; readonly families: readonly SkuFamily[] }[] = [
  { title: 'Vehicles', families: [SKU_FAMILY.vehicle] },
  { title: 'Magnets', families: [SKU_FAMILY.magnet] },
  { title: 'Cable', families: [SKU_FAMILY.cable] },
  { title: 'Cargo holds', families: [SKU_FAMILY.cargo] },
  { title: 'Metal detectors', families: [SKU_FAMILY.detector] },
  { title: 'Safety', families: [SKU_FAMILY.bombKit] },
];

function hasTank(vehicleClass: number): vehicleClass is PurchasableClass {
  return vehicleClass === 2 || vehicleClass === 3 || vehicleClass === 4;
}

/** The pump of one vehicle: a gauge and a fill up, never raw fuel units (PRD 8.3). */
function Pump({
  vehicleClass,
  coins,
}: {
  readonly vehicleClass: PurchasableClass;
  readonly coins: bigint | undefined;
}) {
  const { profile } = usePlay();
  const purchases = usePurchases();
  const vehicle = vehicleByClass(vehicleClass);
  const offer = offerFor(profile, shopItemBySku(fuelSku(vehicleClass)));
  const share = tankShare(profile, vehicleClass);
  const price = BigInt(offer.price);
  const short = coins !== undefined && coins < price;

  return (
    <Card title={vehicle.name} subtitle="Fuel" level={4}>
      <div className="dp-stack">
        <Meter label="Tank" value={share} max={1} valueText={formatPercent(share)} />
        {offer.state === 'available' ? (
          <>
            <Button
              busy={isBusy(purchases.state)}
              disabled={short}
              aria-label={`Fill up the ${vehicle.name}`}
              onClick={() => {
                purchases.buy(offer.item.sku, offer.quantity);
              }}
            >
              Fill up for {formatCoins(price)} coins
            </Button>
            {short ? <span>You do not have enough coins for a full tank.</span> : null}
          </>
        ) : (
          <span>The tank is full.</span>
        )}
      </div>
    </Card>
  );
}

/**
 * The workshop and garage with the fuel station next to it: vehicles, magnets, cable, cargo
 * holds, the Bomb Disposal Kit, and fuel. Every purchase is the two step flow of PRD 8.8,
 * shown as one action.
 */
export function WorkshopScreen() {
  const { profile } = usePlay();
  const coins = useCoins();
  const pumps = ownedVehicles(profile).filter(hasTank);
  return (
    <Panel title="Workshop and garage">
      {SHELVES.map((shelf) => (
        <section key={shelf.title} aria-label={shelf.title}>
          <h3 className="dp-section">{shelf.title}</h3>
          <OfferList offers={offersOf(profile, shelf.families)} coins={coins.value} />
        </section>
      ))}
      <section aria-label="Fuel station">
        <h3 className="dp-section">Fuel station</h3>
        {pumps.length === 0 ? (
          <p>The starter car runs without fuel. Bigger vehicles fill up here.</p>
        ) : (
          <div className="dp-cards">
            {pumps.map((vehicleClass) => (
              <Pump key={vehicleClass} vehicleClass={vehicleClass} coins={coins.value} />
            ))}
          </div>
        )}
      </section>
    </Panel>
  );
}
