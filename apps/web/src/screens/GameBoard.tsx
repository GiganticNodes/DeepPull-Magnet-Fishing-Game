import { seasonPhase } from '@deeppull/fhe-client';
import { Button } from '@deeppull/ui';
import { useEffect } from 'react';

import { useGame } from '../app/GameContext.tsx';
import { usePlay } from '../app/PlayContext.tsx';
import { useChainNow } from '../chain/use-chain-now.ts';
import { secondsUntil } from '../lib/time.ts';
import { WorldLayer } from '../scenes/WorldLayer.tsx';
import { usePlayerStore, type GamePanel } from '../state/player-store.ts';
import { useWorldStore, useWorldSync } from '../state/world-store.ts';
import { useInputCapture } from '../systems/input/input.ts';
import { useGameShortcuts } from '../systems/input/shortcuts.ts';
import { locationOf } from '../systems/travel.ts';
import { focusOf } from '../systems/world-sync.ts';
import { NoticeBoard } from './board/NoticeBoard.tsx';
import { TouchControls } from './controls/TouchControls.tsx';
import { CreditsScreen } from './credits/CreditsScreen.tsx';
import { DialogueLayer } from './dialogue/DialogueLayer.tsx';
import { FishingScreen } from './fishing/FishingScreen.tsx';
import { Hud } from './hud/Hud.tsx';
import { InventoryScreen } from './inventory/InventoryScreen.tsx';
import { JournalScreen } from './journal/JournalScreen.tsx';
import { MapScreen } from './map/MapScreen.tsx';
import { TravelProgress } from './map/TravelProgress.tsx';
import { MerchantScreen } from './merchant/MerchantScreen.tsx';
import { ExhibitStatus } from './museum/ExhibitStatus.tsx';
import { MuseumScreen } from './museum/MuseumScreen.tsx';
import { SeasonScreen, SeasonStartNotice } from './season/SeasonScreen.tsx';
import { SettingsScreen } from './settings/SettingsScreen.tsx';
import { PurchaseStatus } from './shop/PurchaseStatus.tsx';
import { MarketStall } from './stall/MarketStall.tsx';
import { WorkshopScreen } from './workshop/WorkshopScreen.tsx';

const PANEL_LABEL: Readonly<Record<GamePanel, string>> = {
  fishing: 'Fishing',
  merchant: 'Merchant',
  workshop: 'Workshop',
  stall: 'Market stall',
  board: 'Notice board',
  museum: 'Museum',
  inventory: 'Inventory',
  journal: 'Journal',
  map: 'Map',
  settings: 'Settings',
  season: 'Season results',
};

/** What a player can do in Town, and at a lake: the first panel opens on arrival. */
const TOWN_PANELS: readonly GamePanel[] = [
  'merchant',
  'workshop',
  'stall',
  'board',
  'museum',
  'inventory',
  'journal',
  'map',
  'settings',
];
const LAKE_PANELS: readonly GamePanel[] = ['fishing', 'inventory', 'journal', 'map', 'settings'];
/**
 * After the season end, wherever the player stands: the results first, then what still works.
 * The museum still registers finds (the contract allows it after the end), and the inventory
 * and the journal stay readable.
 */
const ENDED_PANELS: readonly GamePanel[] = ['season', 'museum', 'inventory', 'journal', 'settings'];

/**
 * Keeps the 3D world on the place and the trip the chain says, listens to the keyboard and the
 * gamepads, and shows the touch controls on a touch screen.
 */
function WorldSync() {
  useWorldSync();
  useInputCapture();
  useGameShortcuts();
  return <TouchControls />;
}

/**
 * The game of a registered player with a session key and a permit: the 3D world behind
 * everything, the HUD, the trip that is under way, or the panels of the place the player is at.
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
  const panels = ended ? ENDED_PANELS : location === 0 ? TOWN_PANELS : LAKE_PANELS;
  const open = panel !== undefined && panels.includes(panel) ? panel : panels[0];
  const onTheRoad = traveling && !ended;
  // The fishing panel still draws the lake in a canvas of its own: the world waits meanwhile,
  // so that two canvases never render at once.
  const fishingOpen = !onTheRoad && open === 'fishing' && location !== 0;
  const setFocus = useWorldStore((store) => store.setFocus);

  useEffect(() => {
    setFocus(focusOf(open, onTheRoad));
  }, [open, onTheRoad, setFocus]);

  return (
    <div className="dp-board">
      <WorldLayer paused={fishingOpen} />
      <WorldSync />
      <DialogueLayer />
      <CreditsScreen />
      <Hud traveling={traveling} />
      <PurchaseStatus />
      <ExhibitStatus />
      {phase === 'upcoming' ? <SeasonStartNotice now={now} /> : null}
      {onTheRoad ? (
        <>
          <TravelProgress remaining={remaining} />
          {/* Containers can be opened on the road too. */}
          <InventoryScreen />
        </>
      ) : (
        <>
          <nav className="dp-row" aria-label="Places">
            {panels.map((candidate) => (
              <Button
                key={candidate}
                tone={candidate === open ? 'primary' : 'quiet'}
                aria-current={candidate === open ? 'page' : undefined}
                onClick={() => {
                  openPanel(candidate);
                }}
              >
                {PANEL_LABEL[candidate]}
              </Button>
            ))}
          </nav>
          {fishingOpen ? <FishingScreen lakeId={location} /> : null}
          {open === 'merchant' ? <MerchantScreen /> : null}
          {open === 'workshop' ? <WorkshopScreen /> : null}
          {open === 'inventory' ? <InventoryScreen /> : null}
          {open === 'map' ? <MapScreen /> : null}
          {open === 'board' ? <NoticeBoard /> : null}
          {open === 'stall' ? <MarketStall /> : null}
          {open === 'museum' ? <MuseumScreen /> : null}
          {open === 'journal' ? <JournalScreen /> : null}
          {open === 'settings' ? <SettingsScreen /> : null}
          {open === 'season' ? <SeasonScreen /> : null}
        </>
      )}
    </div>
  );
}
