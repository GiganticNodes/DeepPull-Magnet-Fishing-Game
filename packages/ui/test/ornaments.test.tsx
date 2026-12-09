import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { MossTuft, Rivet, Rope, StoneChip, StoneCrack } from '../src/index.ts';

describe('ornaments', () => {
  it('are decorative: hidden from assistive technology and never focusable', () => {
    const { container } = render(
      <>
        <MossTuft />
        <StoneCrack />
        <StoneChip />
        <Rivet />
        <Rope />
      </>,
    );
    const svgs = container.querySelectorAll('svg');
    expect(svgs).toHaveLength(5);
    for (const svg of svgs) {
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.getAttribute('focusable')).toBe('false');
      expect(svg.classList.contains('dp-ornament')).toBe(true);
    }
  });

  it('keep the proportions of their shape at any size', () => {
    const { container } = render(<MossTuft size={96} />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('width')).toBe('96');
    expect(svg?.getAttribute('height')).toBe('56');
  });

  it('take the class that places them', () => {
    const { container } = render(<MossTuft variant={2} className="here" />);
    expect(container.querySelector('svg')?.getAttribute('class')).toBe('dp-ornament dp-moss here');
  });

  it('turn a rope upright for a hanging line', () => {
    const { container } = render(<Rope length={40} orientation="vertical" />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('width')).toBe('8');
    expect(svg?.getAttribute('height')).toBe('40');
  });
});
