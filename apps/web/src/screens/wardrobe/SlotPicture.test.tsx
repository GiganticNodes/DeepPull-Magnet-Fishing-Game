import { COSMETIC_SLOTS, COSMETICS, type CosmeticSlot } from '@deeppull/game-data';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { cosmeticThumbnail, thumbnailOf } from '../../assets/icons.ts';
import { slotView } from './slot-look.ts';
import { SlotPicture } from './SlotPicture.tsx';

afterEach(cleanup);

function slotOf(category: CosmeticSlot['category'], vehicleClass?: number): CosmeticSlot {
  const slot = COSMETIC_SLOTS.find(
    (candidate) => candidate.category === category && candidate.vehicleClass === vehicleClass,
  );
  if (slot === undefined) throw new Error(`No ${category} slot.`);
  return slot;
}

function cosmeticNamed(name: string) {
  const cosmetic = COSMETICS.find((candidate) => candidate.name === name);
  if (cosmetic === undefined) throw new Error(`No cosmetic ${name}.`);
  return cosmetic;
}

function renderSlot(slot: CosmeticSlot, equippedId: number) {
  return render(<SlotPicture slot={slot} view={slotView(slot, equippedId)} />);
}

describe('wardrobe slot picture', () => {
  it('shows an empty hat slot as the Bucket Hat, grey and decorative, with a plus', () => {
    const { container } = renderSlot(slotOf('hat'), 0);
    const image = container.querySelector('img');
    expect(image?.getAttribute('src')).toBe(cosmeticThumbnail(cosmeticNamed('Bucket Hat'))?.src);
    expect(image?.getAttribute('alt')).toBe('');
    expect(container.querySelector('.dp-thumb--ghost')).not.toBeNull();
    expect(container.querySelector('.dp-thumb__badge [data-icon="plus"]')).not.toBeNull();
  });

  it('shows an empty sticker slot as a real sticker, not the fallback icon', () => {
    for (const vehicleClass of [1, 2, 3, 4]) {
      const { container, unmount } = renderSlot(slotOf('sticker', vehicleClass), 0);
      const src = container.querySelector('img')?.getAttribute('src');
      expect(src, `sticker slot of vehicle ${vehicleClass}`).toBe(
        thumbnailOf('sticker-anchor-ring')?.src,
      );
      expect(src).toContain('/assets/icons/cosmetics/sticker-anchor-ring-');
      expect(container.querySelector('[data-icon="sticker"]')).toBeNull();
      expect(container.querySelector('.dp-thumb--ghost')).not.toBeNull();
      unmount();
    }
  });

  it('shows a worn cosmetic plainly, named by its picture', () => {
    const { container } = renderSlot(slotOf('hat'), cosmeticNamed('Hard Hat').id);
    expect(screen.getByRole('img', { name: 'Hard Hat' }).tagName).toBe('IMG');
    expect(container.querySelector('.dp-thumb--ghost')).toBeNull();
    expect(container.querySelector('.dp-thumb__badge')).toBeNull();
  });

  it('shows a stock slot plainly: the vehicle in its factory paint', () => {
    const { container } = renderSlot(slotOf('paint', 1), 0);
    expect(screen.getByRole('img', { name: 'Factory paint' }).tagName).toBe('IMG');
    expect(container.querySelector('.dp-thumb--ghost')).toBeNull();
    expect(container.querySelector('.dp-thumb__badge')).toBeNull();
  });
});
