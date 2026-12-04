import { useGameDecryption } from '@deeppull/fhe-client';
import {
  GRID_SIZE,
  ZONES,
  cellZone,
  lakeById,
  vehicleByClass,
  type LakeId,
  type ToolClass,
} from '@deeppull/game-data';
import { Button, Notice, Panel, Spinner } from '@deeppull/ui';
import { useQueryClient } from '@tanstack/react-query';
import { Suspense, lazy, useMemo, useState } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { castAndReveal } from '../../chain/cast.ts';
import { describeFailure } from '../../chain/errors.ts';
import { isBusy, type TransactionPhase } from '../../chain/transaction-machine.ts';
import { useChainNow } from '../../chain/use-chain-now.ts';
import { COOLDOWNS_QUERY_KEY, useCooldowns } from '../../chain/use-cooldowns.ts';
import { usePlayerRefresh } from '../../chain/use-player.ts';
import { useTransactionMachine } from '../../chain/use-transaction.ts';
import { formatCell, formatDuration, formatWeight } from '../../lib/format.ts';
import { secondsUntil } from '../../lib/time.ts';
import { usePlayerStore } from '../../state/player-store.ts';
import {
  castBlocker,
  lineStage,
  strainLevel,
  toolCapacityGrams,
  usableTools,
  type CastBlocker,
} from '../../systems/fishing-flow.ts';
import { useCellKnowledge } from '../../knowledge/use-cell-knowledge.ts';
import { knowledgeText } from './cell-label.ts';
import { CellGrid } from './CellGrid.tsx';
import { ToolsPanel } from './ToolsPanel.tsx';
import { ResultCard } from './ResultCard.tsx';

/** The lake view loads with PlayCanvas in its own chunk, out of the landing bundle (ADR 0003). */
const LakeScene = lazy(() =>
  import('../../scenes/lake/LakeScene.tsx').then((module) => ({ default: module.LakeScene })),
);

/** What the player reads while a cast is on its way (PRD 13.3). */
const PHASE_LABEL: Partial<Record<TransactionPhase, string>> = {
  preparing: 'Winding up',
  pending: 'The magnet sinks',
  confirmed: 'The cable tightens',
  decrypting: 'Reeling in',
};

/** Why the cast button is not available, in the words of the fishing panel. */
function blockerText(blocker: CastBlocker, now: number): string {
  switch (blocker.kind) {
    case 'cable':
      return `Your cable does not reach the ${blocker.zone.name} zone. That takes cable level ${blocker.zone.cableLevel}.`;
    case 'cooldown':
      return `This spot stays murky for another ${formatDuration(secondsUntil(blocker.readyAt, now))}.`;
    case 'interval':
      return `The line is still coming in: ${formatDuration(secondsUntil(blocker.readyAt, now))}.`;
  }
}

/** Column and row of a cell, as the lake scene places it. */
function gridPosition(cell: number): { readonly column: number; readonly row: number } {
  return { column: cell % GRID_SIZE, row: Math.floor(cell / GRID_SIZE) };
}

/** What the marks on the grid mean. */
function GridLegend() {
  return (
    <ul className="dp-legend" aria-label="Grid key">
      <li className="dp-legend__item">
        <span className="dp-legend__swatch" aria-hidden="true">
          <span className="dp-cell__stuck dp-cell__stuck--heavy" />
        </span>
        Stuck (green: liftable now)
      </li>
      <li className="dp-legend__item">
        <span className="dp-legend__swatch" aria-hidden="true">
          <span className="dp-cell__signal dp-cell__signal--metal" />
        </span>
        Metal signal
      </li>
      <li className="dp-legend__item">
        <span className="dp-legend__swatch" aria-hidden="true">
          <span className="dp-cell__signal dp-cell__signal--valuable" />
        </span>
        Valuable signal
      </li>
      <li className="dp-legend__item">
        <span className="dp-legend__swatch" aria-hidden="true">
          <span className="dp-cell__treasure" />
        </span>
        Treasure map
      </li>
      <li className="dp-legend__item">Faded: may be out of date</li>
    </ul>
  );
}

/**
 * The fishing panel of a lake: the scene, the cell grid, the tool, the cast, and the results
 * the player decrypted. A cast is one transaction of the session key; its result is decrypted
 * for the wallet and shown to this player only.
 */
export function FishingScreen({ lakeId }: { readonly lakeId: LakeId }) {
  const { client, instance } = useGame();
  const { wallet, account, profile } = usePlay();
  const decryption = useGameDecryption(instance.game);
  const queryClient = useQueryClient();
  const refresh = usePlayerRefresh();
  const now = useChainNow();
  const cooldowns = useCooldowns(lakeId, wallet);
  const { state, machine } = useTransactionMachine();
  const catches = usePlayerStore((store) => store.catches);
  const rememberCatch = usePlayerStore((store) => store.rememberCatch);
  const startCast = usePlayerStore((store) => store.startCast);
  const [cell, setCell] = useState<number>();
  const [chosenTool, setChosenTool] = useState<ToolClass>();

  const lake = lakeById(lakeId);
  const tools = usableTools(profile, lakeId);
  // The strongest usable magnet is the default: it is the one the vehicle was brought for.
  const tool = chosenTool !== undefined && tools.includes(chosenTool) ? chosenTool : tools.at(-1);
  const busy = isBusy(state);
  const blocker =
    cell === undefined || tool === undefined
      ? undefined
      : castBlocker(profile, cell, tool, cooldowns.get(cell), now);
  const here = catches.filter((decrypted) => decrypted.lakeId === lakeId);
  const latest = here[0];
  const phaseLabel = PHASE_LABEL[state.phase];
  const knowledge = useCellKnowledge(lakeId, now);
  const [preview, setPreview] = useState<readonly number[]>();
  const highlighted = useMemo(() => new Set(preview ?? []), [preview]);
  const targetKnowledge = cell === undefined ? [] : knowledgeText(knowledge.cells.get(cell), now);

  const cast = async (): Promise<void> => {
    if (cell === undefined || tool === undefined) return;
    const target = cell;
    const toolClass = tool;
    // The figure in the world works this tool until the result is known.
    startCast(toolClass);
    const outcome = await castAndReveal(machine, {
      send: () => client.write(account, 'cast', [target, toolClass]),
      receipt: (hash) => client.receipt(hash),
      record: (recordId) => client.read('getRecord', [wallet, recordId]),
      decryptOwn: (handles) => decryption.decryptOwn(handles),
      bombKit: profile.bombKit,
      describeFailure,
    });
    if (outcome.ok && outcome.value !== undefined) {
      rememberCatch({ ...outcome.value, lakeId, cell: target, toolClass });
    }
    await Promise.all([
      refresh(),
      queryClient.invalidateQueries({ queryKey: [COOLDOWNS_QUERY_KEY] }),
    ]);
  };

  return (
    <Panel title={lake.name}>
      {/* The box of the scene holds its place while the view loads. */}
      <Suspense fallback={<div className="dp-scene" />}>
        <LakeScene
          lakeId={lakeId}
          stage={lineStage(state, latest?.view)}
          strain={state.phase === 'done' ? strainLevel(latest?.view) : 0}
          target={cell === undefined ? undefined : gridPosition(cell)}
          ripples={knowledge.ripples.map((cast) => gridPosition(cast.cell))}
        />
      </Suspense>

      <div className="dp-fishing">
        <div>
          <CellGrid
            selected={cell}
            onSelect={setCell}
            cableLevel={profile.cableLevel}
            cooldowns={cooldowns}
            knowledge={knowledge.cells}
            highlighted={highlighted}
            now={now}
            disabled={busy}
          />
          <GridLegend />
        </div>

        <div className="dp-stack dp-fishing__side">
          {tools.length === 0 ? (
            <Notice tone="warning">None of your magnets can be used at this lake.</Notice>
          ) : (
            <div className="dp-row" role="group" aria-label="Magnet">
              {tools.map((candidate) => (
                <Button
                  key={candidate}
                  tone={candidate === tool ? 'primary' : 'quiet'}
                  aria-pressed={candidate === tool}
                  disabled={busy}
                  onClick={() => {
                    setChosenTool(candidate);
                  }}
                >
                  {vehicleByClass(candidate).toolName}
                </Button>
              ))}
            </div>
          )}
          {tool === undefined ? null : (
            <span>Lifts up to {formatWeight(toolCapacityGrams(profile, tool) ?? 0)}</span>
          )}
          <span>
            {cell === undefined
              ? 'Pick a cell on the grid.'
              : `Target: ${formatCell(cell)}, ${ZONES[cellZone(cell)].name}`}
          </span>
          {targetKnowledge.length === 0 ? null : (
            <span className="dp-fishing__known">You know: {targetKnowledge.join('; ')}.</span>
          )}
          {knowledge.behind ? (
            <Notice tone="info">
              Some casts could not be read yet, so every note on the grid is shown as possibly out
              of date.
            </Notice>
          ) : null}
          {knowledge.treasureConsistent ? null : (
            <Notice tone="info">
              Your treasure map notes could not be confirmed, so they are hidden for now.
            </Notice>
          )}

          <Button
            busy={busy}
            disabled={cell === undefined || tool === undefined || blocker !== undefined}
            onClick={() => void cast()}
          >
            Cast
          </Button>
          {blocker === undefined || busy ? null : (
            <Notice tone="info">{blockerText(blocker, now)}</Notice>
          )}
          {phaseLabel === undefined ? null : <Spinner label={phaseLabel} />}
          {state.failure === undefined ? null : (
            <Notice tone="error">
              {state.failure.message} {state.failure.hint}
            </Notice>
          )}
          {lake.shared ? (
            <Notice tone="info">
              Everybody fishes this lakebed. A cell another angler just cast is murky for you too.
            </Notice>
          ) : null}
          <ToolsPanel lakeId={lakeId} cell={cell} now={now} onPreview={setPreview} />
        </div>
      </div>

      {here.length === 0 ? null : (
        <section aria-label="Your last casts" className="dp-cards">
          {here.map((decrypted) => (
            <ResultCard key={decrypted.recordId.toString()} decrypted={decrypted} />
          ))}
        </section>
      )}
    </Panel>
  );
}
