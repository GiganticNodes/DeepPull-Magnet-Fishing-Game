import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { Tag, TIER_TONES, tierLabel } from '../src/index.ts';

afterEach(cleanup);

describe('Tag', () => {
  it('is named by its title and shows the value in coins', () => {
    const { container } = render(<Tag title="Royal Crown" value="5,000" tier="legendary" />);
    const tag = screen.getByRole('article', { name: 'Royal Crown' });
    expect(screen.getByRole('heading', { name: 'Royal Crown' }).tagName).toBe('H3');
    expect(container.querySelector('.dp-tag__amount')?.textContent).toBe('5,000');
    expect(container.querySelector('.dp-tag__unit')?.textContent).toBe('coins');
    expect(tag.className).toBe('dp-tag dp-tag--legendary');
  });

  it('writes the tier on its edge for every tier', () => {
    for (const tier of TIER_TONES) {
      const { container, unmount } = render(<Tag title="Find" value="1" tier={tier} />);
      expect(container.querySelector('.dp-tag__edge')?.textContent).toBe(tierLabel(tier));
      unmount();
    }
  });

  it('has a plain edge without a tier, as for a sale total', () => {
    const { container } = render(<Tag title="Sold" value="4,200" />);
    expect(container.querySelector('.dp-tag__edge')).toBeNull();
    expect(screen.getByRole('article').className).toBe('dp-tag');
  });

  it('shows the weight only when it is given', () => {
    const { container, rerender } = render(<Tag title="Anchor" value="60" />);
    expect(container.querySelector('.dp-tag__weight')).toBeNull();
    rerender(<Tag title="Anchor" value="60" weight="12.5 kg" />);
    const weight = container.querySelector('.dp-tag__weight');
    expect(weight?.textContent).toBe('12.5 kg');
    expect(weight?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('takes another unit, or none', () => {
    const { container, rerender } = render(<Tag title="Pocket watch" value="12" unit="points" />);
    expect(container.querySelector('.dp-tag__unit')?.textContent).toBe('points');
    rerender(<Tag title="Pocket watch" value="12" unit="" />);
    expect(container.querySelector('.dp-tag__unit')).toBeNull();
  });

  it('takes its place in the heading outline', () => {
    render(<Tag title="Royal Crown" value="5,000" level={2} />);
    expect(screen.getByRole('heading', { name: 'Royal Crown' }).tagName).toBe('H2');
  });

  it('swings once when it appears unless told not to', () => {
    const { rerender } = render(<Tag title="Royal Crown" value="5,000" />);
    expect(screen.getByRole('article').hasAttribute('data-swing')).toBe(true);
    rerender(<Tag title="Royal Crown" value="5,000" swing={false} />);
    expect(screen.getByRole('article').hasAttribute('data-swing')).toBe(false);
  });

  it('hangs on a string that assistive technology skips', () => {
    const { container } = render(<Tag title="Royal Crown" value="5,000" />);
    const string = container.querySelector('.dp-tag__string');
    expect(string?.getAttribute('aria-hidden')).toBe('true');
  });
});
