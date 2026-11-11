import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { Badge, Button, Card, Meter, Notice, Panel, Spinner, TIER_TONES } from '../src/index.ts';

afterEach(cleanup);

describe('Panel', () => {
  it('is a region named by its title, with its actions below the content', () => {
    render(
      <Panel title="Workshop" actions={<Button>Buy</Button>}>
        <p>Upgrade the magnet.</p>
      </Panel>,
    );
    const region = screen.getByRole('region', { name: 'Workshop' });
    expect(region.textContent).toContain('Upgrade the magnet.');
    expect(screen.getByRole('heading', { name: 'Workshop' }).tagName).toBe('H2');
    expect(screen.getByRole('button', { name: 'Buy' })).toBeTruthy();
  });

  it('leaves the action row out when there is no action', () => {
    const { container } = render(<Panel title="Journal">Nothing yet.</Panel>);
    expect(container.querySelector('.dp-panel__actions')).toBeNull();
  });
});

describe('Card', () => {
  it('shows a title, a subtitle, and the tier as color and text', () => {
    render(
      <Card title="Royal Crown" subtitle="Vault Safe" tier="legendary">
        5,000 coins
      </Card>,
    );
    const card = screen.getByRole('article', { name: 'Royal Crown' });
    expect(card.className).toContain('dp-card--legendary');
    expect(card.textContent).toContain('Vault Safe');
    expect(card.textContent).toContain('5,000 coins');
    // Rarity is never shown by color alone.
    expect(screen.getByText('Legendary')).toBeTruthy();
  });

  it('has no tier label without a tier', () => {
    render(<Card title="Fuel">20 units</Card>);
    expect(screen.getByRole('article').className).toBe('dp-card');
  });

  it('takes its place in the heading outline', () => {
    render(
      <>
        <Card title="Village Pond" />
        <Card title="Pickup" level={4} />
      </>,
    );
    expect(screen.getByRole('heading', { name: 'Village Pond' }).tagName).toBe('H3');
    expect(screen.getByRole('heading', { name: 'Pickup' }).tagName).toBe('H4');
  });
});

describe('Meter', () => {
  it('reports its value, its range, and its label to assistive technology', () => {
    render(<Meter label="Cargo" value={7_500} max={15_000} valueText="7.5 of 15 kg" />);
    const meter = screen.getByRole('meter', { name: 'Cargo' });
    expect(meter.getAttribute('aria-valuenow')).toBe('7500');
    expect(meter.getAttribute('aria-valuemax')).toBe('15000');
    expect(meter.getAttribute('aria-valuetext')).toBe('7.5 of 15 kg');
    expect(screen.getByText('7.5 of 15 kg')).toBeTruthy();
  });

  it('keeps the bar inside its track', () => {
    const { container, rerender } = render(<Meter label="Fuel" value={250} max={200} />);
    const fill = () => container.querySelector<HTMLElement>('.dp-meter__fill');
    expect(fill()?.style.width).toBe('100%');
    rerender(<Meter label="Fuel" value={-5} max={200} />);
    expect(fill()?.style.width).toBe('0%');
    rerender(<Meter label="Fuel" value={5} max={0} />);
    expect(fill()?.style.width).toBe('0%');
  });
});

describe('Badge', () => {
  it('carries its tone', () => {
    render(<Badge tone="warning">Cooling down</Badge>);
    expect(screen.getByText('Cooling down').className).toBe('dp-badge dp-badge--warning');
  });

  it('accepts every tier as a tone', () => {
    expect(TIER_TONES).toEqual(['junk', 'common', 'uncommon', 'rare', 'epic', 'legendary']);
    render(<Badge tone="rare">Rare</Badge>);
    expect(screen.getByText('Rare').className).toContain('dp-badge--rare');
  });
});

describe('Spinner', () => {
  it('announces what is being waited for', () => {
    render(<Spinner label="Decrypting the result" />);
    expect(screen.getByRole('status').textContent).toBe('Decrypting the result');
  });
});

describe('Notice', () => {
  it('interrupts for an error and waits politely for anything else', () => {
    render(
      <>
        <Notice tone="error">The cell is still murky.</Notice>
        <Notice tone="success">Sold.</Notice>
      </>,
    );
    expect(screen.getByRole('alert').textContent).toBe('The cell is still murky.');
    expect(screen.getByRole('status').textContent).toBe('Sold.');
  });

  it('marks its tone with a decorative icon', () => {
    render(<Notice tone="error">Refill the tank to drive on.</Notice>);
    const icon = screen.getByRole('alert').querySelector('svg');
    expect(icon?.getAttribute('data-icon')).toBe('alert');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
  });
});
