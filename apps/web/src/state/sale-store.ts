import { create } from 'zustand';

/**
 * The records the merchant just sold on their own (`sellItems`, ADR 0019), for his reaction to
 * the sale (`systems/interaction/use-talk.ts`): a whole hold shows in the public cargo epoch, a
 * single record does not. Record ids are public (the `ItemsSold` event names them); what the
 * records hold stays in the record book, in memory.
 */
interface SaleState {
  readonly itemsSold: readonly bigint[];
  /** Notes records a confirmed sale marked sold, before the profile is read again. */
  readonly noteItemsSold: (recordIds: readonly bigint[]) => void;
  /** The noted records, once: the next reaction starts empty. */
  readonly takeItemsSold: () => readonly bigint[];
}

export const useSaleStore = create<SaleState>()((set, get) => ({
  itemsSold: [],
  noteItemsSold(recordIds) {
    if (recordIds.length > 0) set({ itemsSold: [...get().itemsSold, ...recordIds] });
  },
  takeItemsSold() {
    const taken = get().itemsSold;
    if (taken.length > 0) set({ itemsSold: [] });
    return taken;
  },
}));
