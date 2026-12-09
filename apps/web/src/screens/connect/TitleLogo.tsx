/**
 * The Deep Pull logo of the title screen (DESIGN.md, 01 Title): two rows of tilted stone
 * letters, sand over grey, with a thick ink outline, a hard drop shadow, a few cracks and moss
 * tufts, and a rope from the last letter to a horseshoe magnet.
 *
 * The art is one vector picture, `title-logo.svg`, with the letters as outlines: `title.css`
 * inlines it into the style sheet, so the logo is painted with the first frame of the page and
 * never waits for a file or the web font. The boot screen of `index.html` shows the same picture
 * in the same place, so nothing moves when the game takes over. Decorative only: the page names
 * the game in its own heading, so this is hidden from assistive technology.
 */
export function TitleLogo({ className }: { readonly className?: string }) {
  const classes = ['dp-title-logo', className].filter(Boolean).join(' ');
  return <div className={classes} aria-hidden="true" />;
}
