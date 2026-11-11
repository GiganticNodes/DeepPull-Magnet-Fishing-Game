# Interface style guide

The rules every screen follows. The reasons are in `docs/adr/0004-ui-direction.md`; the tokens live in `packages/ui/src/styles.css`.

## Subject

Magnet fishing on murky lakes for scrap and antiques: brass tackle tags, galvanized steel, weathered marine enamel, lake silt. The interface is the tackle box beside the water, not a dashboard.

## Color

| Token        | Hex       | Use                                                          |
| ------------ | --------- | ------------------------------------------------------------ |
| `--dp-silt`  | `#16302F` | Sheet and HUD surfaces, at 94 percent opacity over the world |
| `--dp-shoal` | `#24413E` | Rows, inputs, dividers, the quiet button                     |
| `--dp-reed`  | `#E9E4D2` | Text                                                         |
| `--dp-haze`  | `#9FB2AB` | Secondary text, units, disabled                              |
| `--dp-brass` | `#D2A23A` | The one primary action of a view, coins, focus ring          |
| `--dp-rust`  | `#B9532F` | Errors and destructive actions                               |

Tier colors stay as PRD 14 names them (gray, white, green, blue, purple, gold) and appear only on tier edges and tier marks. Detector signals and tiers also carry a shape or a label, never color alone.

## Type

Barlow Semi Condensed, 500 for text and 700 for values and titles. Every number uses tabular figures. Sentence case everywhere: no all caps labels, no small label above a heading.

| Step            | Size   | Use                           |
| --------------- | ------ | ----------------------------- |
| `--dp-text-xs`  | 12px   | Units, captions               |
| `--dp-text-sm`  | 13.5px | Secondary text                |
| `--dp-text-md`  | 15px   | Body, rows, buttons           |
| `--dp-text-lg`  | 18px   | Sheet titles                  |
| `--dp-text-xl`  | 24px   | Key values (coins in the HUD) |
| `--dp-text-2xl` | 36px   | The value on a catch tag      |

Line length stays under 70 characters.

## Space and shape

- Spacing steps of 4px: 4, 8, 12, 16, 24, 32.
- Radius 4px for controls and rows, 0 for sheets against the screen edge. Pills only for the transaction chip.
- No drop shadows except one under sheets; no gradients, no glow, no blur behind panels.

## Layout

```
+-----------------------------------------------------------+
| coin 19,200                                   chip  10:42 |
| cargo [=====-----] 1.2 / 15 kg                            |
| fuel  [========--]                                        |
|                                                           |
|                      (the world)          +-------------+ |
|                                           | Merchant  x | |
|                                           | row   value | |
|                                           | row   value | |
|               [E] Talk to the merchant    | [Sell all]  | |
| [map] [bag] [journal] [settings]          +-------------+ |
+-----------------------------------------------------------+
```

- HUD at the top left (values) and top right (transaction chip, clock). Dock of icon buttons at the bottom left, each with a tooltip and its key.
- Counters open as a sheet on the right, 400px wide on desktop and a bottom sheet of at most 70 percent height on phones. Content is left aligned; values are right aligned in their rows.
- The action prompt appears at the bottom center only when the player stands at something.

## Components

- **Sheet**: title, close button, content, one footer action. Escape closes it.
- **Row**: label left, value right, optional icon; expandable for details.
- **Stat**: icon, value, unit. **Gauge**: a thin bar with an icon, the exact value in its tooltip.
- **IconButton**: square, icon only, with an accessible name and a tooltip.
- **Tag**: the catch tag (ADR 0004 point 4). Used for a catch, a container's content, a sale total, and a museum find.
- **Chip**: the transaction chip, the only pill.
- **Notice**: only for an error or a required action, one sentence.

## Words

- A label names the thing; a button says what happens: "Cast", "Sell all", "Open", "Register". The toast after an action uses the same verb: "Sold".
- At most one line of help per screen, behind an info button. Longer explanations live in the tutorial, the angler's tips, and the README.
- Errors say what happened and what to do, in at most twelve words. No apology, no "please", no exclamation marks.
- Values over sentences: "1.2 / 15 kg", not "Your cargo holds 1.2 kg of 15 kg".
- No em dash character, no middle dot separators, no arrows appended to buttons, no emoji.

## Motion

- Sheets slide in from their edge in 160ms and out in 120ms; the catch tag swings once when it appears.
- Nothing animates on mount by itself. With reduced motion, everything appears in place.

## Accessibility

- Visible focus ring in brass on every control. Every icon button has a name.
- Text contrast of at least 4.5:1 against `--dp-silt`.
- Touch targets of at least 44px on phones.
