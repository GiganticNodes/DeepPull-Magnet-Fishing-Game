import { useGameDecryption } from '@deeppull/fhe-client';
import { lakeById, type LakeId } from '@deeppull/game-data';
import { Button } from '@deeppull/ui';
import { useEffect, useRef, useState } from 'react';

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
import { emitSound } from '../../systems/audio/sound-bus.ts';
import { useFishingStore } from '../../systems/fishing/fishing-store.ts';
import { mapUse, scanPreview, scanState } from '../../systems/lake-tools.ts';

/** Counts the metal and valuable signals of a scan. */
export function signalSummary(signals: readonly number[]): string {
  const valuable = signals.filter((signal) => signal === 2).length;
  const metal = signals.filter((signal) => signal === 1).length;
  if (valuable === 0 && metal === 0) return 'Nothing answered the detector';
  return `${valuable} valuable, ${metal} metal`;
}

/**
 * The detector and the treasure maps while fishing (PRD 8.9 and 8.10), in a small card at the
 * side that leaves the water in view. Both act on the cell under the aim marker and send one
 * transaction of the session key; signals are decrypted for the wallet only. The cells a scan
 * would read light up on the water while the scan button is pointed at.
 */
export function FishingTools({ lakeId, now }: { readonly lakeId: LakeId; readonly now: number }) {
  const { client, instance } = useGame();
  const { wallet, account, profile } = usePlay();
  const decryption = useGameDecryption(instance.game);
  const refresh = usePlayerRefresh();
  const book = useRecordBook();
  const charges = useScanCharges(wallet);
  const scanTx = useTransactionMachine();
  const mapTx = useTransactionMachine();
  const cell = useFishingStore((state) => state.aimedCell);
  // The shore cell the player stands at: a map's cell must be in the cable's reach of it.
  const anchorCell = useFishingStore((state) => state.overlay.anchorCell);
  const [scanned, setScanned] = useState<readonly number[]>();
  const [confirmingMap, setConfirmingMap] = useState<number>();
  const [mapUsedAt, setMapUsedAt] = useState<number>();

  const scan = scanState(
    profile.detectorLevel,
    charges.data?.charges ?? 0,
    charges.data?.nextChargeAt ?? 0,
  );
  const map = mapUse(lakeById(lakeId), book.mapCount, cell, profile.cableLevel, anchorCell);
  const busy = isBusy(scanTx.state) || isBusy(mapTx.state);

  // The detector chirps when a charge comes back to an empty detector (charges are public).
  const lastScan = useRef(scan.kind);
  useEffect(() => {
    if (lastScan.current === 'empty' && scan.kind === 'ready') emitSound('detector-ready');
    lastScan.current = scan.kind;
  }, [scan.kind]);

  // A scan or a map use holds the angler at the water until it is done.
  useEffect(() => {
    useFishingStore.getState().setToolBusy(busy);
  }, [busy]);
  useEffect(
    () => () => {
      useFishingStore.getState().setToolBusy(false);
      preview(undefined);
    },
    [],
  );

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
    if (anchorCell === undefined) return;
    const anchor = anchorCell;
    const outcome = await runTransaction(mapTx.machine, {
      action: 'map',
      submit: () => client.write(account, 'useTreasureMap', [target, anchor]),
      confirm: (hash) => client.confirm(hash),
      describeFailure,
    });
    if (outcome.ok) setMapUsedAt(target);
    await refresh();
  };

  const showWindow = (): void => {
    preview(scanPreview(profile.detectorLevel, cell));
  };
  const hideWindow = (): void => {
    preview(undefined);
  };

  const failure = scanTx.state.failure ?? mapTx.state.failure;
  return (
    <section
      className="dp-fishing-tools dp-slab dp-slab--md dp-slab--riveted dp-stone--sand dp-on-sand"
      aria-label="Detector and maps"
    >
      {scan.kind === 'none' ? <span>No detector yet: the workshop sells one.</span> : null}
      {scan.kind === 'empty' ? (
        <span>
          {scan.detector.name}: next charge in{' '}
          {formatDuration(secondsUntil(scan.nextChargeAt, now))}
        </span>
      ) : null}
      {scan.kind === 'ready' ? (
        <Button
          tone="quiet"
          busy={isBusy(scanTx.state)}
          disabled={cell === undefined || busy}
          onMouseEnter={showWindow}
          onMouseLeave={hideWindow}
          onFocus={showWindow}
          onBlur={hideWindow}
          onClick={() => {
            if (cell !== undefined) void runScan(cell);
          }}
        >
          {`Scan here (${scan.charges}/${scan.detector.maxCharges})`}
        </Button>
      ) : null}
      {scanned === undefined || scanTx.state.phase !== 'done' ? null : (
        <span role="status">{signalSummary(scanned)}</span>
      )}

      {map.kind === 'sharedLake' ? <span>Maps do not work at Quarry Lake.</span> : null}
      {map.kind === 'outOfReach' ? <span>Your cable does not reach here.</span> : null}
      {map.kind === 'ready' && cell !== undefined ? (
        confirmingMap === cell ? (
          <span className="dp-row">
            <Button busy={isBusy(mapTx.state)} onClick={() => void spendMap(cell)}>
              {`Use a map on ${formatCell(cell)}`}
            </Button>
            <Button
              tone="quiet"
              onClick={() => {
                setConfirmingMap(undefined);
              }}
            >
              Keep it
            </Button>
          </span>
        ) : (
          <Button
            tone="quiet"
            busy={isBusy(mapTx.state)}
            disabled={busy}
            onClick={() => {
              setConfirmingMap(cell);
            }}
          >
            {`Use a map here (${map.maps.toString()})`}
          </Button>
        )
      ) : null}
      {mapUsedAt === undefined || mapTx.state.phase !== 'done' ? null : (
        <span role="status">An Epic or Legendary find waits at {formatCell(mapUsedAt)}</span>
      )}
      {failure === undefined ? null : (
        <span role="alert" className="dp-fishing-tools__error">
          {failure.message}
        </span>
      )}
    </section>
  );
}

/** Lights the cells a scan would read on the water, or turns them off. */
function preview(cells: readonly number[] | undefined): void {
  const store = useFishingStore.getState();
  store.setOverlay({ ...store.overlay, scanWindow: cells ?? [] });
}
