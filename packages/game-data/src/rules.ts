const SECONDS_PER_DAY = 24 * 60 * 60;

/** Coins a player holds after registration (PRD 6). */
export const STARTING_COINS = 50;

/** Registered players per season instance (PRD 3). */
export const PLAYER_CAP = 32;

/** A session key may be authorized at most this far ahead (PRD 8.1). */
export const SESSION_MAX_SECONDS = 30 * SECONDS_PER_DAY;

/** Cast records that one `revealRecords` call may reveal (PRD 8.14). */
export const RECORD_REVEAL_BATCH_MAX = 40;

/**
 * Cast records that one `sellItems` call may sell (PRD 8.7, ADR 0019). The cap keeps the worst
 * case, every record opened, within the HCU and gas budgets of PRD 12.7 and 12.8; the client
 * splits a larger selection into several calls.
 */
export const SELL_ITEMS_BATCH_MAX = 8;

/** Length of the live season (PRD 8.14). */
export const LIVE_SEASON_SECONDS = 30 * SECONDS_PER_DAY;

/** Length of the showcase season (PRD 8.14). */
export const SHOWCASE_SEASON_SECONDS = 2 * SECONDS_PER_DAY;
