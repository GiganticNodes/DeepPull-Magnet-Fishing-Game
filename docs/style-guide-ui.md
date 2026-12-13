# Interface style guide: Quarry Stone

The rules every screen follows. The reasons are in `docs/adr/0021-quarry-stone-interface.md` (the look) and `docs/adr/0004-ui-direction.md` (layout and behavior); the tokens and component styles live in `packages/ui/src/styles.css`.

## Subject

Sunny, hand-carved quarry rock under a pastel sky: chunky cracked slabs with chipped corners, moss tufts and a little rust, like signs a scrap hunter chiselled himself. Heavy stone, friendly colors. The world stays the screen: the interface keeps to its edges and opens on demand.

## Translating the mockups

The style studies are drawn on a 1920 x 1080 canvas. In CSS pixels the interface uses about 0.55 of their sizes, so that it reads at 1280 x 720 and does not crowd 1920 x 1080: a 6px panel stroke becomes 3 to 4px, an 84px plank button 40px, a 26px body size 15px.

## Color

Palette tokens are fixed values; use them for materials.

| Token                                             | Hex                                       | Use                                                       |
| ------------------------------------------------- | ----------------------------------------- | --------------------------------------------------------- |
| `--dp-ink`                                        | `#2B211C`                                 | Every outline, hard shadows, dark text                    |
| `--dp-sand` (`-light`, `-dark`)                   | `#E3C78F` (`#F8E7BF` `#B8955A`)           | Primary buttons, sheets, panels, cards, key caps          |
| `--dp-brick` (`-light`, `-dark`)                  | `#B04A32` (`#DB7552` `#7A2A1A`)           | Title planks, danger buttons, the close tile, name plates |
| `--dp-olive` (`-light`, `-dark`, `-text`)         | `#9AAA3C` (`#C6D36A` `#5F6E26` `#2F3A10`) | Confirm buttons (Keep, Museum), done states               |
| `--dp-slate` (`-light`, `-dark`)                  | `#AAA79D` (`#D8D5CA` `#75716A`)           | Quiet buttons, icon tiles, thumbnails, HUD status slabs   |
| `--dp-stone` (`-light`, `-dark`)                  | `#4A423B` (`#6A6158` `#2F2924`)           | Dialogue, prompt, totals, bar channels, the HUD surface   |
| `--dp-moss` (`-light`, `-dark`)                   | `#8FAE2F` (`#BCD65C` `#5B7A1D`)           | Moss tufts only                                           |
| `--dp-rust-metal` (`-light`)                      | `#B8642C` (`#D98A4A`)                     | Scrap accents, rust stains, the cargo icon                |
| `--dp-lake` (`-dark`)                             | `#2FA7A8` (`#1D7A80`)                     | Water, the minimap lake                                   |
| `--dp-sky-top`, `--dp-sky-mid`, `--dp-sky-bottom` | `#8FD0E0`, `#D3ECE6`, `#F9DCC0`           | The pastel sky behind the title                           |
| `--dp-cream`                                      | `#FFF4DC`                                 | Text on dark stone and brick                              |
| `--dp-gold` (`-light`, `-dark`)                   | `#FFCF4A` (`#FFE7A0` `#C98A16`)           | Coins, selection plates, values on dark stone, bar fills  |
| `--dp-red`, `--dp-green`                          | `#C8402C`, `#7CC243`                      | Magnet, live dot, map mark; connected dot, detector ping  |
| `--dp-pebble`                                     | `#5D7378`                                 | The lock badge ("Private to you")                         |

Tiers (`--dp-tier-*`), fill and text: Junk `#8F8B82` cream, Common `#D9C290` ink, Uncommon `#93A83A` ink, Rare `#4F8CB8` cream, Epic `#8D5BB0` cream, Legendary `#E5A72A` ink. Cream text on a tier wears the thin ink outline. A tier is always written out, never shown by color alone; detector signals carry a shape or a label too.

### Surface contexts

Screens color text and rows with the semantic tokens; each slab context sets their values, so the same screen CSS reads on dark stone and on sand.

| Token          | Meaning                               | Dark stone (`:root`, `.dp-on-stone`) | Sand (`.dp-on-sand`, sheets, panels, cards, catch cards) | Slate (`.dp-on-slate`) |
| -------------- | ------------------------------------- | ------------------------------------ | -------------------------------------------------------- | ---------------------- |
| `--dp-reed`    | Text                                  | cream                                | ink                                                      | ink                    |
| `--dp-haze`    | Quiet text, units                     | slate light                          | `#5E4A2E`                                                | `#3F3832`              |
| `--dp-shoal`   | A raised row or input                 | stone light                          | sand light                                               | slate light            |
| `--dp-silt`    | A sunk well; text on a turned control | stone dark                           | cream                                                    | cream                  |
| `--dp-brass`   | Accent: coins, selection marks        | gold                                 | `#7A4A05`                                                | `#6E4404`              |
| `--dp-rust`    | Errors and danger marks               | brick light                          | `#9E3A24`                                                | brick dark             |
| `--dp-surface` | The slab behind values                | stone at 96 percent                  | sand                                                     | slate                  |

`--dp-display-shadow` follows the context too: the thin ink outline on dark stone, an engraved light line on sand and slate. `--dp-focus-ring` is gold on dark stone and ink on light slabs.

## Type

- **Lilita One** (`--dp-font-display`, weight 400 only) for titles, buttons, numbers, key caps, and tier badges. **Fredoka** (`--dp-font`) 500 for text and 600 (`--dp-weight-strong`) for labels and emphasis. Never ask Lilita One for another weight: `font-synthesis-weight: none` keeps the browser from faking bold.
- Capitals (`text-transform: uppercase`) for buttons, title planks, tier badges, and short labels; sentence case for headings inside a slab, item names, and body.
- Sizes: `--dp-text-xs` 12, `-sm` 13.5, `-md` 15, `-lg` 18, `-xl` 24, `-2xl` 36, `-3xl` 52 (display). Line length stays under 70 characters.
- Outlines, never soft shadows: display text on dark stone, brick, or the world wears `--dp-text-outline` (2px) or `--dp-text-outline-thin` (1px), each with a hard drop; ink text on sand wears `--dp-text-engrave`. Utilities: `.dp-display`, `.dp-num`, `.dp-outlined`, `.dp-engraved`.
- Neither face has tabular figures. A number that changes while it is visible (a clock, a speed, a countdown) gets a fixed width: `display: inline-block; min-width: 4ch; text-align: right` or centered.

## Shape and material

- **Corners are never round.** Slabs cut them with `corner-shape: bevel` and four different chips (`--dp-chip-xs`, `-sm`, `-md`, `-lg`); where `corner-shape` is missing they stay square. `--dp-radius` is 0.
- **One ink outline**: `--dp-line-thin` 2px for chips, rows, badges, and small tiles, `--dp-line` 3px for buttons and title planks, `--dp-line-thick` 4px for sheets.
- **Bevels**: a light inner edge on top and a darker one, 1.5 times as tall, at the bottom.
- **Hard drop shadows** straight down in ink, 2 to 7px by size. No blur anywhere, no glossy gradients, no glow.
- **Texture**: `--dp-cracks` (two short cracks from the edges) on large slabs and planks; `--dp-rivets` (four rivet heads) on panel and sheet corners only; moss tufts on the top edges of large slabs only, one to three per element, never over text.
- Tiles are cubes: a lighter inset top face (`--dp-slab-face`).

### Building a slab

Every slab shares one paint rule: give an element the class and set its material and size with custom properties.

| Utility                                                                                 | What it is                                                                                                                                 |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `.dp-slab` + `--sm`, `--md`, `--lg`, `--plain`, `--riveted`                             | A block of stone, sand by default, cracked unless `--plain`                                                                                |
| `.dp-stone--sand`, `brick`, `olive`, `slate`, `stone`, `gold`, `rust`, `lake`, `pebble` | Materials for `.dp-slab`, `.dp-plank`, `.dp-tile`                                                                                          |
| `.dp-plank`                                                                             | The button shape (plank with a stub at each end) for a non-button: a location plank, a header plate. Dark materials get gold outlined text |
| `.dp-tile`, `.dp-tile--selected`, `.dp-tile__key`, `.dp-tile__badge`                    | A square icon tile (56px), raised on a gold plate when selected, a key number top left, a level plate bottom right                         |
| `.dp-key`                                                                               | A sand key cap for a prompt: `E`, `Space`                                                                                                  |
| `.dp-channel`, `.dp-channel__fill`                                                      | A dark stone bar groove with a gold fill and tick grooves; `--dp-fill` and `--dp-fill-light` recolor the fill                              |
| `.dp-on-sand`, `.dp-on-slate`, `.dp-on-stone`                                           | Switch the semantic tokens for a slab a screen builds itself                                                                               |

Custom properties of a slab: `--dp-slab-fill`, `--dp-slab-light`, `--dp-slab-dark` (light and dark default to mixes of the fill), `--dp-slab-line`, `--dp-slab-drop`, `--dp-slab-bevel`, `--dp-slab-chip`, and the layers `--dp-slab-cracks`, `--dp-slab-rivets`, `--dp-slab-face`. They are reset on every slab, so they never leak into a nested one.

### Ornaments

Inline SVG components from `@deeppull/ui`, decorative (`aria-hidden`), absolutely positioned by their `dp-ornament` class, placed with the screen's own CSS: `MossTuft` (`size`, `variant` 1 or 2), `StoneCrack` (`length`, `variant`, colored by `currentColor`), `StoneChip`, `Rivet`, `Rope` (`length`, `orientation`). Ornaments sit on edges, never over text, never on the HUD values that change every frame.

## Layout

- HUD: values top left, location and clock top center, transaction chip and minimap top right, the action prompt above the bottom center, the dock of icon tiles at the bottom left. The center of the screen stays clear. Safe margin of 12 to 24px on every side.
- Sheets open on the right (`--dp-sheet-width`, 400px by default), standing 12px off the screen edge, their brick title plank across the top edge; bottom sheets of at most 70 percent height on phones.
- Spacing steps of 4px: 4, 8, 12, 16, 24, 32. Rows in a list sit 8px apart so their shadows breathe.
- Neighbouring buttons leave room for their stubs: at least `2 * --dp-button-stub` (16px) plus the gap between them, or set `--dp-button-stub: 0px` on buttons packed tightly (segmented controls, row actions).

## Components

- **Button**: a plank with stubs, capitals in Lilita One. Tones: `primary` sand (ink text), `quiet` slate (ink text), `confirm` olive (dark olive text), `danger` brick (gold text with the ink outline). Disabled: washed grey at 75% opacity, flat (no cracks, thin bevel, short shadow), so it never reads as an enabled slate `quiet` plank.
- **IconButton**: a slate tile with an ink icon; pressed or expanded, it stands on gold. The close button of a sheet is a brick tile with a cream cross.
- **Sheet**: a riveted, cracked sand slab with a moss tuft on its brick title plank; the footer is set apart by a carved groove; one footer action, full width.
- **Panel**: the same slab in the flow of a screen; its title plank sits inside the top edge.
- **Card**: a lighter sand slab with its tier badge beside the title.
- **Row**: a lighter plank in a list (`--dp-shoal`): label left in Fredoka 600, value right in Lilita One, unit quieter. A chosen row stands on a gold plate.
- **Stat**: icon, value in Lilita One, unit. The coin balance (`tone="brass"`) shows a gold coin with an ink edge.
- **Gauge** and **Meter**: the dark stone channel with a gold fill. Recolor per gauge with `--dp-fill` and `--dp-fill-light` (moss for fuel).
- **Badge**: a small slab in capitals; tiers in their tier color, states in their stone (slate neutral, olive good, gold warning, brick danger).
- **Tag** (the catch card): a sand slab hung on a rope from a peg, the value in large display figures, the tier on a badge slammed across its foot.
- **Chip**: the transaction chip, a small slate slab with a tumbling gold stone while it runs, olive when done, brick when it failed.
- **Notice**: one sentence on a small slab: slate for info, olive for success, gold for a warning, brick with cream text for an error.
- **Thumb**: the picture on a slate tile with a lighter face; the corner badge is a blue grey pebble with a cream icon. An empty place (`ghost`, such as a wardrobe slot with nothing in it) is a sunken socket with a dashed rim: the first thing of its kind sits in it grey at half opacity, decorative (the row text names the empty place), with a plus badge.
- **Checkbox**: a small cream stone that turns gold with an ink mark.
- **Tooltip**: a small dark stone with cream text and a sand key cap.

## States

- Hover lifts a plank or tile 1 to 2px and deepens its shadow; pressing sinks it into its shadow in 60ms and springs back.
- Selected or pressed: a gold plate (`--dp-gold`) behind or under the element.
- Focus: a 3px ring (`--dp-focus-ring`) 3px off the element, gold on dark stone, ink on light slabs.
- Disabled: washed grey (`--dp-disabled`) at 75% opacity, quieter text (dark enough to keep about 3:1 through the opacity), no cracks, a 1px bevel and a 2px shadow. It never lifts, sinks or lights up, and keeps the arrow cursor (not the hand).
- Counter buttons (`.dp-counter`: merchant, workshop, market stall, museum, inventory; `apps/web/src/screens/shop/counter.css`): the button about to be pressed (Buy, Sell, Fill up, Sell all, Exhibit) turns to the gold plate under the pointer, while pressed, and under keyboard focus (`:focus-visible`, with the focus ring), on top of the lift and sink above; the light top bevel becomes `--dp-gold-light`. Toggles (`aria-pressed`, the wardrobe looks) are left out, because gold marks the chosen look there. The olive Register and Keep it secret buttons take the gold too while hovered, focused or pressed, and return to olive after. Other screens keep the plain lift: gold on hover would read as selected on toggles, segments and dock tiles, and would hide the meaning of `danger` and `confirm`.
- Reduced motion: hover gives no lift and nothing transitions; the gold plate stays.
- Busy: the button keeps its label and shows a progress cursor; a spinner tells what is being waited for.

## Words

- A label names the thing; a button says what happens: "Cast", "Sell all", "Open", "Register". The toast after an action uses the same verb: "Sold".
- At most one line of help per screen, behind an info button. Longer explanations live in the tutorial, the angler's tips, and the README.
- Errors say what happened and what to do, in at most twelve words. No apology, no "please", no exclamation marks.
- Values over sentences: "1.2 / 15 kg", not "Your cargo holds 1.2 kg of 15 kg". Never more than a short line of text on a button.
- No em dash character, no middle dot separators, no arrows appended to buttons, no emoji.

## Motion

- Sheets drop in from 40px above in 220ms with a heavy ease and a 2px settle, and lift away in 120ms; bottom sheets rise from the screen edge. Moss tufts wobble once.
- The catch card swings once when it appears; its tier badge slams down 120ms later.
- Nothing animates on mount by itself otherwise. With reduced motion, everything appears in place and nothing lifts on hover.

## Accessibility

- A visible focus ring on every control; every icon button has a name.
- Text contrast of at least 4.5:1 on its slab (ink on sand, slate, olive, and gold; cream on dark stone and brick); display text with its ink outline counts as large text.
- Touch targets of at least 44px on phones (`--dp-control`).
- Tiers and states are written out, not shown by color alone.

## Do and don't

- Do keep one ink outline color and hard shadows on everything; give each action kind its own stone; keep text on slabs, never straight on the world or the sky.
- Do use moss sparingly, on top edges only.
- Don't use rounded rectangles, soft blurred shadows, glossy gradients, glows, or blur behind panels.
- Don't use neon or saturated blue, except the Rare tier and water.
- Don't put filters or ornaments on HUD elements that change every frame, and don't use raster textures for stone.
