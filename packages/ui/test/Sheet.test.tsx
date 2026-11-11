import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Button, SHEET_EXIT_MS, Sheet } from '../src/index.ts';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A page with a button that opens the merchant sheet. */
function Page({ help }: { readonly help?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
      >
        Talk to the merchant
      </button>
      <Sheet
        open={open}
        title="Merchant"
        help={help}
        onClose={() => {
          setOpen(false);
        }}
        footer={<Button>Sell all</Button>}
      >
        <p>Cargo</p>
      </Sheet>
    </>
  );
}

function openFromButton(): HTMLElement {
  const opener = screen.getByRole('button', { name: 'Talk to the merchant' });
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

/** Lets the exit of a closing sheet finish. */
function finishExit(): void {
  act(() => {
    vi.advanceTimersByTime(SHEET_EXIT_MS);
  });
}

describe('Sheet', () => {
  it('is not in the page while closed', () => {
    render(<Page />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is a dialog named by its title, with a close button, the content, and one footer action', () => {
    render(
      <Sheet open title="Merchant" onClose={vi.fn()} footer={<Button>Sell all</Button>}>
        <p>Cargo</p>
      </Sheet>,
    );
    const sheet = screen.getByRole('dialog', { name: 'Merchant' });
    expect(screen.getByRole('heading', { name: 'Merchant' }).tagName).toBe('H2');
    expect(sheet.textContent).toContain('Cargo');
    expect(screen.getByRole('button', { name: 'Close' }).getAttribute('aria-keyshortcuts')).toBe(
      'Escape',
    );
    const footer = sheet.querySelector('.dp-sheet__footer');
    expect(footer?.textContent).toBe('Sell all');
  });

  it('leaves the footer out when there is no action', () => {
    render(
      <Sheet open title="Journal" onClose={vi.fn()}>
        Nothing yet
      </Sheet>,
    );
    expect(screen.getByRole('dialog').querySelector('.dp-sheet__footer')).toBeNull();
  });

  it('closes with its close button', () => {
    const onClose = vi.fn();
    render(
      <Sheet open title="Merchant" onClose={onClose} closeLabel="Close the merchant">
        Cargo
      </Sheet>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close the merchant' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('closes with Escape from anywhere on the page', () => {
    const onClose = vi.fn();
    render(
      <Sheet open title="Merchant" onClose={onClose}>
        Cargo
      </Sheet>,
    );
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('leaves Escape to whatever inside handled it first', () => {
    const onClose = vi.fn();
    render(
      <Sheet open title="Merchant" onClose={onClose}>
        Cargo
      </Sheet>,
    );
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    event.preventDefault();
    act(() => {
      document.body.dispatchEvent(event);
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('takes the focus when it opens and gives it back when it closes', () => {
    vi.useFakeTimers();
    render(<Page />);
    const opener = openFromButton();
    const sheet = screen.getByRole('dialog', { name: 'Merchant' });
    expect(document.activeElement).toBe(sheet);

    fireEvent.keyDown(sheet, { key: 'Escape' });
    expect(document.activeElement).toBe(opener);
    finishExit();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('does not pull the focus back from somewhere else on the page', () => {
    vi.useFakeTimers();
    render(
      <>
        <Page />
        <input aria-label="Name" />
      </>,
    );
    openFromButton();
    const field = screen.getByRole('textbox', { name: 'Name' });
    field.focus();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(document.activeElement).toBe(field);
  });

  it('slides out before it leaves the page', () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <Sheet open title="Merchant" onClose={vi.fn()}>
        Cargo
      </Sheet>,
    );
    expect(screen.getByRole('dialog').getAttribute('data-state')).toBe('open');
    rerender(
      <Sheet open={false} title="Merchant" onClose={vi.fn()}>
        Cargo
      </Sheet>,
    );
    expect(screen.getByRole('dialog').getAttribute('data-state')).toBe('closing');
    act(() => {
      vi.advanceTimersByTime(SHEET_EXIT_MS - 1);
    });
    expect(screen.queryByRole('dialog')).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays when it is opened again during its exit', () => {
    vi.useFakeTimers();
    const sheet = (open: boolean) => (
      <Sheet open={open} title="Merchant" onClose={vi.fn()}>
        Cargo
      </Sheet>
    );
    const { rerender } = render(sheet(true));
    rerender(sheet(false));
    rerender(sheet(true));
    finishExit();
    expect(screen.getByRole('dialog').getAttribute('data-state')).toBe('open');
  });

  it('leaves at once when the player prefers reduced motion', () => {
    vi.useFakeTimers();
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: query.includes('prefers-reduced-motion'),
          media: query,
        }) as MediaQueryList,
    );
    const { rerender } = render(
      <Sheet open title="Merchant" onClose={vi.fn()}>
        Cargo
      </Sheet>,
    );
    rerender(
      <Sheet open={false} title="Merchant" onClose={vi.fn()}>
        Cargo
      </Sheet>,
    );
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps its one line of help behind the info button', () => {
    vi.useFakeTimers();
    render(<Page help="Prices change with the day." />);
    openFromButton();
    const info = screen.getByRole('button', { name: 'Help' });
    const line = screen.getByText('Prices change with the day.');
    expect(info.getAttribute('aria-controls')).toBe(line.id);
    expect(info.getAttribute('aria-expanded')).toBe('false');
    expect(line.hidden).toBe(true);

    fireEvent.click(info);
    expect(info.getAttribute('aria-expanded')).toBe('true');
    expect(line.hidden).toBe(false);

    // The help is folded away again the next time the sheet opens.
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    finishExit();
    openFromButton();
    expect(screen.getByText('Prices change with the day.').hidden).toBe(true);
  });

  it('has no info button without help', () => {
    render(
      <Sheet open title="Merchant" onClose={vi.fn()}>
        Cargo
      </Sheet>,
    );
    expect(screen.queryByRole('button', { name: 'Help' })).toBeNull();
  });
});
