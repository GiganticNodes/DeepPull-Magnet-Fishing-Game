import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ChestIcon, LockIcon, Row, Thumb } from '../src/index.ts';

afterEach(cleanup);

describe('Thumb', () => {
  it('loads the picture lazily at a fixed size, with the name as its text', () => {
    const { container } = render(
      <Thumb
        src="/assets/icons/vehicles/pickup-128.webp"
        srcSet="/assets/icons/vehicles/pickup-128.webp 128w, /assets/icons/vehicles/pickup-256.webp 256w"
        alt="Pickup"
      />,
    );
    const image = screen.getByRole('img', { name: 'Pickup' });
    expect(image.getAttribute('loading')).toBe('lazy');
    expect(image.getAttribute('decoding')).toBe('async');
    expect(image.getAttribute('width')).toBe('40');
    expect(image.getAttribute('height')).toBe('40');
    expect(image.getAttribute('sizes')).toBe('40px');
    expect(container.querySelector('.dp-thumb')?.getAttribute('data-state')).toBe('loading');
  });

  it('shows the picture once it has loaded', () => {
    const { container } = render(<Thumb src="/a-128.webp" alt="Iron Chest" />);
    fireEvent.load(screen.getByRole('img', { name: 'Iron Chest' }));
    expect(container.querySelector('.dp-thumb')?.getAttribute('data-state')).toBe('ready');
  });

  it('falls back to the icon without a picture, still named', () => {
    const { container } = render(<Thumb alt="Lightning Bolt sticker" fallback={<ChestIcon />} />);
    expect(screen.getByRole('img', { name: 'Lightning Bolt sticker' })).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.dp-thumb__fallback [data-icon="chest"]')).not.toBeNull();
    // A thing without a picture is not a failed load.
    expect(container.querySelector('.dp-thumb')?.getAttribute('data-state')).toBe('none');
  });

  it('falls back to the icon when the picture fails to load', () => {
    const { container } = render(
      <Thumb src="/missing.webp" alt="Old Sock" fallback={<ChestIcon />} />,
    );
    fireEvent.error(screen.getByRole('img', { name: 'Old Sock' }));
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.dp-thumb')?.getAttribute('data-state')).toBe('failed');
    expect(
      screen.getByRole('img', { name: 'Old Sock' }).querySelector('[data-icon]'),
    ).not.toBeNull();
  });

  it('is 4:3 for places, and can be dimmed with a badge', () => {
    const { container } = render(
      <Thumb
        src="/lake-128.webp"
        alt="Quarry Lake"
        shape="wide"
        size="md"
        dimmed
        badge={<LockIcon />}
      />,
    );
    const image = screen.getByRole('img', { name: 'Quarry Lake' });
    expect(image.getAttribute('width')).toBe('64');
    expect(image.getAttribute('height')).toBe('48');
    expect(container.querySelector('.dp-thumb--wide.dp-thumb--dimmed')).not.toBeNull();
    expect(container.querySelector('.dp-thumb__badge')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('shows an empty place as its kind of picture, decorative, with a plus', () => {
    const { container } = render(<Thumb src="/hat-128.webp" alt="No hat" ghost />);
    // The real picture, not a stand-in: the text beside it names the empty place.
    const image = container.querySelector('img');
    if (image === null) throw new Error('No picture.');
    expect(image.getAttribute('src')).toBe('/hat-128.webp');
    expect(image.getAttribute('alt')).toBe('');
    expect(screen.queryByRole('img', { name: 'No hat' })).toBeNull();
    expect(container.querySelector('.dp-thumb--ghost')).not.toBeNull();
    expect(container.querySelector('.dp-thumb--dimmed')).toBeNull();
    expect(container.querySelector('.dp-thumb__badge [data-icon="plus"]')).not.toBeNull();
    fireEvent.load(image);
    expect(container.querySelector('.dp-thumb')?.getAttribute('data-state')).toBe('ready');
  });

  it('keeps an empty place decorative on its fallback, and takes another badge', () => {
    const { container } = render(
      <Thumb alt="No sticker" fallback={<ChestIcon />} ghost badge={<LockIcon />} />,
    );
    const fallback = container.querySelector('.dp-thumb__fallback');
    expect(fallback?.getAttribute('aria-hidden')).toBe('true');
    expect(fallback?.getAttribute('role')).toBeNull();
    expect(container.querySelector('.dp-thumb__badge [data-icon="lock"]')).not.toBeNull();
    expect(container.querySelector('[data-icon="plus"]')).toBeNull();
  });

  it('shows no badge on a picture that is not empty', () => {
    const { container } = render(<Thumb src="/hat-128.webp" alt="Bucket Hat" />);
    expect(screen.getByRole('img', { name: 'Bucket Hat' }).tagName).toBe('IMG');
    expect(container.querySelector('.dp-thumb__badge')).toBeNull();
  });

  it('sits before the label of a row', () => {
    const { container } = render(
      <Row media={<Thumb src="/car-128.webp" alt="Starter car" />} label="Starter car" />,
    );
    const main = container.querySelector('.dp-line__main');
    expect(main?.firstElementChild?.className).toBe('dp-line__media');
    expect(main?.querySelector('.dp-line__label')?.textContent).toBe('Starter car');
  });
});
