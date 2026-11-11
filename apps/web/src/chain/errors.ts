import type { TransactionFailure } from './transaction-machine.ts';

/**
 * Turns what a chain call threw into a reason for the player. Contract errors carry public
 * facts only, so naming them leaks nothing. Raw error text never reaches the screen: it can
 * hold RPC addresses and it helps nobody.
 */

interface Wording {
  readonly message: string;
  readonly hint?: string;
}

/** Words for the custom errors of `IDeepPullGame`, by error name. */
const REVERT_WORDING: Readonly<Record<string, Wording>> = {
  GamePaused: { message: 'The game is paused for the moment.', hint: 'Try again shortly.' },
  SeasonNotStarted: { message: 'This season has not started yet.' },
  SeasonEnded: { message: 'This season is over.' },
  TablesNotReady: { message: 'This season is still being set up.' },
  AlreadyRegistered: { message: 'This wallet already plays in this season.' },
  PlayerCapReached: { message: 'This season is full.' },
  NotAPlayer: {
    message: 'This account is not playing in this season.',
    hint: 'Register with your wallet, or renew the session key.',
  },
  WalletOnly: { message: 'Only the wallet itself can do this.' },
  InvalidSessionKey: { message: 'This session key cannot be used.' },
  InvalidSessionExpiry: { message: 'A session lasts at most 30 days.' },
  GasForwardFailed: { message: 'The gas money could not be sent to the session key.' },
  NotArrived: { message: 'You are still on the road.', hint: 'Wait until you arrive.' },
  SameLocation: { message: 'You are already there.' },
  UnknownLocation: { message: 'There is no such place.' },
  VehicleNotOwned: { message: 'You do not own this vehicle.' },
  VehicleChangeOutsideTown: { message: 'Vehicles are changed at the garage in Town.' },
  PermitMissing: {
    message: 'You have no permit for this lake.',
    hint: 'Buy the permit from the merchant in Town.',
  },
  VehicleNotAllowed: { message: 'The road to this lake does not take this vehicle.' },
  NotEnoughFuel: {
    message: 'The tank does not hold enough fuel for this trip.',
    hint: 'Refuel in Town, or call the tow truck.',
  },
  NotAtLake: { message: 'You are not at a lake.' },
  TowNotNeeded: { message: 'The tank still covers the way back to Town.' },
  ToolNotOwned: { message: 'You do not own this magnet.' },
  ToolNeedsItsVehicle: { message: 'This magnet works from its own vehicle only.' },
  ToolNotAllowed: { message: 'This magnet cannot be used at this lake.' },
  UnknownCell: { message: 'There is no such spot on the lake.' },
  CableTooShort: {
    message: 'Your cable does not reach this part of the lake.',
    hint: 'Buy a longer cable at the workshop.',
  },
  CellCoolingDown: {
    message: 'The water at this spot is still murky.',
    hint: 'Cast at another cell, or wait for the cooldown.',
  },
  CastTooSoon: { message: 'The line is still coming in.', hint: 'Cast again in a moment.' },
  NotInTown: { message: 'You have to be in Town for this.' },
  PurchasePending: { message: 'Your last purchase is still being checked.' },
  NoSuchPurchase: { message: 'This purchase was already completed.' },
  UnknownSku: { message: 'This is not for sale.' },
  InvalidQuantity: { message: 'This amount cannot be bought.' },
  PrerequisiteMissing: {
    message: 'You cannot buy this yet, or you own it already.',
    hint: 'Upgrades are bought in order.',
  },
  UnknownRecord: { message: 'There is no such catch in your records.' },
  RecordSold: { message: 'This catch was sold with its cargo.' },
  AlreadyOpened: { message: 'This container is open already.' },
  DetectorNotOwned: { message: 'You have no metal detector.', hint: 'The workshop sells one.' },
  NoScanCharge: { message: 'The detector is out of charge.', hint: 'It recharges by itself.' },
  MapsNotAllowedHere: { message: 'Treasure maps do not work at Quarry Lake.' },
  WrongMissionDay: { message: 'This mission was for another day.' },
  UnknownMission: { message: 'There is no such mission today.' },
  MissionAlreadyClaimed: { message: 'You claimed this mission already.' },
  MissionNotComplete: { message: 'This mission is not done yet.' },
  UnknownCosmeticSlot: { message: 'There is no such place to wear this.' },
  CosmeticNotOwned: { message: 'You do not own this item.' },
  CosmeticDoesNotFit: { message: 'This item does not go there.' },
  AlreadyExhibited: { message: 'This find was shown to the curator already.' },
  ExhibitNotRequested: { message: 'This registration was completed already.' },
  SeasonNotOver: { message: 'The reveal opens when the season is over.' },
  ScoresAlreadyRevealed: { message: 'The scores were revealed already.' },
  ScoresNotRevealed: { message: 'The scores have not been revealed yet.' },
  ScoresAlreadyPublished: { message: 'The scores were published already.' },
  InvalidRevealBatch: { message: 'A reveal covers 1 to 40 records.' },
  RevealOutOfOrder: {
    message: 'Records are revealed in order.',
    hint: 'Somebody revealed some at the same time. Try again.',
  },
  NothingToReveal: { message: 'Every record of this player is revealed already.' },
  RecordNotRevealed: { message: 'This record has not been revealed yet.' },
};

/** The parts of an error this module reads. Every field is optional: errors come in all shapes. */
interface ErrorLike {
  readonly name?: unknown;
  readonly code?: unknown;
  readonly cause?: unknown;
  readonly data?: { readonly errorName?: unknown } | null;
}

/** EIP-1193 code of a request the user declined. */
const USER_REJECTED_CODE = 4001;
const MAX_CAUSE_DEPTH = 10;

/** The error and its causes, outermost first. */
function causeChain(error: unknown): ErrorLike[] {
  const chain: ErrorLike[] = [];
  let current = error;
  while (typeof current === 'object' && current !== null && chain.length < MAX_CAUSE_DEPTH) {
    chain.push(current);
    current = (current as ErrorLike).cause;
  }
  return chain;
}

export function describeFailure(error: unknown): TransactionFailure {
  const chain = causeChain(error);

  for (const link of chain) {
    const errorName = link.data?.errorName;
    if (link.name === 'ContractFunctionRevertedError' && typeof errorName === 'string') {
      const wording = REVERT_WORDING[errorName];
      return wording === undefined
        ? { code: errorName, message: `The game refused this action (${errorName}).` }
        : { code: errorName, ...wording };
    }
  }
  if (chain.some((l) => l.name === 'UserRejectedRequestError' || l.code === USER_REJECTED_CODE)) {
    return { code: 'Rejected', message: 'The wallet request was declined.' };
  }
  if (chain.some((link) => link.name === 'InsufficientFundsError')) {
    return {
      code: 'OutOfGas',
      message: 'The account that sends your moves is out of gas money.',
      hint: 'Top up the session key from your wallet.',
    };
  }
  return { code: 'Unknown', message: 'Something went wrong. Nothing was changed.' };
}
