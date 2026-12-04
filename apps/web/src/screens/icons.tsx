/*
 * Icons the screens need beyond the set of @deeppull/ui, drawn on the same 24 unit grid with the
 * same stroke by `createIcon`. Each one is decorative unless it gets a `title`.
 */
import { createIcon } from '@deeppull/ui';

/** The merchant: a balance scale. */
export const ScaleIcon = createIcon(
  'scale',
  <>
    <path d="M12 4.5V20M8.5 20h7M4.5 7h15" />
    <path d="M4.5 7 2 13m2.5-6L7 13M2 13a2.5 2 0 0 0 5 0" />
    <path d="M19.5 7 17 13m2.5-6L22 13M17 13a2.5 2 0 0 0 5 0" />
  </>,
);

/** The workshop: an open end wrench. */
export const WrenchIcon = createIcon(
  'wrench',
  <path d="M19.86 6.96A4 4 0 0 1 14.15 11.55L6.37 19.33A1.2 1.2 0 0 1 4.67 17.63L12.45 9.85A4 4 0 0 1 17.04 4.14L16.39 6.55L17.45 7.61Z" />,
);

/** The market stall: an awning over a counter. */
export const StallIcon = createIcon(
  'stall',
  <>
    <path d="M4 9.5 5.5 4.5h13L20 9.5" />
    <path d="M4 9.5a2 2 0 0 0 4 0 2 2 0 0 0 4 0 2 2 0 0 0 4 0 2 2 0 0 0 4 0" />
    <path d="M5.5 12v8h13v-8M5.5 16h13" />
  </>,
);

/** The season results: a podium. */
export const PodiumIcon = createIcon(
  'podium',
  <path d="M3.5 20V14h5.5v6M9 20V9.5h6V20M15 20v-7.5h5.5V20M2.5 20h19" />,
);

/** What everybody can see: an eye. */
export const EyeIcon = createIcon(
  'eye',
  <>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
    <circle cx="12" cy="12" r="3" />
  </>,
);

/** Who can decrypt: a key. */
export const KeyIcon = createIcon(
  'key',
  <>
    <circle cx="7.5" cy="12" r="3.5" />
    <path d="M11 12h9.5M17.5 12v3M20.5 12v2.5" />
  </>,
);

/** A sticker without a picture: a square label with a peeled corner. */
export const StickerIcon = createIcon(
  'sticker',
  <>
    <path d="M4.5 6.5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v7l-6 6h-7a2 2 0 0 1-2-2z" />
    <path d="M19.5 13.5h-4a2 2 0 0 0-2 2v4" />
  </>,
);

/** Fireflies in the wildlife journal: a small glowing spark. */
export const SparkIcon = createIcon(
  'spark',
  <path d="M12 3.5v4M12 16.5v4M3.5 12h4M16.5 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" />,
);
