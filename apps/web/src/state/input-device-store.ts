import { create } from 'zustand';

/**
 * The device the player last played with (bug 90), so a prompt shows the key or the button that
 * player would press: `T` after a key press or a click, `LB` after a pad button or a stick push.
 * A touch screen shows no key at all (the prompt itself is the button). The input core sets it
 * (`systems/input/input.ts`); it changes only when the device changes, never per frame.
 */
export type InputDevice = 'keyboard' | 'gamepad' | 'touch';

interface InputDeviceState {
  readonly device: InputDevice;
  readonly setDevice: (device: InputDevice) => void;
}

export const useInputDeviceStore = create<InputDeviceState>()((set, get) => ({
  device: 'keyboard',
  setDevice(device) {
    if (get().device !== device) set({ device });
  },
}));

/** Notes the device of an input that just played. */
export function noteInputDevice(device: InputDevice): void {
  useInputDeviceStore.getState().setDevice(device);
}

/** The device of a pointer press: a finger or a pen is touch, a mouse goes with the keyboard. */
export function pointerDevice(pointerType: string): InputDevice {
  return pointerType === 'touch' || pointerType === 'pen' ? 'touch' : 'keyboard';
}
