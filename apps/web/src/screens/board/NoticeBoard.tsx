import { Badge, Button, Card, Meter, Notice, Panel, Spinner } from '@deeppull/ui';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { PLAYER_REFRESH_MS, SHARED_LAKE_REFRESH_MS } from '../../app/config.ts';
import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { describeFailure } from '../../chain/errors.ts';
import { useContractEvents } from '../../chain/event-log.ts';
import { isBusy, runTransaction } from '../../chain/transaction-machine.ts';
import { useChainNow } from '../../chain/use-chain-now.ts';
import { usePlayerRefresh } from '../../chain/use-player.ts';
import { useTransactionMachine } from '../../chain/use-transaction.ts';
import { feedEntries, type FeedEntry, type FeedEvent } from '../../knowledge/feed.ts';
import {
  dailyMissions,
  missionDay,
  secondsUntilNextMissionDay,
  type DailyMission,
} from '../../knowledge/missions.ts';
import { formatCoins, formatDuration } from '../../lib/format.ts';

/** Lines of the public feed the board shows. */
const FEED_LENGTH = 30;

/** Every player's events, read again as often as the casts at the shared lake. */
const FEED_EVENTS = { refetchInterval: SHARED_LAKE_REFRESH_MS } as const;

/** The public mission state of the wallet on one day: the day snapshot and the claimed bits. */
function useMissionState(wallet: `0x${string}`, day: number) {
  const { client, instance } = useGame();
  return useQuery({
    queryKey: ['missions', instance.game, wallet, day],
    queryFn: async () => {
      const [snapshot, claimedMask] = await Promise.all([
        client.read('daySnapshotOf', [wallet]),
        client.read('missionClaimedOf', [wallet, day]),
      ]);
      return { snapshot, claimedMask };
    },
    refetchInterval: PLAYER_REFRESH_MS,
  });
}

/** Where a log sits in the chain, and whose it is. */
function logged(log: {
  readonly blockNumber: bigint;
  readonly logIndex: number;
  readonly time: number;
  readonly args: { readonly player: string };
}) {
  return { block: log.blockNumber, index: log.logIndex, at: log.time, player: log.args.player };
}

/** The feed lines of every player, from public events only (PRD 13.6). */
function useFeed(wallet: string): {
  readonly entries: readonly FeedEntry[] | undefined;
  readonly isError: boolean;
} {
  const registered = useContractEvents('PlayerRegistered', undefined, FEED_EVENTS);
  const requested = useContractEvents('PurchaseRequested', undefined, FEED_EVENTS);
  const finalized = useContractEvents('PurchaseFinalized', undefined, FEED_EVENTS);
  const exhibited = useContractEvents('Exhibited', undefined, FEED_EVENTS);
  const claimed = useContractEvents('MissionClaimed', undefined, FEED_EVENTS);

  const entries = useMemo(() => {
    if (
      registered.logs === undefined ||
      requested.logs === undefined ||
      finalized.logs === undefined ||
      exhibited.logs === undefined ||
      claimed.logs === undefined
    ) {
      return undefined;
    }
    const events: FeedEvent[] = [
      ...registered.logs.map((log) => ({ ...logged(log), kind: 'registered' as const })),
      ...requested.logs.map((log) => ({
        ...logged(log),
        kind: 'purchaseRequested' as const,
        purchaseId: log.args.purchaseId,
        sku: log.args.sku,
      })),
      ...finalized.logs.map((log) => ({
        ...logged(log),
        kind: 'purchaseFinalized' as const,
        purchaseId: log.args.purchaseId,
        success: log.args.success,
      })),
      ...exhibited.logs.map((log) => ({
        ...logged(log),
        kind: 'exhibited' as const,
        code: log.args.code,
        contentCode: log.args.contentCode,
        firstDiscovery: log.args.firstDiscovery,
      })),
      ...claimed.logs.map((log) => ({
        ...logged(log),
        kind: 'missionClaimed' as const,
        day: log.args.day,
        missionIndex: log.args.index,
        reward: log.args.reward,
      })),
    ];
    return feedEntries(events, wallet, FEED_LENGTH);
  }, [registered.logs, requested.logs, finalized.logs, exhibited.logs, claimed.logs, wallet]);

  const isError =
    registered.isError ||
    requested.isError ||
    finalized.isError ||
    exhibited.isError ||
    claimed.isError;
  return { entries, isError };
}

/** One mission of the day with its progress and the claim. */
function MissionCard({
  entry,
  claiming,
  busy,
  onClaim,
}: {
  readonly entry: DailyMission;
  /** True while this mission's claim is on its way. */
  readonly claiming: boolean;
  /** True while any claim is on its way. */
  readonly busy: boolean;
  readonly onClaim: (entry: DailyMission) => void;
}) {
  const { title, target } = entry.mission;
  const shown = Math.min(entry.progress, target);
  const reward = formatCoins(BigInt(entry.reward));
  return (
    <Card title={title} subtitle={`Reward: ${reward} coins`} level={4}>
      <div className="dp-stack">
        <Meter
          label="Progress today"
          value={shown}
          max={target}
          valueText={`${shown} of ${target}`}
        />
        {entry.claimed ? <Badge tone="good">Claimed</Badge> : null}
        {!entry.claimed && entry.done ? (
          <Button
            busy={claiming}
            disabled={busy}
            aria-label={`Claim ${reward} coins for the mission ${title}`}
            onClick={() => {
              onClaim(entry);
            }}
          >
            Claim {reward} coins
          </Button>
        ) : null}
      </div>
    </Card>
  );
}

/** How long ago a feed line happened: `5 min ago`. */
function age(at: number, now: number): string {
  return now - at < 1 ? 'just now' : `${formatDuration(now - at)} ago`;
}

/**
 * The notice board in Town (PRD 8.17 and 13.6): the three missions of the UTC day, measured
 * against public counters like the contract measures them, and the public feed of every
 * player. A claim is one transaction of the session key.
 */
export function NoticeBoard() {
  const { client } = useGame();
  const { wallet, account, profile } = usePlay();
  const now = useChainNow();
  const refresh = usePlayerRefresh();
  const { state, machine } = useTransactionMachine();
  const [claiming, setClaiming] = useState<DailyMission>();
  const day = missionDay(now);
  const missionState = useMissionState(wallet, day);
  const feed = useFeed(wallet);

  const missions =
    missionState.data === undefined
      ? undefined
      : dailyMissions(
          day,
          profile,
          missionState.data.snapshot,
          missionState.data.claimedMask,
          profile.magnetLevel,
        );

  const claim = async (entry: DailyMission): Promise<void> => {
    setClaiming(entry);
    await runTransaction(machine, {
      action: 'claimMission',
      submit: () => client.write(account, 'claimMission', [day, entry.index]),
      confirm: (hash) => client.confirm(hash),
      describeFailure,
    });
    await refresh();
  };

  const busy = isBusy(state);
  return (
    <Panel title="Notice board">
      <section aria-label="Missions of the day">
        <h3 className="dp-section">Today's missions</h3>
        <p>
          The kid pins up three new missions every day at 00:00 UTC. The next ones come in{' '}
          {formatDuration(secondsUntilNextMissionDay(now))}.
        </p>
        {missions === undefined && missionState.isError ? (
          <Notice tone="error">The missions could not be read. The board tries again soon.</Notice>
        ) : null}
        {missions === undefined && !missionState.isError ? (
          <Spinner label="Reading today's missions" />
        ) : null}
        {missions === undefined ? null : (
          <div className="dp-cards">
            {missions.map((entry) => (
              <MissionCard
                key={`${day}-${entry.index}`}
                entry={entry}
                claiming={busy && claiming?.index === entry.index}
                busy={busy}
                onClaim={(chosen) => void claim(chosen)}
              />
            ))}
          </div>
        )}
        {state.phase === 'done' && claiming !== undefined ? (
          <Notice tone="success">
            Mission done: {formatCoins(BigInt(claiming.reward))} coins went to your balance.
          </Notice>
        ) : null}
        {state.failure === undefined ? null : (
          <Notice tone="error">
            {state.failure.message} {state.failure.hint}
          </Notice>
        )}
      </section>

      <section aria-label="Around town">
        <h3 className="dp-section">Around town</h3>
        {feed.isError ? (
          <Notice tone="error">The news could not be read. The board tries again soon.</Notice>
        ) : null}
        {feed.entries === undefined && !feed.isError ? <Spinner label="Reading the news" /> : null}
        {feed.entries?.length === 0 ? <p>Nothing new around town yet.</p> : null}
        {feed.entries !== undefined && feed.entries.length > 0 ? (
          <ol className="dp-feed">
            {feed.entries.map((entry) => (
              <li key={entry.key} className="dp-feed__entry">
                <span>{entry.text}</span>
                <time className="dp-feed__age" dateTime={new Date(entry.at * 1_000).toISOString()}>
                  {age(entry.at, now)}
                </time>
              </li>
            ))}
          </ol>
        ) : null}
      </section>
    </Panel>
  );
}
