import { seasonPhase, useGameDecryption } from '@deeppull/fhe-client';
import {
  LAKE_IDS,
  cargoCapacityGrams,
  isLevel,
  lakeById,
  vehicleByClass,
  type LakeId,
} from '@deeppull/game-data';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { castAndReveal } from '../../chain/cast.ts';
import type { GameClient } from '../../chain/game-client.ts';
import { describeFailure } from '../../chain/errors.ts';
import { isBusy, runTransaction } from '../../chain/transaction-machine.ts';
import { useChainNow, useChainNowReader } from '../../chain/use-chain-now.ts';
import { usePlayerRefresh } from '../../chain/use-player.ts';
import { useCargo } from '../../chain/use-secrets.ts';
import { useTransactionMachine } from '../../chain/use-transaction.ts';
import { useCellKnowledge } from '../../knowledge/use-cell-knowledge.ts';
import { isTripRunning, useActivityStore } from '../../state/activity-store.ts';
import { usePlayerStore } from '../../state/player-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import {
  fishingBusy,
  useFishingStore,
  type FishingCast,
} from '../../systems/fishing/fishing-store.ts';
import {
  gearBlocks,
  gearLabel,
  holdLine,
  isCargoFull,
  noToolLine,
  type FishGear,
} from '../../systems/fishing/fish-reason.ts';
import { holdUnsureTrip, tripMayLand } from '../../systems/departure/unsure-trip.ts';
import { keepPlayerOnShoreArrival } from '../../systems/fishing/here-arrival.ts';
import { activeTool, nextTool } from '../../systems/fishing/magnet-choice.ts';
import { shoreSpotNow, useShoreStore, watchShore } from '../../systems/fishing/shore-watch.ts';
import { throwBlocker } from '../../systems/fishing/throw-check.ts';
import {
  earlyPress,
  spotActs,
  spotLabel,
  spotOffer,
  spotWaits,
  type SpotOffer,
} from '../../systems/fishing/trip-here.ts';
import { castReadyAt, lastCastOf, usableTools } from '../../systems/fishing-flow.ts';
import { waitForBlockTime } from '../../systems/fishing/cast-interval.ts';
import { onAction, useAction } from '../../systems/input/input.ts';
import type { FishingStance } from '../../systems/locations/location-data.ts';
import { vehicleOf } from '../../systems/travel.ts';
import { offerLine, readyLine, waitLine } from './fishing-text.ts';

/** The stance at the shore of `lakeId` the player stands at now, if any (`shore-spot.ts`). */
function shoreStanceAt(lakeId: LakeId): FishingStance | undefined {
  const spot = shoreSpotNow();
  return spot?.lakeId === lakeId ? spot.stance : undefined;
}

/** A press of the leave key this soon after fishing began is the press that began it. */
const ENTRY_GRACE_MS = 350;
/** A panel that closed this recently took the Escape press: fishing goes on. */
const PANEL_GRACE_MS = 120;

/** When the last panel sheet closed, in milliseconds: Escape closes a sheet before fishing. */
let panelClosedAt = -Infinity;
usePlayerStore.subscribe((state, previous) => {
  if (previous.panel !== undefined && state.panel === undefined) panelClosedAt = performance.now();
});

/**
 * The chain side of fishing in the world, mounted once on the game board. It decides what the
 * shore of each lake offers (fish, start the trip right there, or why neither), starts fishing
 * or the trip on the fish key (T), and leaves fishing on T or Escape when nothing is under way.
 * The angler fishes from where it stands on the shore (`systems/fishing/shore-spot.ts`). While
 * the player fishes,
 * `FishingSession` checks and sends the casts. The rig in the world draws what the fishing store
 * holds; nothing here decides an outcome.
 */
export function FishingDirector() {
  const { client, instance } = useGame();
  const { account, profile } = usePlay();
  const refresh = usePlayerRefresh();
  const now = useChainNow();
  const ended = seasonPhase(instance, now) === 'ended';
  const fishingLake = useFishingStore((state) => state.lakeId);
  const area = useWorldStore((state) => state.area);
  const hereTrip = useWorldStore((state) => state.hereTrip);
  const hereRequest = useWorldStore((state) => state.hereRequest);
  // A trip sent and not yet on chain blocks fishing and a second trip (`spotOffer`): the map's,
  // the departure trigger's, a counter's, or this shore's.
  const tripRunning = useActivityStore((state) => isTripRunning(state.activities));
  const tripPending = tripRunning || hereRequest !== undefined;
  const travelTx = useTransactionMachine();
  const arrivalTime = Number(profile.arrivalTime);

  // What each lake's spot offers, and its prompt. While the chain's minimum travel time of a
  // trip started at the shore runs, the prompt counts down from the chain's own `arrivalTime`
  // every second and shows dimmed; at the arrival it says "Fish" again (bug 132: no banner).
  const offers = useMemo(() => {
    const facts = { traveler: profile, arrivalTime, now, ended, tripPending };
    return new Map<LakeId, SpotOffer>(LAKE_IDS.map((lakeId) => [lakeId, spotOffer(lakeId, facts)]));
  }, [profile, arrivalTime, now, ended, tripPending]);
  const vehicleClass = vehicleOf(profile);
  const vehicleName = vehicleByClass(vehicleClass).name;
  // Where the fish key cannot fish for the player's gear, the prompt says why (bug 138): no
  // magnet allowed at the lake, or a full hold (the cast still goes; the catch stays down).
  const cargo = useCargo(vehicleClass);
  const cargoLevel = profile.cargoLevel[vehicleClass - 1] ?? 0;
  const capacity = isLevel(cargoLevel) ? cargoCapacityGrams(vehicleClass, cargoLevel) : 0;
  const grams = cargo.value === undefined ? undefined : Number(cargo.value.grams);
  const cargoFull = isCargoFull(grams, capacity);
  const gears = useMemo(
    () =>
      new Map<LakeId, FishGear>(
        LAKE_IDS.map((lakeId) => [
          lakeId,
          { noTool: usableTools(profile, lakeId).length === 0, cargoFull },
        ]),
      ),
    [profile, cargoFull],
  );
  useEffect(() => {
    for (const [lakeId, offer] of offers) {
      const starting = hereRequest === lakeId;
      const gear = gears.get(lakeId) ?? { noTool: false, cargoFull: false };
      const label = spotLabel(offer, { vehicle: vehicleName, now, starting });
      useShoreStore
        .getState()
        .setLabel(
          lakeId,
          gearLabel(offer, label, gear),
          spotWaits(offer, starting) || gearBlocks(offer, gear),
        );
    }
  }, [offers, gears, vehicleName, now, hereRequest]);
  useEffect(
    () => () => {
      for (const lakeId of LAKE_IDS) useShoreStore.getState().setLabel(lakeId, undefined);
    },
    [],
  );

  // Where the player stands at a lake's shore, for the fish prompt.
  useEffect(() => watchShore(), []);

  // A player who arrives at the shore it set off from stays where it stands.
  useEffect(() => keepPlayerOnShoreArrival(), []);

  /**
   * The lake whose shore asked to fish before the chain allowed it (a press during the wait, or
   * the trip started right there). Fishing never starts by itself: when the wait is over, the
   * line says the fish key works now, and the player presses it again.
   */
  const askedEarly = useRef<LakeId | undefined>(undefined);
  const latest = useRef({ offers, profile, gears });
  latest.current = { offers, profile, gears };

  const startTrip = useCallback(
    async (lakeId: LakeId): Promise<void> => {
      if (isBusy(travelTx.machine.getState())) return;
      const vehicleClass = vehicleOf(latest.current.profile);
      useWorldStore.getState().setHereRequest(lakeId);
      askedEarly.current = lakeId;
      const outcome = await runTransaction(travelTx.machine, {
        action: 'travel',
        submit: () => client.write(account, 'travel', [lakeId, vehicleClass]),
        confirm: (hash) => client.confirm(hash),
        describeFailure,
      });
      // Sent, but no answer in time: it may still land. The prompt keeps "Starting your trip"
      // and the player stays where it is until the chain decides (`unsure-trip.ts`).
      const sent = travelTx.machine.getState();
      if (!outcome.ok && tripMayLand(sent) && sent.hash !== undefined) {
        const hash = sent.hash;
        const landed = await holdUnsureTrip(lakeId, () =>
          client.publicClient.getTransactionReceipt({ hash }).catch(() => undefined),
        );
        if (landed) {
          await refresh();
          return;
        }
      }
      if (!outcome.ok) {
        if (useWorldStore.getState().hereRequest === lakeId) {
          useWorldStore.getState().setHereRequest(undefined);
        }
        askedEarly.current = undefined;
        const failure = travelTx.machine.getState().failure;
        useFishingStore
          .getState()
          .say(failure?.message ?? 'The trip did not start.', performance.now());
      }
      await refresh();
    },
    [client, account, refresh, travelTx.machine],
  );

  // A fishing spot was used: fish, start the trip here, or say why not.
  useEffect(
    () =>
      useFishingStore.subscribe((state, previous) => {
        if (state.entryRequest === undefined || state.entryRequest === previous.entryRequest) {
          return;
        }
        const store = useFishingStore.getState();
        const asked = store.entryStance;
        const lakeId = store.takeEntryRequest();
        const offer = lakeId === undefined ? undefined : latest.current.offers.get(lakeId);
        if (lakeId === undefined || offer === undefined) return;
        // The angler fishes from the shore it stands at; the dock's button asks without one.
        const stance = asked ?? shoreStanceAt(lakeId);
        const at = performance.now();
        // No magnet the player owns works at this lake: fishing or a trip there would be idle.
        if (latest.current.gears.get(lakeId)?.noTool === true && spotActs(offer)) {
          useShoreStore.getState().nudge(at);
          store.say(noToolLine(lakeById(lakeId).name), at);
          return;
        }
        if (offer.kind === 'fish') {
          store.enter(lakeId, at, stance);
          return;
        }
        // Too early (the trip runs, or its transaction is on its way): the counting prompt
        // gives a small nudge, never a banner. The press is not kept: fishing never starts by
        // itself. At the arrival the prompt lights up and the line says the key works now.
        if (spotWaits(offer, useWorldStore.getState().hereRequest === lakeId)) {
          useShoreStore.getState().nudge(at);
          askedEarly.current = lakeId;
          return;
        }
        const line = offerLine(offer, lakeById(lakeId).name);
        if (line !== '') store.say(line, at);
        if (offer.kind === 'trip') void startTrip(lakeId);
      }),
    [startTrip],
  );

  // The wait is over at a shore that asked early: the prompt says "Fish" again (lit up, see
  // `FishPrompt`), and one line says the key works now. Fishing does not start by itself: the
  // player presses the fish key again.
  useEffect(() => {
    const lakeId = askedEarly.current;
    if (lakeId === undefined || hereTrip !== undefined) return;
    const next = earlyPress(offers.get(lakeId), hereRequest === lakeId);
    if (next === 'keep') return;
    // Ready, or the wait led elsewhere (a trip to another place): the press is used up.
    askedEarly.current = undefined;
    if (next === 'ready' && area === lakeId && useFishingStore.getState().lakeId === undefined) {
      useFishingStore.getState().say(readyLine(), performance.now());
    }
  }, [area, hereTrip, hereRequest, offers]);

  // Fishing ends when the chain no longer has the player arrived at that lake.
  useEffect(() => {
    if (fishingLake === undefined) return;
    // A trip sent meanwhile ends fishing too, once the line is in (`sending`).
    const kind = offers.get(fishingLake)?.kind;
    if (kind === 'sending' && fishingBusy(useFishingStore.getState(), performance.now())) return;
    if (kind !== 'fish' || area !== fishingLake) {
      useFishingStore.getState().leave();
    }
  }, [fishingLake, offers, area]);

  // The fish key (T) at a lake's shore takes out the magnet there, or starts the trip right at
  // the shore. While fishing it puts the magnet away, as Escape does, unless a cast, a scan, or
  // a map use is under way.
  useEffect(() => {
    const leave = (key: 'ready' | 'close'): void => {
      const state = useFishingStore.getState();
      const at = performance.now();
      if (state.lakeId === undefined || at - state.enteredAt < ENTRY_GRACE_MS) return;
      // Escape closes an open sheet first; the keys belong to the sheet while one is open.
      if (usePlayerStore.getState().panel !== undefined) return;
      if (key === 'close' && at - panelClosedAt < PANEL_GRACE_MS) return;
      if (fishingBusy(state, at)) {
        state.say(waitLine(), at);
        return;
      }
      state.leave();
    };
    const stopReady = onAction('ready', () => {
      const state = useFishingStore.getState();
      if (state.lakeId !== undefined) {
        leave('ready');
        return;
      }
      if (usePlayerStore.getState().panel !== undefined) return;
      const spot = shoreSpotNow();
      if (spot !== undefined) {
        state.requestEntry(spot.lakeId, spot.stance);
        return;
      }
      // At the shore but not where a cast can go from: the prompt nudges and the line says why.
      const hold = useShoreStore.getState().focus?.hold;
      if (hold !== undefined) {
        const at = performance.now();
        useShoreStore.getState().nudge(at);
        state.say(holdLine(hold), at);
      }
    });
    const stopClose = onAction('close', () => {
      leave('close');
    });
    return () => {
      stopReady();
      stopClose();
    };
  }, []);

  return fishingLake === undefined ? null : <FishingSession lakeId={fishingLake} />;
}

/**
 * Notes the block time of a cast seen mined, so the next cast's interval counts from it at once:
 * first the chain time now (never earlier than the block), then the block's own timestamp.
 */
function noteMinedCast(client: GameClient, blockNumber: bigint, estimate: number): void {
  const store = useFishingStore.getState();
  store.noteMinedCast(estimate);
  void client.publicClient
    .getBlock({ blockNumber })
    .then((block) => {
      // Only the estimate this cast wrote is refined: a newer cast keeps its own.
      if (useFishingStore.getState().minedCastAt === estimate) {
        useFishingStore.getState().noteMinedCast(Number(block.timestamp));
      }
    })
    .catch(() => undefined);
}

/**
 * One fishing session at a lake: the magnet in use, the throw check of the cell under the
 * marker, the marks the water shows near the aim, and the cast. A cast is one transaction of the
 * session key through the transaction machine (`castAndReveal`); its result is decrypted for the
 * wallet only and kept in memory.
 */
function FishingSession({ lakeId }: { readonly lakeId: LakeId }) {
  const { client, instance } = useGame();
  const { wallet, account, profile } = usePlay();
  const decryption = useGameDecryption(instance.game);
  const refresh = usePlayerRefresh();
  const now = useChainNow();
  const readChainNow = useChainNowReader();
  const knowledge = useCellKnowledge(lakeId, now);
  const chosen = useFishingStore((state) => state.tool);
  const aimedCell = useFishingStore((state) => state.aimedCell);
  // The shore cell the angler casts from (ADR 0016), named by the rig.
  const anchorCell = useFishingStore((state) => state.overlay.anchorCell);
  const toolBusy = useFishingStore((state) => state.toolBusy);
  const cast = useFishingStore((state) => state.cast);
  const minedCastAt = useFishingStore((state) => state.minedCastAt);
  const castTx = useTransactionMachine();
  // The interval counts from the newest cast seen mined, before the profile catches up with it.
  const angler = useMemo(
    () => ({ ...profile, lastCastAt: lastCastOf(profile.lastCastAt, minedCastAt) }),
    [profile, minedCastAt],
  );

  const tools = useMemo(() => usableTools(profile, lakeId), [profile, lakeId]);
  const tool = activeTool(tools, chosen);
  const sending = isBusy(castTx.state);
  const level = tool === undefined ? 0 : (profile.magnetLevel[tool - 1] ?? 0);

  // The magnet the angler holds.
  useEffect(() => {
    useFishingStore
      .getState()
      .setGear(tool === undefined || level < 1 ? undefined : { tool, level: Math.min(3, level) });
  }, [tool, level]);

  // Q (or the left bumper) changes the magnet while nothing is under way.
  useAction(
    'magnet',
    useCallback(() => {
      const state = useFishingStore.getState();
      if (state.lakeId === undefined || fishingBusy(state, performance.now())) return;
      state.chooseTool(nextTool(tools, tool));
    }, [tools, tool]),
  );

  // The throw check of the cell under the marker.
  useEffect(() => {
    useFishingStore.getState().setBlocker(
      throwBlocker({
        angler,
        cell: aimedCell,
        anchor: anchorCell,
        tool,
        now,
        busy: sending || toolBusy || fishingBusy(useFishingStore.getState(), performance.now()),
      }),
    );
  }, [angler, aimedCell, anchorCell, tool, now, sending, toolBusy, cast]);

  // What the water shows near the aim.
  useEffect(() => {
    const store = useFishingStore.getState();
    store.setOverlay({
      ...store.overlay,
      knowledge: knowledge.cells,
      ripples: knowledge.ripples.map((sighting) => sighting.cell),
      cableLevel: profile.cableLevel,
      behind: knowledge.behind,
      treasureConsistent: knowledge.treasureConsistent,
    });
  }, [
    knowledge.cells,
    knowledge.ripples,
    knowledge.behind,
    knowledge.treasureConsistent,
    profile.cableLevel,
  ]);

  // A throw the player let go: checked again with the newest facts, then sent.
  const sendCast = async (): Promise<void> => {
    const store = useFishingStore.getState();
    const request = store.takeThrowRequest();
    if (request === undefined || store.lakeId !== lakeId) return;
    const anchor = store.overlay.anchorCell;
    const blocker = throwBlocker({
      angler,
      cell: request.cell,
      anchor,
      tool,
      // The chain time as the throw goes, not as of the last tick: a throw let go the moment the
      // line settles is sent, as the HUD's wait line says (`useChainNowReader`).
      now: readChainNow(),
      busy: isBusy(castTx.machine.getState()) || store.toolBusy || fishingBusy(store, request.at),
    });
    if (blocker !== undefined) {
      store.refuse(blocker, request.at);
      return;
    }
    if (request.cell === undefined || tool === undefined || anchor === undefined) return;
    const target = request.cell;
    const toolClass = tool;
    const started: FishingCast = {
      lakeId,
      cell: target,
      landing: request.landing,
      startedAt: request.at,
      distance: request.aim.distance,
      tool: toolClass,
      phase: 'preparing',
      reached: { preparing: request.at },
      view: undefined,
      failure: undefined,
    };
    store.setCast(started);
    // The figure in the world works this tool until the result is known.
    usePlayerStore.getState().startCast(toolClass);
    const follow = castTx.machine.subscribe(() => {
      const state = castTx.machine.getState();
      const current = useFishingStore.getState().cast;
      if (current?.startedAt !== started.startedAt || state.phase === 'idle') return;
      if (state.phase === current.phase && state.failure === current.failure) return;
      useFishingStore.getState().setCast({
        ...current,
        phase: state.phase,
        reached: {
          ...current.reached,
          [state.phase]: current.reached[state.phase] ?? performance.now(),
        },
        failure: state.failure,
      });
    });
    try {
      const readyAt = castReadyAt(angler.lastCastAt, toolClass);
      const outcome = await castAndReveal(castTx.machine, {
        send: async () => {
          // The gas estimate runs on the latest block: wait until one is past the interval,
          // while the magnet flies and sinks (`cast-interval.ts`).
          await waitForBlockTime(
            {
              blockTime: async () => {
                const reading = await client.clock();
                return reading.next ?? reading.latest;
              },
              sleep: (ms) =>
                new Promise((resolve) => {
                  window.setTimeout(resolve, ms);
                }),
              now: () => performance.now(),
            },
            readyAt,
          );
          return client.write(account, 'cast', [target, toolClass, anchor]);
        },
        receipt: async (hash) => {
          const mined = await client.receipt(hash);
          noteMinedCast(client, mined.blockNumber, readChainNow());
          return mined;
        },
        record: (recordId) => client.read('getRecord', [wallet, recordId]),
        decryptOwn: (handles) => decryption.decryptOwn(handles),
        bombKit: profile.bombKit,
        describeFailure,
      });
      if (outcome.ok && outcome.value !== undefined) {
        const { view, recordId, hooked } = outcome.value;
        usePlayerStore
          .getState()
          .rememberCatch({ recordId, view, hooked, lakeId, cell: target, toolClass });
        const current = useFishingStore.getState().cast;
        if (current?.startedAt === started.startedAt) {
          useFishingStore.getState().setCast({ ...current, view, hooked });
        }
      }
    } finally {
      follow();
    }
    await refresh();
  };

  const sendRef = useRef(sendCast);
  sendRef.current = sendCast;
  useEffect(
    () =>
      useFishingStore.subscribe((state, previous) => {
        if (state.throwRequest !== undefined && state.throwRequest !== previous.throwRequest) {
          void sendRef.current();
        }
      }),
    [],
  );

  return null;
}
