# 0004: Interface direction and the UI typeface

- Status: accepted; its look is superseded by ADR 0021
- Date: 2026-11-11
- Note: the colors, the typeface (point 6), and the brass catch tag of this ADR are superseded by `docs/adr/0021-quarry-stone-interface.md` (Quarry Stone). Points 1, 2, and 5 and the role of the catch tag (point 4) still apply.

## Context

The developer asked for a tidy, minimalist interface with little text that does not look generated. The first screens were built as dark panels of rounded cards, pills, and explanatory paragraphs in the system font: the look that generated interfaces fall into by default (identical rounded cards with soft shadows, pills everywhere, default fonts, paragraphs of helper text). Game UI guidance points the same way from the other side: start from an empty screen, add only what earns a permanent place, make the rest contextual, and prefer shapes and values to text ([Unity on immersive UI](https://unity.com/blog/games/how-to-immerse-your-players-through-effective-ui-and-game-design)). With the 3D world behind the screens (open world plan), the interface also has to leave the world visible.

## Decision

1. **The world is the screen.** The interface lives at the edges and opens on demand: a compact HUD, an icon dock, a contextual action prompt, and counters as side sheets (bottom sheets on phones) that close with Escape. Nothing covers the center unless the player opened it.
2. **Values before words.** Numbers, gauges, and icons carry the state. A screen has at most one line of help, behind an info button. Notices are for errors and for actions the player must take, not for explanations.
3. **One accent, rows not cards.** Brass marks the one primary action of a view and the coin balance. Lists are rows with right aligned tabular figures; borders only separate things that differ.
4. **One memorable element: the catch tag.** Every catch, sale, and museum find appears as a brass luggage tag with a punched hole and a string, its tier color on the edge. Everything else stays quiet.
5. **Motion answers actions.** Panels slide in when opened; nothing animates on mount by itself; reduced motion is respected.
6. **Typeface: Barlow Semi Condensed** (weights 500 and 700, latin subset, tabular figures for every number), self hosted from `@fontsource/barlow-semi-condensed` 5.3.0. Its road sign and industrial roots fit a game about trucks, cranes, and scrap, and the semi condensed width keeps the HUD narrow. One family for everything.

The tokens, components, and copy rules are in `docs/style-guide-ui.md`.

## License

Barlow is licensed under the SIL Open Font License 1.1, which allows bundling and redistributing the font with software, including in a public repository, as long as the font is not sold on its own and keeps its license. CLAUDE.md section 10 allows CC0 only by default and asks for an ADR for any other license: this ADR is that record. The font is listed in `CREDITS.md` with its license, and the license text is stored in `assets-src/licenses/`.

## Consequences

- Screens are reworked to the style guide (open world plan, Task 9); new screens follow it from the start.
- The font adds 46 KB of woff2 files (latin 500 and 700, measured in the production build), loaded with `font-display: swap`.
- Long explanations move to the README, the tutorial, and the angler's tips.
