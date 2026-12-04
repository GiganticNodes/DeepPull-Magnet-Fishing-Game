import { create } from 'zustand';

/**
 * Whether the world's dressing is drawn (`WorldDressing`). Always on in play; in development
 * `window.deepPullDressing.show(false)` hides it, so the debug overlay (F3) can compare the
 * frame with and without it at the same spot.
 */
interface DressingToggle {
  readonly shown: boolean;
  readonly show: (shown: boolean) => void;
}

export const useDressingToggle = create<DressingToggle>()((set) => ({
  shown: true,
  show(shown) {
    set({ shown });
  },
}));

if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as { deepPullDressing?: unknown }).deepPullDressing = {
    show: (shown: boolean) => {
      useDressingToggle.getState().show(shown);
    },
  };
}
