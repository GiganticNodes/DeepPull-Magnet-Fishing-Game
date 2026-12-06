import { LOCATIONS } from '@deeppull/game-data';
import { Button, Row, RowList } from '@deeppull/ui';

import { useFastTravelStore } from '../../state/fast-travel-store.ts';
import { useTravelPostStore } from '../../state/travel-post-store.ts';
import { TRAVEL_POSTS, type TravelPost } from '../../systems/fast-travel/travel-posts.ts';
import { useTravelPlan } from './use-travel-plan.ts';

/** "Travel here" for one marked post: it asks the director, which plans again and runs it. */
export function TravelHereButton({ post }: { readonly post: TravelPost }) {
  const { label, blocked } = useTravelPlan(post.id);
  return (
    <Button
      tone="quiet"
      disabled={blocked !== undefined}
      title={blocked}
      aria-label={`${label}: ${post.name}`}
      onClick={() => {
        useFastTravelStore.getState().request(post.id);
      }}
    >
      {label}
    </Button>
  );
}

/** Where a post leads on chain: the place it belongs to, or the road for a hub. */
function placeOf(post: TravelPost): string {
  if (post.location === undefined) return 'On the road';
  return LOCATIONS.find((location) => location.id === post.location)?.name ?? 'On the road';
}

function TravelPostRow({ post }: { readonly post: TravelPost }) {
  const { blocked } = useTravelPlan(post.id);
  return (
    <Row
      label={post.name}
      meta={blocked ?? placeOf(post)}
      action={<TravelHereButton post={post} />}
    />
  );
}

/**
 * The travel posts this player marked, each with "Travel here" (ADR 0011). Nothing shows until a
 * post is marked: the player finds them in the world first.
 */
export function TravelPostRows() {
  const marked = useTravelPostStore((state) => state.marked);
  const posts = TRAVEL_POSTS.filter((post) => marked.has(post.id));
  if (posts.length === 0) return null;
  return (
    <RowList label="Travel posts">
      {posts.map((post) => (
        <TravelPostRow key={post.id} post={post} />
      ))}
    </RowList>
  );
}
