import { seasonPhase } from '@deeppull/fhe-client';
import { CHARACTERS, type CharacterId } from '@deeppull/game-data';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { describeFailure } from '../../chain/errors.ts';
import { isBusy, runTransaction } from '../../chain/transaction-machine.ts';
import { useChainNow } from '../../chain/use-chain-now.ts';
import { usePlayerRefresh } from '../../chain/use-player.ts';
import { useTransactionMachine } from '../../chain/use-transaction.ts';
import { showPlaceHint } from '../../state/edge-hint-store.ts';
import { usePlayerStore } from '../../state/player-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { holdUnsureTrip, tripMayLand } from '../departure/unsure-trip.ts';
import { vehicleOf } from '../travel.ts';
import { setCharacterLabel } from './spots.ts';
import { CHARACTER_PANELS } from './talk.ts';
import { townBlockedLine, townOffer, townTripLabel, type TownOffer } from './town-trip.ts';

/**
 * The trip to Town started at a Town counter (`town-trip.ts`): the characters' prompts say
 * "Travel here" while the chain has the player elsewhere, a press sends the normal `travel`
 * transaction to Town with the player kept where it stands (`hereRequest` of the world store, as
 * a trip started at a lake's shore), and the counter the player asked for opens once the chain's
 * minimum travel time has passed. Mounted once, through `useTalkRequests`.
 */
export function useTownTrip(): {
  readonly offer: TownOffer;
  readonly start: (id: CharacterId) => void;
  /** Opens the counter of `id` once the trip to Town under way arrives. */
  readonly awaitArrival: (id: CharacterId) => void;
} {
  const { client, instance } = useGame();
  const { account, profile } = usePlay();
  const refresh = usePlayerRefresh();
  const now = useChainNow();
  const ended = seasonPhase(instance, now) === 'ended';
  const arrivalTime = Number(profile.arrivalTime);
  const travelTx = useTransactionMachine();
  const area = useWorldStore((state) => state.area);
  const hereTrip = useWorldStore((state) => state.hereTrip);

  const offer = useMemo(
    () => townOffer({ traveler: profile, arrivalTime, now, ended }),
    [profile, arrivalTime, now, ended],
  );

  // The prompts of the counters' characters.
  useEffect(() => {
    for (const id of Object.keys(CHARACTERS) as CharacterId[]) {
      setCharacterLabel(id, townTripLabel(id, offer));
    }
  }, [offer]);
  useEffect(
    () => () => {
      for (const id of Object.keys(CHARACTERS) as CharacterId[]) setCharacterLabel(id, undefined);
    },
    [],
  );

  /** The counter that opens by itself when the trip arrives. */
  const pending = useRef<CharacterId | undefined>(undefined);
  const latest = useRef(profile);
  latest.current = profile;

  const start = useCallback(
    (id: CharacterId) => {
      if (offer.kind === 'blocked') {
        showPlaceHint(0, townBlockedLine(offer.reason), performance.now());
        return;
      }
      if (offer.kind !== 'trip' || isBusy(travelTx.machine.getState())) return;
      const vehicleClass = vehicleOf(latest.current);
      useWorldStore.getState().setHereRequest(0);
      pending.current = id;
      void (async () => {
        const outcome = await runTransaction(travelTx.machine, {
          action: 'travel',
          submit: () => client.write(account, 'travel', [0, vehicleClass]),
          confirm: (hash) => client.confirm(hash),
          describeFailure,
        });
        // Sent, but no answer in time: it may still land, and the player stays where it is
        // until the chain decides (`unsure-trip.ts`).
        const sent = travelTx.machine.getState();
        if (!outcome.ok && tripMayLand(sent) && sent.hash !== undefined) {
          const hash = sent.hash;
          const landed = await holdUnsureTrip(0, () =>
            client.publicClient.getTransactionReceipt({ hash }).catch(() => undefined),
          );
          if (landed) {
            await refresh();
            return;
          }
        }
        if (!outcome.ok) {
          if (useWorldStore.getState().hereRequest === 0) {
            useWorldStore.getState().setHereRequest(undefined);
          }
          pending.current = undefined;
          const failure = travelTx.machine.getState().failure;
          showPlaceHint(0, failure?.message ?? 'The trip did not start.', performance.now());
        }
        await refresh();
      })();
    },
    [offer, client, account, refresh, travelTx.machine],
  );

  const awaitArrival = useCallback((id: CharacterId) => {
    pending.current = id;
  }, []);

  // The trip arrived: the counter the player asked for opens.
  useEffect(() => {
    const id = pending.current;
    if (id === undefined || hereTrip !== undefined || area !== 0 || offer.kind !== 'open') return;
    pending.current = undefined;
    const panel = CHARACTER_PANELS[id];
    if (panel !== undefined) usePlayerStore.getState().openPanel(panel);
  }, [area, hereTrip, offer]);

  return { offer, start, awaitArrival };
}
