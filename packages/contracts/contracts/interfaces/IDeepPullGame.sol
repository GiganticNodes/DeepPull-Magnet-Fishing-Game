// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ebool, euint8, euint32, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {GameTypes} from "../libraries/GameTypes.sol";

/// @title External API of one Deep Pull season instance
/// @notice Events carry public data only. Errors never depend on encrypted values.
interface IDeepPullGame {
    /// @notice The leaf handles of one lake zone table were stored.
    event LakeZoneInitialized(uint8 indexed lakeId, uint8 indexed zone);
    /// @notice A wallet registered for the season.
    event PlayerRegistered(address indexed player, address indexed sessionKey);
    /// @notice A wallet replaced or revoked its session key.
    event SessionChanged(address indexed player, address indexed sessionKey, uint64 expiry);
    /// @notice A player set off for another location.
    event Traveled(address indexed player, uint8 from, uint8 to, uint8 vehicleClass, uint64 arrivalTime);
    /// @notice A player was towed back to Town.
    event Towed(address indexed player, uint8 vehicleClass);
    /// @notice A player cast at a cell. What the cast produced stays encrypted.
    event Cast(address indexed player, uint8 lakeId, uint16 cellIndex, uint8 toolClass, uint256 recordId);
    /// @notice A player opened a cast record. Whether it held a container stays encrypted.
    event ContainerOpened(address indexed player, uint256 recordId);
    /// @notice A player scanned a window of cells. The signals stay encrypted.
    event Scanned(address indexed player, uint8 lakeId, uint16 centerCell, uint8 radius, uint256 scanId);
    /// @notice A player called for a treasure map on a cell. Whether a map was spent stays
    /// encrypted.
    event MapUsed(address indexed player, uint8 lakeId, uint16 cellIndex);
    /// @notice A player claimed a daily mission. The reward follows from public state.
    event MissionClaimed(address indexed player, uint32 day, uint8 index, uint64 reward);
    /// @notice A player changed what one equip slot shows. Cosmetic 0 means nothing.
    event CosmeticEquipped(address indexed player, uint8 slot, uint8 cosmeticId);
    /// @notice A player asked for the public reveal of a cast record.
    event ExhibitRequested(address indexed player, uint256 recordId);
    /// @notice A revealed cast record was verified and registered at the museum. Code 0 means the
    /// record held nothing.
    event Exhibited(
        address indexed player,
        uint256 recordId,
        uint8 code,
        uint8 contentCode,
        uint32 points,
        bool firstDiscovery
    );
    /// @notice A player sold the cargo of a vehicle. The amount stays encrypted.
    event CargoSold(address indexed player, uint8 vehicleClass, uint32 cargoEpoch);
    /// @notice A player sold chosen cast records of a vehicle's hold. What they held and the
    /// amount stay encrypted.
    event ItemsSold(address indexed player, uint8 vehicleClass, uint256[] recordIds);
    /// @notice A player asked for a purchase. Its success flag is now publicly decryptable.
    event PurchaseRequested(address indexed player, uint256 purchaseId, uint16 sku, uint16 quantity);
    /// @notice A purchase was finalized with a KMS proof of its success flag.
    event PurchaseFinalized(address indexed player, uint256 purchaseId, bool success);
    /// @notice The lifetime earnings of all players are now publicly decryptable.
    event ScoresRevealed();
    /// @notice The final earnings were verified and stored.
    event ScoresPublished();
    /// @notice A batch of cast records of a player is now publicly decryptable.
    event RecordsRevealed(address indexed player, uint256 fromRecord, uint16 count);
    /// @notice A revealed cast record was checked against the published tables.
    event RecordVerified(address indexed player, uint256 recordId, bool consistent);
    /// @notice The owner stopped new gameplay actions.
    event Paused();
    /// @notice The owner allowed gameplay actions again.
    event Unpaused();

    /// @notice The season must end after it starts and accept at least one player.
    error InvalidSeason();
    /// @notice Not all 12 lake zone tables are initialized yet.
    error TablesNotReady();
    /// @notice The season has not started.
    error SeasonNotStarted();
    /// @notice The season is over.
    error SeasonEnded();
    /// @notice The owner paused new gameplay actions.
    error GamePaused();
    /// @notice The wallet is already registered.
    error AlreadyRegistered();
    /// @notice The season holds as many players as it accepts.
    error PlayerCapReached();
    /// @notice The caller is neither a registered wallet nor an active session key.
    error NotAPlayer();
    /// @notice Only the registered wallet itself may do this.
    error WalletOnly();
    /// @notice The session key is the wallet, a registered wallet, or the key of another player.
    error InvalidSessionKey();
    /// @notice The session expiry is not in the future or more than 30 days ahead.
    error InvalidSessionExpiry();
    /// @notice The attached ETH could not be forwarded to the session key.
    error GasForwardFailed();
    /// @notice The player is still traveling.
    error NotArrived(uint64 arrivalTime);
    /// @notice The destination is the current location.
    error SameLocation();
    /// @notice The location is not Town or one of the four lakes.
    error UnknownLocation(uint8 location);
    /// @notice The player does not own this vehicle.
    error VehicleNotOwned(uint8 vehicleClass);
    /// @notice The vehicle can be changed in Town only.
    error VehicleChangeOutsideTown();
    /// @notice The roads to this lake do not take this vehicle.
    error VehicleNotAllowed(uint8 lakeId, uint8 vehicleClass);
    /// @notice The tank does not hold enough fuel for the trip.
    error NotEnoughFuel(uint256 needed, uint256 available);
    /// @notice The player is not at a lake.
    error NotAtLake();
    /// @notice The tank still covers the way back to Town.
    error TowNotNeeded();
    /// @notice The player does not own a magnet of this tool class.
    error ToolNotOwned(uint8 toolClass);
    /// @notice A winch or crane tool can be used from its own vehicle only.
    error ToolNeedsItsVehicle(uint8 toolClass);
    /// @notice This tool class cannot be used at this lake.
    error ToolNotAllowed(uint8 lakeId, uint8 toolClass);
    /// @notice The cell index is outside the 12 by 12 grid.
    error UnknownCell(uint16 cellIndex);
    /// @notice The cell a cast or a map is anchored to is not a shore cell (ring 0) (ADR 0016).
    error NotAShoreCell(uint16 anchorCell);
    /// @notice The cable does not reach the target cell from the shore cell named (ADR 0016).
    error OutOfReach(uint16 anchorCell, uint16 cellIndex);
    /// @notice The minimum interval between two casts has not passed.
    error CastTooSoon(uint64 readyAt);
    /// @notice The player has no cast record with this id.
    error UnknownRecord(uint256 recordId);
    /// @notice The cargo this record was in has been sold.
    error RecordSold(uint256 recordId);
    /// @notice The record was opened before.
    error AlreadyOpened(uint256 recordId);
    /// @notice A sale names no record or more records than one call may sell.
    error InvalidSaleBatch(uint256 count);
    /// @notice The record is in the hold of another vehicle.
    error WrongHold(uint256 recordId, uint8 vehicleClass);
    /// @notice The player owns no metal detector.
    error DetectorNotOwned();
    /// @notice The detector holds no charge.
    error NoScanCharge(uint64 nextChargeAt);
    /// @notice Treasure maps cannot be used at the shared lake.
    error MapsNotAllowedHere(uint8 lakeId);
    /// @notice Missions are claimed on the day they were posted.
    error WrongMissionDay(uint32 day);
    /// @notice A day posts three missions, at the positions 0 to 2.
    error UnknownMission(uint8 index);
    /// @notice The player claimed this mission before.
    error MissionAlreadyClaimed(uint32 day, uint8 index);
    /// @notice The player has not done enough for this mission today.
    error MissionNotComplete(uint32 progress, uint32 target);
    /// @notice There are 12 equip slots, 0 to 11.
    error UnknownCosmeticSlot(uint8 slot);
    /// @notice The player does not own this cosmetic.
    error CosmeticNotOwned(uint8 cosmeticId);
    /// @notice This cosmetic does not go into this slot.
    error CosmeticDoesNotFit(uint8 slot, uint8 cosmeticId);
    /// @notice The reveal of this record was requested before.
    error AlreadyExhibited(uint256 recordId);
    /// @notice No reveal of this record waits for its finalization.
    error ExhibitNotRequested(uint256 recordId);
    /// @notice The reveal opens when the season is over.
    error SeasonNotOver();
    /// @notice The scores were revealed before.
    error ScoresAlreadyRevealed();
    /// @notice The scores have not been revealed yet.
    error ScoresNotRevealed();
    /// @notice The scores were published before.
    error ScoresAlreadyPublished();
    /// @notice A batch reveals 1 to 40 records.
    error InvalidRevealBatch(uint16 count);
    /// @notice Records are revealed in order: the batch has to start at this record.
    error RevealOutOfOrder(uint256 nextRecord);
    /// @notice Every record of the player is revealed already.
    error NothingToReveal();
    /// @notice This record has not been revealed yet.
    error RecordNotRevealed(uint256 recordId);
    /// @notice Selling and buying happen in Town.
    error NotInTown();
    /// @notice The player already has a purchase that waits for its finalization.
    error PurchasePending();
    /// @notice The player has no pending purchase with this id.
    error NoSuchPurchase();
    /// @notice No such SKU is sold.
    error UnknownSku(uint16 sku);
    /// @notice The quantity must be 1, or for fuel fit into the free space of the tank.
    error InvalidQuantity(uint16 quantity);
    /// @notice The public prerequisite of this SKU is not met, or it is already owned.
    error PrerequisiteMissing(uint16 sku);

    /// @notice Stores the leaf handles of one lake table. Anyone may call it, once per table.
    /// @param lakeId Lake, 1 to 4.
    /// @param zone Table slot: 0 Shore, 1 Mid, 2 Deep, 3 the beginner table (ADR 0017).
    function initLakeZone(uint8 lakeId, uint8 zone) external;

    /// @notice Registers the calling wallet, authorizes a session key, and forwards the attached
    /// ETH to it for gas.
    /// @param sessionKey Address that may play for the wallet, or the zero address for none.
    /// @param sessionExpiry Timestamp at which the session key stops working, at most 30 days ahead.
    function register(address sessionKey, uint64 sessionExpiry) external payable;

    /// @notice Replaces or revokes the session key of the calling wallet.
    /// @param sessionKey The new session key, or the zero address to revoke.
    /// @param sessionExpiry Timestamp at which the new key stops working.
    function setSession(address sessionKey, uint64 sessionExpiry) external payable;

    /// @notice Sets off for Town or a lake with an owned vehicle.
    /// @param destination 0 Town, 1 to 4 lakes.
    /// @param vehicleClass Vehicle to drive, 1 to 4. It can change in Town only.
    function travel(uint8 destination, uint8 vehicleClass) external;

    /// @notice Tows the vehicle back to Town when the tank cannot cover the way, for a fee.
    function towToTown() external;

    /// @notice Casts at a cell of the lake the player is at. The magnet hooks the object lying in
    /// the cell or one drifting through, by an encrypted coin (ADR 0015). The result, flagged when
    /// it hooked the object of the cell, and the outcome word when something left the lakebed,
    /// become decryptable by the player's wallet.
    /// The cable must reach the target from the shore cell the player casts from (ADR 0016).
    /// @param cellIndex Target cell, `y * 12 + x`.
    /// @param toolClass Tool to use, 1 to 4.
    /// @param anchorCell The shore cell (ring 0) the player casts from, `y * 12 + x`.
    function cast(uint16 cellIndex, uint8 toolClass, uint16 anchorCell) external;

    /// @notice Number of casts a player has made.
    /// @param player The wallet address.
    /// @return count The record count.
    function recordCount(address player) external view returns (uint256 count);

    /// @notice One cast record: public facts and encrypted handles.
    /// @param player The wallet address.
    /// @param recordId Position of the record, starting at 0.
    /// @return record The cast record.
    function getRecord(address player, uint256 recordId) external view returns (GameTypes.CastRecord memory record);

    /// @notice Public state of a lakebed cell.
    /// @param owner The player for a private lake, the zero address for the shared lake.
    /// @param lakeId Lake, 1 to 4.
    /// @param cellIndex Cell, `y * 12 + x`.
    /// @return generated Whether the cell has been touched.
    function cellStatus(address owner, uint8 lakeId, uint16 cellIndex) external view returns (bool generated);

    /// @notice Opens a cast record that is still in the cargo. A container adds the value of its
    /// content to the cargo, or a Torn Treasure Map to the map counter; any other record produces
    /// nothing. The content code becomes decryptable by the player's wallet.
    /// @param recordId The cast record to open.
    function openContainer(uint256 recordId) external;

    /// @notice Handle of a player's encrypted Torn Treasure Map counter. A zero handle means zero.
    /// @param player The wallet address.
    /// @return maps The counter handle, decryptable by the wallet only.
    function mapCountOf(address player) external view returns (euint8 maps);

    /// @notice Scans the cells around a center cell of the lake the player is at and spends one
    /// detector charge. The window is clipped at the grid edge. Each signal (0 nothing, 1 metal,
    /// 2 valuable) becomes decryptable by the player's wallet only.
    /// @param centerCell Center of the window, `y * 12 + x`.
    function scan(uint16 centerCell) external;

    /// @notice Number of scans a player has made.
    /// @param player The wallet address.
    /// @return count The scan count.
    function scanCount(address player) external view returns (uint256 count);

    /// @notice One scan: public facts and the signal handles, row by row over the clipped window.
    /// @param player The wallet address.
    /// @param scanId Position of the scan, starting at 0.
    /// @return scanRecord The scan record.
    function getScan(address player, uint256 scanId) external view returns (GameTypes.ScanRecord memory scanRecord);

    /// @notice Scan charges a player's detector holds now.
    /// @param player The wallet address.
    /// @return charges Charges ready to use.
    /// @return nextChargeAt Time the next charge arrives, 0 when the detector is full or missing.
    function scanChargesOf(address player) external view returns (uint8 charges, uint64 nextChargeAt);

    /// @notice Uses one Torn Treasure Map on a reachable cell of the private lake the player is
    /// at: the cell then holds an Epic or Legendary item. Without a map nothing changes, and the
    /// call does the same work either way. The cable must reach the cell from the shore cell the
    /// player stands at, as for a cast (ADR 0016).
    /// @param cellIndex Target cell, `y * 12 + x`.
    /// @param anchorCell The shore cell (ring 0) the player stands at, `y * 12 + x`.
    function useTreasureMap(uint16 cellIndex, uint16 anchorCell) external;

    /// @notice Claims one of the three missions of the current day and adds its reward to the
    /// encrypted coin balance. Day `d` posts the missions `(d + 2 * index) mod 6`.
    /// @param day The mission day (`timestamp / 86400`), which must be the current day.
    /// @param index Position of the mission among the three of the day, 0 to 2.
    function claimMission(uint32 day, uint8 index) external;

    /// @notice The public counters of a player at their first action of a day. Mission progress
    /// is the difference to the current counters, and zero when the snapshot is of another day.
    /// @param player The wallet address.
    /// @return snapshot The snapshot and the day it was taken on.
    function daySnapshotOf(address player) external view returns (GameTypes.DaySnapshot memory snapshot);

    /// @notice The missions of a day a player has claimed.
    /// @param player The wallet address.
    /// @param day The mission day.
    /// @return claimedMask Bit `index` is set when the mission at that position was claimed.
    function missionClaimedOf(address player, uint32 day) external view returns (uint8 claimedMask);

    /// @notice Shows an owned cosmetic in one of the 12 equip slots, or empties the slot.
    /// @param slot Equip slot: 0 hat, 1 vest, 2 boots, 3 to 6 paint and 7 to 10 sticker of the
    /// vehicles 1 to 4, 11 magnet skin.
    /// @param cosmeticId Cosmetic to show there, 0 for none.
    function equipCosmetic(uint8 slot, uint8 cosmeticId) external;

    /// @notice First step of a museum registration: the outcome word of one of the player's cast
    /// records, and its content code when the record was opened, become publicly decryptable.
    /// Works at any time while the game is not paused, also after the cargo was sold and after
    /// the season.
    /// @param recordId The cast record to reveal.
    function exhibit(uint256 recordId) external;

    /// @notice Second step of a museum registration: verifies the KMS proof and adds the find to
    /// the public collection of the player. Anyone may call it, once per record, at any time.
    /// @param player The player whose record is registered.
    /// @param recordId The cast record.
    /// @param abiEncodedCleartexts The outcome word, followed by the content code when the reveal
    /// was requested for an opened record, ABI encoded.
    /// @param decryptionProof The KMS signatures for those cleartexts.
    function finalizeExhibit(
        address player,
        uint256 recordId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external;

    /// @notice The public museum collection of a player.
    /// @param player The wallet address.
    /// @return museum The registered codes and the points.
    function museumOf(address player) external view returns (GameTypes.Museum memory museum);

    /// @notice The player who registered a code first in this season.
    /// @param code Lakebed code 1 to 100 or content code 101 to 124.
    /// @return player The wallet address, or the zero address when nobody registered the code.
    function firstFinderOf(uint8 code) external view returns (address player);

    /// @notice Sells the whole cargo of one owned vehicle in Town. Works while paused. Closes when
    /// the season ends: lifetime earnings are final from then on.
    /// @param vehicleClass Vehicle whose cargo is sold, 1 to 4.
    function sellCargo(uint8 vehicleClass) external;

    /// @notice Sells chosen cast records of one owned vehicle's hold in Town (ADR 0019). Each
    /// record adds what it brought into the hold to the coins and lifetime earnings and leaves the
    /// hold; the rest of the cargo stays. Works while paused and closes when the season ends, like
    /// `sellCargo`. Which records were sold becomes public, what they held does not.
    /// @param vehicleClass Vehicle whose hold the records are in, 1 to 4.
    /// @param recordIds The records to sell, 1 to `SELL_ITEMS_BATCH_MAX` of them, each unsold
    /// and in the current cargo of that hold.
    function sellItems(uint8 vehicleClass, uint256[] calldata recordIds) external;

    /// @notice First step of a purchase in Town. The success flag becomes publicly decryptable.
    /// @param sku What to buy.
    /// @param quantity 1, or the number of fuel units.
    function requestPurchase(uint16 sku, uint16 quantity) external;

    /// @notice Second step of a purchase: verifies the KMS proof and applies the purchase. Anyone
    /// may call it, once, also while paused and after the season.
    /// @param player The player whose purchase is finalized.
    /// @param purchaseId Id of the pending purchase.
    /// @param abiEncodedCleartexts The decrypted success flag, ABI encoded.
    /// @param decryptionProof The KMS signatures for that cleartext.
    function finalizePurchase(
        address player,
        uint256 purchaseId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external;

    /// @notice The purchase of a player that waits for its finalization.
    /// @param player The wallet address.
    /// @return exists Whether a purchase is pending.
    /// @return purchaseId Its id.
    /// @return sku What is bought.
    /// @return quantity 1, or the number of fuel units.
    /// @return ok Handle of the publicly decryptable success flag.
    function pendingPurchaseOf(
        address player
    ) external view returns (bool exists, uint64 purchaseId, uint16 sku, uint16 quantity, ebool ok);

    /// @notice After the season: marks the lifetime earnings of every player as publicly
    /// decryptable. Anyone may call it, once.
    function revealScores() external;

    /// @notice After `revealScores`: verifies the decrypted earnings and stores them as the final
    /// scores. Anyone may call it, once.
    /// @param abiEncodedCleartexts The earnings of the players who sold at least once, in
    /// registration order, ABI encoded.
    /// @param decryptionProof The KMS signatures for those cleartexts.
    function publishScores(bytes calldata abiEncodedCleartexts, bytes calldata decryptionProof) external;

    /// @notice After the season: marks roll, result, outcome, and content code of the next cast
    /// records of a player as publicly decryptable. Anyone may call it.
    /// @param player The player whose records are revealed.
    /// @param fromRecord First record of the batch: the number of records already revealed.
    /// @param count Records to reveal, 1 to 40. The batch ends with the last record.
    function revealRecords(address player, uint256 fromRecord, uint16 count) external;

    /// @notice Verifies the KMS proof of one revealed cast record, looks its roll up in the
    /// public table, and reports whether result, outcome, and content code are consistent with it
    /// and with the capacity snapshot of the record. Anyone may call it.
    /// @param player The player who cast.
    /// @param recordId The cast record.
    /// @param abiEncodedCleartexts Roll, result, and outcome word, followed by the content code
    /// when the record was opened, ABI encoded.
    /// @param decryptionProof The KMS signatures for those cleartexts.
    function verifyRecord(
        address player,
        uint256 recordId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external;

    /// @notice Progress of the score reveal.
    /// @return scoresRevealed Whether the earnings are publicly decryptable.
    /// @return scoresPublished Whether the final earnings are stored.
    function revealState() external view returns (bool scoresRevealed, bool scoresPublished);

    /// @notice The final lifetime earnings of a player, valid once the scores are published.
    /// @param player The wallet address.
    /// @return earnings The verified earnings.
    function finalEarningsOf(address player) external view returns (uint64 earnings);

    /// @notice Number of cast records of a player that are revealed.
    /// @param player The wallet address.
    /// @return count Records 0 to `count - 1` are publicly decryptable.
    function recordsRevealedOf(address player) external view returns (uint256 count);

    /// @notice Stops new gameplay actions. Finalize, sell, and reveal functions keep working.
    function pause() external;

    /// @notice Allows gameplay actions again.
    function unpause() external;

    /// @notice True once all 12 lake zone tables are initialized.
    /// @return ready Whether registration and play are possible.
    function tablesReady() external view returns (bool ready);

    /// @notice The fixed parameters of the season and its pause flag.
    /// @return seasonStart First second of the season.
    /// @return seasonEnd First second after the season.
    /// @return playerCap Registered players the season accepts.
    /// @return paused Whether new gameplay actions are stopped.
    function season() external view returns (uint64 seasonStart, uint64 seasonEnd, uint16 playerCap, bool paused);

    /// @notice Number of registered players.
    /// @return count The player count.
    function playerCount() external view returns (uint256 count);

    /// @notice Registered player by registration order.
    /// @param index Position, starting at 0.
    /// @return player The wallet address.
    function playerAt(uint256 index) external view returns (address player);

    /// @notice The public profile of a player.
    /// @param player The wallet address.
    /// @return profile The public state.
    function getPlayer(address player) external view returns (GameTypes.PlayerPublic memory profile);

    /// @notice Handle of a player's encrypted coin balance. A zero handle means zero.
    /// @param player The wallet address.
    /// @return coins The balance handle, decryptable by the wallet only.
    function coinsOf(address player) external view returns (euint64 coins);

    /// @notice Handles of the encrypted cargo of one vehicle. A zero handle means zero.
    /// @param player The wallet address.
    /// @param vehicleClass Vehicle, 1 to 4.
    /// @return grams The cargo weight handle.
    /// @return value The cargo value handle.
    function cargoOf(address player, uint8 vehicleClass) external view returns (euint32 grams, euint64 value);

    /// @notice Handle of a player's encrypted lifetime earnings. A zero handle means zero.
    /// @param player The wallet address.
    /// @return earnings The earnings handle.
    function lifetimeEarningsOf(address player) external view returns (euint64 earnings);
}
