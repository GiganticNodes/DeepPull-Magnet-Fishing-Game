/*
 * Quarry Stone ornaments (ADR 0021, docs/style-guide-ui.md): small inline SVG pieces that dress
 * a stone slab. Every ornament is decorative, hidden from assistive technology, never takes the
 * pointer, and sits on an edge, never over text. Position them with the consumer's CSS: each one
 * is absolutely positioned by its `dp-ornament` class.
 */

export interface OrnamentProps {
  /** Extra class names, used to place the ornament: `top`, `left`, a rotation. */
  readonly className?: string | undefined;
}

function classes(base: string, className: string | undefined): string {
  return ['dp-ornament', base, className].filter(Boolean).join(' ');
}

const MOSS_SHAPES = {
  1: {
    viewBox: '0 -4 48 28',
    width: 48,
    body: 'M3 16C2 11 6 8 10 9c1-5 7-7 11-4 3-4 10-4 12 1 4-2 10 1 9 5 4 1 5 4 3 5l-4 1-1 5-3-5-11 1-2 5-3-5-12-1-2 4-2-4z',
    light: 'M9 11c2-4 7-5 10-3 2-3 7-4 10-2-4 0-8 1-10 4-3-1-7-1-10 1z',
    dots: [
      [29, 10, 1.6],
      [37, 11, 1.3],
      [15, 13, 1.2],
    ],
    blade: 'M31 6l2-7 2 7',
  },
  2: {
    viewBox: '0 -2 36 26',
    width: 36,
    body: 'M4 16C3 12 7 10 11 11c1-5 8-6 11-2 3-2 8 0 7 4 3 0 5 2 4 3l-3 1-1 4-3-4-12 0-2 5-2-5z',
    light: 'M10 12c2-3 6-4 9-2-3 0-6 1-8 3z',
    dots: [
      [24, 12, 1.4],
      [17, 13, 1.1],
    ],
    blade: undefined,
  },
} as const;

export interface MossTuftProps extends OrnamentProps {
  /** Width in pixels. Default: the shape's own width (48 or 36). */
  readonly size?: number | undefined;
  /** One of two shapes, so that tufts side by side do not repeat. Default: 1. */
  readonly variant?: 1 | 2 | undefined;
}

/**
 * A moss tuft with drips, for the top edge of a large slab: a sheet or panel title plank, a catch
 * card, a big button. At most one to three per element.
 */
export function MossTuft({ size, variant = 1, className }: MossTuftProps) {
  const shape = MOSS_SHAPES[variant];
  const width = size ?? shape.width;
  const [, , boxWidth, boxHeight] = shape.viewBox.split(' ').map(Number) as [
    number,
    number,
    number,
    number,
  ];
  return (
    <svg
      className={classes('dp-moss', className)}
      viewBox={shape.viewBox}
      width={width}
      height={Math.round((width * boxHeight) / boxWidth)}
      aria-hidden="true"
      focusable="false"
    >
      {shape.blade === undefined ? null : <path className="dp-moss__blade" d={shape.blade} />}
      <path className="dp-moss__body" d={shape.body} />
      <path className="dp-moss__light" d={shape.light} />
      {shape.dots.map(([cx, cy, r]) => (
        <circle key={`${cx}-${cy}`} className="dp-moss__dot" cx={cx} cy={cy} r={r} />
      ))}
    </svg>
  );
}

const CRACK_SHAPES = {
  1: { d: 'M8 0l2 7-4 6 3 6-2 7 1 6M9 13l4 4', viewBox: '0 0 16 32' },
  2: { d: 'M6 0l-1 6 4 5-2 7 3 5-1 9M7 18l-4 3', viewBox: '0 0 14 32' },
} as const;

export interface StoneCrackProps extends OrnamentProps {
  /** Length in pixels, from the edge it starts at. Default: 24. */
  readonly length?: number | undefined;
  readonly variant?: 1 | 2 | undefined;
}

/**
 * A short jagged crack that starts at an edge and runs into the slab, drawn in the darker tone of
 * the slab (`currentColor`, ink at 35 percent by default). Rotate it to start from another edge.
 * Slabs already carry two cracks in their background (`--dp-cracks`): use this one only where a
 * crack must sit at a chosen spot.
 */
export function StoneCrack({ length = 24, variant = 1, className }: StoneCrackProps) {
  const shape = CRACK_SHAPES[variant];
  return (
    <svg
      className={classes('dp-crack', className)}
      viewBox={shape.viewBox}
      width={Math.round(length / 2)}
      height={length}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={shape.d} />
    </svg>
  );
}

export interface StoneChipProps extends OrnamentProps {
  /** Width in pixels. Default: 14. */
  readonly size?: number | undefined;
}

/** A small loose chip of stone with an ink edge: rubble at the foot of a slab or a ledge. */
export function StoneChip({ size = 14, className }: StoneChipProps) {
  return (
    <svg
      className={classes('dp-stone-chip', className)}
      viewBox="0 0 16 12"
      width={size}
      height={Math.round((size * 12) / 16)}
      aria-hidden="true"
      focusable="false"
    >
      <path className="dp-stone-chip__body" d="M1.5 7.5 5 2l6-1 3.5 4-1.5 5.5-8 .5z" />
      <path className="dp-stone-chip__light" d="M5.5 3.5 10.5 2.5l2 2.5-6 .5z" />
    </svg>
  );
}

export interface RivetProps extends OrnamentProps {
  /** Diameter in pixels. Default: 10. */
  readonly size?: number | undefined;
}

/**
 * A rivet head: light slate with an ink ring. Only on the corners of a panel. Panels and sheets
 * already draw four in their background (`--dp-rivets`); use this one for other corners.
 */
export function Rivet({ size = 10, className }: RivetProps) {
  return (
    <svg
      className={classes('dp-rivet', className)}
      viewBox="0 0 12 12"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <circle className="dp-rivet__head" cx="6" cy="6" r="4.6" />
      <path className="dp-rivet__shade" d="M2.6 8a4 4 0 0 0 6.8 0" />
    </svg>
  );
}

export interface RopeProps extends OrnamentProps {
  /** Length in pixels. Default: 64. */
  readonly length?: number | undefined;
  /** `horizontal` (default) or `vertical`, for a rope that hangs. */
  readonly orientation?: 'horizontal' | 'vertical' | undefined;
}

/** A twisted rope with an ink edge: a magnet line, a hanging sign, a tied bundle. */
export function Rope({ length = 64, orientation = 'horizontal', className }: RopeProps) {
  const vertical = orientation === 'vertical';
  const d = vertical ? `M4 0V${length}` : `M0 4H${length}`;
  return (
    <svg
      className={classes('dp-rope', className)}
      viewBox={vertical ? `0 0 8 ${length}` : `0 0 ${length} 8`}
      width={vertical ? 8 : length}
      height={vertical ? length : 8}
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path className="dp-rope__edge" d={d} strokeWidth="7" />
      <path className="dp-rope__strand" d={d} strokeWidth="4" />
      {/* Skewed dashes read as the twist of the strands. */}
      <path
        className="dp-rope__twist"
        d={d}
        strokeWidth="4"
        strokeDasharray="2 3"
        transform={vertical ? 'skewY(-35)' : 'skewX(-35)'}
      />
    </svg>
  );
}
