import { COLLECTION_SIZE, LAKE_IDS, TOOL_CLASSES, vehicleByClass } from '@deeppull/game-data';
import { isAddressEqual } from 'viem';

import type { RosterEntry } from '../../chain/use-roster.ts';
import { curatorBoard, progressBoard } from '../../knowledge/museum.ts';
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

/** The magnets of an angler in words: `Rope magnet level 3, Winch magnet level 1`. */
function magnetsText(levels: readonly number[]): string {
  const owned = TOOL_CLASSES.flatMap((toolClass) => {
    const level = levels[toolClass - 1] ?? 0;
    return level > 0 ? [`${vehicleByClass(toolClass).toolName} level ${level}`] : [];
  });
  return owned.length === 0 ? 'None' : owned.join(', ');
}

function rowClass(player: `0x${string}`, wallet: `0x${string}`): string | undefined {
  return isAddressEqual(player, wallet) ? 'dp-table__row--self' : undefined;
}

export function CuratorBoard({ roster, wallet }: BoardsProps) {
  return (
    <div className="dp-table-wrap">
      <table className="dp-table">
        <caption>Museum points. A tie goes to the angler who reached the score first.</caption>
        <thead>
          <tr>
            <th scope="col">Rank</th>
            <th scope="col">Angler</th>
            <th scope="col">Points</th>
            <th scope="col">Registered</th>
          </tr>
        </thead>
        <tbody>
          {curatorBoard(roster).map((row) => (
            <tr key={row.player} className={rowClass(row.player, wallet)}>
              <td>{row.rank}</td>
              <th scope="row">{anglerName(row.player, wallet)}</th>
              <td>{formatCount(row.points)}</td>
              <td>
                {row.registered} of {COLLECTION_SIZE}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ProgressBoard({ roster, wallet }: BoardsProps) {
  return (
    <div className="dp-table-wrap">
      <table className="dp-table">
        <caption>The biggest vehicle first, then magnet levels, lake permits, and casts.</caption>
        <thead>
          <tr>
            <th scope="col">Rank</th>
            <th scope="col">Angler</th>
            <th scope="col">Vehicle</th>
            <th scope="col">Magnets</th>
            <th scope="col">Permits</th>
            <th scope="col">Casts</th>
          </tr>
        </thead>
        <tbody>
          {progressBoard(roster).map((row) => (
            <tr key={row.player} className={rowClass(row.player, wallet)}>
              <td>{row.rank}</td>
              <th scope="row">{anglerName(row.player, wallet)}</th>
              <td>
                {row.vehicleClass === undefined ? 'None' : vehicleByClass(row.vehicleClass).name}
              </td>
              <td>{magnetsText(row.magnetLevels)}</td>
              <td>
                {row.permits} of {LAKE_IDS.length}
              </td>
              <td>{formatCount(row.casts)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Both public boards with their headings. */
export function Boards({ roster, wallet }: BoardsProps) {
  return (
    <>
      <h3 className="dp-section">Curator board</h3>
      <CuratorBoard roster={roster} wallet={wallet} />
      <h3 className="dp-section">Progress board</h3>
      <ProgressBoard roster={roster} wallet={wallet} />
      <p className="dp-museum__note">
        The Tycoon board of earnings stays encrypted until the season ends.
      </p>
    </>
  );
}
