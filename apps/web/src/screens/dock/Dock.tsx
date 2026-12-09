import {
  BagIcon,
  IconButton,
  JournalIcon,
  MagnetIcon,
  MapIcon,
  MuseumIcon,
  NoticeBoardIcon,
  SettingsIcon,
} from '@deeppull/ui';
import type { ReactNode } from 'react';

import type { GamePanel } from '../../state/player-store.ts';
import { useSettingsStore, type Bindings, type InputAction } from '../../state/settings-store.ts';
import { PodiumIcon, ScaleIcon, StallIcon, WrenchIcon } from '../icons.tsx';
import { CARRIED_PANELS, PANEL_LABEL } from '../panels.ts';

const PANEL_ICON: Readonly<Record<GamePanel, ReactNode>> = {
  map: <MapIcon />,
  inventory: <BagIcon />,
  journal: <JournalIcon />,
  settings: <SettingsIcon />,
  fishing: <MagnetIcon />,
  merchant: <ScaleIcon />,
  workshop: <WrenchIcon />,
  stall: <StallIcon />,
  board: <NoticeBoardIcon />,
  museum: <MuseumIcon />,
  season: <PodiumIcon />,
};

/** A group of tiles on its dark stone tray (Quarry Stone hotbar). */
const TRAY = 'dp-dock__group dp-slab dp-slab--md dp-slab--plain dp-stone--stone';

/** The key action of a panel that has one. */
const PANEL_ACTION: Partial<Record<GamePanel, InputAction>> = {
  map: 'map',
  inventory: 'inventory',
  journal: 'journal',
};

/** A key code as the tooltip names it: `KeyM` is `M`, `Digit2` is `2`, `ArrowUp` is `Up`. */
export function keyName(code: string): string {
  const letter = /^(?:Key|Digit|Numpad)(.+)$/.exec(code);
  if (letter?.[1] !== undefined) return letter[1];
  const arrow = /^Arrow(.+)$/.exec(code);
  if (arrow?.[1] !== undefined) return arrow[1];
  return code === 'Escape' ? 'Esc' : code;
}

/** The key hint of a panel: the first key bound to its action, if any. */
function keyHint(panel: GamePanel, bindings: Bindings): string | undefined {
  const action = PANEL_ACTION[panel];
  const code = action === undefined ? undefined : bindings[action][0];
  return code === undefined ? undefined : keyName(code);
}

export interface DockProps {
  /** The counters of the place the player is at. */
  readonly place: readonly GamePanel[];
  /** The panels that can open now; the others are shown disabled. */
  readonly available: readonly GamePanel[];
  /** The panel whose sheet is open. */
  readonly open: GamePanel | undefined;
  readonly onToggle: (panel: GamePanel) => void;
  /** Key bindings for the hints. Default: the player's settings. */
  readonly bindings?: Bindings | undefined;
}

/**
 * The dock at the bottom left (ADR 0004): icon buttons for what the player carries (map,
 * inventory, journal, settings), then the counters of the place. Each one opens its sheet and
 * shows its key in the tooltip; the tile of the open sheet stands on its gold plate.
 */
export function Dock({ place, available, open, onToggle, bindings }: DockProps) {
  const playerBindings = useSettingsStore((store) => store.bindings);
  const keys = bindings ?? playerBindings;
  const button = (panel: GamePanel) => (
    <IconButton
      key={panel}
      label={PANEL_LABEL[panel]}
      icon={PANEL_ICON[panel]}
      keyHint={keyHint(panel, keys)}
      aria-expanded={open === panel}
      disabled={!available.includes(panel)}
      onClick={() => {
        onToggle(panel);
      }}
    />
  );
  return (
    <nav className="dp-dock" aria-label="Panels">
      <div className={TRAY}>{CARRIED_PANELS.map(button)}</div>
      {place.length === 0 ? null : <div className={TRAY}>{place.map(button)}</div>}
    </nav>
  );
}
