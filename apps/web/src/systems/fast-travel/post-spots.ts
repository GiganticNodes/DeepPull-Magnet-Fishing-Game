import { showPlaceHint } from '../../state/edge-hint-store.ts';
import { usePlayerStore } from '../../state/player-store.ts';
import { useTravelPostStore } from '../../state/travel-post-store.ts';
import { registerInteractable } from '../interaction/registry.ts';
import { POST_REACH_METERS, TRAVEL_POSTS, type TravelPost } from './travel-posts.ts';

/**
 * The travel posts as things the player walks up to (ADR 0011): an unmarked post offers "Mark
 * this spot", which marks it for this player (`travel-post-store.ts`) with a short line on the
 * HUD; a marked one opens the map, where fast travel starts. Off chain; nothing here sends a
 * transaction or moves the player.
 */

/** The prompt of a post that is not marked yet. */
export const MARK_LABEL = 'Mark this spot';
/** The prompt of a marked post. */
export const OPEN_MAP_LABEL = 'Open the map';

/** What the HUD says when a post was just marked. */
export function markedLine(post: TravelPost): string {
  return `Travel post marked: ${post.name}. Travel here from the map.`;
}

/** The prompt of a post. */
export function postLabel(marked: boolean): string {
  return marked ? OPEN_MAP_LABEL : MARK_LABEL;
}

/** Uses a post: marks it, or opens the map when it is marked. */
export function actOnPost(post: TravelPost, now: number): void {
  const store = useTravelPostStore.getState();
  if (store.marked.has(post.id)) {
    usePlayerStore.getState().openPanel('map');
    return;
  }
  if (store.mark(post.id)) showPlaceHint(post.location ?? 0, markedLine(post), now);
}

/**
 * Registers every post with the prompt it offers now, and again whenever the marks change.
 *
 * @returns A function that removes them.
 */
export function registerTravelPosts(): () => void {
  let removers: (() => void)[] = [];
  const register = (marked: ReadonlySet<string>) => {
    for (const remove of removers) remove();
    removers = TRAVEL_POSTS.map((post) =>
      registerInteractable({
        id: `travel-post:${post.id}`,
        position: post.pose,
        radius: POST_REACH_METERS,
        label: postLabel(marked.has(post.id)),
        onInteract: () => {
          actOnPost(post, performance.now());
        },
      }),
    );
  };
  register(useTravelPostStore.getState().marked);
  const unsubscribe = useTravelPostStore.subscribe((state, previous) => {
    if (state.marked !== previous.marked) register(state.marked);
  });
  return () => {
    unsubscribe();
    for (const remove of removers) remove();
    removers = [];
  };
}
