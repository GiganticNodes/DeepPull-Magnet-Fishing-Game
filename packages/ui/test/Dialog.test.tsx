import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Dialog, Sheet } from '../src/index.ts';

afterEach(() => {
  cleanup();
});

/** A page with a button that opens a dialog with one link in it. */
function Page({ withReturnFocus = false }: { readonly withReturnFocus?: boolean }) {
  const [opener, setOpener] = useState<HTMLElement>();
  return (
    <>
      <button
        type="button"
        onClick={(event) => {
          setOpener(event.currentTarget);
        }}
      >
        Read the rules
      </button>
      <Dialog
        open={opener !== undefined}
        title="Rules"
        onClose={() => {
          setOpener(undefined);
        }}
        returnFocus={withReturnFocus ? opener : undefined}
      >
        <a href="#odds">The odds</a>
      </Dialog>
    </>
  );
}

function openFromButton(): HTMLElement {
  const opener = screen.getByRole('button', { name: 'Read the rules' });
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

describe('Dialog', () => {
  it('is not in the page while closed', () => {
    render(<Page />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is a modal dialog named by its title, with a close button and the content', () => {
    render(
      <Dialog open title="Rules" onClose={vi.fn()}>
        <p>Odds over 256</p>
      </Dialog>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Rules' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(screen.getByRole('heading', { name: 'Rules' }).tagName).toBe('H2');
    expect(dialog.textContent).toContain('Odds over 256');
    expect(screen.getByRole('button', { name: 'Close' }).getAttribute('aria-keyshortcuts')).toBe(
      'Escape',
    );
  });

  it('closes with its close button, Escape, and a click on the dimmed page', () => {
    const onClose = vi.fn();
    render(
      <Dialog open title="Rules" onClose={onClose} closeLabel="Close the rules">
        Odds
      </Dialog>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close the rules' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    const dialog = screen.getByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Enter' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);

    const backdrop = document.querySelector('.dp-dialog__backdrop');
    if (backdrop === null) throw new Error('The dialog has no backdrop.');
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('does not close on a click inside its slab', () => {
    const onClose = vi.fn();
    render(
      <Dialog open title="Rules" onClose={onClose}>
        <p>Odds</p>
      </Dialog>,
    );
    fireEvent.click(screen.getByText('Odds'));
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps its Escape from a sheet under it', () => {
    const closeSheet = vi.fn();
    const closeDialog = vi.fn();
    render(
      <>
        <Sheet open title="Merchant" onClose={closeSheet}>
          Cargo
        </Sheet>
        <Dialog open title="Rules" onClose={closeDialog}>
          Odds
        </Dialog>
      </>,
    );
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Rules' }), { key: 'Escape' });
    expect(closeDialog).toHaveBeenCalledOnce();
    expect(closeSheet).not.toHaveBeenCalled();
  });

  it('takes the focus when it opens and gives it back to the opener when it closes', () => {
    render(<Page />);
    const opener = openFromButton();
    const dialog = screen.getByRole('dialog', { name: 'Rules' });
    expect(document.activeElement).toBe(dialog);

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('gives the focus back to the element it was given, even when the click did not focus it', () => {
    render(<Page withReturnFocus />);
    const opener = screen.getByRole('button', { name: 'Read the rules' });
    fireEvent.click(opener);
    expect(document.activeElement).toBe(screen.getByRole('dialog'));

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(document.activeElement).toBe(opener);
  });

  it('keeps Tab inside the dialog', () => {
    render(<Page />);
    openFromButton();
    const dialog = screen.getByRole('dialog');
    const close = screen.getByRole('button', { name: 'Close' });
    const link = screen.getByRole('link', { name: 'The odds' });

    link.focus();
    fireEvent.keyDown(link, { key: 'Tab' });
    expect(document.activeElement).toBe(close);

    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(link);

    dialog.focus();
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(link);
  });

  it('pulls the focus back when it lands outside', () => {
    render(<Page />);
    const opener = openFromButton();
    opener.focus();
    expect(document.activeElement).toBe(screen.getByRole('dialog'));
  });
});
