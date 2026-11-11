import { LIVE_SEASON_SECONDS, PLAYER_CAP, SHOWCASE_SEASON_SECONDS } from '@deeppull/game-data';

/**
 * The window of a season instance: when it starts, when it ends, and how many players it takes.
 * The constructor of the game fixes all three for the life of the instance, so they are worked
 * out here once, from the chain time and the constants of `@deeppull/game-data`, and never typed
 * by hand (season operations plan, design ruling 1).
 */

/**
 * A season script stopped on purpose: a refused input or a state that forbids the step. The
 * scripts print its message alone, without the stack of an unexpected failure.
 */
export class SeasonScriptStop extends Error {
  override name = 'SeasonScriptStop';
}

/** The season instances of the submission (PRD sections 8.14 and 17). */
export const SEASON_NAMES = ['showcase', 'live'] as const;

export type SeasonName = (typeof SEASON_NAMES)[number];

/** The constructor arguments of one season instance. Times are Unix seconds. */
export interface SeasonWindow {
  /** First second of the season. */
  readonly seasonStart: bigint;
  /** First second after the season. */
  readonly seasonEnd: bigint;
  readonly playerCap: number;
}

/**
 * The window a deployment was started with, kept next to its Ignition journal so that a run that
 * was interrupted resumes with the same constructor arguments.
 */
export interface PendingSeason extends SeasonWindow {
  readonly season: SeasonName;
  /** The latest block when the deployment started: at or before the creation of the game. */
  readonly deployBlock: bigint;
}

const SEASON_LENGTHS: Readonly<Record<SeasonName, number>> = {
  showcase: SHOWCASE_SEASON_SECONDS,
  live: LIVE_SEASON_SECONDS,
};

export function isSeasonName(value: string): value is SeasonName {
  return (SEASON_NAMES as readonly string[]).includes(value);
}

/** Length of a season instance in seconds. */
export function seasonSeconds(season: SeasonName): bigint {
  return BigInt(SEASON_LENGTHS[season]);
}

/** A Unix time as an ISO 8601 text in UTC, without milliseconds. */
export function isoTime(seconds: bigint): string {
  return new Date(Number(seconds) * 1000).toISOString().replace('.000Z', 'Z');
}

const ISO_DATE =
  /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})(?:T(?<hour>\d{2}):(?<minute>\d{2})(?::(?<second>\d{2}))?(?<zone>Z|[+-]\d{2}:\d{2}))?$/;

/**
 * Reads `SEASON_START`: an ISO 8601 date (`2026-12-09`, midnight UTC) or a date and time with a
 * zone (`2026-12-09T12:00:00Z`, `2026-12-09T19:00+07:00`). A time without a zone is refused,
 * because it would depend on the clock settings of the machine that runs the deployment.
 *
 * @returns The Unix time in seconds.
 */
export function parseSeasonStart(text: string): bigint {
  const invalid = (): never => {
    throw new SeasonScriptStop(
      `SEASON_START must be an ISO date such as 2026-12-09 (midnight UTC) or a time with a zone such as 2026-12-09T12:00:00Z, not "${text}".`,
    );
  };
  const groups = ISO_DATE.exec(text.trim())?.groups;
  if (groups === undefined) return invalid();
  const field = (value: string | undefined): number => (value === undefined ? 0 : Number(value));
  const year = field(groups.year);
  const month = field(groups.month);
  const day = field(groups.day);
  const hour = field(groups.hour);
  const minute = field(groups.minute);
  const second = field(groups.second);
  if (hour > 23 || minute > 59 || second > 59) return invalid();

  let offsetSeconds = 0;
  const zone = groups.zone ?? 'Z';
  if (zone !== 'Z') {
    const offsetHours = Number(zone.slice(1, 3));
    const offsetMinutes = Number(zone.slice(4, 6));
    if (offsetHours > 23 || offsetMinutes > 59) return invalid();
    offsetSeconds = (zone.startsWith('-') ? -1 : 1) * (offsetHours * 3600 + offsetMinutes * 60);
  }

  const milliseconds = Date.UTC(year, month - 1, day, hour, minute, second);
  // Date.UTC rolls an impossible day over into the next month; refuse it instead.
  const check = new Date(milliseconds);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return invalid();
  }
  return BigInt(milliseconds / 1000 - offsetSeconds);
}

/** The start `SEASON_START` asks for, or undefined when it is not set. */
function requestedStart(environment: NodeJS.ProcessEnv): bigint | undefined {
  const text = environment.SEASON_START?.trim();
  return text === undefined || text === '' ? undefined : parseSeasonStart(text);
}

/**
 * The window of a new season instance. It starts at the chain time of the deployment, or later
 * when `SEASON_START` says so, and lasts `SHOWCASE_SEASON_SECONDS` or `LIVE_SEASON_SECONDS`. Every
 * season takes `PLAYER_CAP` players.
 *
 * @param season The season instance.
 * @param nowSeconds The timestamp of the latest block.
 * @param environment Where `SEASON_START` is read from.
 */
export function seasonWindow(
  season: SeasonName,
  nowSeconds: bigint,
  environment: NodeJS.ProcessEnv = process.env,
): SeasonWindow {
  const requested = requestedStart(environment);
  if (requested !== undefined && requested < nowSeconds) {
    throw new SeasonScriptStop(
      `SEASON_START ${isoTime(requested)} lies in the past: the chain time is ${isoTime(nowSeconds)}. A season can start after its deployment, never before it.`,
    );
  }
  const seasonStart = requested ?? nowSeconds;
  return { seasonStart, seasonEnd: seasonStart + seasonSeconds(season), playerCap: PLAYER_CAP };
}

/**
 * The window of a deployment that is resumed. A `SEASON_START` that asks for another start is
 * refused: the game may already be deployed with the stored window.
 */
export function resumedWindow(
  pending: PendingSeason,
  environment: NodeJS.ProcessEnv = process.env,
): SeasonWindow {
  const requested = requestedStart(environment);
  if (requested !== undefined && requested !== pending.seasonStart) {
    throw new SeasonScriptStop(
      `The ${pending.season} deployment was started with the season starting at ${isoTime(pending.seasonStart)}, and it resumes with that window. Unset SEASON_START (${isoTime(requested)}) to resume it.`,
    );
  }
  return {
    seasonStart: pending.seasonStart,
    seasonEnd: pending.seasonEnd,
    playerCap: pending.playerCap,
  };
}

/** Share of a season window after which resuming its deployment prints a warning. */
export const LATE_RESUME_SHARE = 0.25;

/**
 * Whether a resumed deployment still makes sense: `ended` when the stored window is over (the
 * season name would be spent on a season nobody can play), `late` when more than
 * `LATE_RESUME_SHARE` of it has passed, `ok` otherwise.
 */
export function resumeCheck(window: SeasonWindow, nowSeconds: bigint): 'ok' | 'late' | 'ended' {
  if (nowSeconds >= window.seasonEnd) return 'ended';
  const length = Number(window.seasonEnd - window.seasonStart);
  const passed = Number(nowSeconds - window.seasonStart);
  return length > 0 && passed / length > LATE_RESUME_SHARE ? 'late' : 'ok';
}

/** The text of the file that keeps a pending window. */
export function serializePendingSeason(pending: PendingSeason): string {
  const data = {
    season: pending.season,
    seasonStart: Number(pending.seasonStart),
    seasonEnd: Number(pending.seasonEnd),
    playerCap: pending.playerCap,
    deployBlock: Number(pending.deployBlock),
  };
  return `${JSON.stringify(data, null, 2)}\n`;
}

/**
 * Reads the file that keeps a pending window and checks it against the rules of the season, so
 * that a damaged or hand edited file can never become the window of a deployment.
 *
 * @param text Content of the file.
 * @param season The season being deployed.
 * @param source Path of the file, for the error message.
 */
export function parsePendingSeason(
  text: string,
  season: SeasonName,
  source: string,
): PendingSeason {
  const fail = (problem: string): never => {
    throw new SeasonScriptStop(`Pending season window ${source}: ${problem}.`);
  };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return fail('not valid JSON');
  }
  if (typeof data !== 'object' || data === null) return fail('not a JSON object');
  const fields = data as Record<string, unknown>;
  const whole = (name: string): bigint => {
    const value = fields[name];
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
      ? BigInt(value)
      : fail(`${name} must be a whole number`);
  };

  if (fields.season !== season) return fail(`it belongs to another season, not ${season}`);
  const seasonStart = whole('seasonStart');
  const seasonEnd = whole('seasonEnd');
  const deployBlock = whole('deployBlock');
  if (seasonEnd - seasonStart !== seasonSeconds(season)) {
    return fail(`the window does not last the ${season} season length`);
  }
  if (fields.playerCap !== PLAYER_CAP) return fail(`playerCap must be ${PLAYER_CAP}`);
  return { season, seasonStart, seasonEnd, playerCap: PLAYER_CAP, deployBlock };
}
