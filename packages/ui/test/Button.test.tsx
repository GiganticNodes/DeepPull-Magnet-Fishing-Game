import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Button } from '../src/index.ts';

afterEach(cleanup);

describe('Button', () => {
  it('runs its action when pressed', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Cast</Button>);
    fireEvent.click(screen.getByRole('button', { name: 'Cast' }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('never submits a form', () => {
    render(<Button>Sell</Button>);
    expect(screen.getByRole('button').getAttribute('type')).toBe('button');
  });

  it('cannot be pressed while its action runs', () => {
    const onClick = vi.fn();
    render(
      <Button busy onClick={onClick}>
        Casting
      </Button>,
    );
    const button = screen.getByRole<HTMLButtonElement>('button');
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
  });

  it('carries its tone and any extra class', () => {
    render(
      <Button tone="danger" className="wide">
        Leave
      </Button>,
    );
    expect(screen.getByRole('button').className).toBe('dp-button dp-button--danger wide');
  });
});
