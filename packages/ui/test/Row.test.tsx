import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { Badge, Button, CargoIcon, Row, RowList } from '../src/index.ts';

afterEach(cleanup);

describe('Row', () => {
  it('puts the label on the left and the value with its unit on the right', () => {
    const { container } = render(<Row label="Cargo" value="1.2 / 15" unit="kg" />);
    expect(container.querySelector('.dp-line__label')?.textContent).toBe('Cargo');
    expect(container.querySelector('.dp-line__value')?.textContent).toBe('1.2 / 15kg');
    expect(container.querySelector('.dp-line__unit')?.textContent).toBe('kg');
    expect(container.firstElementChild?.tagName).toBe('DIV');
  });

  it('shows a decorative icon and a quieter second line', () => {
    const { container } = render(
      <Row
        icon={<CargoIcon />}
        label="Royal Crown"
        meta={<Badge tone="legendary">Legendary</Badge>}
        value="5,000"
      />,
    );
    expect(container.querySelector('.dp-line__icon')?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('.dp-line__meta')?.textContent).toBe('Legendary');
  });

  it('leaves out the parts it is not given', () => {
    const { container } = render(<Row label="Fuel station" />);
    expect(container.querySelector('.dp-line__value')).toBeNull();
    expect(container.querySelector('.dp-line__icon')).toBeNull();
    expect(container.querySelector('.dp-line__meta')).toBeNull();
    expect(container.querySelector('.dp-line__action')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('becomes a list item inside a row list', () => {
    render(
      <RowList label="Cargo">
        <Row label="Rusty bike" value="40" />
        <Row label="Old key" value="12" />
      </RowList>,
    );
    const list = screen.getByRole('list', { name: 'Cargo' });
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(list.className).toBe('dp-lines');
  });

  it('expands its details on demand', () => {
    render(<Row label="Coil detector" value="3 / 5" details="Scans a 3 by 3 window." />);
    const toggle = screen.getByRole('button', { name: /Coil detector/ });
    const details = screen.getByText('Scans a 3 by 3 window.');
    expect(toggle.getAttribute('aria-controls')).toBe(details.id);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(details.hidden).toBe(true);

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(details.hidden).toBe(false);

    fireEvent.click(toggle);
    expect(details.hidden).toBe(true);
  });

  it('can start expanded', () => {
    render(<Row label="Pickup" details="Hauls 15 kg." defaultExpanded />);
    expect(screen.getByText('Hauls 15 kg.').hidden).toBe(false);
  });

  it('keeps its action outside the part that expands', () => {
    render(
      <Row
        label="Coil detector"
        value="1,500"
        details="Scans a 3 by 3 window."
        action={<Button tone="quiet">Buy</Button>}
      />,
    );
    const toggle = screen.getByRole('button', { name: /Coil detector/ });
    const buy = screen.getByRole('button', { name: 'Buy' });
    expect(toggle.contains(buy)).toBe(false);
    expect(buy.closest('.dp-line__action')).not.toBeNull();
  });
});
