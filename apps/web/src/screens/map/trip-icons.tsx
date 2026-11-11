import { createIcon } from '@deeppull/ui';

/*
 * Icons of the trip controls, drawn on the 24 unit grid of the interface icon set
 * (`@deeppull/ui` icons) with its one stroke width.
 */

/** The road ahead: distance along a trip. */
export const RoadIcon = createIcon(
  'road',
  <>
    <path d="M8.5 3.5 4.5 20.5M15.5 3.5l4 17" />
    <path d="M12 4.5v2.5M12 10.75v2.5M12 17v3" />
  </>,
);

/** A steering wheel: "Drive for me". */
export const SteeringWheelIcon = createIcon(
  'steering-wheel',
  <>
    <circle cx="12" cy="12" r="8.5" />
    <circle cx="12" cy="12" r="2" />
    <path d="M3.75 10.25 10 11.5M14 11.5l6.25-1.25M12 14v6.5" />
  </>,
);

/** Back onto the road: an arrow turning back. */
export const BackOnRoadIcon = createIcon(
  'back-on-road',
  <>
    <path d="M5 12a7 7 0 1 0 2.05-4.95" />
    <path d="M5 4.5v3.5h3.5" />
  </>,
);
