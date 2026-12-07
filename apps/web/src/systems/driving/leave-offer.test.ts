import { describe, expect, it } from 'vitest';

import { LEAVE_GUARD_MS, LEAVE_SPEED, canLeave, useLeaveOfferStore } from './leave-offer.ts';

const PARKED_AT_THE_WHEEL = {
  driving: true,
  onTrip: false,
  boarding: false,
  speed: 0,
  sinceDrivingMs: 5_000,
};

describe('getting out with the vehicle key', () => {
  it('gets out at the wheel of a vehicle that stands still', () => {
    expect(canLeave(PARKED_AT_THE_WHEEL)).toBe(true);
    expect(canLeave({ ...PARKED_AT_THE_WHEEL, speed: -LEAVE_SPEED })).toBe(true);
  });

  it('waits for the vehicle to stop, the trip to end, and the clip to finish', () => {
    expect(canLeave({ ...PARKED_AT_THE_WHEEL, speed: LEAVE_SPEED + 0.1 })).toBe(false);
    expect(canLeave({ ...PARKED_AT_THE_WHEEL, onTrip: true })).toBe(false);
    expect(canLeave({ ...PARKED_AT_THE_WHEEL, boarding: true })).toBe(false);
    expect(canLeave({ ...PARKED_AT_THE_WHEEL, driving: false })).toBe(false);
  });

  it('takes the press that got in for the same press', () => {
    expect(canLeave({ ...PARKED_AT_THE_WHEEL, sinceDrivingMs: LEAVE_GUARD_MS - 1 })).toBe(false);
    expect(canLeave({ ...PARKED_AT_THE_WHEEL, sinceDrivingMs: LEAVE_GUARD_MS })).toBe(true);
  });

  it('writes the prompt store only on a change', () => {
    const store = useLeaveOfferStore;
    let writes = 0;
    const stop = store.subscribe(() => {
      writes += 1;
    });
    store.getState().setOffered(true);
    store.getState().setOffered(true);
    store.getState().setOffered(false);
    expect(writes).toBe(2);
    stop();
  });
});
