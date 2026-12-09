import {
  COSMETICS,
  SKU_FAMILY,
  cosmeticSku,
  fuelSku,
  shopItemBySku,
  vehicleByClass,
  type CosmeticCategory,
  type PurchasableClass,
  type SkuFamily,
  type ToolClass,
} from '@deeppull/game-data';
import { Button, FuelIcon, Row, RowList, Sheet } from '@deeppull/ui';

import { usePlay } from '../../app/PlayContext.tsx';
import { vehicleThumbnail } from '../../assets/icons.ts';
import { usePurchases } from '../../chain/PurchaseProvider.tsx';
import { isBusy } from '../../chain/transaction-machine.ts';
import { useCoins } from '../../chain/use-secrets.ts';
import { formatCoins, formatPercent } from '../../lib/format.ts';
import {
  offerFor,
  offersOf,
  tankShare,
  type Offer,
  type Shopper,
} from '../../systems/shop-offers.ts';
import { ownedVehicles } from '../../systems/travel.ts';
import type { SheetPanelProps } from '../panels.ts';
import { OfferList } from '../shop/OfferList.tsx';
import { PurchaseStatus } from '../shop/PurchaseStatus.tsx';
import { ThingThumb } from '../thumbs.tsx';

/** The shelves of the workshop, in the order a player grows into them. */
const SHELVES: readonly { readonly title: string; readonly families: readonly SkuFamily[] }[] = [
  { title: 'Vehicles', families: [SKU_FAMILY.vehicle] },
  { title: 'Magnets', families: [SKU_FAMILY.magnet] },
  { title: 'Cable', families: [SKU_FAMILY.cable] },
  { title: 'Cargo holds', families: [SKU_FAMILY.cargo] },
  { title: 'Metal detectors', families: [SKU_FAMILY.detector] },
  { title: 'Safety', families: [SKU_FAMILY.bombKit] },
];

interface CosmeticShelf {
  readonly title: string;
  readonly category: CosmeticCategory;
}

/** The mechanic's cosmetics, one shelf per category (PRD 8.18). */
const COSMETIC_SHELVES: readonly CosmeticShelf[] = [
  { title: 'Paint', category: 'paint' },
  { title: 'Stickers', category: 'sticker' },
  { title: 'Magnet skins', category: 'magnetSkin' },
];

/** The mechanic's cosmetics of one category. Paint is offered for vehicles in the garage. */
function cosmeticOffers(
  shopper: Shopper,
  category: CosmeticCategory,
  garage: readonly ToolClass[],
): Offer[] {
  return COSMETICS.filter(
    (cosmetic) =>
      cosmetic.seller === 'mechanic' &&
      cosmetic.category === category &&
      (cosmetic.vehicleClass === undefined || garage.includes(cosmetic.vehicleClass)),
  ).map((cosmetic) => offerFor(shopper, shopItemBySku(cosmeticSku(cosmetic.id))));
}

function hasTank(vehicleClass: number): vehicleClass is PurchasableClass {
  return vehicleClass === 2 || vehicleClass === 3 || vehicleClass === 4;
}

/** The pump of one vehicle: how full the tank is and a fill up, never raw fuel units (PRD 8.3). */
function PumpRow({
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
  const available = offer.state === 'available';
  const short = available && coins !== undefined && coins < price ? price - coins : undefined;
  const tank = `Tank ${formatPercent(share)}`;

  return (
    <Row
      media={
        <ThingThumb
          picture={vehicleThumbnail(vehicleClass)}
          alt={vehicle.name}
          fallback={<FuelIcon />}
        />
      }
      label={vehicle.name}
      meta={short === undefined ? tank : `${tank}, need ${formatCoins(short)} more`}
      value={available ? formatCoins(price) : 'Full'}
      unit={available ? 'coins' : undefined}
      action={
        available ? (
          <Button
            tone="quiet"
            busy={isBusy(purchases.state)}
            disabled={short !== undefined}
            aria-label={`Fill up the ${vehicle.name}`}
            onClick={() => {
              purchases.buy(offer.item.sku, offer.quantity);
            }}
          >
            Fill up
          </Button>
        ) : undefined
      }
    />
  );
}

/**
 * The workshop and garage with the fuel station next to it: vehicles, magnets, cable, cargo
 * holds, the Bomb Disposal Kit, paint, stickers, magnet skins, and fuel. Every purchase is the
 * two step flow of PRD 8.8, shown as one action.
 */
export function WorkshopScreen({ open, onClose }: SheetPanelProps) {
  const { profile } = usePlay();
  const coins = useCoins();
  const garage = ownedVehicles(profile);
  const pumps = garage.filter(hasTank);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Workshop"
      className="dp-counter"
      help="Paint, stickers, and skins are worn at the market stall."
    >
      <PurchaseStatus />
      {SHELVES.map((shelf) => (
        <section key={shelf.title} className="dp-shelf" aria-label={shelf.title}>
          <h3 className="dp-section">{shelf.title}</h3>
          <OfferList
            label={shelf.title}
            offers={offersOf(profile, shelf.families)}
            coins={coins.value}
          />
        </section>
      ))}
      {pumps.length === 0 ? null : (
        <section className="dp-shelf" aria-label="Fuel station">
          <h3 className="dp-section">Fuel station</h3>
          <RowList label="Fuel station">
            {pumps.map((vehicleClass) => (
              <PumpRow key={vehicleClass} vehicleClass={vehicleClass} coins={coins.value} />
            ))}
          </RowList>
        </section>
      )}
      {COSMETIC_SHELVES.map((shelf) => (
        <section key={shelf.title} className="dp-shelf" aria-label={shelf.title}>
          <h3 className="dp-section">{shelf.title}</h3>
          <OfferList
            label={shelf.title}
            offers={cosmeticOffers(profile, shelf.category, garage)}
            coins={coins.value}
          />
        </section>
      ))}
    </Sheet>
  );
}
