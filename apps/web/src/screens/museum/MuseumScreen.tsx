import { TIERS, lakeById, unpackOutcomeWord } from '@deeppull/game-data';
import {
  Badge,
  Button,
  CheckIcon,
  Notice,
  Row,
  RowList,
  Sheet,
  Spinner,
  TIER_TONES,
  tierLabel,
} from '@deeppull/ui';
import { useMemo, useState } from 'react';
import { isAddressEqual } from 'viem';

import { SHARED_LAKE_REFRESH_MS } from '../../app/config.ts';
import { usePlay } from '../../app/PlayContext.tsx';
import { useContractEvents } from '../../chain/event-log.ts';
import { useExhibits } from '../../chain/ExhibitProvider.tsx';
import { isBusy } from '../../chain/transaction-machine.ts';
import { useRecordBook } from '../../chain/use-record-book.ts';
import { useRoster, type MuseumView } from '../../chain/use-roster.ts';
import {
  catalogEntry,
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
import type { SheetPanelProps } from '../panels.ts';
import { RecordBookLag, RecordBookPending } from '../RecordBookStatus.tsx';
import { CatalogThumb } from '../thumbs.tsx';
import { Boards } from './Boards.tsx';
import { ExhibitStatus } from './ExhibitStatus.tsx';
import { anglerName, formatCount, formatMoment, recordName } from './exhibit-text.ts';
import { RegisterButton, RegisterConfirm, type PendingRegistration } from './RegisterButton.tsx';

const KINDS: readonly CollectionKind[] = ['item', 'container', 'hazard', 'content'];

const KIND_LABEL: Readonly<Record<CollectionKind, string>> = {
  item: 'Items',
  container: 'Containers',
  hazard: 'Hazards',
  content: 'Container contents',
};

type MuseumPage = 'finds' | 'collection' | 'boards';

const PAGE_LABEL: Readonly<Record<MuseumPage, string>> = {
  finds: 'Finds',
  collection: 'Collection',
  boards: 'Boards',
};

/** The points the new entries of a find earn. */
function freshPoints(find: Find, museum: MuseumView): number {
  return freshCodes(find, museum).reduce((sum, code) => sum + catalogEntry(code).points, 0);
}

/** The row of a find that can be registered, or that has to be opened first. */
function FindRow({
  find,
  points,
  onAsk,
}: {
  readonly find: Find;
  /** Points the find would earn; undefined while the collection is read. */
  readonly points: number | undefined;
  readonly onAsk: (pending: PendingRegistration) => void;
}) {
  const openPanel = usePlayerStore((store) => store.openPanel);
  const { record, entry, content, status } = find;
  const title = content === undefined ? entry.name : `${entry.name} with ${content.name}`;
  const tier = content?.tier ?? (entry.kind === 'item' ? entry.tier : undefined);
  const place = `${lakeById(record.lakeId).name}, ${formatCell(record.cell)}`;
  const note =
    status === 'openFirst' ? 'open it first' : status === 'soldClosed' ? 'sold closed' : undefined;
  return (
    <Row
      media={<CatalogThumb code={content?.code ?? entry.code} name={title} />}
      label={title}
      meta={
        <>
          {tier === undefined ? null : (
            <Badge tone={TIER_TONES[tier]}>{tierLabel(TIER_TONES[tier])}</Badge>
          )}{' '}
          {note === undefined ? place : `${place}, ${note}`}
        </>
      }
      value={points === undefined || points === 0 ? undefined : `+${points}`}
      unit={points === undefined || points === 0 ? undefined : 'pts'}
      action={
        status === 'openFirst' ? (
          <Button
            tone="quiet"
            aria-label="Go to the inventory"
            onClick={() => {
              openPanel('inventory');
            }}
          >
            Inventory
          </Button>
        ) : (
          <RegisterButton record={record} name={title} onAsk={onAsk} />
        )
      }
    />
  );
}

/** A registration that waits for its second step. */
function WaitingRow({ record }: { readonly record: OwnRecord }) {
  const { state, recordId, resume } = useExhibits();
  const busy = isBusy(state);
  const name = recordName(record) ?? 'A catch';
  const { code } = unpackOutcomeWord(record.outcome);
  return (
    <Row
      media={<CatalogThumb code={code} name={name} />}
      label={name}
      meta="Waiting for the curator"
      action={
        <Button
          tone="quiet"
          busy={busy && recordId === record.id}
          disabled={busy}
          aria-label={`Finish the registration of the ${name}`}
          onClick={() => {
            resume(record.id);
          }}
        >
          Finish
        </Button>
      }
    />
  );
}

/** Own finds to register: those that earn points first, then those already in the collection. */
function FindsPage({
  museum,
  onAsk,
}: {
  readonly museum: MuseumView | undefined;
  readonly onAsk: (pending: PendingRegistration) => void;
}) {
  const { profile } = usePlay();
  const book = useRecordBook();

  if (!book.ready) {
    return <RecordBookPending book={book} reading="Reading your catches" subject="Your catches" />;
  }

  const waiting = waitingExhibits(book.records);
  const finds = exhibitable(book.records, profile).map((find) => ({
    find,
    points: museum === undefined ? undefined : freshPoints(find, museum),
  }));
  // Finds that earn points, and closed containers that may, come first.
  const leading = finds.filter(({ find, points }) => points !== 0 || find.status === 'openFirst');
  const known = finds.filter(({ find, points }) => points === 0 && find.status !== 'openFirst');

  return (
    <>
      <RecordBookLag book={book} />
      {waiting.length === 0 && finds.length === 0 ? (
        <p className="dp-quiet">Nothing to register yet.</p>
      ) : null}
      {waiting.length === 0 && leading.length === 0 ? null : (
        <RowList label="Finds to register">
          {waiting.map((record) => (
            <WaitingRow key={record.id.toString()} record={record} />
          ))}
          {leading.map(({ find, points }) => (
            <FindRow key={find.record.id.toString()} find={find} points={points} onAsk={onAsk} />
          ))}
        </RowList>
      )}
      {known.length === 0 ? null : (
        <RowList label="Already in your collection">
          <Row
            label="Already in your collection"
            meta="No points, but they count for missions"
            value={known.length}
            details={
              <RowList label="Finds already in your collection">
                {known.map(({ find, points }) => (
                  <FindRow
                    key={find.record.id.toString()}
                    find={find}
                    points={points}
                    onAsk={onAsk}
                  />
                ))}
              </RowList>
            }
          />
        </RowList>
      )}
    </>
  );
}

/** The plaques of first discoveries, from public `Exhibited` events. */
function Plaques({ wallet }: { readonly wallet: `0x${string}` }) {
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

  if (exhibited.isError) {
    return <Notice tone="error">The plaques could not be read. Trying again.</Notice>;
  }
  if (plaques === undefined) return <Spinner label="Reading the plaques" />;
  if (plaques.length === 0) return <p className="dp-quiet">No plaque yet.</p>;
  return (
    <RowList label="Plaques">
      {plaques.map((plaque) => (
        <Row
          key={plaque.code}
          media={<CatalogThumb code={plaque.code} name={plaque.name} />}
          label={plaque.name}
          meta={`${anglerName(plaque.finder, wallet)}, ${formatMoment(plaque.at)}`}
          value={
            plaque.tier === undefined ? undefined : (
              <Badge tone={TIER_TONES[plaque.tier]}>{tierLabel(TIER_TONES[plaque.tier])}</Badge>
            )
          }
        />
      ))}
    </RowList>
  );
}

/** The own collection: points, tier sets, the 85 entries by kind, and the plaques. */
function CollectionPage({
  museum,
  wallet,
}: {
  readonly museum: MuseumView;
  readonly wallet: `0x${string}`;
}) {
  const counts = collectionCounts(museum);
  const entries = collectionOf(museum);
  return (
    <>
      <RowList label="Your collection">
        <Row label="Points" value={formatCount(museum.points)} />
        <Row label="Registered" value={`${counts.registered} / ${counts.total}`} />
      </RowList>

      <h3 className="dp-section">Tier sets</h3>
      <RowList label="Tier sets">
        {tierSets(museum).map((set) => (
          <Row
            key={set.tier}
            icon={set.complete ? <CheckIcon /> : undefined}
            label={<Badge tone={TIER_TONES[set.tier]}>{TIERS[set.tier].name}</Badge>}
            meta={set.complete ? `Complete, +${set.bonus} pts` : `Full set pays +${set.bonus} pts`}
            value={`${set.registered} / ${set.total}`}
          />
        ))}
      </RowList>

      <h3 className="dp-section">Entries</h3>
      <RowList label="Entries">
        {KINDS.map((kind) => (
          <Row
            key={kind}
            label={KIND_LABEL[kind]}
            value={`${counts.byKind[kind].registered} / ${counts.byKind[kind].total}`}
            details={
              <ul className="dp-entries">
                {entries
                  .filter((entry) => entry.kind === kind)
                  .map((entry) => (
                    <li
                      key={entry.code}
                      className={
                        entry.registered
                          ? 'dp-entry dp-entry--thumb dp-entry--done'
                          : 'dp-entry dp-entry--thumb'
                      }
                    >
                      <CatalogThumb
                        code={entry.code}
                        name={entry.name}
                        dimmed={!entry.registered}
                      />
                      <span className="dp-entry__text">
                        <span className="dp-entry__name">{entry.name}</span>
                        <span className="dp-entry__meta">
                          {entry.tier === undefined ? null : (
                            <Badge tone={TIER_TONES[entry.tier]}>
                              {tierLabel(TIER_TONES[entry.tier])}
                            </Badge>
                          )}{' '}
                          {entry.points} pts
                          {entry.registered ? <CheckIcon title="Registered" /> : null}
                        </span>
                      </span>
                    </li>
                  ))}
              </ul>
            }
          />
        ))}
      </RowList>

      <h3 className="dp-section">Plaques</h3>
      <Plaques wallet={wallet} />
    </>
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
 * The museum (PRD 8.13 and 8.15): the finds to register, the own collection with the plaques of
 * first discoveries, and the public Curator and Progress boards. A registration shows what
 * becomes public at the foot of the sheet before anything is sent.
 */
export function MuseumScreen({ open, onClose }: SheetPanelProps) {
  const { wallet } = usePlay();
  const roster = useRoster();
  const own = roster.data?.find((entry) => isAddressEqual(entry.player, wallet));
  const [page, setPage] = useState<MuseumPage>('finds');
  const [pending, setPending] = useState<PendingRegistration>();

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Museum"
      className="dp-sheet--wide"
      help="New entries earn points, and the first finder gets a plaque."
      footer={
        pending === undefined ? undefined : (
          <RegisterConfirm
            pending={pending}
            onDone={() => {
              setPending(undefined);
            }}
          />
        )
      }
    >
      <div className="dp-segments" role="group" aria-label="Museum pages">
        {(Object.keys(PAGE_LABEL) as MuseumPage[]).map((candidate) => (
          <Button
            key={candidate}
            tone="quiet"
            aria-pressed={candidate === page}
            onClick={() => {
              setPage(candidate);
            }}
          >
            {PAGE_LABEL[candidate]}
          </Button>
        ))}
      </div>
      <ExhibitStatus />
      {page === 'finds' ? <FindsPage museum={own?.museum} onAsk={setPending} /> : null}
      {page !== 'finds' && roster.isError ? (
        <Notice tone="error">The museum records could not be read. Trying again.</Notice>
      ) : null}
      {page !== 'finds' && !roster.isError && roster.data === undefined ? (
        <Spinner label="Reading the museum records" />
      ) : null}
      {page === 'collection' && roster.data !== undefined ? (
        <CollectionPage museum={own?.museum ?? NOTHING_REGISTERED} wallet={wallet} />
      ) : null}
      {page === 'boards' && roster.data !== undefined ? (
        <Boards roster={roster.data} wallet={wallet} />
      ) : null}
    </Sheet>
  );
}
