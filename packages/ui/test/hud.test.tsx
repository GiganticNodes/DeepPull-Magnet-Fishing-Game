import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Chip, CoinIcon, FuelIcon, Gauge, IconButton, MapIcon, Stat } from '../src/index.ts';

afterEach(cleanup);

describe('Stat', () => {
  it('reads its label before the value and its unit', () => {
    const { container } = render(
      <Stat label="Cargo value" icon={<CoinIcon />} value="4,200" unit="coins" />,
    );
    const stat = container.firstElementChild;
    expect(stat?.textContent).toContain('Cargo value 4,200coins');
    expect(container.querySelector('.dp-stat__icon')?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('.dp-sr-only')?.textContent).toBe('Cargo value ');
  });

  it('shows the coin balance large and in brass', () => {
    const { container } = render(
      <Stat label="Coins" icon={<CoinIcon />} value="19,200" size="xl" tone="brass" />,
    );
    expect(container.firstElementChild?.className).toBe(
      'dp-stat dp-tip dp-stat--xl dp-stat--brass',
    );
    expect(container.querySelector('.dp-stat__unit')).toBeNull();
  });

  it('names itself in a hover tooltip that assistive technology skips', () => {
    const { container } = render(<Stat label="Maps" icon={<MapIcon />} value="2" />);
    const bubble = container.querySelector('.dp-tip__bubble');
    expect(bubble?.textContent).toBe('Maps');
    expect(bubble?.getAttribute('aria-hidden')).toBe('true');
    expect(container.firstElementChild?.getAttribute('data-side')).toBe('bottom');
  });
});

describe('Gauge', () => {
  it('carries the exact value in its accessible name', () => {
    render(<Gauge label="Fuel" icon={<FuelIcon />} value={16} max={20} valueText="16 / 20" />);
    const gauge = screen.getByRole('meter', { name: 'Fuel 16 / 20' });
    expect(gauge.getAttribute('aria-valuenow')).toBe('16');
    expect(gauge.getAttribute('aria-valuemin')).toBe('0');
    expect(gauge.getAttribute('aria-valuemax')).toBe('20');
    expect(gauge.getAttribute('aria-valuetext')).toBe('16 / 20');
  });

  it('shows the exact value in a tooltip on keyboard focus', () => {
    const { container } = render(
      <Gauge label="Cargo" icon={<FuelIcon />} value={1.2} max={15} valueText="1.2 / 15 kg" />,
    );
    const gauge = screen.getByRole('meter');
    expect(gauge.tabIndex).toBe(0);
    const bubble = container.querySelector('.dp-tip__bubble');
    expect(bubble?.textContent).toBe('Cargo 1.2 / 15 kg');
    expect(bubble?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('.dp-gauge__value')).toBeNull();
  });

  it('can show the value next to the bar', () => {
    const { container } = render(
      <Gauge
        label="Cargo"
        icon={<FuelIcon />}
        value={1.2}
        max={15}
        valueText="1.2 / 15 kg"
        showValue
      />,
    );
    expect(container.querySelector('.dp-gauge__value')?.textContent).toBe('1.2 / 15 kg');
  });

  it('keeps the bar and the reported value inside the range', () => {
    const gauge = (value: number, max: number) => (
      <Gauge label="Fuel" icon={<FuelIcon />} value={value} max={max} valueText="x" />
    );
    const { container, rerender } = render(gauge(30, 20));
    const fill = () => container.querySelector<HTMLElement>('.dp-gauge__fill');
    expect(fill()?.style.width).toBe('100%');
    expect(screen.getByRole('meter').getAttribute('aria-valuenow')).toBe('20');
    rerender(gauge(-4, 20));
    expect(fill()?.style.width).toBe('0%');
    expect(screen.getByRole('meter').getAttribute('aria-valuenow')).toBe('0');
    rerender(gauge(5, 0));
    expect(fill()?.style.width).toBe('0%');
  });

  it('hides its tooltip on Escape until the focus leaves', () => {
    render(<Gauge label="Fuel" icon={<FuelIcon />} value={1} max={2} valueText="1 / 2" />);
    const gauge = screen.getByRole('meter');
    expect(gauge.hasAttribute('data-dismissed')).toBe(false);
    fireEvent.keyDown(gauge, { key: 'Escape' });
    expect(gauge.hasAttribute('data-dismissed')).toBe(true);
    fireEvent.blur(gauge);
    expect(gauge.hasAttribute('data-dismissed')).toBe(false);
  });
});

describe('IconButton', () => {
  it('is named by its label and shows it with its key in a tooltip', () => {
    const onClick = vi.fn();
    const { container } = render(
      <IconButton label="Map" icon={<MapIcon />} keyHint="M" onClick={onClick} />,
    );
    const button = screen.getByRole('button', { name: 'Map' });
    expect(button.getAttribute('type')).toBe('button');
    expect(button.getAttribute('aria-keyshortcuts')).toBe('M');
    expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    const bubble = container.querySelector('.dp-tip__bubble');
    expect(bubble?.getAttribute('aria-hidden')).toBe('true');
    expect(bubble?.firstChild?.textContent).toBe('Map');
    expect(bubble?.querySelector('kbd')?.textContent).toBe('M');
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('spells key names out for assistive technology', () => {
    render(<IconButton label="Close" icon={<MapIcon />} keyHint="Esc" />);
    expect(screen.getByRole('button').getAttribute('aria-keyshortcuts')).toBe('Escape');
  });

  it('has no key in its tooltip without a key hint', () => {
    const { container } = render(<IconButton label="Settings" icon={<MapIcon />} />);
    expect(container.querySelector('kbd')).toBeNull();
    expect(screen.getByRole('button').hasAttribute('aria-keyshortcuts')).toBe(false);
  });

  it('opens its tooltip on the side it is given', () => {
    const { container } = render(
      <IconButton label="Close" icon={<MapIcon />} tooltipSide="left" />,
    );
    expect(container.firstElementChild?.getAttribute('data-side')).toBe('left');
  });

  it('hides its tooltip on Escape and still runs its own key handler', () => {
    const onKeyDown = vi.fn();
    const { container } = render(
      <IconButton label="Map" icon={<MapIcon />} onKeyDown={onKeyDown} />,
    );
    const button = screen.getByRole('button');
    fireEvent.keyDown(button, { key: 'Escape' });
    expect(onKeyDown).toHaveBeenCalledOnce();
    expect(container.firstElementChild?.hasAttribute('data-dismissed')).toBe(true);
    fireEvent.blur(button);
    expect(container.firstElementChild?.hasAttribute('data-dismissed')).toBe(false);
  });

  it('passes toggle state and other button attributes through', () => {
    render(
      <IconButton
        label="Inventory"
        icon={<MapIcon />}
        aria-expanded={true}
        disabled
        className="x"
      />,
    );
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Inventory' });
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.disabled).toBe(true);
    expect(button.className).toBe('dp-icon-button x');
  });
});

describe('Chip', () => {
  it('turns a ring while the action runs', () => {
    const { container } = render(<Chip>Casting</Chip>);
    const chip = container.firstElementChild;
    expect(chip?.className).toBe('dp-chip dp-chip--running');
    expect(chip?.textContent).toBe('Casting');
    expect(container.querySelector('.dp-chip__ring')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('shows how the action ended with a mark and the words', () => {
    const { container, rerender } = render(<Chip tone="done">Sold</Chip>);
    expect(container.querySelector('[data-icon="check"]')).not.toBeNull();
    expect(container.firstElementChild?.className).toBe('dp-chip dp-chip--done');
    rerender(<Chip tone="failed">Cast failed</Chip>);
    expect(container.querySelector('[data-icon="alert"]')).not.toBeNull();
    expect(container.querySelector('.dp-chip__ring')).toBeNull();
    expect(container.firstElementChild?.textContent).toBe('Cast failed');
  });

  it('is not a live region itself', () => {
    render(<Chip>Casting</Chip>);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
