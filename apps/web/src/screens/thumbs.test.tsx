import { COSMETICS, cosmeticSku, shopItemBySku } from '@deeppull/game-data';
import { LockIcon } from '@deeppull/ui';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { CatalogThumb, ShopItemThumb } from './thumbs.tsx';

afterEach(cleanup);

describe('thumbnails of game things', () => {
  it('shows a sticker as its own design from the sticker sheet', () => {
    const sticker = COSMETICS.find((cosmetic) => cosmetic.name === 'Lake Wave sticker');
    if (sticker === undefined) throw new Error('The catalog has no Lake Wave sticker.');
    const { container } = render(
      <ShopItemThumb item={shopItemBySku(cosmeticSku(sticker.id))} dimmed badge={<LockIcon />} />,
    );
    expect(screen.getByRole('img', { name: sticker.name }).getAttribute('src')).toContain(
      '/assets/icons/cosmetics/sticker-lake-wave-128.webp',
    );
    expect(container.querySelector('.dp-thumb--dimmed .dp-thumb__badge')).not.toBeNull();
  });

  it('shows a catch by its catalog code', () => {
    render(<CatalogThumb code={7} name="Car Rim" />);
    expect(screen.getByRole('img', { name: 'Car Rim' }).getAttribute('src')).toContain(
      '/assets/icons/items/item-007-128.webp',
    );
  });
});
