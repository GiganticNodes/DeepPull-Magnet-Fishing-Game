import {
  Badge,
  CheckIcon,
  LockIcon,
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

import { usePlay } from '../../app/PlayContext.tsx';
import { useContractEvents } from '../../chain/event-log.ts';
import { useRecordBook } from '../../chain/use-record-book.ts';
import { useRoster } from '../../chain/use-roster.ts';
import { badgesOf, bombKitSince, type BadgeState } from '../../knowledge/badges.ts';
import { journalOf, type JournalEntry, type JournalSubject } from '../../knowledge/journal.ts';
import type { SheetPanelProps } from '../panels.ts';
import { RecordBookLag, RecordBookPending } from '../RecordBookStatus.tsx';

/** The journal in groups of one kind, each in code order. */
const SECTIONS: readonly { readonly kind: JournalSubject['kind']; readonly title: string }[] = [
  { kind: 'item', title: 'Items' },
  { kind: 'container', title: 'Containers' },
  { kind: 'hazard', title: 'Hazards' },
  { kind: 'content', title: 'Container contents' },
];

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
    <li className="dp-entry">
      <span className="dp-entry__name">{subject.name}</span>
      <span className="dp-entry__meta">
        {tier === undefined ? null : <Badge tone={tier}>{tierLabel(tier)}</Badge>} {entry.count}{' '}
        found
        {entry.registered ? <MuseumIcon title="Registered at the museum" /> : null}
      </span>
    </li>
  );
}

/** One badge: earned, how far along, or locked. */
function BadgeRow({ badge }: { readonly badge: BadgeState }) {
  const value = badge.earned
    ? 'Earned'
    : badge.locked
      ? 'Locked'
      : badge.progress === undefined
        ? 'Not yet'
        : `${badge.progress.current} / ${badge.progress.target}`;
  return (
    <Row
      icon={badge.earned ? <CheckIcon /> : badge.locked ? <LockIcon /> : undefined}
      label={badge.title}
      meta={badge.condition}
      value={value}
    />
  );
}

/**
 * The journal (PRD 8.16 and 14): every item, container, hazard, and content the player found,
 * with its museum registration, then the badges. It reads the player's own decrypted records
 * and public data only, and shows nothing about anybody else.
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
  const badges = useMemo(
    () =>
      badgesOf({
        records: book.records,
        scans: book.scans,
        magnetLevel: profile.magnetLevel,
        castsPerLake: profile.castsPerLake,
        bombKitSince: kitSince,
      }),
    [book.records, book.scans, profile.magnetLevel, profile.castsPerLake, kitSince],
  );

  const found = journal.filter((entry) => entry.found).length;
  const registered = journal.filter((entry) => entry.registered).length;
  const earned = badges.filter((badge) => badge.earned).length;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Journal"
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
            <Row icon={<LockIcon />} label="Wildlife" value="Locked" />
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
