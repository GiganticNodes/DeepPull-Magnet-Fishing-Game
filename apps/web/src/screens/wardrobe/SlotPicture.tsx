import type { CosmeticSlot } from '@deeppull/game-data';

import { StallIcon, StickerIcon } from '../icons.tsx';
import { ThingThumb } from '../thumbs.tsx';
import type { SlotView } from './slot-look.ts';

/**
 * The picture of one wardrobe slot. An `empty` slot is a ghost thumb: the first cosmetic of its
 * kind, grey and faint in a sunken socket with a plus, decorative because the row says "No hat".
 */
export function SlotPicture({
  slot,
  view,
}: {
  readonly slot: CosmeticSlot;
  readonly view: SlotView;
}) {
  return (
    <ThingThumb
      picture={view.picture}
      alt={view.value}
      fallback={slot.category === 'sticker' ? <StickerIcon /> : <StallIcon />}
      ghost={view.look === 'empty'}
    />
  );
}
