/*
 * The icon set of the interface, drawn for Deep Pull on one 24 unit grid with one stroke
 * width. Each icon is decorative unless it gets a `title`.
 */
import { createIcon } from './Icon.tsx';

export { createIcon, ICON_STROKE_WIDTH, type IconComponent, type IconProps } from './Icon.tsx';

/** Coins: a short stack. */
export const CoinIcon = createIcon(
  'coin',
  <>
    <ellipse cx="12" cy="7" rx="7" ry="3" />
    <path d="M5 7v5c0 1.66 3.13 3 7 3s7-1.34 7-3V7" />
    <path d="M5 12v5c0 1.66 3.13 3 7 3s7-1.34 7-3v-5" />
  </>,
);

/** Cargo weight: a weight with its ring. */
export const CargoIcon = createIcon(
  'cargo',
  <>
    <circle cx="12" cy="6" r="2.5" />
    <path d="M6.75 9.5h10.5L19.5 20h-15z" />
  </>,
);

/** Fuel: a jerry can. */
export const FuelIcon = createIcon(
  'fuel',
  <>
    <path d="M5 8 8.5 4.5H18a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z" />
    <path d="M12 4.5V3h4v1.5" />
    <path d="m9 11 6 6m0-6-6 6" />
  </>,
);

/** The map and travel: a folded map. */
export const MapIcon = createIcon(
  'map',
  <>
    <path d="M3.5 6.5 9 4.5l6 2 5.5-2v13l-5.5 2-6-2-5.5 2z" />
    <path d="M9 4.5v13M15 6.5v13" />
  </>,
);

/** The inventory: a canvas haversack. */
export const BagIcon = createIcon(
  'bag',
  <>
    <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7" />
    <rect x="4.5" y="7" width="15" height="13" rx="2" />
    <path d="M4.5 12h15M12 12v3" />
  </>,
);

/** The journal: a notebook with a spine. */
export const JournalIcon = createIcon(
  'journal',
  <>
    <rect x="5" y="3.5" width="14" height="17" rx="1.5" />
    <path d="M8.5 3.5v17M11.5 8h4.5M11.5 11.5h4.5" />
  </>,
);

/** Settings: two sliders. */
export const SettingsIcon = createIcon(
  'settings',
  <>
    <path d="M4 8h9M17 8h3M4 16h3M11 16h9" />
    <circle cx="15" cy="8" r="2" />
    <circle cx="9" cy="16" r="2" />
  </>,
);

/** The metal detector: a coil on a shaft with a grip. */
export const DetectorIcon = createIcon(
  'detector',
  <>
    <ellipse cx="7.5" cy="18.5" rx="4.5" ry="2" />
    <path d="M9.5 16.8 16.5 4M14.75 3l3.5 2" />
  </>,
);

/** Time of day: a clock face. */
export const ClockIcon = createIcon(
  'clock',
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </>,
);

/** Close a sheet. */
export const CloseIcon = createIcon('close', <path d="m6.5 6.5 11 11m0-11-11 11" />);

/** The one line of help behind a button. */
export const InfoIcon = createIcon(
  'info',
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5M12 8h.01" />
  </>,
);

/** Locked: not yet owned or not yet reachable. */
export const LockIcon = createIcon(
  'lock',
  <>
    <rect x="5" y="10.5" width="14" height="10" rx="1.5" />
    <path d="M8.5 10.5v-3a3.5 3.5 0 0 1 7 0v3M12 14.5v2" />
  </>,
);

/** A cooldown: an hourglass. */
export const CooldownIcon = createIcon(
  'cooldown',
  <>
    <path d="M6.5 3.5h11M6.5 20.5h11" />
    <path d="M8 3.5v2.4a4 4 0 0 0 1.4 3L12 12l2.6-3.1a4 4 0 0 0 1.4-3V3.5" />
    <path d="M8 20.5v-2.4a4 4 0 0 1 1.4-3L12 12l2.6 3.1a4 4 0 0 1 1.4 3v2.4" />
  </>,
);

/** The fishing magnet: a round magnet on an eyebolt and a rope. */
export const MagnetIcon = createIcon(
  'magnet',
  <>
    <path d="M12 2.5v3M12 10.5V13" />
    <circle cx="12" cy="8" r="2.5" />
    <rect x="5" y="13" width="14" height="6.5" rx="1.5" />
  </>,
);

/** A container: a chest with a latch. */
export const ChestIcon = createIcon(
  'chest',
  <>
    <path d="M3.5 11h17v8a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z" />
    <path d="M3.5 11V8.5A3.5 3.5 0 0 1 7 5h10a3.5 3.5 0 0 1 3.5 3.5V11" />
    <path d="M10.5 11v2.5h3V11" />
  </>,
);

/** The museum: a pediment on columns. */
export const MuseumIcon = createIcon(
  'museum',
  <>
    <path d="M3.5 9 12 4l8.5 5z" />
    <path d="M6 11.5v6M10 11.5v6M14 11.5v6M18 11.5v6M3.5 20h17" />
  </>,
);

/** The notice board: a board on two posts with a note. */
export const NoticeBoardIcon = createIcon(
  'notice-board',
  <>
    <rect x="3.5" y="4" width="17" height="11" rx="1" />
    <path d="M7 15v5.5M17 15v5.5M7 8h6M7 11h9" />
  </>,
);

/** The wallet. */
export const WalletIcon = createIcon(
  'wallet',
  <>
    <path d="M19.5 9V7A1.5 1.5 0 0 0 18 5.5H6A2.5 2.5 0 0 0 3.5 8v10A2.5 2.5 0 0 0 6 20.5h12a1.5 1.5 0 0 0 1.5-1.5v-2" />
    <path d="M20.5 9.5h-4a3 3 0 0 0 0 6h4z" />
    <path d="M16.5 12.5h.01" />
  </>,
);

/** Done. */
export const CheckIcon = createIcon('check', <path d="m5 12.5 4.5 4.5L19 7.5" />);

/** Something needs attention. */
export const AlertIcon = createIcon(
  'alert',
  <>
    <path d="M12 3.5 21 19.5H3z" />
    <path d="M12 10v4M12 16.8h.01" />
  </>,
);

/** Expand or collapse. */
export const ChevronIcon = createIcon('chevron', <path d="m6.5 9.5 5.5 5.5 5.5-5.5" />);

/** Something can go here: the mark of an empty place, such as a wardrobe slot. */
export const PlusIcon = createIcon('plus', <path d="M12 4.5v15M4.5 12h15" />);

/** Every icon of the set by name, for pickers, docs, and tests. */
export const ICONS = {
  coin: CoinIcon,
  cargo: CargoIcon,
  fuel: FuelIcon,
  map: MapIcon,
  bag: BagIcon,
  journal: JournalIcon,
  settings: SettingsIcon,
  detector: DetectorIcon,
  clock: ClockIcon,
  close: CloseIcon,
  info: InfoIcon,
  lock: LockIcon,
  cooldown: CooldownIcon,
  magnet: MagnetIcon,
  chest: ChestIcon,
  museum: MuseumIcon,
  'notice-board': NoticeBoardIcon,
  wallet: WalletIcon,
  check: CheckIcon,
  alert: AlertIcon,
  chevron: ChevronIcon,
  plus: PlusIcon,
} as const;

export type IconName = keyof typeof ICONS;
