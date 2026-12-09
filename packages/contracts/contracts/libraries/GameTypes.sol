// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ebool, euint8, euint16, euint32, euint64} from "@fhevm/solidity/lib/FHE.sol";

/// @title Storage types of Deep Pull
/// @notice The structs of PRD section 12.2. The one `State` variable lives in `DeepPullGame`; the
/// logic libraries receive a storage reference to it.
/// @dev An uninitialized encrypted handle means zero: registration writes only the coin balance.
library GameTypes {
    /// @dev Number of cast results: Empty, Caught, Hazard, Cargo Full, and three strain levels.
    uint8 internal constant RESULT_COUNT = 7;

    /// @dev Number of lake tables: 4 lakes times 4 table slots (3 zones and the beginner table,
    /// ADR 0017).
    uint8 internal constant TABLE_COUNT = 16;

    /// @notice Everything about a player that is public by design (PRD 7.2).
    struct PlayerPublic {
        bool registered;
        uint8 location; // 0 Town, 1 to 4 lakes
        uint8 vehicleClass; // current vehicle, 1 to 4
        uint64 arrivalTime;
        uint64 lastCastAt;
        address sessionKey;
        uint64 sessionExpiry;
        uint8 cableLevel; // 1 to 3
        uint8[4] magnetLevel; // per class, 0 means not owned
        uint8[4] cargoLevel; // per vehicle, 1 to 3
        uint16[4] fuel; // per vehicle, fuel units
        uint32[4] cargoEpoch; // rises on every sale of that vehicle's cargo
        uint8 detectorLevel; // 0 to 3
        uint8 scanCharges;
        uint64 scanChargeTime;
        bool bombKit;
        uint32 casts;
        uint32[4] castsPerLake;
        uint32[3] castsPerZone;
        uint32 trips;
        uint32 sales;
        uint32 purchases; // finalized, fuel excluded
        uint32 exhibits;
        uint64 cosmeticsOwned; // bit mask by cosmetic id
        uint64 cosmeticsEquipped; // packed slots
    }

    /// @notice The encrypted state of a player. Only the wallet may decrypt it.
    struct PlayerSecret {
        euint64 coins;
        euint64 lifetimeEarnings;
        euint32[4] cargoGrams;
        euint64[4] cargoValue;
        euint8 mapCount;
    }

    /// @notice One lakebed cell: the roll of the object lying in it. Nobody may ever decrypt it.
    /// A cell has no cooldown (ADR 0015).
    struct Cell {
        bool generated;
        euint16 roll;
    }

    /// @notice One cast. The record count is public, the encrypted fields follow the ACL matrix.
    struct CastRecord {
        uint8 lakeId;
        uint16 cellIndex;
        uint8 toolClass;
        uint8 vehicleClass;
        uint32 capacityGrams; // public snapshot, used by verifyRecord
        uint32 cargoEpoch;
        uint64 timestamp;
        bool opened;
        uint8 exhibitState; // one of the EXHIBIT constants
        bool beginnerLuck; // public: the roll came from the lake's beginner table (ADR 0017)
        bool sold; // public: sold on its own by `sellItems` (ADR 0019); a later epoch also means sold
        bool bombKit; // public: the player owned the Bomb Disposal Kit when casting (ADR 0019)
        euint16 roll; // the roll this cast used; contract only until the season reveal
        euint8 result; // 0 to 6, plus 8 when the cast hooked the object of the cell
        euint64 outcome; // zero unless Caught or Hazard
        euint16 contentCode; // zero unless an opened container
    }

    /// @dev Exhibit states of a cast record. The request fixes which handles the proof covers.
    uint8 internal constant EXHIBIT_NONE = 0;
    uint8 internal constant EXHIBIT_REQUESTED = 1; // outcome word
    uint8 internal constant EXHIBIT_REQUESTED_WITH_CONTENT = 2; // outcome word and content code
    uint8 internal constant EXHIBIT_FINALIZED = 3;

    /// @notice One detector scan. Only the scanning player may decrypt the signals.
    struct ScanRecord {
        uint8 lakeId;
        uint16 centerCell;
        uint8 radius;
        uint64 timestamp;
        euint8[] signals; // row by row over the clipped window: 0 nothing, 1 metal, 2 valuable
    }

    /// @notice The public museum collection of a player.
    struct Museum {
        uint128 itemMask; // lakebed codes 1 to 100, code c is bit c (ADR 0022)
        uint32 contentMask; // content codes 101 to 124, code c is bit c - 101
        uint32 points;
        uint64 pointsReachedAt; // when the points last rose: the earlier time wins a tie
    }

    /// @notice The public counters of a player at their first action of a day. Mission progress
    /// is the difference to the current counters.
    struct DaySnapshot {
        uint32 day;
        uint32 casts;
        uint32 castsMidOrDeep;
        uint32 trips;
        uint32 purchases;
        uint32 exhibits;
        uint32[4] castsPerLake;
    }

    /// @notice A purchase that waits for the public decryption of its success flag.
    struct PendingPurchase {
        bool exists;
        uint64 id;
        uint16 sku;
        uint16 quantity;
        ebool ok;
    }

    /// @notice The whole storage of one season instance.
    struct State {
        uint64 seasonStart;
        uint64 seasonEnd;
        uint16 playerCap;
        bool paused;
        uint8 tablesInitialized;
        mapping(address player => PlayerPublic) players;
        mapping(address player => PlayerSecret) secrets;
        address[] playerList;
        mapping(address sessionKey => address player) sessionOwner;
        // The owner is the player for a private lake and the zero address for the shared lake.
        mapping(address owner => mapping(uint8 lakeId => mapping(uint16 cellIndex => Cell))) cells;
        mapping(address player => CastRecord[]) records;
        mapping(address player => PendingPurchase) pendingPurchase;
        mapping(address player => uint64) purchaseCount;
        mapping(uint8 lakeId => mapping(uint8 tableSlot => euint64[] leaves)) leaves;
        euint8[7] resultCodes; // trivial encryptions of 0 to 6, stored once
        euint64 zero64; // trivial encryption of 0, stored once
        euint32 zero32; // trivial encryption of 0, stored once
        euint16 zero16; // trivial encryption of 0, stored once
        euint64[] containerLeaves; // packed thresholds of the nine containers, stored once
        euint64[] tierLeaves; // one word per content tier, stored once
        euint64[] contentValueLeaves; // the sale value of each content value entry, stored once
        mapping(address player => ScanRecord[]) scans;
        mapping(address player => Museum) museum;
        mapping(uint8 code => address player) firstFinder;
        mapping(address player => DaySnapshot) daySnapshot;
        mapping(address player => mapping(uint32 day => uint8 claimedMask)) missionClaimed;
        bool scoresRevealed;
        bool scoresPublished;
        mapping(address player => uint64) finalEarnings;
        mapping(address player => uint256 count) recordsRevealed;
    }
}
