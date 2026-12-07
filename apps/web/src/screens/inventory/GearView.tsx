import { TREASURE_MAP_CODE, shopItemBySku } from '@deeppull/game-data';
import {
  Badge,
  Button,
  CargoIcon,
  ChestIcon,
  DetectorIcon,
  MagnetIcon,
  Row,
  RowList,
} from '@deeppull/ui';
import type { ReactNode } from 'react';

import {
  bombKitThumbnail,
  cableThumbnail,
  detectorThumbnail,
  magnetThumbnail,
  vehicleThumbnail,
} from '../../assets/icons.ts';
import { formatWeight } from '../../lib/format.ts';
import {
  gearOf,
  nextText,
  reachLabel,
  scanWindowLabel,
  type GearProfile,
  type NextUpgrade,
} from '../../systems/gear.ts';
import { CatalogThumb, ShopItemThumb, ThingThumb } from '../thumbs.tsx';

/** One shelf of the Gear page: a heading and its rows. */
function Shelf({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="dp-shelf" aria-label={title}>
      <h3 className="dp-section">{title}</h3>
      <RowList label={title}>{children}</RowList>
    </section>
  );
}

/** The value column of a line: the price of its next level at the Workshop, or `Max`. */
function nextProps(next: NextUpgrade): { readonly value: string; readonly unit?: string } {
  const text = nextText(next);
  return text.unit === undefined ? { value: text.value } : { value: text.value, unit: text.unit };
}

export interface GearViewProps {
  /** The public profile: levels and owned flags. */
  readonly profile: GearProfile;
  /** The decrypted map counter, undefined until it is read. It stays in memory. */
  readonly mapCount: bigint | undefined;
}

/**
 * The Gear page of the inventory: every vehicle, magnet, cable, hold, and tool the player owns,
 * at its level, with what it does and the price of its next level at the Workshop.
 */
export function GearView({ profile, mapCount }: GearViewProps) {
  const gear = gearOf(profile);
  const { nextVehicle, detector, bombKit, cable } = gear;
  return (
    <>
      <Shelf title="Vehicles">
        {gear.vehicles.map((vehicle) => (
          <Row
            key={vehicle.vehicleClass}
            media={
              <ThingThumb
                picture={vehicleThumbnail(vehicle.vehicleClass)}
                alt={vehicle.name}
                fallback={<CargoIcon />}
              />
            }
            label={vehicle.name}
            meta={vehicle.inUse ? <Badge tone="good">In use</Badge> : undefined}
          />
        ))}
        {nextVehicle.kind === 'buy' ? (
          <Row
            muted
            media={<ShopItemThumb item={shopItemBySku(nextVehicle.sku)} dimmed />}
            label={nextVehicle.name}
            {...nextProps(nextVehicle)}
          />
        ) : null}
      </Shelf>
      <Shelf title="Magnets">
        {gear.magnets.map((magnet) => (
          <Row
            key={magnet.toolClass}
            media={
              <ThingThumb
                picture={magnetThumbnail(magnet.toolClass, magnet.level)}
                alt={magnet.label}
                fallback={<MagnetIcon />}
              />
            }
            label={magnet.label}
            meta={`Lifts ${formatWeight(magnet.capacityGrams)}`}
            {...nextProps(magnet.next)}
          />
        ))}
      </Shelf>
      <Shelf title="Cable">
        <Row
          media={
            <ThingThumb
              picture={cableThumbnail(cable.level)}
              alt={cable.label}
              fallback={<MagnetIcon />}
            />
          }
          label={cable.label}
          meta={reachLabel(cable.reachCells)}
          {...nextProps(cable.next)}
        />
      </Shelf>
      <Shelf title="Cargo holds">
        {gear.cargo.map((hold) => (
          <Row
            key={hold.vehicleClass}
            media={
              <ThingThumb
                picture={vehicleThumbnail(hold.vehicleClass)}
                alt={hold.label}
                fallback={<CargoIcon />}
              />
            }
            label={hold.label}
            meta={`Holds ${formatWeight(hold.capacityGrams)}`}
            {...nextProps(hold.next)}
          />
        ))}
      </Shelf>
      <Shelf title="Tools">
        <Row
          muted={detector.detector === undefined}
          media={
            <ThingThumb
              picture={
                detector.detector === undefined
                  ? undefined
                  : detectorThumbnail(detector.detector.level)
              }
              alt={detector.label}
              fallback={<DetectorIcon />}
            />
          }
          label={detector.label}
          meta={
            detector.detector === undefined ? 'None' : `Scans ${scanWindowLabel(detector.detector)}`
          }
          {...nextProps(detector.next)}
        />
        <Row
          muted={!bombKit.owned}
          media={
            <ThingThumb
              picture={bombKit.owned ? bombKitThumbnail() : undefined}
              alt={bombKit.label}
              fallback={<ChestIcon />}
            />
          }
          label={bombKit.label}
          meta={bombKit.owned ? 'Owned' : 'None'}
          {...(bombKit.owned ? {} : nextProps(bombKit.next))}
        />
        <Row
          media={<CatalogThumb code={TREASURE_MAP_CODE} name="Treasure map" />}
          label="Treasure maps"
          meta={mapCount === undefined ? 'Reading' : undefined}
          value={mapCount === undefined ? undefined : mapCount.toString()}
        />
      </Shelf>
    </>
  );
}

/**
 * The foot of the Gear page: the way to the Workshop in Town, or where it is when the chain puts
 * the player elsewhere.
 */
export function UpgradeFoot({ onUpgrade }: { readonly onUpgrade: (() => void) | undefined }) {
  if (onUpgrade === undefined) {
    return <p className="dp-quiet">Upgrade at the Workshop in Town.</p>;
  }
  return <Button onClick={onUpgrade}>Upgrade at the Workshop</Button>;
}
