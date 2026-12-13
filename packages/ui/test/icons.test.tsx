import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { CoinIcon, ICON_STROKE_WIDTH, ICONS, NoticeBoardIcon } from '../src/index.ts';

afterEach(cleanup);

const REQUIRED = [
  'coin',
  'cargo',
  'fuel',
  'map',
  'bag',
  'journal',
  'settings',
  'detector',
  'clock',
  'close',
  'info',
  'lock',
  'cooldown',
  'magnet',
  'chest',
  'museum',
  'notice-board',
  'wallet',
  'check',
  'alert',
  'plus',
];

describe('icon set', () => {
  it('has every icon the interface needs', () => {
    expect(Object.keys(ICONS)).toEqual(expect.arrayContaining(REQUIRED));
  });

  it('draws every icon on the 24 unit grid with one stroke in the text color', () => {
    for (const [name, Icon] of Object.entries(ICONS)) {
      const { container, unmount } = render(<Icon />);
      const svg = container.querySelector('svg');
      expect(svg, name).not.toBeNull();
      expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(svg?.getAttribute('fill')).toBe('none');
      expect(svg?.getAttribute('stroke')).toBe('currentColor');
      expect(svg?.getAttribute('stroke-width')).toBe(String(ICON_STROKE_WIDTH));
      expect(svg?.getAttribute('data-icon')).toBe(name);
      expect(svg?.querySelectorAll('path, circle, ellipse, rect').length).toBeGreaterThan(0);
      unmount();
    }
  });

  it('is decorative unless it has a title', () => {
    const { container } = render(<CoinIcon />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.getAttribute('role')).toBeNull();
    expect(svg?.querySelector('title')).toBeNull();
  });

  it('names itself when it stands alone', () => {
    render(<CoinIcon title="Coins" />);
    const image = screen.getByRole('img', { name: 'Coins' });
    expect(image.getAttribute('aria-hidden')).toBeNull();
    expect(image.querySelector('title')?.textContent).toBe('Coins');
  });

  it('follows the font size unless it is given a size', () => {
    const { container, rerender } = render(<CoinIcon />);
    const svg = () => container.querySelector('svg');
    expect(svg()?.getAttribute('style')).toBeNull();
    expect(svg()?.getAttribute('class')).toBe('dp-icon');
    rerender(<CoinIcon size={16} className="extra" />);
    expect(svg()?.style.width).toBe('16px');
    expect(svg()?.style.height).toBe('16px');
    expect(svg()?.getAttribute('class')).toBe('dp-icon extra');
  });

  it('has a readable component name', () => {
    expect(NoticeBoardIcon.displayName).toBe('NoticeBoardIcon');
    expect(CoinIcon.displayName).toBe('CoinIcon');
  });
});
