import { ZONES, cellZone, isLakeId, lakeById } from '@deeppull/game-data';
import { Badge, Button, Notice, Panel, Spinner, TIER_TONES, tierLabel } from '@deeppull/ui';
import { useMemo, useState } from 'react';
import type { Address } from 'viem';

import { usePlay } from '../../app/PlayContext.tsx';
import { isBusy } from '../../chain/transaction-machine.ts';
import {
  recordKey,
  useOnChainCheck,
  usePublicRecord,
  useRecordProgress,
  useRevealedValues,
} from '../../chain/use-reveal.ts';
import { useRoster } from '../../chain/use-roster.ts';
import { checkRecord, resultName } from '../../knowledge/verify.ts';
import { formatCell, formatWeight } from '../../lib/format.ts';
import { anglerLabel, sameAddress } from './angler-label.ts';
import { contentWords, entryName, outcomeWords, rollRange } from './record-words.ts';
import { formatDate } from './season-time.ts';

type OnChainCheck = ReturnType<typeof useOnChainCheck>;

/** The content of an opened record with its tier, written out and colored. */
function ContentValue({ content }: { readonly content: number }) {
  const { name, tier } = contentWords(content);
  if (tier === undefined) return <>{name}</>;
  const tone = TIER_TONES[tier];
  return (
    <span className="dp-row">
      {name} <Badge tone={tone}>{tierLabel(tone)}</Badge>
    </span>
  );
}

/** The on chain check of the record on screen, with its progress and the verdict. */
function OnChainVerdict({
  player,
  recordId,
  onChain,
}: {
  readonly player: Address;
  readonly recordId: bigint;
  readonly onChain: OnChainCheck;
}) {
  const { state, checked, check } = onChain;
  const busy = isBusy(state);
  const mine = checked?.key === recordKey(player, recordId);
  return (
    <div className="dp-stack">
      <Button
        tone="quiet"
        busy={busy && mine}
        disabled={busy}
        onClick={() => {
          check(player, recordId);
        }}
      >
        Check on chain
      </Button>
      {mine && busy ? <Spinner label="The contract is checking this cast" /> : null}
      {mine && !busy && state.phase === 'failed' && state.failure !== undefined ? (
        <Notice tone="error">
          {state.failure.message} {state.failure.hint}
        </Notice>
      ) : null}
      {mine && !busy && checked.consistent === true ? (
        <Notice tone="success">The contract checked it too: consistent.</Notice>
      ) : null}
      {mine && !busy && checked.consistent === false ? (
        <Notice tone="warning">The contract found this cast inconsistent.</Notice>
      ) : null}
    </div>
  );
}

/** One revealed cast: its public facts, its revealed values, and the browser check side by side. */
function RecordVerification({
  player,
  recordId,
  onChain,
}: {
  readonly player: Address;
  readonly recordId: bigint;
  readonly onChain: OnChainCheck;
}) {
  const record = usePublicRecord(player, recordId);
  const values = useRevealedValues(player, recordId, record.data);

  if (record.isError) return <Notice tone="error">This cast could not be read.</Notice>;
  if (record.data === undefined) return <Spinner label="Reading the cast" />;
  const { lakeId, cellIndex, capacityGrams, opened, timestamp } = record.data;
  if (!isLakeId(lakeId)) return <Notice tone="error">This cast names no lake.</Notice>;

  const lake = lakeById(lakeId).name;
  const zone = ZONES[cellZone(cellIndex)].name;
  const facts = (
    <dl className="dp-facts">
      <dt>Lake</dt>
      <dd>{lake}</dd>
      <dt>Spot</dt>
      <dd>
        {formatCell(cellIndex)} ({zone})
      </dd>
      <dt>Magnet</dt>
      <dd>lifts {formatWeight(capacityGrams)}</dd>
      <dt>Cast at</dt>
      <dd>{formatDate(Number(timestamp))}</dd>
      <dt>Opened</dt>
      <dd>{opened ? 'Yes' : 'No'}</dd>
    </dl>
  );

  if (values.isError) {
    return (
      <>
        {facts}
        <Notice tone="error">This cast could not be decrypted. Try again in a moment.</Notice>
      </>
    );
  }
  if (values.data === undefined) {
    return (
      <>
        {facts}
        <Spinner label="Decrypting the cast with a public proof" />
      </>
    );
  }

  const clear = values.data;
  const verdict = checkRecord({ lakeId, cell: cellIndex, capacityGrams, opened }, clear);
  return (
    <>
      {facts}
      <div className="dp-verify">
        <section className="dp-verify__side" aria-label="What the contract stored">
          <h4 className="dp-verify__title">What the contract stored</h4>
          <dl className="dp-facts">
            <dt>Roll</dt>
            <dd>{clear.roll.toLocaleString('en-US')}</dd>
            <dt>Result</dt>
            <dd>{resultName(clear.result)}</dd>
            <dt>Catch</dt>
            <dd>{outcomeWords(clear.outcome)}</dd>
            {clear.content === undefined ? null : (
              <>
                <dt>Content</dt>
                <dd>
                  <ContentValue content={clear.content} />
                </dd>
              </>
            )}
          </dl>
        </section>
        <section className="dp-verify__side" aria-label="What the published table says">
          <h4 className="dp-verify__title">What the published table says</h4>
          <dl className="dp-facts">
            <dt>Table</dt>
            <dd>
              {lake}, {zone}
            </dd>
            <dt>Rolls</dt>
            <dd>{rollRange(verdict.entry)}</dd>
            <dt>Entry</dt>
            <dd>{entryName(verdict.entry.code)}</dd>
            <dt>Allowed</dt>
            <dd>{verdict.expected}</dd>
          </dl>
        </section>
      </div>
      <p className="dp-row">
        Browser check:{' '}
        {verdict.consistent ? (
          <Badge tone="good">Consistent</Badge>
        ) : (
          <Badge tone="danger">Not consistent</Badge>
        )}
      </p>
      <OnChainVerdict player={player} recordId={recordId} onChain={onChain} />
    </>
  );
}

/**
 * The Verification page (PRD 8.14 and 14): any revealed cast of any angler, decrypted with a
 * public proof, looked up in the published tables in this browser, and checked on chain on
 * request. Only revealed casts can be picked: nothing else can be decrypted.
 */
export function VerificationPage() {
  const { wallet } = usePlay();
  const roster = useRoster();
  const players = useMemo(() => roster.data?.map((entry) => entry.player), [roster.data]);
  const progress = useRecordProgress(players);
  const onChain = useOnChainCheck();
  const [picked, setPicked] = useState<Address>(wallet);
  const [pickedRecord, setPickedRecord] = useState(0n);

  if (roster.isError || progress.isError) {
    return (
      <Notice tone="error">The anglers could not be read. Reload the page to try again.</Notice>
    );
  }
  if (roster.data === undefined || progress.data === undefined) {
    return <Spinner label="Reading the anglers" />;
  }

  const revealed = progress.data.find((entry) => sameAddress(entry.player, picked))?.revealed ?? 0n;
  const recordId = pickedRecord < revealed ? pickedRecord : 0n;

  return (
    <Panel title="Verify a cast">
      <p>
        Pick any revealed cast. Your browser decrypts it with a public proof, looks its roll up in
        the published table, and checks the result. The contract can check it as well.
      </p>
      <div className="dp-row">
        <label className="dp-field">
          <span>Angler</span>
          <select
            value={picked}
            onChange={(event) => {
              setPicked(event.target.value as Address);
              setPickedRecord(0n);
            }}
          >
            {roster.data.map((entry) => (
              <option key={entry.player} value={entry.player}>
                {anglerLabel(entry.player, entry.order, wallet)}
              </option>
            ))}
          </select>
        </label>
        <label className="dp-field">
          <span>Cast</span>
          <select
            value={recordId.toString()}
            disabled={revealed === 0n}
            onChange={(event) => {
              setPickedRecord(BigInt(event.target.value));
            }}
          >
            {Array.from({ length: Number(revealed) }, (_, index) => (
              <option key={index} value={index}>
                Cast {index + 1}
              </option>
            ))}
          </select>
        </label>
      </div>
      {revealed === 0n ? (
        <p>No cast of this angler is revealed yet. Reveal them on the Reveal page.</p>
      ) : (
        <RecordVerification
          key={recordKey(picked, recordId)}
          player={picked}
          recordId={recordId}
          onChain={onChain}
        />
      )}
    </Panel>
  );
}
