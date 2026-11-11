import { COLLECTION_SIZE, LAKE_IDS, TOOL_CLASSES, vehicleByClass } from '@deeppull/game-data';
import { LockIcon, Row, RowList } from '@deeppull/ui';
import { isAddressEqual } from 'viem';

import type { RosterEntry } from '../../chain/use-roster.ts';
import {
  collectionCounts,
  curatorBoard,
  progressBoard,
  type CollectionKind,
} from '../../knowledge/museum.ts';
import { anglerName, formatCount } from './exhibit-text.ts';

/**
 * The two public boards of PRD 8.15: museum points and progress. Both read public views only;
 * the Tycoon board of earnings stays encrypted until the season ends.
 */

export interface BoardsProps {
  /** Every registered player in registration order. */
  readonly roster: readonly RosterEntry[];
  readonly wallet: `0x${string}`;
}

const KIND_LABEL: Readonly<Record<CollectionKind, string>> = {
  item: 'Items',
  container: 'Containers',
  hazard: 'Hazards',
  content: 'Contents',
};

const KINDS = Object.keys(KIND_LABEL) as CollectionKind[];

/** The magnets of an angler in words: `Rope Magnet level 3, Winch Magnet level 1`. */
function magnetsText(levels: readonly number[]): string {
  const owned = TOOL_CLASSES.flatMap((toolClass) => {
    const level = levels[toolClass - 1] ?? 0;
    return level > 0 ? [`${vehicleByClass(toolClass).toolName} level ${level}`] : [];
  });
  return owned.length === 0 ? 'No magnet' : owned.join(', ');
}

/** The rank and the angler of a board row. */
function Ranked({ rank, name }: { readonly rank: number; readonly name: string }) {
  return (
    <>
      <span className="dp-rank">{rank}</span>
      {name}
    </>
  );
}

/** Museum points; a row opens on the collection by kind. A tie goes to who reached it first. */
export function CuratorBoard({ roster, wallet }: BoardsProps) {
  return (
    <RowList label="Curator board">
      {curatorBoard(roster).map((row) => {
        const entry = roster.find((candidate) => isAddressEqual(candidate.player, row.player));
        const counts = entry === undefined ? undefined : collectionCounts(entry.museum);
        return (
          <Row
            key={row.player}
            label={<Ranked rank={row.rank} name={anglerName(row.player, wallet)} />}
            meta={`${row.registered} / ${COLLECTION_SIZE} registered`}
            value={formatCount(row.points)}
            unit="pts"
            details={
              counts === undefined
                ? undefined
                : KINDS.map(
                    (kind) =>
                      `${KIND_LABEL[kind]} ${counts.byKind[kind].registered} / ${counts.byKind[kind].total}`,
                  ).join(', ')
            }
          />
        );
      })}
    </RowList>
  );
}

/** The biggest vehicle first, then magnet levels, lake permits, and casts. */
export function ProgressBoard({ roster, wallet }: BoardsProps) {
  return (
    <RowList label="Progress board">
      {progressBoard(roster).map((row) => (
        <Row
          key={row.player}
          label={<Ranked rank={row.rank} name={anglerName(row.player, wallet)} />}
          meta={`${row.vehicleClass === undefined ? 'No vehicle' : vehicleByClass(row.vehicleClass).name}, ${row.permits} / ${LAKE_IDS.length} permits`}
          value={formatCount(row.casts)}
          unit="casts"
          details={magnetsText(row.magnetLevels)}
        />
      ))}
    </RowList>
  );
}

/** Both public boards, and the one that stays secret until the end. */
export function Boards({ roster, wallet }: BoardsProps) {
  return (
    <>
      <h3 className="dp-section">Curator board</h3>
      <CuratorBoard roster={roster} wallet={wallet} />
      <h3 className="dp-section">Progress board</h3>
      <ProgressBoard roster={roster} wallet={wallet} />
      <RowList label="Tycoon board">
        <Row icon={<LockIcon />} label="Tycoon board" meta="Secret until the season ends" />
      </RowList>
    </>
  );
}
