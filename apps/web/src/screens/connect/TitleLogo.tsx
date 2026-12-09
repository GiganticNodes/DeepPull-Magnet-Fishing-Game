import { MossTuft } from '@deeppull/ui';
import { useId } from 'react';

/** One carved letter of the logo: its center, baseline, and tilt in the logo's own units. */
interface Letter {
  readonly char: string;
  readonly x: number;
  readonly y: number;
  readonly tilt: number;
  /** One short crack from the letter's edge, in the letter's own units (origin on its baseline). */
  readonly crack: string;
}

/** The top row is sand, the bottom row grey stone (DESIGN.md, 01 Title). */
const ROWS: readonly { readonly stone: 'sand' | 'slate'; readonly letters: readonly Letter[] }[] = [
  {
    stone: 'sand',
    letters: [
      { char: 'D', x: 752, y: 206, tilt: 3, crack: 'M-62 -92l16 7 8-6 18 10' },
      { char: 'E', x: 884, y: 194, tilt: -2, crack: 'M-50 -40l14 5 6 -7 14 4' },
      { char: 'E', x: 1004, y: 204, tilt: 2, crack: 'M-50 -118l12 9 9-3 10 12' },
      { char: 'P', x: 1132, y: 198, tilt: -3, crack: 'M-56 -30l15 -4 7 8 16-3' },
    ],
  },
  {
    stone: 'slate',
    letters: [
      { char: 'P', x: 806, y: 385, tilt: -3, crack: 'M-56 -100l14 6 8-5 15 9' },
      { char: 'U', x: 940, y: 393, tilt: 2, crack: 'M-58 -54l16 4 6-7 12 6' },
      { char: 'L', x: 1058, y: 381, tilt: -2, crack: 'M-40 -112l14 8 5-4 12 10' },
      { char: 'L', x: 1162, y: 391, tilt: 3, crack: 'M-40 -36l13 -5 8 7 14 -2' },
    ],
  },
];

/** Where the rope leaves the last letter and where the magnet hangs, in the logo's units. */
const ROPE = 'M1206 372C1246 440 1336 452 1360 382C1376 336 1420 350 1432 412';

/**
 * The Deep Pull logo of the title screen (DESIGN.md, 01 Title): two rows of tilted stone
 * letters, sand over grey, with a thick ink outline, a hard drop shadow, a few cracks and moss
 * tufts, and a rope from the last letter to a horseshoe magnet. Decorative only: the page names
 * the game in its own heading, so this is hidden from assistive technology.
 */
export function TitleLogo({ className }: { readonly className?: string }) {
  const id = useId();
  const classes = ['dp-title-logo', className].filter(Boolean).join(' ');
  return (
    <div className={classes} aria-hidden="true">
      <svg
        className="dp-title-logo__art"
        viewBox="398 30 1120 480"
        width="1120"
        height="480"
        focusable="false"
      >
        <defs>
          <linearGradient
            id={`${id}sand`}
            gradientUnits="userSpaceOnUse"
            x1="0"
            y1="-142"
            x2="0"
            y2="0"
          >
            <stop offset="0" stopColor="#fff4dc" />
            <stop offset="0.07" stopColor="#f8e7bf" />
            <stop offset="0.55" stopColor="#e3c78f" />
            <stop offset="0.86" stopColor="#e3c78f" />
            <stop offset="0.87" stopColor="#b8955a" />
          </linearGradient>
          <linearGradient
            id={`${id}slate`}
            gradientUnits="userSpaceOnUse"
            x1="0"
            y1="-142"
            x2="0"
            y2="0"
          >
            <stop offset="0" stopColor="#f1efe8" />
            <stop offset="0.07" stopColor="#d8d5ca" />
            <stop offset="0.55" stopColor="#aaa79d" />
            <stop offset="0.86" stopColor="#aaa79d" />
            <stop offset="0.87" stopColor="#75716a" />
          </linearGradient>
        </defs>
        {ROWS.map((row) =>
          row.letters.map((letter, index) => {
            const clip = `${id}${row.stone}${String(index)}`;
            return (
              <g
                key={clip}
                transform={`translate(${String(letter.x)} ${String(letter.y)}) rotate(${String(letter.tilt)})`}
              >
                <clipPath id={clip}>
                  <text className="dp-title-logo__glyph">{letter.char}</text>
                </clipPath>
                <text className="dp-title-logo__glyph dp-title-logo__shadow" y="14">
                  {letter.char}
                </text>
                <text
                  className="dp-title-logo__glyph dp-title-logo__face"
                  fill={`url(#${id}${row.stone})`}
                >
                  {letter.char}
                </text>
                <path
                  className={`dp-title-logo__crack dp-title-logo__crack--${row.stone}`}
                  d={letter.crack}
                  clipPath={`url(#${clip})`}
                />
              </g>
            );
          }),
        )}
        <path className="dp-title-logo__rope-edge" d={ROPE} />
        <path className="dp-title-logo__rope" d={ROPE} />
        <path className="dp-title-logo__rope-twist" d={ROPE} />
        <g className="dp-title-logo__magnet" transform="translate(1432 412)">
          <path className="dp-title-logo__magnet-edge" d="M-22 70V26Q-22 4 0 4Q22 4 22 26V70" />
          <path className="dp-title-logo__magnet-body" d="M-22 70V26Q-22 4 0 4Q22 4 22 26V70" />
          <rect className="dp-title-logo__magnet-tip" x="-34" y="62" width="24" height="18" />
          <rect className="dp-title-logo__magnet-tip" x="10" y="62" width="24" height="18" />
          <ellipse cx="-14" cy="30" rx="3" ry="9" fill="#fff" fillOpacity="0.55" />
        </g>
      </svg>
      <MossTuft className="dp-title-logo__moss dp-title-logo__moss--d" size={44} />
      <MossTuft className="dp-title-logo__moss dp-title-logo__moss--p" size={34} variant={2} />
      <MossTuft className="dp-title-logo__moss dp-title-logo__moss--l" size={36} variant={2} />
    </div>
  );
}
