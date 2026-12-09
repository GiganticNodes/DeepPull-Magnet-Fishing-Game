import { RECORD_REVEAL_BATCH_MAX } from '@deeppull/game-data';
import { Badge, Button, Notice, Row, RowList, Sheet, Spinner } from '@deeppull/ui';
import { useMemo, useState } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import type { RevealState } from '../../chain/reveal.ts';
import { isBusy, type TransactionState } from '../../chain/transaction-machine.ts';
import {
  useFinalScores,
  useRecordProgress,
  useRecordReveal,
  useRevealState,
  useScoreReveal,
  type RecordProgress,
} from '../../chain/use-reveal.ts';
import { useRoster, type RosterEntry } from '../../chain/use-roster.ts';
import { tycoonBoard } from '../../knowledge/tycoon.ts';
import { formatCoins, formatDuration } from '../../lib/format.ts';
import type { SheetPanelProps } from '../panels.ts';
import { anglerLabel, sameAddress } from './angler-label.ts';
import { formatDate } from './season-time.ts';
import { VerificationPage } from './VerificationPage.tsx';

/** When the season starts: shown at the top while the lakes are still closed. */
export function SeasonStartNotice({ now }: { readonly now: number }) {
  const { instance } = useGame();
  return (
    <p className="dp-banner dp-slab dp-slab--md dp-stone--stone" role="status">
      Season opens in <strong>{formatDuration(instance.seasonStart - now)}</strong>
    </p>
  );
}

/** The failure of the last run of a step, in words a player can act on. */
function StepFailure({ state }: { readonly state: TransactionState }) {
  if (state.phase !== 'failed' || state.failure === undefined) return null;
  return (
    <Notice tone="error">
      {state.failure.message} {state.failure.hint}
    </Notice>
  );
}

/** What the one progress indicator of the score reveal says. */
function scoreProgress(state: TransactionState, reveal: RevealState): string {
  const publishing =
    reveal.scoresRevealed || state.phase === 'confirmed' || state.phase === 'decrypting';
  return publishing ? 'Proving and publishing' : 'Revealing';
}

/** Where the scores are: secret, revealed, or published for good. */
function scoreState(reveal: RevealState) {
  if (reveal.scoresPublished) return <Badge tone="good">Published</Badge>;
  if (reveal.scoresRevealed) return <Badge tone="warning">Revealed</Badge>;
  return <Badge>Secret</Badge>;
}

/** The Tycoon board (PRD 8.15): final earnings, filled in once the scores are published. */
function TycoonBoard({
  roster,
  published,
}: {
  readonly roster: readonly RosterEntry[];
  readonly published: boolean;
}) {
  const { wallet } = usePlay();
  const players = useMemo(() => roster.map((entry) => entry.player), [roster]);
  const scores = useFinalScores(players, published);

  if (!published) return <p className="dp-quiet">Fills in once the scores are published.</p>;
  if (scores.isError) return <Notice tone="error">The final scores could not be read.</Notice>;
  if (scores.data === undefined) return <Spinner label="Reading the final scores" />;

  const earnings = scores.data;
  const rows = tycoonBoard(
    roster.map((entry) => ({
      player: entry.player,
      order: entry.order,
      museumPoints: entry.museum.points,
      earnings: earnings.find((score) => sameAddress(score.player, entry.player))?.earnings ?? 0n,
    })),
  );
  return (
    <RowList label="Tycoon board">
      {rows.map((row) => (
        <Row
          key={row.player}
          label={
            <>
              <span className="dp-rank">{row.rank}</span>
              {anglerLabel(row.player, row.order, wallet)}
            </>
          }
          meta={`${row.museumPoints} museum pts`}
          value={formatCoins(row.earnings)}
          unit="coins"
        />
      ))}
    </RowList>
  );
}

/** The words of the button that reveals the next batch of an angler. */
function batchLabel(remaining: bigint): string {
  if (remaining > BigInt(RECORD_REVEAL_BATCH_MAX)) {
    return `Reveal the next ${RECORD_REVEAL_BATCH_MAX}`;
  }
  return remaining === 1n ? 'Reveal the last cast' : `Reveal the last ${remaining.toString()}`;
}

/** One angler in the record reveal: how far their casts are revealed, and the next batch. */
function RecordRow({
  entry,
  progress,
  busy,
  running,
  onReveal,
}: {
  readonly entry: RosterEntry;
  readonly progress: RecordProgress | undefined;
  readonly busy: boolean;
  readonly running: boolean;
  readonly onReveal: () => void;
}) {
  const { wallet } = usePlay();
  const label = anglerLabel(entry.player, entry.order, wallet);
  if (progress === undefined) return <Row label={label} />;
  const { revealed, total } = progress;
  const remaining = total - revealed;
  return (
    <Row
      label={label}
      meta={total === 0n ? 'No casts' : `${revealed.toString()} / ${total.toString()} revealed`}
      value={total > 0n && remaining <= 0n ? <Badge tone="good">All revealed</Badge> : undefined}
      action={
        total === 0n || remaining <= 0n ? undefined : (
          <Button
            tone="quiet"
            busy={running}
            disabled={busy}
            aria-label={`${batchLabel(remaining)} of ${label}`}
            onClick={onReveal}
          >
            {batchLabel(remaining)}
          </Button>
        )
      }
    />
  );
}

/** Every cast of every angler becomes public, a batch at a time, in order. */
function RecordStep({ roster }: { readonly roster: readonly RosterEntry[] }) {
  const players = useMemo(() => roster.map((entry) => entry.player), [roster]);
  const progress = useRecordProgress(players);
  const { state, player, reveal } = useRecordReveal();
  const busy = isBusy(state);
  const progressOf = (entry: RosterEntry) =>
    progress.data?.find((candidate) => sameAddress(candidate.player, entry.player));

  return (
    <>
      {busy ? null : <StepFailure state={state} />}
      {progress.isError ? (
        <Notice tone="error">The reveal progress could not be read.</Notice>
      ) : progress.data === undefined ? (
        <Spinner label="Reading the reveal progress" />
      ) : (
        <RowList label="Every cast">
          {roster.map((entry) => (
            <RecordRow
              key={entry.player}
              entry={entry}
              progress={progressOf(entry)}
              busy={busy}
              running={busy && player !== undefined && sameAddress(player, entry.player)}
              onReveal={() => {
                reveal(entry.player);
              }}
            />
          ))}
        </RowList>
      )}
    </>
  );
}

/** The scores, the Tycoon board, and every cast. */
function RevealPage({
  reveal,
  scores,
}: {
  readonly reveal: RevealState;
  readonly scores: ReturnType<typeof useScoreReveal>;
}) {
  const { instance } = useGame();
  const roster = useRoster();
  const busy = isBusy(scores.state);
  return (
    <>
      <RowList label="Season">
        <Row label="Ended" value={formatDate(instance.seasonEnd)} />
        <Row
          label="Scores"
          meta={busy ? scoreProgress(scores.state, reveal) : undefined}
          value={scoreState(reveal)}
        />
      </RowList>
      {busy ? null : <StepFailure state={scores.state} />}
      {roster.isError ? (
        <Notice tone="error">The anglers could not be read. Reload the page to try again.</Notice>
      ) : roster.data === undefined ? (
        <Spinner label="Reading the anglers" />
      ) : (
        <>
          <h3 className="dp-section">Tycoon board</h3>
          <TycoonBoard roster={roster.data} published={reveal.scoresPublished} />
          <h3 className="dp-section">Every cast</h3>
          <RecordStep roster={roster.data} />
        </>
      )}
    </>
  );
}

type SeasonView = 'reveal' | 'verify';

const VIEW_LABEL: Readonly<Record<SeasonView, string>> = {
  reveal: 'Reveal',
  verify: 'Verify a cast',
};

const VIEW_HELP: Readonly<Record<SeasonView, string>> = {
  reveal: 'Anyone can run a step: your session key pays the gas.',
  verify: 'Your browser checks a revealed cast against the published table.',
};

/**
 * The season results (PRD 8.14): when the season is over, the lakes close and the secrets come
 * out, each step with a proof anyone can check. The score reveal runs here, so a reveal that
 * stopped halfway is published even while the Verification page is open.
 */
export function SeasonScreen({ open, onClose }: SheetPanelProps) {
  const revealState = useRevealState();
  const scores = useScoreReveal(revealState.data);
  const [view, setView] = useState<SeasonView>('reveal');
  const reveal = revealState.data;
  // The step runs from the foot of the sheet until the scores are published for good.
  const step =
    view === 'reveal' && !isBusy(scores.state) && reveal?.scoresPublished === false
      ? reveal
      : undefined;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Season results"
      className="dp-sheet--wide"
      help={VIEW_HELP[view]}
      footer={
        step === undefined ? undefined : (
          <Button onClick={scores.run}>
            {step.scoresRevealed ? 'Publish the scores' : 'Reveal the scores'}
          </Button>
        )
      }
    >
      <div className="dp-segments" role="group" aria-label="Season pages">
        {(['reveal', 'verify'] as const).map((candidate) => (
          <Button
            key={candidate}
            tone="quiet"
            aria-pressed={candidate === view}
            onClick={() => {
              setView(candidate);
            }}
          >
            {VIEW_LABEL[candidate]}
          </Button>
        ))}
      </div>
      {view === 'verify' ? (
        <VerificationPage />
      ) : revealState.isError ? (
        <Notice tone="error">The reveal could not be read. Reload the page to try again.</Notice>
      ) : reveal === undefined ? (
        <Spinner label="Reading the reveal" />
      ) : (
        <RevealPage reveal={reveal} scores={scores} />
      )}
    </Sheet>
  );
}
