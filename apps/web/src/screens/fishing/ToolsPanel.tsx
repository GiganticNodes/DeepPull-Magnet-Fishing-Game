import { useGameDecryption } from '@deeppull/fhe-client';
import { lakeById, type LakeId } from '@deeppull/game-data';
import { Button, Notice } from '@deeppull/ui';
import { useState } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { describeFailure } from '../../chain/errors.ts';
import { scanAndReveal } from '../../chain/scan.ts';
import { isBusy, runTransaction } from '../../chain/transaction-machine.ts';
import { usePlayerRefresh, useScanCharges } from '../../chain/use-player.ts';
import { useRecordBook } from '../../chain/use-record-book.ts';
import { useTransactionMachine } from '../../chain/use-transaction.ts';
import { formatCell, formatDuration } from '../../lib/format.ts';
import { secondsUntil } from '../../lib/time.ts';
import { mapUse, scanPreview, scanState } from '../../systems/lake-tools.ts';

export interface ToolsPanelProps {
  readonly lakeId: LakeId;
  /** The target cell on the grid. */
  readonly cell: number | undefined;
  /** The current chain time. */
  readonly now: number;
  /** Shows the window a scan would read on the grid, or hides it. */
  readonly onPreview: (cells: readonly number[] | undefined) => void;
}

/** Counts the metal and valuable signals of a scan. */
function signalSummary(signals: readonly number[]): string {
  const valuable = signals.filter((signal) => signal === 2).length;
  const metal = signals.filter((signal) => signal === 1).length;
  if (valuable === 0 && metal === 0) return 'Nothing answered the detector.';
  return `${valuable} valuable and ${metal} metal ${valuable + metal === 1 ? 'signal' : 'signals'}.`;
}

/**
 * The metal detector and the treasure maps at a lake (PRD 8.9 and 8.10). Both send one
 * transaction of the session key; signals are decrypted for the wallet only.
 */
export function ToolsPanel({ lakeId, cell, now, onPreview }: ToolsPanelProps) {
  const { client, instance } = useGame();
  const { wallet, account, profile } = usePlay();
  const decryption = useGameDecryption(instance.game);
  const refresh = usePlayerRefresh();
  const book = useRecordBook();
  const charges = useScanCharges(wallet);
  const scanTx = useTransactionMachine();
  const mapTx = useTransactionMachine();
  const [scanned, setScanned] = useState<readonly number[]>();
  const [confirmingMap, setConfirmingMap] = useState<number>();
  const [mapUsedAt, setMapUsedAt] = useState<number>();

  const scan = scanState(
    profile.detectorLevel,
    charges.data?.charges ?? 0,
    charges.data?.nextChargeAt ?? 0,
  );
  const map = mapUse(lakeById(lakeId), book.mapCount, cell, profile.cableLevel);

  const runScan = async (center: number): Promise<void> => {
    setScanned(undefined);
    const outcome = await scanAndReveal(scanTx.machine, {
      send: () => client.write(account, 'scan', [center]),
      receipt: (hash) => client.receipt(hash),
      signalHandles: async (id) => (await client.read('getScan', [wallet, id])).signals,
      decryptOwn: (handles) => decryption.decryptOwn(handles),
      describeFailure,
    });
    if (outcome.ok && outcome.value !== undefined) setScanned(outcome.value.signals);
    await refresh();
  };

  const spendMap = async (target: number): Promise<void> => {
    setConfirmingMap(undefined);
    const outcome = await runTransaction(mapTx.machine, {
      action: 'map',
      submit: () => client.write(account, 'useTreasureMap', [target]),
      confirm: (hash) => client.confirm(hash),
      describeFailure,
    });
    if (outcome.ok) setMapUsedAt(target);
    await refresh();
  };

  return (
    <section className="dp-stack" aria-label="Detector and maps">
      <h3 className="dp-section">Detector</h3>
      {scan.kind === 'none' ? (
        <span>No detector yet. The workshop sells the Pinpointer.</span>
      ) : null}
      {scan.kind === 'empty' ? (
        <span>
          {scan.detector.name}: no charge left. The next one arrives in{' '}
          {formatDuration(secondsUntil(scan.nextChargeAt, now))}.
        </span>
      ) : null}
      {scan.kind === 'ready' ? (
        <>
          <span>
            {scan.detector.name}: {scan.charges} of {scan.detector.maxCharges} charges
            {scan.nextChargeAt === 0
              ? ''
              : `, the next in ${formatDuration(secondsUntil(scan.nextChargeAt, now))}`}
            .
          </span>
          <Button
            tone="quiet"
            busy={isBusy(scanTx.state)}
            disabled={cell === undefined}
            onMouseEnter={() => {
              onPreview(scanPreview(profile.detectorLevel, cell));
            }}
            onMouseLeave={() => {
              onPreview(undefined);
            }}
            onFocus={() => {
              onPreview(scanPreview(profile.detectorLevel, cell));
            }}
            onBlur={() => {
              onPreview(undefined);
            }}
            onClick={() => {
              if (cell !== undefined) void runScan(cell);
            }}
          >
            {cell === undefined ? 'Pick a cell to scan around' : `Scan around ${formatCell(cell)}`}
          </Button>
        </>
      ) : null}
      {scanned === undefined || scanTx.state.phase !== 'done' ? null : (
        <Notice tone="success">Scan done: {signalSummary(scanned)}</Notice>
      )}
      {scanTx.state.failure === undefined ? null : (
        <Notice tone="error">
          {scanTx.state.failure.message} {scanTx.state.failure.hint}
        </Notice>
      )}

      {map.kind === 'none' ? null : <h3 className="dp-section">Treasure maps</h3>}
      {map.kind === 'sharedLake' ? <span>Treasure maps do not work at Quarry Lake.</span> : null}
      {map.kind === 'pickCell' ? <span>Pick a cell to use a map on.</span> : null}
      {map.kind === 'outOfReach' ? <span>Your cable does not reach this cell.</span> : null}
      {map.kind === 'ready' && cell !== undefined ? (
        <>
          <span>
            You hold {map.maps.toString()} {map.maps === 1n ? 'map' : 'maps'}. A map raises an Epic
            or Legendary find in the cell you choose.
          </span>
          {confirmingMap === cell ? (
            <div className="dp-row">
              <Button busy={isBusy(mapTx.state)} onClick={() => void spendMap(cell)}>
                Use the map on {formatCell(cell)}
              </Button>
              <Button
                tone="quiet"
                onClick={() => {
                  setConfirmingMap(undefined);
                }}
              >
                Keep it
              </Button>
            </div>
          ) : (
            <Button
              tone="quiet"
              busy={isBusy(mapTx.state)}
              onClick={() => {
                setConfirmingMap(cell);
              }}
            >
              Use a map here
            </Button>
          )}
        </>
      ) : null}
      {mapUsedAt === undefined || mapTx.state.phase !== 'done' ? null : (
        <Notice tone="success">
          The map led to {formatCell(mapUsedAt)}: an Epic or Legendary find waits there.
        </Notice>
      )}
      {mapTx.state.failure === undefined ? null : (
        <Notice tone="error">
          {mapTx.state.failure.message} {mapTx.state.failure.hint}
        </Notice>
      )}
    </section>
  );
}
