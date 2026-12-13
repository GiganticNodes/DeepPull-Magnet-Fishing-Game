import { SKU_FAMILY, type ShopItem } from '@deeppull/game-data';
import {
  CargoIcon,
  ChestIcon,
  DetectorIcon,
  FuelIcon,
  MagnetIcon,
  Thumb,
  type ThumbSize,
} from '@deeppull/ui';
import type { ReactNode } from 'react';

import { catalogThumbnail, shopItemThumbnail, type Thumbnail } from '../assets/icons.ts';
import { StallIcon, StickerIcon } from './icons.tsx';

export interface ThingThumbProps {
  /** The picture from `assets/icons.ts`; undefined shows the fallback icon. */
  readonly picture: Thumbnail | undefined;
  /** The game's own name of the thing. */
  readonly alt: string;
  /** One icon of the set for a thing without a picture. */
  readonly fallback: ReactNode;
  readonly size?: ThumbSize | undefined;
  readonly dimmed?: boolean | undefined;
  /** An empty place this kind of thing fills: the picture grey and faint, with a plus. */
  readonly ghost?: boolean | undefined;
  readonly badge?: ReactNode;
}

/** The thumbnail of one game thing in a list row or tile. */
export function ThingThumb({
  picture,
  alt,
  fallback,
  size,
  dimmed,
  ghost,
  badge,
}: ThingThumbProps) {
  return (
    <Thumb
      src={picture?.src}
      srcSet={picture?.srcSet}
      shape={picture?.shape}
      alt={alt}
      fallback={fallback}
      size={size}
      dimmed={dimmed}
      ghost={ghost}
      badge={badge}
    />
  );
}

/** The icon of the set for a shop row whose thing has no picture. */
function shopFallback(item: ShopItem): ReactNode {
  switch (item.family) {
    case SKU_FAMILY.magnet:
    case SKU_FAMILY.cable:
      return <MagnetIcon />;
    case SKU_FAMILY.vehicle:
    case SKU_FAMILY.cargo:
      return <CargoIcon />;
    case SKU_FAMILY.fuel:
      return <FuelIcon />;
    case SKU_FAMILY.detector:
      return <DetectorIcon />;
    case SKU_FAMILY.bombKit:
      return <ChestIcon />;
    case SKU_FAMILY.cosmetic:
      return item.label.endsWith(' sticker') ? <StickerIcon /> : <StallIcon />;
  }
}

/** The thumbnail of what a shop row sells. */
export function ShopItemThumb({
  item,
  dimmed,
  badge,
}: {
  readonly item: ShopItem;
  readonly dimmed?: boolean | undefined;
  readonly badge?: ReactNode;
}) {
  return (
    <ThingThumb
      picture={shopItemThumbnail(item)}
      alt={item.label}
      fallback={shopFallback(item)}
      dimmed={dimmed}
      badge={badge}
    />
  );
}

/** The thumbnail of a catch item, container, hazard, or content by its catalog code. */
export function CatalogThumb({
  code,
  name,
  size,
  dimmed,
}: {
  readonly code: number;
  readonly name: string;
  readonly size?: ThumbSize | undefined;
  readonly dimmed?: boolean | undefined;
}) {
  return (
    <ThingThumb
      picture={catalogThumbnail(code)}
      alt={name}
      fallback={<ChestIcon />}
      size={size}
      dimmed={dimmed}
    />
  );
}
