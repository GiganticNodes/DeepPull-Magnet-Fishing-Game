import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { SecretLakebed } from './SecretLakebed.tsx';

afterEach(() => {
  cleanup();
});

function card(name: string): HTMLElement {
  return screen.getByRole('button', { name });
}

function openCard(name: string): HTMLElement {
  const opener = card(name);
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

describe('SecretLakebed', () => {
  it('shows three cards, none of them selected, and no details in the panel', () => {
    const { container } = render(<SecretLakebed />);
    for (const name of ['Secret', 'Public', 'Who reads what']) {
      const choice = card(name);
      expect(choice.tagName).toBe('BUTTON');
      expect(choice.getAttribute('aria-haspopup')).toBe('dialog');
      expect(choice.classList.contains('dp-tile--selected')).toBe(false);
    }
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(container.querySelector('li')).toBeNull();
  });

  it('opens the details of a card in a dialog named by the card, outside the panel', () => {
    const { container } = render(<SecretLakebed />);
    openCard('Public');
    const dialog = screen.getByRole('dialog', { name: 'Public' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(
      within(dialog)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'The rules, the odds, the prices, and the contract code',
      'Where and when each angler casts, and with which magnet',
      'That someone sold, opened, or scanned, never what it gave them',
      'Finds an angler chooses to show at the museum',
    ]);
    // The panel itself does not grow: the dialog lives outside it.
    expect(container.contains(dialog)).toBe(false);
    expect(container.querySelector('li')).toBeNull();
  });

  it('shows the lines of each card', () => {
    render(<SecretLakebed />);
    openCard('Secret');
    expect(
      within(screen.getByRole('dialog', { name: 'Secret' })).getByText(
        'Every cell of the lakebed: the contract computes on it without seeing it',
      ),
    ).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    openCard('Who reads what');
    expect(
      within(screen.getByRole('dialog', { name: 'Who reads what' })).getByText(
        'The session key plays for you but decrypts nothing',
      ),
    ).not.toBeNull();
  });

  it('closes with Escape and gives the focus back to the card', () => {
    render(<SecretLakebed />);
    const opener = openCard('Secret');
    const dialog = screen.getByRole('dialog', { name: 'Secret' });
    expect(document.activeElement).toBe(dialog);

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('closes with a click on the dimmed page and gives the focus back to the card', () => {
    render(<SecretLakebed />);
    const opener = card('Who reads what');
    // A click that does not focus the button (Safari) still gets the focus back to it.
    fireEvent.click(opener);
    expect(screen.getByRole('dialog', { name: 'Who reads what' })).not.toBeNull();

    const backdrop = document.querySelector('.dp-dialog__backdrop');
    if (backdrop === null) throw new Error('The dialog has no backdrop.');
    fireEvent.click(backdrop);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('closes with its close button and gives the focus back to the card', () => {
    render(<SecretLakebed />);
    const opener = openCard('Public');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(opener.classList.contains('dp-tile--selected')).toBe(false);
  });
});
