import { useBoardTarget } from '../../systems/interaction/use-interaction.ts';
import { triggerAction } from '../../systems/input/input.ts';
import { GET_OUT_LABEL, useLeaveOfferStore } from '../../systems/driving/leave-offer.ts';
import { usePromptKey } from './prompt-key.ts';

/**
 * The vehicle prompt (GTA V style): the vehicle key (F) and "Drive" beside a parked vehicle, or
 * "Get out" at the wheel once the vehicle stands still. It sits beside the action prompt of the
 * interact key (E), which keeps characters, counters, and travel posts, so a car parked at the
 * merchant never takes the merchant's E. A tap does the same as the key. With a gamepad it shows
 * the pad's vehicle button, Y.
 */
export function VehiclePrompt() {
  const target = useBoardTarget();
  const leaving = useLeaveOfferStore((state) => state.offered);
  const key = usePromptKey('vehicle');
  const label = target?.label ?? (leaving ? GET_OUT_LABEL : undefined);
  if (label === undefined) return null;
  return (
    <button
      type="button"
      className="dp-prompt dp-prompt--vehicle"
      aria-keyshortcuts={key === undefined || key.pad ? undefined : key.label}
      onClick={() => {
        triggerAction('vehicle');
      }}
    >
      {key === undefined ? null : (
        <kbd
          className={key.pad ? 'dp-prompt__key dp-prompt__key--pad' : 'dp-prompt__key'}
          aria-hidden="true"
        >
          {key.label}
        </kbd>
      )}
      <span className="dp-prompt__label">{label}</span>
    </button>
  );
}
