// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint16} from "@fhevm/solidity/lib/FHE.sol";
import {Catalog} from "../generated/Catalog.sol";
import {LakeTables} from "../generated/LakeTables.sol";
import {IDeepPullGame} from "../interfaces/IDeepPullGame.sol";
import {CastReach} from "../libraries/CastReach.sol";
import {GameTypes} from "../libraries/GameTypes.sol";

/// @title Metal detector and treasure maps
/// @notice The two ways to learn or change what a lakebed holds without casting (PRD 8.9 and
/// 8.10). Runs through delegatecall from `DeepPullGame`, so storage and ACL ownership stay there.
/// @dev Both compare the roll of a cell with the public thresholds of its lake zone; neither looks
/// the roll up. A cell roll never leaves the contract: only signals do, and only to the player
/// who scanned.
library LakebedLogic {
    /// @dev The window of a scan and the thresholds of the three zones it may touch.
    struct Window {
        uint8 lakeId;
        address owner;
        uint16 left;
        uint16 right;
        uint16 top;
        uint16 bottom;
        uint16[3] tMetal;
        uint16[3] tValuable;
    }

    /// @notice Scans the cells around a center cell of the lake the player is at.
    /// @param s The game storage.
    /// @param wallet The player.
    /// @param centerCell Center of the window, `y * 12 + x`.
    function scan(GameTypes.State storage s, address wallet, uint16 centerCell) external {
        GameTypes.PlayerPublic storage player = s.players[wallet];
        uint8 lakeId = _lakeOf(player);
        uint8 level = player.detectorLevel;
        if (level == 0) revert IDeepPullGame.DetectorNotOwned();
        if (centerCell >= Catalog.CELL_COUNT) revert IDeepPullGame.UnknownCell(centerCell);

        (uint8 held, uint64 since) = charges(player);
        if (held == 0) revert IDeepPullGame.NoScanCharge(since + Catalog.detectorRechargeSeconds(level));
        player.scanCharges = held - 1;
        player.scanChargeTime = since;

        uint8 radius = Catalog.detectorRadius(level);
        GameTypes.ScanRecord[] storage scans = s.scans[wallet];
        GameTypes.ScanRecord storage record = scans.push();
        record.lakeId = lakeId;
        record.centerCell = centerCell;
        record.radius = radius;
        record.timestamp = uint64(block.timestamp);

        _readWindow(s, wallet, record, _windowOf(wallet, lakeId, centerCell, radius));
        emit IDeepPullGame.Scanned(wallet, lakeId, centerCell, radius, scans.length - 1);
    }

    /// @notice Uses one Torn Treasure Map on a cell of the private lake the player is at.
    /// @dev Constant work: the treasure roll is always drawn, and the cell and the counter are
    /// always written. Without a map both keep their value.
    /// @param s The game storage.
    /// @param wallet The player.
    /// @param cellIndex Target cell, `y * 12 + x`.
    /// @param anchorCell The shore cell the player stands at; the cable must reach the cell from
    /// it, as for a cast (ADR 0016).
    function useTreasureMap(
        GameTypes.State storage s,
        address wallet,
        uint16 cellIndex,
        uint16 anchorCell
    ) external {
        GameTypes.PlayerPublic storage player = s.players[wallet];
        uint8 lakeId = _lakeOf(player);
        // The call is public: in the shared lake another player could take the cell.
        if (Catalog.isSharedLake(lakeId)) revert IDeepPullGame.MapsNotAllowedHere(lakeId);
        if (cellIndex >= Catalog.CELL_COUNT) revert IDeepPullGame.UnknownCell(cellIndex);
        CastReach.check(player.cableLevel, anchorCell, cellIndex);
        uint8 zone = Catalog.zoneOfCell(cellIndex);

        ebool hasMap = _spendMap(s, wallet);
        (, , uint16 tTreasure) = LakeTables.thresholds(lakeId, zone);
        _placeTreasure(s.cells[wallet][lakeId][cellIndex], hasMap, tTreasure);

        emit IDeepPullGame.MapUsed(wallet, lakeId, cellIndex);
    }

    /// @dev Takes one map from the counter when there is one. The subtraction is safe after
    /// `hasMap`, and a select still decides what is stored.
    function _spendMap(GameTypes.State storage s, address wallet) private returns (ebool hasMap) {
        GameTypes.PlayerSecret storage secret = s.secrets[wallet];
        // Whether the counter was ever written is public. A counter that was not is zero.
        euint8 held = secret.mapCount;
        if (!FHE.isInitialized(held)) held = s.resultCodes[0];
        hasMap = FHE.ne(held, 0);
        euint8 mapCount = FHE.select(hasMap, FHE.sub(held, 1), held);
        secret.mapCount = mapCount;
        FHE.allowThis(mapCount);
        FHE.allow(mapCount, wallet);
    }

    /// @dev Writes the cell: a roll in the Epic and Legendary range of its lake zone when a map
    /// was spent, its own roll otherwise. The remainder favors the lower rolls of the range by
    /// less than 4% (PRD 8.10).
    function _placeTreasure(GameTypes.Cell storage cell, ebool hasMap, uint16 tTreasure) private {
        uint16 span = uint16(LakeTables.ROLL_SLOTS - tTreasure);
        euint16 treasure = FHE.add(FHE.rem(FHE.randEuint16(), span), tTreasure);
        euint16 current = cell.generated ? cell.roll : FHE.randEuint16();
        euint16 roll = FHE.select(hasMap, treasure, current);
        cell.roll = roll;
        cell.generated = true;
        // ACL matrix: a cell roll belongs to the contract and to nobody else, ever.
        FHE.allowThis(roll);
    }

    /// @notice Scan charges a detector holds now, as a public token bucket.
    /// @param player The public profile of the player.
    /// @return held Charges ready to use.
    /// @return since Time the next charge is counted from. It is now when the detector is full.
    function charges(GameTypes.PlayerPublic storage player) internal view returns (uint8 held, uint64 since) {
        uint8 level = player.detectorLevel;
        if (level == 0) return (0, 0);
        uint8 maxCharges = Catalog.detectorMaxCharges(level);
        uint64 recharge = Catalog.detectorRechargeSeconds(level);
        uint64 gained = (uint64(block.timestamp) - player.scanChargeTime) / recharge;
        if (player.scanCharges + gained >= maxCharges) return (maxCharges, uint64(block.timestamp));
        return (uint8(player.scanCharges + gained), player.scanChargeTime + gained * recharge);
    }

    /// @dev The lake an arrived player stands at.
    function _lakeOf(GameTypes.PlayerPublic storage player) private view returns (uint8 lakeId) {
        lakeId = player.location;
        if (lakeId == Catalog.TOWN) revert IDeepPullGame.NotAtLake();
        if (block.timestamp < player.arrivalTime) revert IDeepPullGame.NotArrived(player.arrivalTime);
    }

    /// @dev The window around the center cell, clipped at the grid edge. The detector is not the
    /// cable: a scan has no reach rule, and its window may include cells the cable does not reach
    /// from where the player stands (ADR 0016).
    function _windowOf(
        address wallet,
        uint8 lakeId,
        uint16 centerCell,
        uint8 radius
    ) private pure returns (Window memory w) {
        w.lakeId = lakeId;
        // Private lakes have one lakebed per player; the shared lake has one for everybody.
        w.owner = Catalog.isSharedLake(lakeId) ? address(0) : wallet;
        uint16 x = centerCell % Catalog.GRID_SIZE;
        uint16 y = centerCell / Catalog.GRID_SIZE;
        uint16 last = Catalog.GRID_SIZE - 1;
        w.left = x > radius ? x - radius : 0;
        w.right = x + radius < last ? x + radius : last;
        w.top = y > radius ? y - radius : 0;
        w.bottom = y + radius < last ? y + radius : last;
        for (uint8 zone = 0; zone < Catalog.ZONE_COUNT; ++zone) {
            (w.tMetal[zone], w.tValuable[zone], ) = LakeTables.thresholds(lakeId, zone);
        }
    }

    /// @dev One signal per cell of the window, row by row: two scalar comparisons and two selects.
    /// A cell that was never touched is generated here, so a signal always describes a real cell.
    function _readWindow(
        GameTypes.State storage s,
        address wallet,
        GameTypes.ScanRecord storage record,
        Window memory w
    ) private {
        mapping(uint16 cellIndex => GameTypes.Cell) storage cells = s.cells[w.owner][w.lakeId];
        for (uint16 y = w.top; y <= w.bottom; ++y) {
            for (uint16 x = w.left; x <= w.right; ++x) {
                uint16 cellIndex = y * Catalog.GRID_SIZE + x;
                uint8 zone = Catalog.zoneOfCell(cellIndex);
                euint8 signal = _signal(s, _rollOf(cells[cellIndex]), w.tMetal[zone], w.tValuable[zone]);
                record.signals.push(signal);
                // ACL matrix: a signal goes to the player who scanned, and to nobody else.
                FHE.allowThis(signal);
                FHE.allow(signal, wallet);
            }
        }
    }

    /// @dev The roll of a cell. A cell that was never touched gets its roll here.
    function _rollOf(GameTypes.Cell storage cell) private returns (euint16 roll) {
        if (cell.generated) return cell.roll;
        roll = FHE.randEuint16();
        cell.roll = roll;
        cell.generated = true;
        // ACL matrix: a cell roll belongs to the contract and to nobody else, ever.
        FHE.allowThis(roll);
    }

    /// @dev 2 at or above the valuable threshold, 1 at or above the metal threshold, 0 below.
    /// The stored constants 0, 1, and 2 double as the three signals.
    function _signal(
        GameTypes.State storage s,
        euint16 roll,
        uint16 tMetal,
        uint16 tValuable
    ) private returns (euint8) {
        return
            FHE.select(
                FHE.ge(roll, tValuable),
                s.resultCodes[2],
                FHE.select(FHE.ge(roll, tMetal), s.resultCodes[1], s.resultCodes[0])
            );
    }
}
