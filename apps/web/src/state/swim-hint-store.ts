import { create } from 'zustand';

/**
 * The short hint the HUD shows when the player tries something that needs dry land while it
 * swims (using what it faces, the vehicle or a fishing spot, or opening a container) and when
 * the vehicle's engine drowns in deep water. One line for a few seconds, not repeated while it
 * is up. Presentation only.
 */

/** What the player tried while swimming, or the vehicle's engine drowned in deep water. */
export type SwimBlocked = 'interact' | 'inventory' | 'stalled';

/** How long the hint stays up, in milliseconds. */
export const SWIM_HINT_SHOW_MS = 3_000;

/** What the hint says. */
export function swimHintText(blocked: SwimBlocked): string {
  switch (blocked) {
    case 'inventory':
      return 'Get out of the water to open containers.';
    case 'stalled':
      return 'The engine drowned in the deep water. Get out and swim to shore.';
    case 'interact':
      return 'Swim to shore first: you can only do that on dry land.';
  }
}

export interface SwimHint {
  readonly text: string;
  readonly shownAt: number;
}

interface SwimHintState {
  readonly hint: SwimHint | undefined;
  readonly clear: (shownAt: number) => void;
}

export const useSwimHintStore = create<SwimHintState>((set, get) => ({
  hint: undefined,
  clear(shownAt) {
    if (get().hint?.shownAt === shownAt) set({ hint: undefined });
  },
}));

/** Shows the hint for what the player tried, unless the same hint is up already. */
export function noteSwimBlocked(blocked: SwimBlocked, now = performance.now()): void {
  noteSwimHint(swimHintText(blocked), now);
}

/**
 * Shows a hint of the swim in its own words (the way out of the water, `way-out.ts`), unless
 * the same hint is up already.
 */
export function noteSwimHint(text: string, now = performance.now()): void {
  const current = useSwimHintStore.getState().hint;
  if (current?.text === text && now - current.shownAt < SWIM_HINT_SHOW_MS) return;
  useSwimHintStore.setState({ hint: { text, shownAt: now } });
}
