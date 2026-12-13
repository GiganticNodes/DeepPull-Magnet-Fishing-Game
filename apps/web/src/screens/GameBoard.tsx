import { seasonPhase } from '@deeppull/fhe-client';
import { useEffect } from 'react';

import { useGame } from '../app/GameContext.tsx';
import { usePlay } from '../app/PlayContext.tsx';
import { useChainNow } from '../chain/use-chain-now.ts';
import { secondsUntil } from '../lib/time.ts';
import { MuseumLayer } from '../scenes/museum/MuseumLayer.tsx';
import { WorldLayer } from '../scenes/WorldLayer.tsx';
import { usePlayerStore, type GamePanel } from '../state/player-store.ts';
import { useWorldStore, useWorldSync } from '../state/world-store.ts';
import { DepartureTrigger } from '../systems/departure/DepartureTrigger.tsx';
import { useTripSettle } from '../systems/trip-settle.ts';
import { fishingBusy, useFishingStore } from '../systems/fishing/fishing-store.ts';
import { useInputCapture } from '../systems/input/input.ts';
import { useStandingArea } from '../systems/interaction/standing-area.ts';
import { locationOf } from '../systems/travel.ts';
import { focusOf } from '../systems/world-sync.ts';
import { NoticeBoard } from './board/NoticeBoard.tsx';
import { TouchControls } from './controls/TouchControls.tsx';
import { CreditsScreen } from './credits/CreditsScreen.tsx';
import { FastTravelOverlay } from './fast-travel/FastTravelOverlay.tsx';
import { DialogueLayer } from './dialogue/DialogueLayer.tsx';
import { Dock } from './dock/Dock.tsx';
import { FishingDirector } from './fishing/FishingDirector.tsx';
import { FishingHud } from './fishing/FishingHud.tsx';
import { waitLine } from './fishing/fishing-text.ts';
import { Hud } from './hud/Hud.tsx';
import { Speedometer } from './hud/Speedometer.tsx';
import { InventoryScreen } from './inventory/InventoryScreen.tsx';
import { JournalScreen } from './journal/JournalScreen.tsx';
import { MapScreen } from './map/MapScreen.tsx';
import { TravelProgress } from './map/TravelProgress.tsx';
import { MerchantScreen } from './merchant/MerchantScreen.tsx';
import { MuseumScreen } from './museum/MuseumScreen.tsx';
import {
  availablePanels,
  closePanel,
  mapTripsClosed,
  placePanels,
  togglePanel,
  useOpenablePanels,
  usePanelShortcuts,
  useShownPanel,
  type SheetPanelProps,
} from './panels.ts';
import { SeasonScreen, SeasonStartNotice } from './season/SeasonScreen.tsx';
import { SettingsScreen } from './settings/SettingsScreen.tsx';
import { MarketStall } from './stall/MarketStall.tsx';
import { WorkshopScreen } from './workshop/WorkshopScreen.tsx';

/**
 * Keeps the 3D world on the place and the trip the chain says, listens to the keyboard and the
 * gamepads, maps the panel keys, and shows the touch controls on a touch screen.
 */
function WorldSync() {
  useWorldSync();
  useTripSettle();
  useInputCapture();
  usePanelShortcuts();
  return <TouchControls />;
}

/**
 * The game of a registered player with a session key and a permit (ADR 0004): the 3D world
 * behind everything, the HUD at the top, the dock at the bottom left, and the sheet of the one
 * panel the player opened, from the dock, its key, or a character. Nothing covers the world
 * until the player opens something.
 */
export function GameBoard() {
  const { instance } = useGame();
  const { profile } = usePlay();
  const now = useChainNow();
  // When the season is over, its results and the panels that still work replace the trip.
  const phase = seasonPhase(instance, now);
  const ended = phase === 'ended';
  const panel = usePlayerStore((store) => store.panel);
  const openPanel = usePlayerStore((store) => store.openPanel);

  const location = locationOf(profile);
  const remaining = secondsUntil(profile.arrivalTime, now);
  // The trip lasts until the chain time passes the arrival and, with a vehicle in the world,
  // until the vehicle reaches the destination too (open world plan ruling 2).
  const onRoadInWorld = useWorldStore((store) => store.area === 'road');
  const traveling = remaining > 0 || onRoadInWorld;
  const onTheRoad = traveling && !ended;
  // Fishing is offered at the lake itself only, wherever the chain puts the player.
  const standing = useStandingArea();
  const where = { location, onTheRoad, ended, standing };
  const panels = availablePanels(where);
  // The dock, the keys, and the minimap toggle what this board shows (bug 162).
  useOpenablePanels(panels);
  const open = panel !== undefined && panels.includes(panel) ? panel : undefined;
  const shown = useShownPanel(open);
  // Fishing happens in the world (`FishingDirector`, `FishingRig`): its dock button and key
  // take out the magnet at the lake, or put it away.
  const fishingLake = useFishingStore((store) => store.lakeId);
  const hereTrip = useWorldStore((store) => store.hereTrip);
  // The museum panel in Town opens inside the museum: its hall replaces the world meanwhile.
  const museumOpen = !onTheRoad && open === 'museum' && location === 0;
  const setFocus = useWorldStore((store) => store.setFocus);

  useEffect(() => {
    const fishing = fishingLake !== undefined && !onTheRoad;
    setFocus(fishing ? 'fishing' : focusOf(open === 'fishing' ? undefined : open, onTheRoad));
  }, [open, onTheRoad, fishingLake, setFocus]);

  // The fishing "panel" is a toggle: it starts fishing at the lake, or ends it.
  useEffect(() => {
    if (open !== 'fishing') return;
    closePanel();
    const fishing = useFishingStore.getState();
    const at = performance.now();
    if (fishing.lakeId !== undefined) {
      if (fishingBusy(fishing, at)) fishing.say(waitLine(), at);
      else fishing.leave();
    } else if (location !== 0) {
      fishing.requestEntry(location);
    }
  }, [open, location]);

  // After the season end the results open by themselves, once, unless a panel is open.
  useEffect(() => {
    if (ended && usePlayerStore.getState().panel === undefined) openPanel('season');
  }, [ended, openPanel]);

  const sheet = (name: GamePanel): SheetPanelProps => ({
    open: open === name,
    onClose: closePanel,
  });

  return (
    <div className="dp-board">
      <WorldLayer paused={museumOpen} />
      {museumOpen ? <MuseumLayer /> : null}
      <WorldSync />
      <DialogueLayer where={where} />
      <CreditsScreen />
      <Hud panelOpen={open !== undefined}>
        {phase === 'upcoming' ? <SeasonStartNotice now={now} /> : null}
        {/* A trip started at the shore counts down on its fish prompt instead. */}
        {onTheRoad && hereTrip === undefined ? <TravelProgress remaining={remaining} /> : null}
      </Hud>
      <Dock place={placePanels(where)} available={panels} open={open} onToggle={togglePanel} />
      <Speedometer />
      <FishingDirector />
      <DepartureTrigger />
      <FishingHud />
      {/* Fast travel from the map (ADR 0011): its director and its dark screen. */}
      <FastTravelOverlay />
      {shown === 'merchant' ? <MerchantScreen {...sheet('merchant')} /> : null}
      {shown === 'workshop' ? <WorkshopScreen {...sheet('workshop')} /> : null}
      {shown === 'stall' ? <MarketStall {...sheet('stall')} /> : null}
      {shown === 'board' ? <NoticeBoard {...sheet('board')} /> : null}
      {shown === 'museum' ? <MuseumScreen {...sheet('museum')} /> : null}
      {shown === 'inventory' ? (
        <InventoryScreen
          {...sheet('inventory')}
          onSell={
            panels.includes('merchant')
              ? () => {
                  openPanel('merchant');
                }
              : undefined
          }
          onUpgrade={
            panels.includes('workshop')
              ? () => {
                  openPanel('workshop');
                }
              : undefined
          }
        />
      ) : null}
      {shown === 'journal' ? <JournalScreen {...sheet('journal')} /> : null}
      {shown === 'map' ? <MapScreen {...sheet('map')} tripsClosed={mapTripsClosed(where)} /> : null}
      {shown === 'settings' ? <SettingsScreen {...sheet('settings')} /> : null}
      {shown === 'season' ? <SeasonScreen {...sheet('season')} /> : null}
    </div>
  );
}
