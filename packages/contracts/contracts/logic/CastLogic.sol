// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint16, euint32, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {Catalog} from "../generated/Catalog.sol";
import {LakeTables} from "../generated/LakeTables.sol";
import {IDeepPullGame} from "../interfaces/IDeepPullGame.sol";
import {CastReach} from "../libraries/CastReach.sol";
import {DayCounters} from "../libraries/DayCounters.sol";
import {FheLookup} from "../libraries/FheLookup.sol";
import {GameTypes} from "../libraries/GameTypes.sol";

/// @title Cast resolution
/// @notice Resolves one cast on an encrypted lakebed cell (PRD 8.4). Runs through delegatecall from
/// `DeepPullGame`, so storage and ACL ownership stay there.
/// @dev Every cast draws an encrypted coin: the magnet hooks the object lying in the cell (the
/// cell roll), or an object drifting through, drawn fresh from the same lake zone table (ADR
/// 0015). A cell has no cooldown, so casting twice at one cell need not give the same result.
/// Constant work: for a given public state (lake, zone, tool, whether the cell exists, whether
/// the player owns the Bomb Disposal Kit) the same FHE operations run whatever the cell holds and
/// whichever object the magnet meets. Every condition on an encrypted value is a select, never a
/// branch.
///
/// Beginner luck (ADR 0017): while the public cast counter of the wallet is below
/// `Catalog.BEGINNER_LUCK_CASTS`, the magnet meets a lucky drifter instead. One fresh roll is
/// looked up in the lake's beginner table (table slot `Catalog.BEGINNER_TABLE`), which holds only
/// class 1 objects the starting rope lifts: never Empty, never a hazard. The cell is not read and
/// not written, and no coin is drawn. Whether a cast is a beginner cast is public, so the two
/// paths may differ in work; each one is constant work on its own.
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

    /// @dev The two objects a cast may meet and the coin between them. None of them is stored as
    /// such: the cell keeps or replaces its roll in `_refill`, the record keeps the roll it used.
    struct Draw {
        euint16 resident;
        euint16 drifter;
        ebool hooked;
        euint16 roll;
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
    /// @param anchorCell The shore cell the player casts from (ADR 0016).
    function cast(
        GameTypes.State storage s,
        address wallet,
        uint16 cellIndex,
        uint8 toolClass,
        uint16 anchorCell
    ) external {
        GameTypes.PlayerPublic storage player = s.players[wallet];
        Context memory c = _checkPublicRules(player, wallet, cellIndex, toolClass, anchorCell);
        // The cast counters are about to change: keep what they were at the start of the day.
        DayCounters.touch(s, wallet);

        // Public branch: the counter is public and counts every cast of the wallet, whichever key
        // sent it. It only grows, and a wallet registers once, so nothing resets it.
        if (player.casts < Catalog.BEGINNER_LUCK_CASTS) {
            _castBeginner(s, player, c);
            return;
        }

        GameTypes.Cell storage cell = _cellOf(s, c);
        Draw memory d = _draw(cell);
        Outcome memory o = _resolve(s, c, c.zone, d.roll);
        o.result = FHE.select(d.hooked, FHE.add(o.result, Catalog.HOOKED_RESULT_FLAG), o.result);
        _settle(s, c, o);
        _refill(cell, d, o.removed);
        _record(s, player, c, d.roll, o, false);
    }

    /// @dev A beginner cast: one fresh roll in the beginner table of the lake, resolved, settled,
    /// and recorded like any other cast. The result never carries the hooked flag: the magnet met
    /// a drifter, so the cell keeps its secret and the player learns nothing about it.
    function _castBeginner(GameTypes.State storage s, GameTypes.PlayerPublic storage player, Context memory c) private {
        euint16 roll = FHE.randEuint16();
        Outcome memory o = _resolve(s, c, Catalog.BEGINNER_TABLE, roll);
        _settle(s, c, o);
        _record(s, player, c, roll, o, true);
    }

    /// @dev Public rules of PRD 8.4, steps 2 to 5. They read public state only.
    function _checkPublicRules(
        GameTypes.PlayerPublic storage player,
        address wallet,
        uint16 cellIndex,
        uint8 toolClass,
        uint16 anchorCell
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
        // The cable reaches from where the player stands; the zone only picks the odds.
        CastReach.check(player.cableLevel, anchorCell, cellIndex);
        c.zone = Catalog.zoneOfCell(cellIndex);

        if (player.lastCastAt != 0) {
            uint64 readyAt = player.lastCastAt + Catalog.minCastIntervalSeconds(toolClass);
            if (block.timestamp < readyAt) revert IDeepPullGame.CastTooSoon(readyAt);
        }

        c.vehicleSlot = player.vehicleClass - 1;
        c.capacity = Catalog.magnetCapacityGrams(toolClass, level);
        c.cargoCapacity = Catalog.cargoCapacityGrams(player.vehicleClass, player.cargoLevel[c.vehicleSlot]);
        c.bombKit = player.bombKit;
    }

    /// @dev The target cell. Private lakes have one lakebed per player; the shared lake has one for
    /// everybody. A cell can be cast again at once: only the player's own interval applies.
    function _cellOf(GameTypes.State storage s, Context memory c) private view returns (GameTypes.Cell storage) {
        address owner = Catalog.isSharedLake(c.lakeId) ? address(0) : c.wallet;
        return s.cells[owner][c.lakeId][c.cellIndex];
    }

    /// @dev The object lying in the cell (generated on first contact; whether the cell exists is
    /// public), a drifting object drawn fresh, and the coin that picks the one the magnet meets.
    /// All three random values are always drawn. The two rolls come from the same table, so the
    /// coin never favors a cell: only knowledge of the cell (a scan, a map, a stuck result) does.
    function _draw(GameTypes.Cell storage cell) private returns (Draw memory d) {
        d.resident = cell.generated ? cell.roll : FHE.randEuint16();
        d.drifter = FHE.randEuint16();
        d.hooked = FHE.lt(FHE.randEuint8(), Catalog.RESIDENT_HOOK_WEIGHT);
        d.roll = FHE.select(d.hooked, d.resident, d.drifter);
    }

    /// @dev Lookup, unpacking, flags, and the result code (PRD 8.4, steps 7 to 10). `slot` is the
    /// table of the lake: the zone of the cell, or the beginner table.
    function _resolve(
        GameTypes.State storage s,
        Context memory c,
        uint8 slot,
        euint16 roll
    ) private returns (Outcome memory o) {
        o.word = FheLookup.lookup(roll, LakeTables.lowerBounds(c.lakeId, slot), s.leaves[c.lakeId][slot]);
        euint8 code;
        (code, o.grams, o.value) = FheLookup.unpack(o.word);

        ebool isEmpty = FHE.eq(code, 0);
        ebool isHazard = FheLookup.inCodeRange(code, Catalog.FIRST_HAZARD_CODE, Catalog.LAST_HAZARD_CODE);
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

    /// @dev Eager refill. When the magnet hooked the object of the cell and it left the lakebed,
    /// the drifting roll takes its place: it was drawn fresh and this cast did not use it. Any
    /// other cast leaves the cell as it was: a drifting object that stays down (stuck, or the
    /// cargo was full) slips away. No roll value is reserved to mean anything.
    function _refill(GameTypes.Cell storage cell, Draw memory d, ebool removed) private {
        euint16 nextRoll = FHE.select(FHE.and(d.hooked, removed), d.drifter, d.resident);
        cell.roll = nextRoll;
        cell.generated = true;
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
        Outcome memory o,
        bool beginnerLuck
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
        record.beginnerLuck = beginnerLuck;
        // Public: whether a hazard that went off added its bounty to the cargo (ADR 0019).
        record.bombKit = c.bombKit;

        // ACL matrix: the roll stays with the contract; result and outcome go to the wallet. The
        // coin is not stored: the hooked flag in the result is all the player learns of it.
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
