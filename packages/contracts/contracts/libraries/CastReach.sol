// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Catalog} from "../generated/Catalog.sol";
import {IDeepPullGame} from "../interfaces/IDeepPullGame.sol";

/// @title Cable reach
/// @notice How far a cast goes (PRD 5.2 and 8.4, ADR 0016). The player names the shore cell it
/// casts from (the anchor, a cell of ring 0), and the cable reaches every cell whose middle lies
/// within the cable's reach of the anchor's middle, in a straight line. Zones stay depth bands for
/// the odds only.
/// @dev Public data only: no FHE operation. The anchor is not checked against the player's real
/// position, which the chain cannot see; naming another shore cell gives nothing that walking
/// there would not, so the rule holds whatever the client sends.
library CastReach {
    /// @notice Reverts unless `anchorCell` is a shore cell and a cable of `cableLevel` reaches
    /// `cellIndex` from it. `cellIndex` must already be known to be on the grid.
    /// @param cableLevel The player's cable level, 1 to 3.
    /// @param anchorCell The shore cell the player casts from, `y * 12 + x`.
    /// @param cellIndex The target cell, `y * 12 + x`.
    function check(uint8 cableLevel, uint16 anchorCell, uint16 cellIndex) internal pure {
        if (anchorCell >= Catalog.CELL_COUNT || Catalog.ringOfCell(anchorCell) != 0) {
            revert IDeepPullGame.NotAShoreCell(anchorCell);
        }
        uint256 dx = _gap(anchorCell % Catalog.GRID_SIZE, cellIndex % Catalog.GRID_SIZE);
        uint256 dy = _gap(anchorCell / Catalog.GRID_SIZE, cellIndex / Catalog.GRID_SIZE);
        if (dx * dx + dy * dy > Catalog.cableReachSquared(cableLevel)) {
            revert IDeepPullGame.OutOfReach(anchorCell, cellIndex);
        }
    }

    /// @dev The distance between two grid coordinates.
    function _gap(uint16 a, uint16 b) private pure returns (uint256) {
        return a > b ? a - b : b - a;
    }
}
