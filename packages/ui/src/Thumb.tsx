import { useEffect, useRef, useState, type ReactNode } from 'react';

export type ThumbShape = 'square' | 'wide';
export type ThumbSize = 'sm' | 'md' | 'lg';

/** Height of a thumbnail in CSS pixels per size; a wide one is 4:3. */
export const THUMB_HEIGHT: Readonly<Record<ThumbSize, number>> = { sm: 40, md: 48, lg: 96 };

export interface ThumbProps {
  /** The picture. Undefined shows the fallback: the thing has no picture yet. */
  readonly src?: string | undefined;
  /** The picture at more densities, as `srcset` width descriptors. */
  readonly srcSet?: string | undefined;
  /** What the picture shows, from the game's own name for it. */
  readonly alt: string;
  /** `square` for objects, `wide` (4:3) for places. */
  readonly shape?: ThumbShape | undefined;
  readonly size?: ThumbSize | undefined;
  /** One icon of the set, shown when there is no picture or it failed to load. */
  readonly fallback?: ReactNode;
  /** Quieter, for something not available yet. */
  readonly dimmed?: boolean | undefined;
  /**
   * Only the outline of the picture, pale: an empty place that the pictured kind of thing fills,
   * such as a wardrobe slot with no hat in it.
   */
  readonly ghost?: boolean | undefined;
  /** One small icon in the corner, such as a lock. */
  readonly badge?: ReactNode;
}

/**
 * `none`: the thing has no picture (the fallback is its picture, as for the fireflies, which are
 * lights and not a model); `failed`: a picture exists but did not load.
 */
type ThumbState = 'loading' | 'ready' | 'none' | 'failed';

/**
 * A small rendered picture of a game thing: fixed size so nothing moves when it arrives, loaded
 * lazily, with a shimmer while it loads and the fallback icon when there is none.
 */
export function Thumb({
  src,
  srcSet,
  alt,
  shape = 'square',
  size = 'sm',
  fallback,
  dimmed = false,
  ghost = false,
  badge,
}: ThumbProps) {
  // The source the state belongs to: a new source starts loading again.
  const [settled, setSettled] = useState<{ readonly src: string; readonly ok: boolean }>();
  const image = useRef<HTMLImageElement>(null);
  const state: ThumbState =
    src === undefined
      ? 'none'
      : settled?.src === src
        ? settled.ok
          ? 'ready'
          : 'failed'
        : 'loading';

  useEffect(() => {
    // A cached picture can finish before React listens for its load event.
    const element = image.current;
    if (src !== undefined && element?.complete === true && element.naturalWidth > 0) {
      setSettled({ src, ok: true });
    }
  }, [src]);

  const height = THUMB_HEIGHT[size];
  const width = shape === 'wide' ? Math.round((height * 4) / 3) : height;
  const classes = [
    'dp-thumb',
    `dp-thumb--${size}`,
    shape === 'wide' ? 'dp-thumb--wide' : null,
    dimmed ? 'dp-thumb--dimmed' : null,
    ghost ? 'dp-thumb--ghost' : null,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span className={classes} data-state={state}>
      {src === undefined || state === 'failed' ? (
        <span className="dp-thumb__fallback" role="img" aria-label={alt}>
          {fallback}
        </span>
      ) : (
        <img
          ref={image}
          className="dp-thumb__img"
          src={src}
          srcSet={srcSet}
          sizes={`${width}px`}
          width={width}
          height={height}
          alt={alt}
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => {
            setSettled({ src, ok: true });
          }}
          onError={() => {
            setSettled({ src, ok: false });
          }}
        />
      )}
      {badge === undefined || badge === null ? null : (
        <span className="dp-thumb__badge" aria-hidden="true">
          {badge}
        </span>
      )}
    </span>
  );
}
