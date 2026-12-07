// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, euint8, euint16, euint32, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {DeepPullGame} from "../core/DeepPullGame.sol";
import {GameTypes} from "../libraries/GameTypes.sol";
import {ContainerLogic} from "../logic/ContainerLogic.sol";

/// @title Test harness for DeepPullGame
/// @notice Adds setters that put a player into a chosen public or encrypted state, so that a test
/// can reach a situation without playing up to it. For tests only: never deploy it to a network.
contract DeepPullGameHarness is DeepPullGame {
    euint16[] private _drawnRolls;

    /// @param seasonStart First second of the season.
    /// @param seasonEnd First second after the season.
    /// @param playerCap Registered players the season accepts.
    constructor(
        uint64 seasonStart,
        uint64 seasonEnd,
        uint16 playerCap
    ) DeepPullGame(seasonStart, seasonEnd, playerCap) {}

    /// @notice Sets a magnet level, which also decides whether the vehicle is owned.
    /// @param player The wallet address.
    /// @param toolClass Tool class, 1 to 4.
    /// @param level Magnet level, 0 for not owned.
    function setMagnetLevel(address player, uint8 toolClass, uint8 level) external {
        _s.players[player].magnetLevel[toolClass - 1] = level;
    }

    /// @notice Sets the cable level.
    /// @param player The wallet address.
    /// @param level Cable level, 1 to 3.
    function setCableLevel(address player, uint8 level) external {
        _s.players[player].cableLevel = level;
    }

    /// @notice Sets the fuel of one vehicle.
    /// @param player The wallet address.
    /// @param vehicleClass Vehicle, 1 to 4.
    /// @param units Fuel units.
    function setFuel(address player, uint8 vehicleClass, uint16 units) external {
        _s.players[player].fuel[vehicleClass - 1] = units;
    }

    /// @notice Puts a player at a location with a vehicle, arrived, whatever the roads allow.
    /// @param player The wallet address.
    /// @param location 0 Town, 1 to 4 lakes.
    /// @param vehicleClass Vehicle the player stands there with, 1 to 4.
    function setPosition(address player, uint8 location, uint8 vehicleClass) external {
        _s.players[player].location = location;
        _s.players[player].vehicleClass = vehicleClass;
        _s.players[player].arrivalTime = 0;
    }

    /// @notice Sets the public cast counter, for example past beginner luck (ADR 0017).
    /// @param player The wallet address.
    /// @param casts Casts the player has made.
    function setCastCount(address player, uint32 casts) external {
        _s.players[player].casts = casts;
    }

    /// @notice Sets whether the player owns the Bomb Disposal Kit.
    /// @param player The wallet address.
    /// @param owned Whether the kit is owned.
    function setBombKit(address player, bool owned) external {
        _s.players[player].bombKit = owned;
    }

    /// @notice Puts a chosen roll into a lakebed cell: the object lying there.
    /// @param owner The player for a private lake, the zero address for the shared lake.
    /// @param lakeId Lake, 1 to 4.
    /// @param cellIndex Cell, `y * 12 + x`.
    /// @param plainRoll The roll, which decides what the cell holds.
    function setCellRoll(address owner, uint8 lakeId, uint16 cellIndex, uint16 plainRoll) external {
        euint16 roll = FHE.asEuint16(plainRoll);
        _s.cells[owner][lakeId][cellIndex].roll = roll;
        _s.cells[owner][lakeId][cellIndex].generated = true;
        FHE.allowThis(roll);
    }

    /// @notice Handle of a cell roll. Nobody can decrypt it; tests read it from the cleartext mock.
    /// @param owner The player for a private lake, the zero address for the shared lake.
    /// @param lakeId Lake, 1 to 4.
    /// @param cellIndex Cell, `y * 12 + x`.
    /// @return roll The roll handle.
    function cellRollOf(address owner, uint8 lakeId, uint16 cellIndex) external view returns (euint16 roll) {
        return _s.cells[owner][lakeId][cellIndex].roll;
    }

    /// @notice Sets the cargo of one vehicle, with the grants of the ACL matrix.
    /// @param player The wallet address.
    /// @param vehicleClass Vehicle, 1 to 4.
    /// @param grams Cargo weight.
    /// @param value Cargo value.
    function setCargo(address player, uint8 vehicleClass, uint32 grams, uint64 value) external {
        euint32 cargoGrams = FHE.asEuint32(grams);
        euint64 cargoValue = FHE.asEuint64(value);
        _s.secrets[player].cargoGrams[vehicleClass - 1] = cargoGrams;
        _s.secrets[player].cargoValue[vehicleClass - 1] = cargoValue;
        FHE.allowThis(cargoGrams);
        FHE.allow(cargoGrams, player);
        FHE.allowThis(cargoValue);
        FHE.allow(cargoValue, player);
    }

    /// @notice Appends a cast record that carries a chosen outcome word, as if the item had been
    /// caught with the given vehicle. The roll and the result stay empty. Like a cast, the record
    /// keeps whether the player owns the Bomb Disposal Kit. The cargo is not touched.
    /// @param player The wallet address.
    /// @param vehicleClass Vehicle whose cargo holds the catch, 1 to 4.
    /// @param outcomeWord The packed outcome word, 0 for a record without an outcome.
    function pushRecord(address player, uint8 vehicleClass, uint64 outcomeWord) public {
        GameTypes.CastRecord storage record = _s.records[player].push();
        record.lakeId = 1;
        record.toolClass = 1;
        record.vehicleClass = vehicleClass;
        record.cargoEpoch = _s.players[player].cargoEpoch[vehicleClass - 1];
        record.timestamp = uint64(block.timestamp);
        record.bombKit = _s.players[player].bombKit;
        euint64 outcome = FHE.asEuint64(outcomeWord);
        record.outcome = outcome;
        FHE.allowThis(outcome);
        FHE.allow(outcome, player);
    }

    /// @notice Appends a complete cast record at Village Pond with chosen values, whether they
    /// agree with each other or not, for the verification tests.
    /// @param player The wallet address.
    /// @param cellIndex Cell of the cast, `y * 12 + x`.
    /// @param capacityGrams Capacity snapshot of the record.
    /// @param roll The roll the record claims.
    /// @param result The result the record claims, 0 to 6.
    /// @param outcomeWord The outcome word the record claims.
    /// @param contentCode The content code of an opened record, 0 for a record that was not opened.
    function pushFullRecord(
        address player,
        uint16 cellIndex,
        uint32 capacityGrams,
        uint16 roll,
        uint8 result,
        uint64 outcomeWord,
        uint16 contentCode
    ) external {
        pushRecord(player, 1, outcomeWord);
        GameTypes.CastRecord storage record = _s.records[player][_s.records[player].length - 1];
        record.cellIndex = cellIndex;
        record.capacityGrams = capacityGrams;
        record.roll = FHE.asEuint16(roll);
        FHE.allowThis(record.roll);
        record.result = FHE.asEuint8(result);
        FHE.allowThis(record.result);
        if (contentCode != 0) {
            record.opened = true;
            record.contentCode = FHE.asEuint16(contentCode);
            FHE.allowThis(record.contentCode);
        }
    }

    /// @notice Marks a record as a beginner cast or not (ADR 0017), for the verification tests.
    /// @param player The wallet address.
    /// @param recordId Index of the record.
    /// @param beginnerLuck Whether the record claims a roll of the beginner table.
    function setRecordBeginnerLuck(address player, uint256 recordId, bool beginnerLuck) external {
        _s.records[player][recordId].beginnerLuck = beginnerLuck;
    }

    /// @notice Appends a cast record and opens it with a chosen tier roll and variant.
    /// @param player The wallet address.
    /// @param vehicleClass Vehicle whose cargo holds the catch, 1 to 4.
    /// @param outcomeWord The packed outcome word of the catch.
    /// @param tierRoll Tier roll, 0 to 255.
    /// @param variant Content variant, 0 to 3.
    function pushAndOpen(
        address player,
        uint8 vehicleClass,
        uint64 outcomeWord,
        uint8 tierRoll,
        uint8 variant
    ) external {
        pushRecord(player, vehicleClass, outcomeWord);
        ContainerLogic.openWith(
            _s,
            player,
            _s.records[player].length - 1,
            FHE.asEuint8(tierRoll),
            FHE.asEuint8(variant)
        );
    }

    /// @notice Sets the Torn Treasure Map counter, with the grants of the ACL matrix.
    /// @param player The wallet address.
    /// @param count Maps the player holds.
    function setMapCount(address player, uint8 count) external {
        euint8 mapCount = FHE.asEuint8(count);
        _s.secrets[player].mapCount = mapCount;
        FHE.allowThis(mapCount);
        FHE.allow(mapCount, player);
    }

    /// @notice Draws cell rolls the way the game does and keeps their handles, for the
    /// statistical test.
    /// @param count Rolls to draw in this transaction.
    function drawRolls(uint16 count) external {
        for (uint256 index = 0; index < count; ++index) {
            _drawnRolls.push(FHE.randEuint16());
        }
    }

    /// @notice Handles of rolls that `drawRolls` drew. Tests read them from the cleartext mock.
    /// @param from Position of the first roll.
    /// @param count Number of rolls.
    /// @return rolls The roll handles.
    function drawnRolls(uint256 from, uint256 count) external view returns (euint16[] memory rolls) {
        rolls = new euint16[](count);
        for (uint256 index = 0; index < count; ++index) {
            rolls[index] = _drawnRolls[from + index];
        }
    }

    /// @notice Sets the coin balance, with the grants of the ACL matrix.
    /// @param player The wallet address.
    /// @param amount The new balance.
    function setCoins(address player, uint64 amount) external {
        euint64 coins = FHE.asEuint64(amount);
        _s.secrets[player].coins = coins;
        FHE.allowThis(coins);
        FHE.allow(coins, player);
    }
}
