import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { crashReport, ErrorBoundary } from './ErrorBoundary.tsx';

function Broken(): never {
  throw new Error('The secret balance is 1234 coins.');
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the error boundary', () => {
  it('shows the crash screen with a reload button on a thrown error, never an empty page', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { container } = render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    );
    expect(container.textContent).not.toBe('');
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Something broke' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload the game' })).toBeTruthy();
    // The screen never shows the error: it may hold values the player decrypted.
    expect(container.textContent).not.toContain('1234');
    expect(
      errors.mock.calls.some((call) => call[0] === 'Deep Pull: a part of the interface crashed.'),
    ).toBe(true);
  });

  it('reloads the page from the crash screen', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reload the game' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('shows a given fallback instead, for a part the game goes on without', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <ErrorBoundary fallback={<p>The world could not start.</p>}>
        <Broken />
      </ErrorBoundary>,
    );
    expect(screen.getByText('The world could not start.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reload the game' })).toBeNull();
  });

  it('renders its children while nothing crashed', () => {
    render(
      <ErrorBoundary>
        <p>All fine.</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText('All fine.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('logs only the kind of error in a production build', () => {
    const error = new TypeError('The secret balance is 1234 coins.');
    expect(crashReport(error, false)).toBe('TypeError');
    expect(crashReport('a thrown string', false)).toBe('string');
    expect(crashReport(error, true)).toBe(error);
  });
});
