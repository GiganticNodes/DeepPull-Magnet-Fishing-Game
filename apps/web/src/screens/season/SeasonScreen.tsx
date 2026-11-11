import { RECORD_REVEAL_BATCH_MAX } from '@deeppull/game-data';
import { Badge, Button, Meter, Notice, Panel, Spinner } from '@deeppull/ui';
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
import { anglerLabel, sameAddress } from './angler-label.ts';
import { formatDate } from './season-time.ts';
import { VerificationPage } from './VerificationPage.tsx';

/** When the season starts: shown to a registered angler while the lakes are still closed. */
export function SeasonStartNotice({ now }: { readonly now: number }) {
  const { instance } = useGame();
  return (
    <Notice>
      The season starts in {formatDuration(instance.seasonStart - now)}, on{' '}
      {formatDate(instance.seasonStart)}. The lakes open then.
    </Notice>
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
  return publishing ? 'Proving and publishing the scores' : 'Revealing the scores';
}

/** Step 1: the scores are revealed and published with a proof, as one action. */
function ScoreStep({
  reveal,
  state,
  run,
}: {
  readonly reveal: RevealState;
  readonly state: TransactionState;
  readonly run: () => void;
}) {
  const busy = isBusy(state);
  const action = reveal.scoresRevealed ? 'Publish the scores' : 'Reveal the scores';
  return (
    <Panel
      title="Step 1: the scores"
      actions={reveal.scoresPublished || busy ? undefined : <Button onClick={run}>{action}</Button>}
    >
      <p>
        Every angler&apos;s earnings from sales become public, each number with a proof from the
        Zama network. Then they go on the Tycoon board for good.
      </p>
      <p className="dp-row">
        {reveal.scoresPublished ? (
          <Badge tone="good">Published</Badge>
        ) : reveal.scoresRevealed ? (
          <Badge tone="warning">Revealed, not published yet</Badge>
        ) : (
          <Badge>Still secret</Badge>
        )}
      </p>
      {busy ? <Spinner label={scoreProgress(state, reveal)} /> : <StepFailure state={state} />}
    </Panel>
  );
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

  if (!published) {
    return (
      <Panel title="Tycoon board">
        <p>The board fills in once the scores are published. Until then, earnings stay secret.</p>
      </Panel>
    );
  }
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
    <Panel title="Tycoon board">
      <table className="dp-tycoon">
        <caption>
          Earnings from sales over the whole season. Ties go to museum points, then to the earlier
          registration.
        </caption>
        <thead>
          <tr>
            <th scope="col">Place</th>
            <th scope="col">Angler</th>
            <th scope="col">Earnings</th>
            <th scope="col">Museum points</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.player}
              className={sameAddress(row.player, wallet) ? 'dp-tycoon__you' : undefined}
            >
              <td>{row.rank}</td>
              <td>{anglerLabel(row.player, row.order, wallet)}</td>
              <td>{formatCoins(row.earnings)} coins</td>
              <td>{row.museumPoints}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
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
  if (progress === undefined) return <li className="dp-reveal-row">{label}</li>;
  const { revealed, total } = progress;
  const remaining = total - revealed;
  return (
    <li className="dp-reveal-row">
      <Meter
        label={label}
        value={Number(revealed)}
        max={Number(total)}
        valueText={
          total === 0n ? 'No casts' : `${revealed.toString()} of ${total.toString()} casts revealed`
        }
      />
      <div className="dp-row">
        {total === 0n ? null : remaining <= 0n ? (
          <Badge tone="good">All revealed</Badge>
        ) : running ? (
          <Spinner label="Revealing casts" />
        ) : (
          <Button
            tone="quiet"
            disabled={busy}
            aria-label={`${batchLabel(remaining)} of ${label}`}
            onClick={onReveal}
          >
            {batchLabel(remaining)}
          </Button>
        )}
      </div>
    </li>
  );
}

/** Step 2: the cast records of every angler become public, a batch at a time, in order. */
function RecordStep({ roster }: { readonly roster: readonly RosterEntry[] }) {
  const players = useMemo(() => roster.map((entry) => entry.player), [roster]);
  const progress = useRecordProgress(players);
  const { state, player, reveal } = useRecordReveal();
  const busy = isBusy(state);
  const progressOf = (entry: RosterEntry) =>
    progress.data?.find((candidate) => sameAddress(candidate.player, entry.player));

  return (
    <Panel title="Step 2: every cast">
      <p>
        Each cast becomes public in batches of up to {RECORD_REVEAL_BATCH_MAX}: the roll, the
        result, the catch, and what a container held. Anyone can reveal the casts of any angler, in
        order.
      </p>
      {busy ? null : <StepFailure state={state} />}
      {progress.isError ? (
        <Notice tone="error">The reveal progress could not be read.</Notice>
      ) : progress.data === undefined ? (
        <Spinner label="Reading the reveal progress" />
      ) : (
        <ul className="dp-reveal-list">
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
        </ul>
      )}
    </Panel>
  );
}

/** The reveal steps and the Tycoon board. */
function RevealPage({
  reveal,
  scores,
  onVerify,
}: {
  readonly reveal: RevealState;
  readonly scores: ReturnType<typeof useScoreReveal>;
  readonly onVerify: () => void;
}) {
  const roster = useRoster();
  if (roster.isError) {
    return (
      <Notice tone="error">The anglers could not be read. Reload the page to try again.</Notice>
    );
  }
  if (roster.data === undefined) return <Spinner label="Reading the anglers" />;
  return (
    <>
      <ScoreStep reveal={reveal} state={scores.state} run={scores.run} />
      <TycoonBoard roster={roster.data} published={reveal.scoresPublished} />
      <RecordStep roster={roster.data} />
      <Panel
        title="Step 3: check any cast"
        actions={
          <Button tone="quiet" onClick={onVerify}>
            Verify a cast
          </Button>
        }
      >
        <p>
          Once a cast is revealed, anyone can recompute it from the published tables and ask the
          contract to confirm it.
        </p>
      </Panel>
    </>
  );
}

type SeasonView = 'reveal' | 'verify';

const VIEW_LABEL: Readonly<Record<SeasonView, string>> = {
  reveal: 'Reveal',
  verify: 'Verify a cast',
};

/**
 * The season screen (PRD 8.14): when the season is over, the lakes close and the secrets come
 * out. The score reveal runs here, so a reveal that stopped halfway is published even while the
 * Verification page is open.
 */
export function SeasonScreen() {
  const { instance } = useGame();
  const revealState = useRevealState();
  const scores = useScoreReveal(revealState.data);
  const [view, setView] = useState<SeasonView>('reveal');

  return (
    <>
      <Panel title="The season is over">
        <p>
          The season ended on {formatDate(instance.seasonEnd)}. Selling has closed, so every
          angler&apos;s earnings are final. Now the secrets come out, step by step, each with a
          proof anyone can check. Anyone can run a step: your session key pays the gas.
        </p>
        <nav className="dp-row" aria-label="Season pages">
          {(['reveal', 'verify'] as const).map((candidate) => (
            <Button
              key={candidate}
              tone={candidate === view ? 'primary' : 'quiet'}
              aria-current={candidate === view ? 'page' : undefined}
              onClick={() => {
                setView(candidate);
              }}
            >
              {VIEW_LABEL[candidate]}
            </Button>
          ))}
        </nav>
      </Panel>
      {view === 'verify' ? (
        <VerificationPage />
      ) : revealState.isError ? (
        <Notice tone="error">The reveal could not be read. Reload the page to try again.</Notice>
      ) : revealState.data === undefined ? (
        <Spinner label="Reading the reveal" />
      ) : (
        <RevealPage
          reveal={revealState.data}
          scores={scores}
          onVerify={() => {
            setView('verify');
          }}
        />
      )}
    </>
  );
}
