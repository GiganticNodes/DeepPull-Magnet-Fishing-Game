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
import { useInputCapture } from '../systems/input/input.ts';
import { locationOf } from '../systems/travel.ts';
import { focusOf } from '../systems/world-sync.ts';
import { NoticeBoard } from './board/NoticeBoard.tsx';
import { TouchControls } from './controls/TouchControls.tsx';
import { CreditsScreen } from './credits/CreditsScreen.tsx';
import { DialogueLayer } from './dialogue/DialogueLayer.tsx';
import { Dock } from './dock/Dock.tsx';
import { FishingScreen } from './fishing/FishingScreen.tsx';
import { Hud } from './hud/Hud.tsx';
import { InventoryScreen } from './inventory/InventoryScreen.tsx';
import { JournalScreen } from './journal/JournalScreen.tsx';
import { MapScreen } from './map/MapScreen.tsx';
import { TravelProgress } from './map/TravelProgress.tsx';
import { MerchantScreen } from './merchant/MerchantScreen.tsx';
import { MuseumScreen } from './museum/MuseumScreen.tsx';
import {
  availablePanels,
  closePanel,
  placePanels,
  togglePanel,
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
  const where = { location, onTheRoad, ended };
  const panels = availablePanels(where);
  const open = panel !== undefined && panels.includes(panel) ? panel : undefined;
  const shown = useShownPanel(open);
  // The fishing panel still draws the lake in a canvas of its own: the world waits meanwhile,
  // so that two canvases never render at once.
  const fishingOpen = !onTheRoad && open === 'fishing' && location !== 0;
  // The museum panel in Town opens inside the museum: its hall replaces the world meanwhile.
  const museumOpen = !onTheRoad && open === 'museum' && location === 0;
  const setFocus = useWorldStore((store) => store.setFocus);

  useEffect(() => {
    setFocus(focusOf(open, onTheRoad));
  }, [open, onTheRoad, setFocus]);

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
      <WorldLayer paused={fishingOpen || museumOpen} />
      {museumOpen ? <MuseumLayer /> : null}
      <WorldSync />
      <DialogueLayer />
      <CreditsScreen />
      <Hud panelOpen={open !== undefined}>
        {phase === 'upcoming' ? <SeasonStartNotice now={now} /> : null}
        {onTheRoad ? <TravelProgress remaining={remaining} /> : null}
      </Hud>
      <Dock place={placePanels(where)} available={panels} open={open} onToggle={togglePanel} />
      {fishingOpen ? <FishingScreen lakeId={location} /> : null}
      {shown === 'merchant' ? <MerchantScreen {...sheet('merchant')} /> : null}
      {shown === 'workshop' ? <WorkshopScreen {...sheet('workshop')} /> : null}
      {shown === 'stall' ? <MarketStall {...sheet('stall')} /> : null}
      {shown === 'board' ? <NoticeBoard {...sheet('board')} /> : null}
      {shown === 'museum' ? <MuseumScreen {...sheet('museum')} /> : null}
      {shown === 'inventory' ? <InventoryScreen {...sheet('inventory')} /> : null}
      {shown === 'journal' ? <JournalScreen {...sheet('journal')} /> : null}
      {shown === 'map' ? <MapScreen {...sheet('map')} /> : null}
      {shown === 'settings' ? <SettingsScreen {...sheet('settings')} /> : null}
      {shown === 'season' ? <SeasonScreen {...sheet('season')} /> : null}
    </div>
  );
}
