# 0021: The Quarry Stone interface

- Status: accepted
- Date: 2026-12-09
- Supersedes: the look of ADR 0004 (its colors, its typeface, and the brass catch tag) and the first `docs/style-guide-ui.md`. The layout and behavior rules of ADR 0004 stay.

## Context

ADR 0004 gave the interface a "tackle box" look: silt green surfaces at 94 percent over the world, reed text, one brass accent, flat rows with a 4px radius, and Barlow Semi Condensed. It solved the problem it was written for (rounded cards, pills, and paragraphs that read as generated), but in the developer's review of the playable build the result still felt generic: a dark translucent panel with one accent color is what most tools and dashboards look like, and nothing in it said "game", "quarry", or "scrap".

The developer compared five style studies for the whole interface (title, HUD, fishing, inventory and shop, kit), built in FigCraft, and picked **Quarry Stone**: hand-carved quarry rock under a pastel sky, chunky slabs with chipped corners, hard ink outlines and drop shadows, moss tufts and a little rust, and a separate earthy stone for each kind of action. Its design system is `DESIGN.md` of that study; this ADR adopts it and records how it is translated to the web.

## Decision

1. **The look is Quarry Stone.** One ink outline color (`#2B211C`) on everything, a light top bevel and a dark bottom edge on every slab, hard drop shadows straight down (no blur), cut corners instead of rounded ones, and a few cracks, rivets, and moss tufts as ornament. The palette, tier colors, shapes, and components are in `docs/style-guide-ui.md`.
2. **Each kind of action has its own stone.** Sand for the one main action of a view, slate for the others, olive to keep something (Keep, Museum), brick to give something up. Buttons are planks with a stone stub at each end; icon buttons are square stone tiles; a pressed toggle stands on a gold plate.
3. **Two typefaces.** Lilita One (display: titles, buttons, numbers, tier badges, in capitals where `DESIGN.md` asks) and Fredoka 500 and 600 (body and hints), both self hosted from `@fontsource/lilita-one` 5.3.0 and `@fontsource/fredoka` 5.3.0, latin subset only. They replace Barlow Semi Condensed as the interface typeface. Barlow stays declared for the text the 3D world paints on canvases (signposts, museum displays) until those move.
4. **Materials are CSS and small inline SVG, not pictures.** Slabs are one shared paint rule (border, background layers, box shadows) with `corner-shape: bevel` for the chipped corners; browsers without `corner-shape` show square corners, never round ones. Cracks and rivets are tiny background layers; moss tufts, cracks, chips, rivets, and rope are inline SVG components in `@deeppull/ui`. No raster textures, no filters on HUD elements that change every frame.
5. **Surfaces carry their own context.** The semantic tokens of ADR 0004 (`--dp-reed` text, `--dp-haze` quiet text, `--dp-shoal` raised row, `--dp-silt` well, `--dp-brass` accent, `--dp-rust` danger, `--dp-surface`) keep their names and meaning, and each slab context sets their values: dark stone by default (the HUD over the world), sand in sheets, panels, cards, and catch cards, slate where a screen asks for it. Screens written against the tokens read on every slab.
6. **The catch tag becomes the catch card.** ADR 0004 point 4 keeps its role (catches, container contents, sale totals, museum finds share one memorable element); it is now a sand slab hung on a rope, with its tier on a badge across its foot.

## What stays from ADR 0004

The world is the screen (a compact HUD at the edges, sheets that open on demand and close with Escape, nothing over the center unless the player opened it), values before words, at most one line of help per screen, motion only in answer to an action, `prefers-reduced-motion` respected, visible focus on every control, text contrast of at least 4.5:1 (3:1 for the ring and for large display text with its outline), and touch targets of at least 44px on phones. The interface stays tidy and light on text.

## License

Lilita One (Juan Montoreano) and Fredoka (The Fredoka Project Authors) are licensed under the SIL Open Font License 1.1, which allows bundling and redistributing the fonts with software, including in a public repository, as long as they are not sold on their own and keep their license. CLAUDE.md section 10 allows CC0 only by default and asks for an ADR for any other license: this ADR is that record. Both are listed in `CREDITS.md`, and their license texts are stored in `assets-src/licenses/`. Both packages were checked before install: exact versions, no dependencies, no install scripts, none of them on the project's denylist.

## Consequences

- `packages/ui/src/styles.css` holds the new tokens, the slab paint, the utilities (`.dp-slab`, `.dp-plank`, `.dp-tile`, `.dp-key`, `.dp-channel`, `.dp-on-sand`, `.dp-on-slate`, `.dp-on-stone`, text utilities), and every component restyled; component props, markup, roles, and class names are unchanged, except a new `confirm` (olive) button tone and the decorative ornaments inside `Sheet`, `Panel`, and `Tag`.
- Every screen is restyled to the guide by its own task; the screen styles keep working through the context tokens in the meantime.
- The fonts add about 43 KB of woff2 (Lilita One 400 at 10.7 KB, Fredoka 500 and 600 at 16.2 and 16.5 KB), loaded with `font-display: swap`. Neither face has tabular figures: numbers that change while visible need a fixed width (see the style guide).
- `corner-shape` needs a Chromium based browser from version 139; elsewhere the slabs keep their outline, bevels, and shadows with square corners.
