import { TIERS, lakeById } from '@deeppull/game-data';
import {
  Badge,
  Button,
  Card,
  Meter,
  Notice,
  Panel,
  Spinner,
  TIER_TONES,
  tierLabel,
} from '@deeppull/ui';
import { useMemo } from 'react';
import { isAddressEqual } from 'viem';

import { SHARED_LAKE_REFRESH_MS } from '../../app/config.ts';
import { usePlay } from '../../app/PlayContext.tsx';
import { useContractEvents } from '../../chain/event-log.ts';
import { useExhibits } from '../../chain/ExhibitProvider.tsx';
import { isBusy } from '../../chain/transaction-machine.ts';
import { useRecordBook } from '../../chain/use-record-book.ts';
import { useRoster, type MuseumView, type RosterEntry } from '../../chain/use-roster.ts';
import {
  collectionCounts,
  collectionOf,
  exhibitable,
  freshCodes,
  plaquesOf,
  tierSets,
  waitingExhibits,
  type CollectionKind,
  type Find,
} from '../../knowledge/museum.ts';
import { formatCell } from '../../lib/format.ts';
import { usePlayerStore } from '../../state/player-store.ts';
import type { OwnRecord } from '../../state/record-book.ts';
import { Boards } from './Boards.tsx';
import { anglerName, formatCount, formatMoment, recordName } from './exhibit-text.ts';
import { ExhibitStatus } from './ExhibitStatus.tsx';
import { RegisterButton } from './RegisterButton.tsx';

const KINDS: readonly CollectionKind[] = ['item', 'container', 'hazard', 'content'];

const KIND_LABEL: Readonly<Record<CollectionKind, string>> = {
  item: 'Items',
  container: 'Containers',
  hazard: 'Hazards',
  content: 'Container contents',
};

/** The card of a find that can be registered, or that has to be opened first. */
function FindCard({ find, fresh }: { readonly find: Find; readonly fresh: boolean | undefined }) {
  const openPanel = usePlayerStore((store) => store.openPanel);
  const { record, entry, content, status } = find;
  const title = content === undefined ? entry.name : `${entry.name} with ${content.name}`;
  const tier = content?.tier ?? (entry.kind === 'item' ? entry.tier : undefined);
  return (
    <Card
      title={title}
      subtitle={`${lakeById(record.lakeId).name}, cell ${formatCell(record.cell)}`}
      {...(tier === undefined ? {} : { tier: TIER_TONES[tier] })}
      level={4}
    >
      <div className="dp-stack">
        {fresh === undefined ? null : (
          <Badge tone={fresh ? 'good' : 'neutral'}>
            {fresh ? 'New for your collection' : 'In your collection already'}
          </Badge>
        )}
        {status === 'openFirst' ? (
          <>
            <span>
              Open it first: registered closed, its content can never be registered from this catch.
            </span>
            <Button
              tone="quiet"
              onClick={() => {
                openPanel('inventory');
              }}
            >
              Go to the inventory
            </Button>
          </>
        ) : (
          <>
            {status === 'soldClosed' ? (
              <span>It was sold closed, so it registers as the container only.</span>
            ) : null}
            <RegisterButton record={record} name={title} />
          </>
        )}
      </div>
    </Card>
  );
}

/** A registration that waits for its second step. */
function WaitingCard({ record }: { readonly record: OwnRecord }) {
  const { state, recordId, resume } = useExhibits();
  const busy = isBusy(state);
  return (
    <Card
      title={recordName(record) ?? 'A catch'}
      subtitle="Shown to the curator, waiting for the check"
      level={4}
    >
      <Button
        tone="quiet"
        busy={busy}
        onClick={() => {
          resume(record.id);
        }}
      >
        {busy && recordId === record.id ? 'Registering' : 'Finish the registration'}
      </Button>
    </Card>
  );
}

/** Own finds to register, with what registering makes public. */
function FindsSection({ museum }: { readonly museum: MuseumView | undefined }) {
  const { profile } = usePlay();
  const book = useRecordBook();

  if (book.failed) {
    return (
      <Notice tone="error">Your catches could not be read. Reload the page to try again.</Notice>
    );
  }
  if (!book.ready) return <Spinner label="Reading your catches" />;

  const waiting = waitingExhibits(book.records);
  const finds = exhibitable(book.records, profile).map((find) => ({
    find,
    fresh: museum === undefined ? undefined : freshCodes(find, museum).length > 0,
  }));
  // Finds that earn points, and closed containers that may, come first.
  const leading = finds.filter(({ find, fresh }) => fresh !== false || find.status === 'openFirst');
  const known = finds.filter(({ find, fresh }) => fresh === false && find.status !== 'openFirst');

  return (
    <section className="dp-stack dp-museum__section">
      <h3 className="dp-section">Finds to register</h3>
      <Notice tone="warning">
        Registering is free but public: everybody sees what you found, in which lake, and at which
        cell. Only entries new to your collection earn points.
      </Notice>
      {waiting.length === 0 ? null : (
        <div className="dp-cards dp-museum__wide">
          {waiting.map((record) => (
            <WaitingCard key={record.id.toString()} record={record} />
          ))}
        </div>
      )}
      {finds.length === 0 ? (
        <p>Nothing to register yet. Every catch and every lifted hazard can be shown here.</p>
      ) : null}
      {leading.length === 0 ? null : (
        <div className="dp-cards dp-museum__wide">
          {leading.map(({ find, fresh }) => (
            <FindCard key={find.record.id.toString()} find={find} fresh={fresh} />
          ))}
        </div>
      )}
      {known.length === 0 ? null : (
        <details className="dp-museum__wide">
          <summary>Finds already in your collection ({known.length})</summary>
          <p className="dp-museum__note">
            They earn no points, but a registration still counts for the daily mission.
          </p>
          <div className="dp-cards">
            {known.map(({ find, fresh }) => (
              <FindCard key={find.record.id.toString()} find={find} fresh={fresh} />
            ))}
          </div>
        </details>
      )}
    </section>
  );
}

/** The own collection: points, tier sets, and the 85 entries. */
function CollectionSection({ museum }: { readonly museum: MuseumView }) {
  const counts = collectionCounts(museum);
  const entries = collectionOf(museum);
  return (
    <section className="dp-stack dp-museum__section">
      <h3 className="dp-section">Your collection</h3>
      <p className="dp-museum__score">
        <strong>{formatCount(museum.points)} points</strong>, {counts.registered} of {counts.total}{' '}
        entries registered.
      </p>
      <div className="dp-museum__sets">
        {tierSets(museum).map((set) => (
          <Meter
            key={set.tier}
            label={`${TIERS[set.tier].name} items`}
            value={set.registered}
            max={set.total}
            valueText={
              set.complete
                ? `Complete: +${set.bonus} points`
                : `${set.registered} of ${set.total}, the full set pays ${set.bonus} points`
            }
          />
        ))}
      </div>
      {KINDS.map((kind) => (
        <details key={kind} className="dp-museum__wide">
          <summary>
            {KIND_LABEL[kind]}: {counts.byKind[kind].registered} of {counts.byKind[kind].total}
          </summary>
          <ul className="dp-collection">
            {entries
              .filter((entry) => entry.kind === kind)
              .map((entry) => (
                <li
                  key={entry.code}
                  className={
                    entry.registered
                      ? 'dp-collection__entry dp-collection__entry--registered'
                      : 'dp-collection__entry'
                  }
                >
                  <span className="dp-collection__name">{entry.name}</span>
                  <span className="dp-row">
                    {entry.tier === undefined ? null : (
                      <Badge tone={TIER_TONES[entry.tier]}>
                        {tierLabel(TIER_TONES[entry.tier])}
                      </Badge>
                    )}
                    <span>{entry.points} pts</span>
                  </span>
                  <span className="dp-collection__state">
                    {entry.registered ? 'Registered' : 'Not yet'}
                  </span>
                </li>
              ))}
          </ul>
        </details>
      ))}
    </section>
  );
}

/** The plaques of first discoveries, from public `Exhibited` events. */
function PlaquesSection({ wallet }: { readonly wallet: `0x${string}` }) {
  const exhibited = useContractEvents('Exhibited', undefined, {
    refetchInterval: SHARED_LAKE_REFRESH_MS,
  });
  const plaques = useMemo(
    () =>
      exhibited.logs === undefined
        ? undefined
        : plaquesOf(
            exhibited.logs.map((log) => ({
              player: log.args.player,
              recordId: log.args.recordId,
              code: log.args.code,
              contentCode: log.args.contentCode,
              firstDiscovery: log.args.firstDiscovery,
              at: log.time,
              block: log.blockNumber,
              index: log.logIndex,
            })),
          ),
    [exhibited.logs],
  );

  return (
    <section className="dp-stack dp-museum__section">
      <h3 className="dp-section">Plaques</h3>
      {exhibited.isError ? (
        <Notice tone="error">The plaques could not be read. Check your connection.</Notice>
      ) : plaques === undefined ? (
        <Spinner label="Reading the plaques" />
      ) : plaques.length === 0 ? (
        <p>No plaque yet. The first angler to register a find gets one.</p>
      ) : (
        <ul className="dp-plaques">
          {plaques.map((plaque) => (
            <li key={plaque.code} className="dp-plaque">
              <span className="dp-row">
                <strong>{plaque.name}</strong>
                {plaque.tier === undefined ? null : (
                  <Badge tone={TIER_TONES[plaque.tier]}>{tierLabel(TIER_TONES[plaque.tier])}</Badge>
                )}
              </span>
              <span className="dp-plaque__finder">
                First found by {anglerName(plaque.finder, wallet)}, {formatMoment(plaque.at)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The public collections of the other anglers: points and counts, nothing else. */
function OtherCollections({
  roster,
  wallet,
}: {
  readonly roster: readonly RosterEntry[];
  readonly wallet: `0x${string}`;
}) {
  const others = roster.filter((entry) => !isAddressEqual(entry.player, wallet));
  return (
    <section className="dp-stack dp-museum__section">
      <h3 className="dp-section">Other collections</h3>
      {others.length === 0 ? (
        <p>No other angler plays this season yet.</p>
      ) : (
        <div className="dp-table-wrap">
          <table className="dp-table">
            <caption>Registered entries of the other anglers.</caption>
            <thead>
              <tr>
                <th scope="col">Angler</th>
                <th scope="col">Points</th>
                {KINDS.map((kind) => (
                  <th key={kind} scope="col">
                    {KIND_LABEL[kind]}
                  </th>
                ))}
                <th scope="col">In all</th>
              </tr>
            </thead>
            <tbody>
              {others.map((entry) => {
                const counts = collectionCounts(entry.museum);
                return (
                  <tr key={entry.player}>
                    <th scope="row">{anglerName(entry.player, wallet)}</th>
                    <td>{formatCount(entry.museum.points)}</td>
                    {KINDS.map((kind) => (
                      <td key={kind}>
                        {counts.byKind[kind].registered} of {counts.byKind[kind].total}
                      </td>
                    ))}
                    <td>
                      {counts.registered} of {counts.total}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** A museum view for a wallet the roster does not list yet: nothing registered. */
const NOTHING_REGISTERED: MuseumView = {
  itemMask: 0n,
  contentMask: 0,
  points: 0,
  pointsReachedAt: 0n,
};

/**
 * The museum (PRD 8.13 and 8.15): the finds to register with what registering makes public,
 * the own collection, the plaques of first discoveries, the other anglers' collections, and
 * the Curator and Progress boards. Everything about other anglers is public.
 */
export function MuseumScreen() {
  const { wallet } = usePlay();
  const roster = useRoster();
  const own = roster.data?.find((entry) => isAddressEqual(entry.player, wallet));

  return (
    <Panel title="Museum">
      <ExhibitStatus />
      <p className="dp-museum__note">
        The curator certifies your finds. Every entry new to your collection earns points on the
        Curator board, and the first angler to register a find gets a plaque.
      </p>
      <FindsSection museum={own?.museum} />
      {roster.isError ? (
        <Notice tone="error">The museum records could not be read. Check your connection.</Notice>
      ) : roster.data === undefined ? (
        <Spinner label="Reading the museum records" />
      ) : (
        <>
          <CollectionSection museum={own?.museum ?? NOTHING_REGISTERED} />
          <PlaquesSection wallet={wallet} />
          <OtherCollections roster={roster.data} wallet={wallet} />
          <Boards roster={roster.data} wallet={wallet} />
        </>
      )}
    </Panel>
  );
}
