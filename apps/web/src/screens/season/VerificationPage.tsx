import './season.css';

import { ZONES, cellZone, isLakeId, lakeById } from '@deeppull/game-data';
import { Badge, Button, Notice, Row, RowList, Spinner, TIER_TONES, tierLabel } from '@deeppull/ui';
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
import { checkRecord, magnetMet, resultName } from '../../knowledge/verify.ts';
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
    <>
      {name} <Badge tone={tone}>{tierLabel(tone)}</Badge>
    </>
  );
}

/** A consistency verdict as a badge: the word carries it, the color supports it. */
function Verdict({ consistent }: { readonly consistent: boolean }) {
  return consistent ? (
    <Badge tone="good">Consistent</Badge>
  ) : (
    <Badge tone="danger">Not consistent</Badge>
  );
}

/** The on chain check of the record on screen: a row with its button and the verdict. */
function OnChainRow({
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
  const verdict = mine && !busy ? checked.consistent : undefined;
  return (
    <Row
      label="Contract check"
      value={verdict === undefined ? undefined : <Verdict consistent={verdict} />}
      action={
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
      }
    />
  );
}

/** One revealed cast: its public facts, its revealed values, and the browser check. */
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
  const { lakeId, cellIndex, capacityGrams, opened, timestamp, beginnerLuck } = record.data;
  if (!isLakeId(lakeId)) return <Notice tone="error">This cast names no lake.</Notice>;

  const lake = lakeById(lakeId).name;
  const zone = ZONES[cellZone(cellIndex)].name;
  const facts = (
    <RowList label="The cast">
      <Row label="Lake" value={lake} />
      <Row label="Spot" meta={zone} value={formatCell(cellIndex)} />
      <Row label="Magnet lifts" value={formatWeight(capacityGrams)} />
      <Row label="Cast at" value={formatDate(Number(timestamp))} />
      <Row label="Opened" value={opened ? 'Yes' : 'No'} />
    </RowList>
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
  const verdict = checkRecord(
    { lakeId, cell: cellIndex, capacityGrams, opened, beginnerLuck },
    clear,
  );
  const { state } = onChain;
  const failure =
    onChain.checked?.key === recordKey(player, recordId) && state.phase === 'failed'
      ? state.failure
      : undefined;
  return (
    <div className="dp-verify">
      {facts}
      <h4 className="dp-section">What the contract stored</h4>
      <RowList label="What the contract stored">
        <Row label="Roll" value={clear.roll.toLocaleString('en-US')} />
        <Row label="Result" value={resultName(clear.result)} />
        <Row label="Magnet met" value={magnetMet(clear.result)} />
        <Row label="Catch" value={outcomeWords(clear.outcome)} />
        {clear.content === undefined ? null : (
          <Row label="Content" value={<ContentValue content={clear.content} />} />
        )}
      </RowList>
      <h4 className="dp-section">What the published table says</h4>
      <RowList label="What the published table says">
        <Row label="Table" value={`${lake}, ${zone}`} />
        <Row label="Rolls" value={rollRange(verdict.entry)} />
        <Row label="Entry" value={entryName(verdict.entry.code)} />
        <Row label="Allowed" value={verdict.expected} />
      </RowList>
      <RowList label="Checks">
        <Row label="Browser check" value={<Verdict consistent={verdict.consistent} />} />
        <OnChainRow player={player} recordId={recordId} onChain={onChain} />
      </RowList>
      {failure === undefined ? null : (
        <Notice tone="error">
          {failure.message} {failure.hint}
        </Notice>
      )}
    </div>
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
    <>
      <div className="dp-fields">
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
        <p className="dp-quiet">No revealed casts yet.</p>
      ) : (
        <RecordVerification
          key={recordKey(picked, recordId)}
          player={picked}
          recordId={recordId}
          onChain={onChain}
        />
      )}
    </>
  );
}
