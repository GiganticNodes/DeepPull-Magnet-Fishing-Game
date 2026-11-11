// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint16, euint32, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {Catalog} from "../generated/Catalog.sol";
import {LakeTables} from "../generated/LakeTables.sol";
import {IDeepPullGame} from "../interfaces/IDeepPullGame.sol";
import {DayCounters} from "../libraries/DayCounters.sol";
import {FheLookup} from "../libraries/FheLookup.sol";
import {GameTypes} from "../libraries/GameTypes.sol";

/// @title Cast resolution
/// @notice Resolves one cast on an encrypted lakebed cell (PRD 8.4). Runs through delegatecall from
/// `DeepPullGame`, so storage and ACL ownership stay there.
/// @dev Constant work: for a given public state (lake, zone, tool, whether the cell exists, whether
/// the player owns the Bomb Disposal Kit) the same FHE operations run whatever the cell holds.
/// Every condition on an encrypted value is a select, never a branch.
library CastLogic {
    /// @dev Public facts of the cast, fixed by the checks.
    struct Context {
        address wallet;
        uint8 lakeId;
        uint8 zone;
        uint16 cellIndex;
        uint8 toolClass;
        uint8 vehicleSlot;
        uint32 capacity;
        uint32 cargoCapacity;
        bool bombKit;
    }

    /// @dev Encrypted values of one resolution. They reach storage only through `_settle`,
    /// `_refill`, and `_record`.
    struct Outcome {
        euint64 word;
        euint32 grams;
        euint64 value;
        ebool caught;
        ebool boom;
        ebool removed;
        euint8 result;
    }

    /// @notice Casts at a cell of the lake the player is at.
    /// @param s The game storage.
    /// @param wallet The player.
    /// @param cellIndex Target cell, `y * 12 + x`.
    /// @param toolClass Tool to use, 1 to 4.
    function cast(GameTypes.State storage s, address wallet, uint16 cellIndex, uint8 toolClass) external {
        GameTypes.PlayerPublic storage player = s.players[wallet];
        Context memory c = _checkPublicRules(player, wallet, cellIndex, toolClass);
        GameTypes.Cell storage cell = _readyCell(s, c);
        // The cast counters are about to change: keep what they were at the start of the day.
        DayCounters.touch(s, wallet);

        // A cell is generated on first contact. Whether it exists is public.
        euint16 roll = cell.generated ? cell.roll : FHE.randEuint16();
        Outcome memory o = _resolve(s, c, roll);
        _settle(s, c, o);
        _refill(cell, roll, o.removed);
        _record(s, player, c, roll, o);
    }

    /// @dev Public rules of PRD 8.4, steps 2 to 5. They read public state only.
    function _checkPublicRules(
        GameTypes.PlayerPublic storage player,
        address wallet,
        uint16 cellIndex,
        uint8 toolClass
    ) private view returns (Context memory c) {
        c.wallet = wallet;
        c.lakeId = player.location;
        c.cellIndex = cellIndex;
        c.toolClass = toolClass;
        if (c.lakeId == Catalog.TOWN) revert IDeepPullGame.NotAtLake();
        if (block.timestamp < player.arrivalTime) revert IDeepPullGame.NotArrived(player.arrivalTime);

        if (toolClass == 0 || toolClass > Catalog.CLASS_COUNT) revert IDeepPullGame.ToolNotOwned(toolClass);
        uint8 level = player.magnetLevel[toolClass - 1];
        if (level == 0) revert IDeepPullGame.ToolNotOwned(toolClass);
        // The hand rope is always carried. Winch and crane tools need their vehicle.
        if (toolClass != 1 && toolClass != player.vehicleClass) revert IDeepPullGame.ToolNeedsItsVehicle(toolClass);
        if (Catalog.toolMask(c.lakeId) & (1 << (toolClass - 1)) == 0) {
            revert IDeepPullGame.ToolNotAllowed(c.lakeId, toolClass);
        }

        if (cellIndex >= Catalog.CELL_COUNT) revert IDeepPullGame.UnknownCell(cellIndex);
        c.zone = Catalog.zoneOfCell(cellIndex);
        if (player.cableLevel < Catalog.cableLevelForZone(c.zone)) revert IDeepPullGame.CableTooShort(c.zone);

        if (player.lastCastAt != 0) {
            uint64 readyAt = player.lastCastAt + Catalog.minCastIntervalSeconds(toolClass);
            if (block.timestamp < readyAt) revert IDeepPullGame.CastTooSoon(readyAt);
        }

        c.vehicleSlot = player.vehicleClass - 1;
        c.capacity = Catalog.magnetCapacityGrams(toolClass, level);
        c.cargoCapacity = Catalog.cargoCapacityGrams(player.vehicleClass, player.cargoLevel[c.vehicleSlot]);
        c.bombKit = player.bombKit;
    }

    /// @dev The target cell, once its cooldown has passed. Private lakes have one lakebed per
    /// player; the shared lake has one for everybody.
    function _readyCell(GameTypes.State storage s, Context memory c) private view returns (GameTypes.Cell storage cell) {
        address owner = Catalog.isSharedLake(c.lakeId) ? address(0) : c.wallet;
        cell = s.cells[owner][c.lakeId][c.cellIndex];
        if (cell.generated) {
            uint64 readyAt = cell.lastCastAt + Catalog.CELL_COOLDOWN_SECONDS;
            if (block.timestamp < readyAt) revert IDeepPullGame.CellCoolingDown(readyAt);
        }
    }

    /// @dev Lookup, unpacking, flags, and the result code (PRD 8.4, steps 7 to 10).
    function _resolve(GameTypes.State storage s, Context memory c, euint16 roll) private returns (Outcome memory o) {
        o.word = FheLookup.lookup(roll, LakeTables.lowerBounds(c.lakeId, c.zone), s.leaves[c.lakeId][c.zone]);
        euint8 code;
        (code, o.grams, o.value) = FheLookup.unpack(o.word);

        ebool isEmpty = FHE.eq(code, 0);
        ebool isHazard = FHE.ge(code, Catalog.FIRST_HAZARD_CODE);
        ebool fits = FHE.le(o.grams, c.capacity);
        ebool cargoOk = FHE.le(FHE.add(s.secrets[c.wallet].cargoGrams[c.vehicleSlot], o.grams), c.cargoCapacity);

        _setFlags(o, isEmpty, isHazard, fits, cargoOk);
        euint8 nonEmpty = FHE.select(fits, _liftedCode(s, isHazard, cargoOk), _stuckCode(s, o.grams, c.capacity));
        o.result = FHE.select(isEmpty, s.resultCodes[0], nonEmpty);
    }

    /// @dev A hazard that fits goes off. Anything else that fits is caught when the cargo has room.
    /// The cell loses its content when it was empty, went off, or was caught.
    function _setFlags(Outcome memory o, ebool isEmpty, ebool isHazard, ebool fits, ebool cargoOk) private {
        o.boom = FHE.and(isHazard, fits);
        o.caught = FHE.and(FHE.and(fits, cargoOk), FHE.not(FHE.or(isEmpty, isHazard)));
        o.removed = FHE.or(isEmpty, FHE.or(o.boom, o.caught));
    }

    /// @dev Result of something that fits the magnet: 2 Hazard, 1 Caught, 3 Cargo Full.
    function _liftedCode(GameTypes.State storage s, ebool isHazard, ebool cargoOk) private returns (euint8) {
        return FHE.select(isHazard, s.resultCodes[2], FHE.select(cargoOk, s.resultCodes[1], s.resultCodes[3]));
    }

    /// @dev Strain of something too heavy: 4 Almost (at most 2 times the capacity), 5 Heavy (at
    /// most 8 times), 6 Immovable.
    function _stuckCode(GameTypes.State storage s, euint32 grams, uint32 capacity) private returns (euint8) {
        ebool almost = FHE.le(grams, Catalog.STRAIN_ALMOST_FACTOR * capacity);
        ebool heavy = FHE.le(grams, Catalog.STRAIN_HEAVY_FACTOR * capacity);
        return FHE.select(almost, s.resultCodes[4], FHE.select(heavy, s.resultCodes[5], s.resultCodes[6]));
    }

    /// @dev Cargo, bounty, and penalty (PRD 8.4 and 8.11). Kit ownership is public, so the two
    /// paths may differ in work.
    function _settle(GameTypes.State storage s, Context memory c, Outcome memory o) private {
        GameTypes.PlayerSecret storage secret = s.secrets[c.wallet];

        euint32 cargoGrams = FHE.add(secret.cargoGrams[c.vehicleSlot], FHE.select(o.caught, o.grams, s.zero32));
        secret.cargoGrams[c.vehicleSlot] = cargoGrams;
        FHE.allowThis(cargoGrams);
        FHE.allow(cargoGrams, c.wallet);

        // A catch adds its sale price. With the kit a defused hazard adds its bounty.
        ebool earns = c.bombKit ? FHE.or(o.caught, o.boom) : o.caught;
        euint64 cargoValue = FHE.add(secret.cargoValue[c.vehicleSlot], FHE.select(earns, o.value, s.zero64));
        secret.cargoValue[c.vehicleSlot] = cargoValue;
        FHE.allowThis(cargoValue);
        FHE.allow(cargoValue, c.wallet);

        if (!c.bombKit) {
            // Without the kit a lifted hazard costs its penalty, never more than the balance.
            euint64 penalty = FHE.select(o.boom, o.value, s.zero64);
            euint64 coins = FheLookup.saturatingSub(secret.coins, penalty, s.zero64);
            secret.coins = coins;
            FHE.allowThis(coins);
            FHE.allow(coins, c.wallet);
        }
    }

    /// @dev Eager refill: the second random value is always drawn, and a select decides whether
    /// the cell keeps its content. No roll value is reserved to mean anything.
    function _refill(GameTypes.Cell storage cell, euint16 roll, ebool removed) private {
        euint16 nextRoll = FHE.select(removed, FHE.randEuint16(), roll);
        cell.roll = nextRoll;
        cell.generated = true;
        cell.lastCastAt = uint64(block.timestamp);
        // ACL matrix: a cell roll belongs to the contract and to nobody else, ever.
        FHE.allowThis(nextRoll);
    }

    /// @dev Appends the cast record and updates the public counters (PRD 8.4, step 12). A record
    /// is always written, so the record count reveals nothing.
    function _record(
        GameTypes.State storage s,
        GameTypes.PlayerPublic storage player,
        Context memory c,
        euint16 roll,
        Outcome memory o
    ) private {
        // The outcome word is disclosed to the player only when the item left the lakebed.
        euint64 outcome = FHE.select(FHE.or(o.caught, o.boom), o.word, s.zero64);

        GameTypes.CastRecord[] storage records = s.records[c.wallet];
        GameTypes.CastRecord storage record = records.push();
        record.lakeId = c.lakeId;
        record.cellIndex = c.cellIndex;
        record.toolClass = c.toolClass;
        record.vehicleClass = c.vehicleSlot + 1;
        record.capacityGrams = c.capacity;
        record.cargoEpoch = player.cargoEpoch[c.vehicleSlot];
        record.timestamp = uint64(block.timestamp);
        record.roll = roll;
        record.result = o.result;
        record.outcome = outcome;

        // ACL matrix: the roll stays with the contract; result and outcome go to the wallet.
        FHE.allowThis(roll);
        FHE.allowThis(o.result);
        FHE.allow(o.result, c.wallet);
        FHE.allowThis(outcome);
        FHE.allow(outcome, c.wallet);

        player.lastCastAt = uint64(block.timestamp);
        player.casts += 1;
        player.castsPerLake[c.lakeId - 1] += 1;
        player.castsPerZone[c.zone] += 1;

        emit IDeepPullGame.Cast(c.wallet, c.lakeId, c.cellIndex, c.toolClass, records.length - 1);
    }
}
