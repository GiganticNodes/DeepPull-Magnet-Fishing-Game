import { COSMETICS, cosmeticSku, permitSku, shopItemBySku } from '@deeppull/game-data';
import { LockIcon } from '@deeppull/ui';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { CatalogThumb, ShopItemThumb } from './thumbs.tsx';

afterEach(cleanup);

describe('thumbnails of game things', () => {
  it('shows a permit as a wide picture of its lake, named by the offer', () => {
    const { container } = render(<ShopItemThumb item={shopItemBySku(permitSku(2))} />);
    const image = screen.getByRole('img', { name: 'Forest Lake permit' });
    expect(image.tagName).toBe('IMG');
    expect(image.getAttribute('src')).toContain('/assets/icons/lakes/lake-forest-lake-128.webp');
    expect(container.querySelector('.dp-thumb--wide')).not.toBeNull();
  });

  it('keeps an icon of the set for a sticker, which has no picture', () => {
    const sticker = COSMETICS.find((cosmetic) => cosmetic.category === 'sticker');
    if (sticker === undefined) throw new Error('The catalog has no sticker.');
    const { container } = render(
      <ShopItemThumb item={shopItemBySku(cosmeticSku(sticker.id))} dimmed badge={<LockIcon />} />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByRole('img', { name: sticker.name })).toBeTruthy();
    expect(container.querySelector('[data-icon="sticker"]')).not.toBeNull();
    expect(container.querySelector('.dp-thumb--dimmed .dp-thumb__badge')).not.toBeNull();
  });

  it('shows a catch by its catalog code', () => {
    render(<CatalogThumb code={7} name="Car Rim" />);
    expect(screen.getByRole('img', { name: 'Car Rim' }).getAttribute('src')).toContain(
      '/assets/icons/items/item-007-128.webp',
    );
  });
});
