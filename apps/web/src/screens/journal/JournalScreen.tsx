import {
  Badge,
  Card,
  Meter,
  Notice,
  Panel,
  Spinner,
  TIER_TONES,
  type TierTone,
} from '@deeppull/ui';
import { useMemo } from 'react';

import { usePlay } from '../../app/PlayContext.tsx';
import { useContractEvents } from '../../chain/event-log.ts';
import { useRecordBook } from '../../chain/use-record-book.ts';
import { useRoster } from '../../chain/use-roster.ts';
import { badgesOf, bombKitSince, type BadgeState } from '../../knowledge/badges.ts';
import { journalOf, type JournalEntry, type JournalSubject } from '../../knowledge/journal.ts';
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

function foundText(count: number): string {
  return count === 1 ? 'Found once' : `Found ${count} times`;
}

/** One journal entry: a card once found, a dark silhouette before. */
function EntryTile({ entry }: { readonly entry: JournalEntry }) {
  const { entry: subject } = entry;
  if (!entry.found) {
    return (
      <article className="dp-journal__unknown" aria-label={`Entry ${subject.code}, not found yet`}>
        <span
          className={`dp-journal__silhouette dp-journal__silhouette--${subject.kind}`}
          aria-hidden="true"
        />
        <span className="dp-journal__number">No. {subject.code}</span>
        <span>Not found yet</span>
      </article>
    );
  }
  const tier = tierOf(subject);
  return (
    <Card
      title={subject.name}
      subtitle={foundText(entry.count)}
      level={4}
      {...(tier === undefined ? {} : { tier })}
    >
      {entry.registered ? <Badge tone="good">Registered</Badge> : undefined}
    </Card>
  );
}

/** One badge with its state in words: earned, not yet (with progress), or locked. */
function BadgeTile({ badge }: { readonly badge: BadgeState }) {
  const card = (
    <Card title={badge.title} subtitle={badge.condition} level={4}>
      {badge.earned ? (
        <Badge tone="good">Earned</Badge>
      ) : badge.locked ? (
        <div className="dp-stack">
          <Badge>Locked</Badge>
          <span className="dp-journal__hint">Comes with the open world</span>
        </div>
      ) : (
        <div className="dp-stack">
          <Badge>Not yet</Badge>
          {badge.progress === undefined ? null : (
            <Meter
              label="Progress"
              value={badge.progress.current}
              max={badge.progress.target}
              valueText={`${badge.progress.current} of ${badge.progress.target}`}
            />
          )}
        </div>
      )}
    </Card>
  );
  return badge.locked ? <div className="dp-journal__locked">{card}</div> : card;
}

/**
 * The journal (PRD 8.16 and 14): every item, container, hazard, and content the player found,
 * with its museum registration, then the badges. It reads the player's own decrypted records
 * and public data only, and shows nothing about anybody else.
 */
export function JournalScreen() {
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

  if (!book.ready) {
    return <RecordBookPending book={book} reading="Reading your journal" subject="Your journal" />;
  }

  const found = journal.filter((entry) => entry.found).length;
  const registered = journal.filter((entry) => entry.registered).length;
  const earned = badges.filter((badge) => badge.earned).length;

  return (
    <Panel title="Journal">
      <RecordBookLag book={book} />
      <p className="dp-journal__hint">
        Only you can see this journal. It is built from your own catches.
      </p>
      <Meter
        label="Entries found"
        value={found}
        max={journal.length}
        valueText={`${found} of ${journal.length}`}
      />
      <p>
        {registered === 0
          ? 'Nothing registered at the museum yet.'
          : `${registered} registered at the museum.`}
      </p>

      {SECTIONS.map((section) => {
        const entries = journal.filter((entry) => entry.entry.kind === section.kind);
        const foundHere = entries.filter((entry) => entry.found).length;
        return (
          <section key={section.kind} aria-label={section.title}>
            <h3 className="dp-section">
              {section.title} ({foundHere} of {entries.length})
            </h3>
            <div className="dp-journal__grid">
              {entries.map((entry) => (
                <EntryTile key={entry.entry.code} entry={entry} />
              ))}
            </div>
          </section>
        );
      })}

      <section aria-label="Badges">
        <h3 className="dp-section">
          Badges ({earned} of {badges.length})
        </h3>
        {kitFailed ? (
          <Notice tone="warning">
            Your Bomb Disposal Kit purchase could not be read, so Bomb Squad may count too few.
          </Notice>
        ) : null}
        {kitLoading ? (
          <Spinner label="Reading your badges" />
        ) : (
          <div className="dp-cards">
            {badges.map((badge) => (
              <BadgeTile key={badge.id} badge={badge} />
            ))}
          </div>
        )}
      </section>

      <section aria-label="Wildlife">
        <h3 className="dp-section">Wildlife</h3>
        <p className="dp-journal__hint">
          The animals you meet around the lakes will be logged here. The wildlife journal comes with
          the open world.
        </p>
      </section>
    </Panel>
  );
}
