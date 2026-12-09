// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint32, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {Catalog} from "../generated/Catalog.sol";
import {ContainerTables} from "../generated/ContainerTables.sol";
import {IDeepPullGame} from "../interfaces/IDeepPullGame.sol";
import {DayCounters} from "../libraries/DayCounters.sol";
import {FheLookup} from "../libraries/FheLookup.sol";
import {GameTypes} from "../libraries/GameTypes.sol";

/// @title Selling and purchases
/// @notice Sells a cargo, whole or record by record, for encrypted coins and runs the two step
/// purchase (PRD 8.7 and 8.8). Runs through delegatecall from `DeepPullGame`, so storage and ACL
/// ownership stay there.
/// @dev The cargo of a hold is the sum of what its unsold records of the current cargo epoch
/// brought in: the cast adds the catch (or, with the Bomb Disposal Kit, the bounty of a hazard
/// that went off), and opening adds the content. `sellItems` takes exactly that share of each
/// record out again, so the aggregate and the records always agree, and `sellCargo` sells what is
/// left (ADR 0019).
///
/// A purchase has a public effect that depends on an encrypted balance, so it reveals one
/// success flag: the flag is marked publicly decryptable at request time, and the finalization
/// checks the KMS proof against the handle it reads from storage.
library ShopLogic {
    /// @dev The weight and value fields of an outcome word: what a catch brings into the hold.
    uint64 private constant CATCH_MASK = type(uint64).max << FheLookup.GRAMS_SHIFT;

    /// @dev The value field of an outcome word: what a hazard defused with the kit brings in.
    uint64 private constant BOUNTY_MASK = type(uint64).max << FheLookup.VALUE_SHIFT;

    /// @notice Sells the whole cargo of one owned vehicle. The work is two additions, whatever the
    /// cargo holds. The game calls it during the season only, paused or not.
    /// @param s The game storage.
    /// @param wallet The player.
    /// @param vehicleClass Vehicle whose cargo is sold, 1 to 4.
    function sellCargo(GameTypes.State storage s, address wallet, uint8 vehicleClass) external {
        GameTypes.PlayerPublic storage player = s.players[wallet];
        _requireInTown(player);
        uint8 slot = _ownedSlot(player, vehicleClass);

        GameTypes.PlayerSecret storage secret = s.secrets[wallet];
        euint64 value = secret.cargoValue[slot];
        euint64 coins = FHE.add(secret.coins, value);
        euint64 earnings = FHE.add(secret.lifetimeEarnings, value);
        secret.coins = coins;
        secret.lifetimeEarnings = earnings;
        FHE.allowThis(coins);
        FHE.allow(coins, wallet);
        FHE.allowThis(earnings);
        FHE.allow(earnings, wallet);

        // An uninitialized handle means zero: the hold is empty again.
        secret.cargoGrams[slot] = euint32.wrap(0);
        secret.cargoValue[slot] = euint64.wrap(0);

        // Records of the old epoch are sold: their containers can no longer be opened.
        player.cargoEpoch[slot] += 1;
        player.sales += 1;
        emit IDeepPullGame.CargoSold(wallet, vehicleClass, player.cargoEpoch[slot]);
    }

    /// @notice Sells chosen records of one owned vehicle's hold (ADR 0019). Each record must be the
    /// player's, in that hold, in its current cargo epoch, and not sold before. Its share of the
    /// cargo goes to the coins and the lifetime earnings and leaves the hold's weight and value.
    /// @dev Constant work: for a given list of records the FHE operations depend only on public
    /// flags of each record (opened, kit owned at the cast), never on what it holds. A record that
    /// brought nothing into the hold (an empty cast, a stuck or a refused catch, a hazard without
    /// the kit) has a share of zero by construction; a closed container sells for nothing, as it
    /// does in `sellCargo`, and can no longer be opened.
    /// @param s The game storage.
    /// @param wallet The player.
    /// @param vehicleClass Vehicle whose hold the records are in, 1 to 4.
    /// @param recordIds The records to sell, at most `Catalog.SELL_ITEMS_BATCH_MAX`.
    function sellItems(
        GameTypes.State storage s,
        address wallet,
        uint8 vehicleClass,
        uint256[] calldata recordIds
    ) external {
        GameTypes.PlayerPublic storage player = s.players[wallet];
        _requireInTown(player);
        uint8 slot = _ownedSlot(player, vehicleClass);
        uint256 count = recordIds.length;
        if (count == 0 || count > Catalog.SELL_ITEMS_BATCH_MAX) revert IDeepPullGame.InvalidSaleBatch(count);

        euint64 sold = _sum(_takeRecords(s, wallet, vehicleClass, player.cargoEpoch[slot], recordIds));
        (, euint32 weight, euint64 value) = FheLookup.unpack(sold);
        _settleSale(s, wallet, slot, value, weight);

        player.sales += 1;
        emit IDeepPullGame.ItemsSold(wallet, vehicleClass, recordIds);
    }

    /// @notice First step of a purchase: checks the public prerequisites, takes the price when the
    /// balance covers it, and reveals whether it did.
    /// @param s The game storage.
    /// @param wallet The player.
    /// @param sku What to buy.
    /// @param quantity 1, or the number of fuel units.
    function requestPurchase(GameTypes.State storage s, address wallet, uint16 sku, uint16 quantity) external {
        GameTypes.PlayerPublic storage player = s.players[wallet];
        _requireInTown(player);
        if (s.pendingPurchase[wallet].exists) revert IDeepPullGame.PurchasePending();
        (uint64 unitPrice, bool sold) = Catalog.skuPrice(sku);
        if (!sold) revert IDeepPullGame.UnknownSku(sku);
        _checkPrerequisite(player, sku, quantity);
        uint64 price = unitPrice * quantity;

        // The balance never underflows: the price is subtracted only when it is covered.
        GameTypes.PlayerSecret storage secret = s.secrets[wallet];
        ebool ok = FHE.ge(secret.coins, price);
        euint64 coins = FHE.select(ok, FHE.sub(secret.coins, price), secret.coins);
        secret.coins = coins;
        FHE.allowThis(coins);
        FHE.allow(coins, wallet);

        uint64 purchaseId = ++s.purchaseCount[wallet];
        s.pendingPurchase[wallet] = GameTypes.PendingPurchase({
            exists: true,
            id: purchaseId,
            sku: sku,
            quantity: quantity,
            ok: ok
        });
        // ACL matrix: the success flag is public from the request on, and nothing else is.
        FHE.allowThis(ok);
        FHE.makePubliclyDecryptable(ok);
        emit IDeepPullGame.PurchaseRequested(wallet, purchaseId, sku, quantity);
    }

    /// @notice Second step of a purchase: verifies the KMS proof of the success flag and applies
    /// the purchase when the flag is true. Anyone may call it, once.
    /// @param s The game storage.
    /// @param wallet The player whose purchase is finalized.
    /// @param purchaseId Id of the pending purchase.
    /// @param abiEncodedCleartexts The decrypted success flag, ABI encoded.
    /// @param decryptionProof The KMS signatures for that cleartext.
    function finalizePurchase(
        GameTypes.State storage s,
        address wallet,
        uint256 purchaseId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external {
        GameTypes.PendingPurchase storage pending = s.pendingPurchase[wallet];
        if (!pending.exists || pending.id != purchaseId) revert IDeepPullGame.NoSuchPurchase();

        // The handle comes from storage, never from the caller.
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(pending.ok);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);
        bool ok = abi.decode(abiEncodedCleartexts, (bool));

        uint16 sku = pending.sku;
        uint16 quantity = pending.quantity;
        delete s.pendingPurchase[wallet];
        if (ok) {
            // The purchase counter may change: keep what it was at the start of the day.
            DayCounters.touch(s, wallet);
            _apply(s.players[wallet], sku, quantity);
        }
        emit IDeepPullGame.PurchaseFinalized(wallet, purchaseId, ok);
    }

    /// @dev Checks every record, marks it sold, and collects what it brought into the hold as
    /// words in the layout of the outcome word with the code cleared: one per record, and one more
    /// per opened record for its content.
    function _takeRecords(
        GameTypes.State storage s,
        address wallet,
        uint8 vehicleClass,
        uint32 epoch,
        uint256[] calldata recordIds
    ) private returns (euint64[] memory shares) {
        uint256 count = recordIds.length;
        shares = new euint64[](2 * count);
        uint256 used = 0;
        GameTypes.CastRecord[] storage records = s.records[wallet];
        for (uint256 index = 0; index < count; ++index) {
            uint256 recordId = recordIds[index];
            if (recordId >= records.length) revert IDeepPullGame.UnknownRecord(recordId);
            GameTypes.CastRecord storage record = records[recordId];
            if (record.vehicleClass != vehicleClass) revert IDeepPullGame.WrongHold(recordId, vehicleClass);
            // Marked before the next record is read, so a record named twice is refused.
            if (record.sold || record.cargoEpoch != epoch) revert IDeepPullGame.RecordSold(recordId);
            record.sold = true;
            shares[used] = _catchShare(s, record);
            ++used;
            if (record.opened) {
                // The value of the content, already in the value field of a word. Zero for a
                // record that held no container and for the Torn Treasure Map.
                shares[used] = FheLookup.lookup(
                    record.contentCode,
                    ContainerTables.contentValueLowerBounds(),
                    s.contentValueLeaves
                );
                ++used;
            }
        }
        // Shrink the list to the entries written.
        assembly ("memory-safe") {
            mstore(shares, used)
        }
    }

    /// @dev What the cast of a record brought into its hold. The outcome word is zero unless the
    /// cast caught the item or a hazard went off. A catch brought its weight and value; a hazard
    /// that went off brought no weight, and its bounty only when the kit was owned (public, kept
    /// on the record).
    function _catchShare(GameTypes.State storage s, GameTypes.CastRecord storage record) private returns (euint64) {
        euint64 word = record.outcome;
        ebool isHazard = FheLookup.inCodeRange(FHE.asEuint8(word), Catalog.FIRST_HAZARD_CODE, Catalog.LAST_HAZARD_CODE);
        euint64 hazardShare = record.bombKit ? FHE.and(word, BOUNTY_MASK) : s.zero64;
        return FHE.select(isHazard, hazardShare, FHE.and(word, CATCH_MASK));
    }

    /// @dev The sum of the shares in one encrypted operation; a single share is its own sum. The
    /// weights cannot carry into the value field: the records of one hold weigh together at most
    /// the hold's capacity, which codegen keeps below 2^24 grams.
    function _sum(euint64[] memory shares) private returns (euint64) {
        return shares.length == 1 ? shares[0] : FHE.sum(shares);
    }

    /// @dev Pays the sale and takes it out of the hold. The hold holds at least the sum of its
    /// records' shares, so the saturating subtraction never clips; it is there so that the cargo
    /// can never underflow (rule 12).
    function _settleSale(GameTypes.State storage s, address wallet, uint8 slot, euint64 value, euint32 weight) private {
        GameTypes.PlayerSecret storage secret = s.secrets[wallet];
        euint64 coins = FHE.add(secret.coins, value);
        euint64 earnings = FHE.add(secret.lifetimeEarnings, value);
        secret.coins = coins;
        secret.lifetimeEarnings = earnings;
        FHE.allowThis(coins);
        FHE.allow(coins, wallet);
        FHE.allowThis(earnings);
        FHE.allow(earnings, wallet);

        euint64 cargoValue = FheLookup.saturatingSub(secret.cargoValue[slot], value, s.zero64);
        euint32 held = secret.cargoGrams[slot];
        euint32 cargoGrams = FHE.select(FHE.ge(held, weight), FHE.sub(held, weight), s.zero32);
        secret.cargoValue[slot] = cargoValue;
        secret.cargoGrams[slot] = cargoGrams;
        FHE.allowThis(cargoValue);
        FHE.allow(cargoValue, wallet);
        FHE.allowThis(cargoGrams);
        FHE.allow(cargoGrams, wallet);
    }

    /// @dev The cargo slot of an owned vehicle.
    function _ownedSlot(GameTypes.PlayerPublic storage player, uint8 vehicleClass) private view returns (uint8) {
        if (vehicleClass == 0 || vehicleClass > Catalog.CLASS_COUNT || player.magnetLevel[vehicleClass - 1] == 0) {
            revert IDeepPullGame.VehicleNotOwned(vehicleClass);
        }
        return vehicleClass - 1;
    }

    function _requireInTown(GameTypes.PlayerPublic storage player) private view {
        if (player.location != Catalog.TOWN) revert IDeepPullGame.NotInTown();
        if (block.timestamp < player.arrivalTime) revert IDeepPullGame.NotArrived(player.arrivalTime);
    }

    /// @dev Public prerequisites of a SKU. The SKU is known to be sold, so its index is in range.
    /// Magnet and cargo indexes are `(class - 1) * 4 + level`; the others are the class, the level,
    /// or the cosmetic id. Family 4 (lake permits) is retired and never sold (ADR 0014).
    function _checkPrerequisite(GameTypes.PlayerPublic storage player, uint16 sku, uint16 quantity) private view {
        uint8 family = uint8(sku / Catalog.SKU_INDEX_LIMIT);
        uint8 index = uint8(sku % Catalog.SKU_INDEX_LIMIT);
        if (family != Catalog.SKU_FAMILY_FUEL && quantity != 1) revert IDeepPullGame.InvalidQuantity(quantity);

        bool met;
        if (family == Catalog.SKU_FAMILY_MAGNET) {
            // The next level of an owned magnet.
            met = player.magnetLevel[index / 4] + 1 == index % 4;
        } else if (family == Catalog.SKU_FAMILY_VEHICLE) {
            // Not owned yet, and the class below is owned.
            met = player.magnetLevel[index - 1] == 0 && player.magnetLevel[index - 2] != 0;
        } else if (family == Catalog.SKU_FAMILY_CABLE) {
            met = player.cableLevel + 1 == index;
        } else if (family == Catalog.SKU_FAMILY_CARGO) {
            met = player.magnetLevel[index / 4] != 0 && player.cargoLevel[index / 4] + 1 == index % 4;
        } else if (family == Catalog.SKU_FAMILY_DETECTOR) {
            met = player.detectorLevel + 1 == index;
        } else if (family == Catalog.SKU_FAMILY_BOMB_KIT) {
            met = !player.bombKit;
        } else if (family == Catalog.SKU_FAMILY_FUEL) {
            if (player.magnetLevel[index - 1] == 0) revert IDeepPullGame.PrerequisiteMissing(sku);
            // Fuel is limited to the free space in the tank.
            if (quantity == 0 || uint256(player.fuel[index - 1]) + quantity > Catalog.tankUnits(index)) {
                revert IDeepPullGame.InvalidQuantity(quantity);
            }
            met = true;
        } else if (family == Catalog.SKU_FAMILY_COSMETIC) {
            // A cosmetic is bought once. A paint belongs to a vehicle the player owns.
            uint8 vehicle = Catalog.cosmeticVehicle(index);
            met =
                player.cosmeticsOwned & (uint64(1) << index) == 0 &&
                (vehicle == 0 || player.magnetLevel[vehicle - 1] != 0);
        } else {
            revert IDeepPullGame.UnknownSku(sku);
        }
        if (!met) revert IDeepPullGame.PrerequisiteMissing(sku);
    }

    /// @dev Public effect of a paid purchase.
    function _apply(GameTypes.PlayerPublic storage player, uint16 sku, uint16 quantity) private {
        uint8 family = uint8(sku / Catalog.SKU_INDEX_LIMIT);
        uint8 index = uint8(sku % Catalog.SKU_INDEX_LIMIT);
        if (family == Catalog.SKU_FAMILY_MAGNET) {
            player.magnetLevel[index / 4] = index % 4;
        } else if (family == Catalog.SKU_FAMILY_VEHICLE) {
            // A vehicle comes with its level 1 magnet and a full tank.
            player.magnetLevel[index - 1] = 1;
            player.fuel[index - 1] = Catalog.tankUnits(index);
        } else if (family == Catalog.SKU_FAMILY_CABLE) {
            player.cableLevel = index;
        } else if (family == Catalog.SKU_FAMILY_CARGO) {
            player.cargoLevel[index / 4] = index % 4;
        } else if (family == Catalog.SKU_FAMILY_DETECTOR) {
            // A new or upgraded detector comes with all its charges.
            player.detectorLevel = index;
            player.scanCharges = Catalog.detectorMaxCharges(index);
            player.scanChargeTime = uint64(block.timestamp);
        } else if (family == Catalog.SKU_FAMILY_BOMB_KIT) {
            player.bombKit = true;
        } else if (family == Catalog.SKU_FAMILY_FUEL) {
            player.fuel[index - 1] += quantity;
        } else if (family == Catalog.SKU_FAMILY_COSMETIC) {
            player.cosmeticsOwned |= uint64(1) << index;
        }
        // Fuel does not count as a purchase for the daily mission.
        if (family != Catalog.SKU_FAMILY_FUEL) player.purchases += 1;
    }
}
