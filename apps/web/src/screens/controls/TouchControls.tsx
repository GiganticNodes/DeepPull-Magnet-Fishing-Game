import { BagIcon, IconButton, MagnetIcon, MapIcon, createIcon } from '@deeppull/ui';
import { useEffect, useRef, type PointerEvent } from 'react';

import { useWorldStore } from '../../state/world-store.ts';
import { useFishingStore } from '../../systems/fishing/fishing-store.ts';
import { setAnalogMove, setHeldFrom, triggerAction } from '../../systems/input/input.ts';
import { useFishPrompt } from '../dialogue/prompt-key.ts';
import { readJoystick } from './joystick.ts';
import { useCoarsePointer } from './use-coarse-pointer.ts';
import './touch-controls.css';

/** Interact: a hand reaching for something. */
const HandIcon = createIcon(
  'hand',
  <>
    <path d="M8.5 12.5V5a1.5 1.5 0 0 1 3 0v6" />
    <path d="M11.5 10V8.5a1.5 1.5 0 0 1 3 0V11" />
    <path d="M14.5 10.5a1.5 1.5 0 0 1 3 0V12" />
    <path d="M17.5 11.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6H13a6 6 0 0 1-4.7-2.3l-3-3.8a1.5 1.5 0 0 1 2.4-1.8l.8 1" />
  </>,
);

/**
 * The Space button (the throw action held from the touch source): while fishing a press throws;
 * on foot it jumps or climbs out of the water, at the wheel it holds the brakes
 * (`systems/input/space-key.ts`). Lost releases end the hold too.
 */
function ThrowButton({ label }: { readonly label: string }) {
  const release = (): void => {
    setHeldFrom('touch', 'throw', false);
  };
  useEffect(() => release, []);
  return (
    <span className="dp-touch-actions__throw">
      <button
        type="button"
        className="dp-touch-throw dp-slab dp-slab--md dp-slab--plain dp-stone--sand"
        onPointerDown={(event: PointerEvent<HTMLButtonElement>) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setHeldFrom('touch', 'throw', true);
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
      >
        {label}
      </button>
    </span>
  );
}

/** How far the knob travels from the center, as a share of the pad's width. */
const KNOB_TRAVEL = 0.34;

/**
 * The virtual joystick: a thumb anywhere on the pad steers and walks, and out at the rim runs
 * (the knob lights up). The pad takes its own
 * pointer, so the page never scrolls or zooms while steering, and a second finger stays free
 * for the buttons. The knob moves through its style, never through React state.
 */
function Joystick() {
  const knob = useRef<HTMLSpanElement>(null);
  const pointer = useRef<number | undefined>(undefined);
  const center = useRef({ x: 0, y: 0, radius: 1 });

  const place = (clientX: number, clientY: number): void => {
    const { x, y, radius } = center.current;
    const reading = readJoystick(clientX - x, clientY - y, radius);
    if (knob.current !== null) {
      knob.current.style.transform = `translate(${reading.knobX}px, ${reading.knobY}px)`;
      knob.current.classList.toggle('dp-stick__knob--run', reading.run);
    }
    setAnalogMove(reading.axes, 'touch');
    setHeldFrom('touch', 'run', reading.run);
  };

  const letGo = (): void => {
    if (knob.current !== null) {
      knob.current.style.transform = '';
      knob.current.classList.remove('dp-stick__knob--run');
    }
    setAnalogMove({ x: 0, y: 0 }, 'touch');
    setHeldFrom('touch', 'run', false);
  };

  const release = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.pointerId !== pointer.current) return;
    pointer.current = undefined;
    letGo();
  };

  // Leaving the board (a disconnect, the season page) lets go of the stick.
  useEffect(
    () => () => {
      setAnalogMove({ x: 0, y: 0 }, 'touch');
      setHeldFrom('touch', 'run', false);
    },
    [],
  );

  return (
    <div
      className="dp-stick"
      aria-hidden="true"
      onPointerDown={(event) => {
        if (pointer.current !== undefined) return;
        event.preventDefault();
        pointer.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
        const rect = event.currentTarget.getBoundingClientRect();
        center.current = {
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
          radius: rect.width * KNOB_TRAVEL,
        };
        place(event.clientX, event.clientY);
      }}
      onPointerMove={(event) => {
        if (event.pointerId === pointer.current) place(event.clientX, event.clientY);
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
    >
      <span ref={knob} className="dp-stick__knob" />
    </div>
  );
}

/**
 * The controls of a touch screen (PRD 13.7): the joystick at the bottom left, and interact (get
 * out at the wheel; the "Drive" prompt itself is the button to get in), inventory, and map at
 * the bottom right, each at least 44px. At a lake's shore a fish button
 * joins them, shown exactly while the fish prompt is (bug 90), and does what T does. They show
 * on touch devices only and sit under the sheets, which cover them while a panel is open.
 */
export function TouchControls() {
  const touch = useCoarsePointer();
  const fishing = useFishingStore((state) => state.lakeId !== undefined);
  const driving = useWorldStore((state) => state.mode === 'driving');
  const fishPrompt = useFishPrompt();
  if (!touch) return null;
  return (
    <>
      <Joystick />
      <div
        className={
          fishPrompt === undefined ? 'dp-touch-actions' : 'dp-touch-actions dp-touch-actions--fish'
        }
        role="group"
        aria-label="Touch controls"
      >
        {fishPrompt === undefined ? null : (
          <span className="dp-touch-actions__fish">
            <IconButton
              label={fishPrompt}
              icon={<MagnetIcon />}
              onClick={() => {
                // The fish key's action: take the magnet out here, or start the trip here.
                triggerAction('ready');
              }}
            />
          </span>
        )}
        <ThrowButton label={fishing ? 'Throw' : driving ? 'Brake' : 'Jump'} />
        <span className="dp-touch-actions__map">
          <IconButton
            label="Map"
            icon={<MapIcon />}
            onClick={() => {
              triggerAction('map');
            }}
          />
        </span>
        <span className="dp-touch-actions__bag">
          <IconButton
            label="Inventory"
            icon={<BagIcon />}
            onClick={() => {
              triggerAction('inventory');
            }}
          />
        </span>
        <span className="dp-touch-actions__interact">
          <IconButton
            label={fishing ? 'Stop fishing' : driving ? 'Get out' : 'Interact'}
            icon={<HandIcon />}
            onClick={() => {
              // While fishing the hand puts the magnet away, as the fish key does; at the wheel
              // it gets out, as the vehicle key does (the interact key never does).
              triggerAction(fishing ? 'ready' : driving ? 'vehicle' : 'interact');
            }}
          />
        </span>
      </div>
    </>
  );
}
