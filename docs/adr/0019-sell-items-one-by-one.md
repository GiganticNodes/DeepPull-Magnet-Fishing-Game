# 0019: Sell items one by one, and keep "Sell all"

- Status: accepted
- Date: 2026-12-07

## Context

The merchant had one button, "Sell cargo", which called `sellCargo(vehicleClass)` and sold a vehicle's whole hold. The inventory lists every catch of a hold with its value, but the player could not choose: the developer found the single lump sale confusing and asked for checkboxes, a quick sale of one item, and "Sell all".

On chain a hold is an aggregate: an encrypted cargo weight and value per vehicle, a public cargo epoch, and cast records that remember the epoch they were caught in. A record does not store what it brought into the hold, and opening a container adds the content's value to the hold without keeping it on the record. The ACL matrix (PRD 12.3) must not change, so no new encrypted handle may be stored.

## Decision

**`sellItems(uint8 vehicleClass, uint256[] recordIds)`**, in Town, for an owned vehicle, during the season, paused or not (like `sellCargo`). Every record must be the caller's, in that hold (`WrongHold`), in the hold's current cargo epoch and not sold on its own before (`RecordSold`, which also refuses a record named twice). The batch holds 1 to `SELL_ITEMS_BATCH_MAX` = 8 records (`InvalidSaleBatch`). Each record is marked `sold` (public), and the sale emits `ItemsSold(player, vehicleClass, recordIds)`. `openContainer` refuses a sold record.

**What a record brought into its hold is derived, not stored.** The cast added a catch's weight and value, or, with the Bomb Disposal Kit, a hazard's bounty and no weight; opening added the content's value. So:

- From the outcome word (rule 7: no second lookup, the fields are already packed): a catch keeps its weight and value fields; a hazard keeps its value field when the kit was owned at the cast, nothing otherwise. The cast record now keeps a public `bombKit` flag: kit ownership is public, and it decides whether the bounty entered the hold. An outcome of zero (an empty cast, a stuck or a refused catch, Cargo Full) brings nothing, by construction.
- An opened record adds the value of its content, read with the select tree of PRD 12.4 from a generated table keyed by the content code (`ContainerTables.contentValueLowerBounds` and `contentValueWords`, 8 entries: code 0 and the Torn Treasure Map are worth nothing). The leaves are stored once in the constructor. The value cannot be unpacked from the outcome word, so this is the only lookup of the content value.
- Every share is an outcome-shaped word with the code cleared, so one `FHE.sum` adds the whole batch and one `FheLookup.unpack` splits the total into weight and value. The weights of one hold never exceed the hold's capacity (at most 4,000,000 g), which fits the 24 bit weight field: codegen fails when a cargo capacity does not (`checkCargoCapacities`).

The total goes to the coins and the lifetime earnings and is taken out of the hold's weight and value with saturating selects (rule 12). Every handle written is granted again as the matrix says: coins, earnings, cargo weight, and cargo value to the contract and the wallet. Nothing becomes publicly decryptable and nothing else is granted.

**Sell all stays `sellCargo`, and the two agree.** The hold always equals the sum of the shares of its unsold records of the current epoch, because `sellItems` takes out exactly what the cast and the opening put in. After some single sales, `sellCargo` sells what is left and moves the epoch on, which marks every remaining record as sold; a record sold on its own can be sold neither again nor by the epoch. A closed container sells for nothing either way, as before, and can no longer be opened; the client asks the player to open it first.

**Constant work.** For a given list of records the FHE operations depend only on public facts: the number of records, which of them were opened, and which were cast with the kit. A catch, a hazard, an empty cast, and a closed container cost the same (`HCU.md` measures them in one row each).

**Cap from the budgets.** Measured on the mock (`HCU.md`, `GAS.md`):

| Sale                               | HCU                  | Depth                | Gas                          |
| ---------------------------------- | -------------------- | -------------------- | ---------------------------- |
| One record, not opened             | 1.23 million (6.2%)  | 0.36 million (7.2%)  | 1.34 to 1.48 million (8.8%)  |
| One opened record                  | 2.14 million (10.7%) | 0.61 million (12.2%) | 2.36 to 2.54 million (15.1%) |
| 8 records, none opened             | 2.36 million (11.8%) | 0.50 million (9.9%)  | 3.39 million (20.2%)         |
| 8 opened records, the largest sale | 8.60 million (43.0%) | 0.69 million (13.7%) | 10.0 to 10.2 million (61.0%) |

8 keeps the worst case below half of both HCU limits and below the 5 x 5 scan, the largest transaction of the game (70% of the gas cap). The client splits a larger selection into batches of 8, sent one after another with the session key and shown as one action with one progress indicator.

`FHE.sum` comes from `@fhevm/solidity` 0.13.4 (`fheSum` of `@fhevm/host-contracts-cleartext` 0.13.1, priced by the number of 64 bit values: 139,000 HCU for up to 10 and 216,000 for up to 30, so a batch of 8 opened records, which sums 16 shares, pays the second price). The Sepolia smoke test must exercise `sellItems` before the season instances are deployed there.

## Privacy

Which records a player sold on their own becomes public, and when; what they held does not (type, weight, value, and the amount stay encrypted, and so does the coin balance). In practice a player sells real catches, so a sold record id says "this cast probably brought something home", and an unopened record left out of single sales hints at a container the player keeps for opening. Both are weaker than leaks the design already accepts: opening a record says the player believes it is a container (PRD 7.4), and a museum exhibit reveals the item itself. The hooked coin stays hidden, so a sold record of Quarry Lake does not tell whether the shared cell was emptied, and a private lake is fished by nobody else. The choice is the player's: "Sell all" (`sellCargo`) keeps the old privacy, revealing only that a hold was sold. PRD 7.4 lists the new row.

## Alternatives considered

- **Store each record's share as a handle** (or the content value at opening). Cheaper sales, but a new stored handle per record and a new row in the ACL matrix, which this change must not touch, and more gas on every cast.
- **Pack the content value into the content code.** The code is revealed on exhibit and verified by the reveal; changing its meaning would break both, and 13 bits of value do not fit next to the code in 16 bits.
- **Keep the hold as records only** (no aggregate). The cast's Cargo Full check needs the aggregate weight, and summing every record on each cast would make a cast's work grow with the hold.
- **Per-record additions instead of `FHE.sum`.** Measured first: 8 opened records then took 12.6 million HCU (63%) and 13.7 million gas (82%), which would have forced a cap of 4 or 5.
- **A cap by cost units** (an opened record counting as four). Would sell up to about 30 unopened records at once, but the rule is harder to explain and to test; a fixed count with client side batches is enough for a hold.
