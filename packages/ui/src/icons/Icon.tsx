import type { ReactElement, ReactNode } from 'react';

export interface IconProps {
  /**
   * Names the icon when it stands alone and carries meaning. Without a title the icon is
   * decorative and hidden from assistive technology: the text or the control next to it names
   * the thing.
   */
  readonly title?: string | undefined;
  /** Size in pixels. Without it the icon follows the font size around it (1.25em). */
  readonly size?: number | undefined;
  readonly className?: string | undefined;
}

export type IconComponent = ((props: IconProps) => ReactElement) & { displayName: string };

/**
 * The one stroke width of the set, in units of the 24 unit grid: chunky, to match the heavy
 * outlines of Quarry Stone (ADR 0021).
 */
export const ICON_STROKE_WIDTH = 2.25;

/**
 * Builds an icon component from its strokes. Every icon shares the 24 unit grid, the stroke
 * width, round caps and joins, and draws in `currentColor`. `name` is the kebab case name of
 * the icon, written to `data-icon`.
 */
export function createIcon(name: string, strokes: ReactNode): IconComponent {
  function Icon({ title, size, className }: IconProps): ReactElement {
    const classes = ['dp-icon', className].filter(Boolean).join(' ');
    const named = title !== undefined && title !== '';
    return (
      <svg
        className={classes}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={ICON_STROKE_WIDTH}
        strokeLinecap="round"
        strokeLinejoin="round"
        focusable="false"
        data-icon={name}
        style={size === undefined ? undefined : { width: size, height: size }}
        role={named ? 'img' : undefined}
        aria-label={named ? title : undefined}
        aria-hidden={named ? undefined : true}
      >
        {named ? <title>{title}</title> : null}
        {strokes}
      </svg>
    );
  }
  const pascal = name
    .split('-')
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join('');
  Icon.displayName = `${pascal}Icon`;
  return Icon;
}
