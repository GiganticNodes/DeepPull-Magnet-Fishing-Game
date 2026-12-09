import {
  Badge,
  CheckIcon,
  MuseumIcon,
  Notice,
  Row,
  RowList,
  Sheet,
  Spinner,
  TIER_TONES,
  tierLabel,
  type TierTone,
} from '@deeppull/ui';
import { useMemo } from 'react';

import './journal.css';

import { usePlay } from '../../app/PlayContext.tsx';
import { speciesThumbnail } from '../../assets/icons.ts';
import { useContractEvents } from '../../chain/event-log.ts';
import { useRecordBook } from '../../chain/use-record-book.ts';
import { useRoster } from '../../chain/use-roster.ts';
import { badgesOf, bombKitSince, type BadgeState } from '../../knowledge/badges.ts';
import { journalOf, type JournalEntry, type JournalSubject } from '../../knowledge/journal.ts';
import { wildlifeJournal, type WildlifeEntry } from '../../knowledge/wildlife.ts';
import { useWildlifeStore } from '../../state/wildlife-store.ts';
import type { SheetPanelProps } from '../panels.ts';
import { RecordBookLag, RecordBookPending } from '../RecordBookStatus.tsx';
import { SparkIcon } from '../icons.tsx';
import { CatalogThumb, ThingThumb } from '../thumbs.tsx';

/** The journal in groups of one kind, each in code order. */
const SECTIONS: readonly { readonly kind: JournalSubject['kind']; readonly title: string }[] = [
  { kind: 'item', title: 'Items' },
  { kind: 'container', title: 'Containers' },
  { kind: 'hazard', title: 'Hazards' },
  { kind: 'content', title: 'Container contents' },
];

/** A found entry: a small cream stone with its picture (style guide, Row). */
const FOUND_ENTRY_CLASS = 'dp-entry dp-entry--thumb dp-slab dp-slab--sm dp-slab--plain';

function tierOf(subject: JournalSubject): TierTone | undefined {
  return subject.kind === 'item' || subject.kind === 'content'
    ? TIER_TONES[subject.tier]
    : undefined;
}

/** One journal entry: its name and how often it was found, or a dark silhouette before. */
function EntryTile({ entry }: { readonly entry: JournalEntry }) {
  const { entry: subject } = entry;
  if (!entry.found) {
    return (
      <li className="dp-entry dp-entry--unknown">
        <span
          className={`dp-journal__silhouette dp-journal__silhouette--${subject.kind}`}
          aria-hidden="true"
        />
        <span className="dp-entry__meta">
          No. {subject.code}
          <span className="dp-sr-only">, not found yet</span>
        </span>
      </li>
    );
  }
  const tier = tierOf(subject);
  return (
    <li className={FOUND_ENTRY_CLASS}>
      <CatalogThumb code={subject.code} name={subject.name} />
      <span className="dp-entry__text">
        <span className="dp-entry__name">{subject.name}</span>
        <span className="dp-entry__meta">
          {tier === undefined ? null : <Badge tone={tier}>{tierLabel(tier)}</Badge>} {entry.count}{' '}
          found
          {entry.registered ? <MuseumIcon title="Registered at the museum" /> : null}
        </span>
      </span>
    </li>
  );
}

/** One species of the wildlife journal: its name once seen, else a shape and where to look. */
function SpeciesTile({ entry }: { readonly entry: WildlifeEntry }) {
  if (!entry.seen) {
    return (
      <li className="dp-entry dp-entry--unknown">
        <span className="dp-journal__silhouette dp-journal__silhouette--item" aria-hidden="true" />
        <span className="dp-entry__meta">
          {entry.hint}
          <span className="dp-sr-only">, not seen yet</span>
        </span>
      </li>
    );
  }
  return (
    <li className={`${FOUND_ENTRY_CLASS} dp-entry--done`}>
      <ThingThumb
        picture={speciesThumbnail(entry.species)}
        alt={entry.name}
        fallback={<SparkIcon />}
      />
      <span className="dp-entry__text">
        <span className="dp-entry__name">{entry.name}</span>
        <span className="dp-entry__meta">
          <CheckIcon title="Seen" />
        </span>
      </span>
    </li>
  );
}

/** One badge: earned, or how far along. */
function BadgeRow({ badge }: { readonly badge: BadgeState }) {
  const value = badge.earned
    ? 'Earned'
    : badge.progress === undefined
      ? 'Not yet'
      : `${badge.progress.current} / ${badge.progress.target}`;
  return (
    <Row
      icon={badge.earned ? <CheckIcon /> : undefined}
      label={badge.title}
      meta={badge.condition}
      value={value}
    />
  );
}

/**
 * The journal (PRD 8.16 and 14): every item, container, hazard, and content the player found,
 * with its museum registration, the species of the wildlife journal the player has seen, then
 * the badges. It reads the player's own decrypted records, the sightings of this browser, and
 * public data only, and shows nothing about anybody else.
 */
export function JournalScreen({ open, onClose }: SheetPanelProps) {
  const { wallet, profile } = usePlay();
  const book = useRecordBook();
  const roster = useRoster();
  // The kit's purchase time decides which hazards count for Bomb Squad.
  const kitOwned = profile.bombKit;
  const requested = useContractEvents(
    'PurchaseRequested',
    { player: wallet },
    { enabled: kitOwned },
  );
  const finalized = useContractEvents(
    'PurchaseFinalized',
    { player: wallet },
    { enabled: kitOwned },
  );

  const museum = roster.data?.find(
    (entry) => entry.player.toLowerCase() === wallet.toLowerCase(),
  )?.museum;
  const kitSince =
    requested.logs === undefined || finalized.logs === undefined
      ? undefined
      : bombKitSince(requested.logs, finalized.logs);
  const kitFailed = kitOwned && (requested.isError || finalized.isError);
  const kitLoading =
    kitOwned && !kitFailed && (requested.logs === undefined || finalized.logs === undefined);

  const journal = useMemo(() => journalOf(book.records, museum), [book.records, museum]);
  const seen = useWildlifeStore((state) => state.seen);
  const wildlife = useMemo(() => wildlifeJournal(seen), [seen]);
  const badges = useMemo(
    () =>
      badgesOf({
        records: book.records,
        scans: book.scans,
        magnetLevel: profile.magnetLevel,
        castsPerLake: profile.castsPerLake,
        bombKitSince: kitSince,
        wildlifeSeen: seen.size,
      }),
    [book.records, book.scans, profile.magnetLevel, profile.castsPerLake, kitSince, seen.size],
  );

  const found = journal.filter((entry) => entry.found).length;
  const registered = journal.filter((entry) => entry.registered).length;
  const earned = badges.filter((badge) => badge.earned).length;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Journal"
      className="dp-sheet--journal"
      help="Only you can see this journal: it is built from your own catches."
    >
      {book.ready ? (
        <>
          <RecordBookLag book={book} />
          <RowList label="Journal totals">
            <Row label="Found" value={`${found} / ${journal.length}`} />
            <Row label="Registered at the museum" value={registered} />
            <Row label="Badges" value={`${earned} / ${badges.length}`} />
          </RowList>

          <h3 className="dp-section">Entries</h3>
          <RowList label="Entries">
            {SECTIONS.map((section) => {
              const entries = journal.filter((entry) => entry.entry.kind === section.kind);
              const foundHere = entries.filter((entry) => entry.found).length;
              return (
                <Row
                  key={section.kind}
                  label={section.title}
                  value={`${foundHere} / ${entries.length}`}
                  details={
                    <ul className="dp-entries" aria-label={section.title}>
                      {entries.map((entry) => (
                        <EntryTile key={entry.entry.code} entry={entry} />
                      ))}
                    </ul>
                  }
                />
              );
            })}
            <Row
              label="Wildlife"
              value={`${wildlife.filter((entry) => entry.seen).length} / ${wildlife.length}`}
              details={
                <ul className="dp-entries" aria-label="Wildlife">
                  {wildlife.map((entry) => (
                    <SpeciesTile key={entry.species} entry={entry} />
                  ))}
                </ul>
              }
            />
          </RowList>

          <h3 className="dp-section">Badges</h3>
          {kitFailed ? (
            <Notice tone="warning">
              Your Bomb Disposal Kit purchase could not be read: Bomb Squad may count too few.
            </Notice>
          ) : null}
          {kitLoading ? (
            <Spinner label="Reading your badges" />
          ) : (
            <RowList label="Badges">
              {badges.map((badge) => (
                <BadgeRow key={badge.id} badge={badge} />
              ))}
            </RowList>
          )}
        </>
      ) : (
        <RecordBookPending book={book} reading="Reading your journal" subject="Your journal" />
      )}
    </Sheet>
  );
}
