// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint16, euint32, euint64} from "@fhevm/solidity/lib/FHE.sol";

/// @title Encrypted table lookup of Deep Pull
/// @notice Maps an encrypted roll to one packed outcome word with a balanced tree of scalar
/// comparisons and selects, and unpacks the word. This is the only lookup of the project.
/// @dev The work depends on the table size alone, never on the roll or on the result.
library FheLookup {
    /// @notice The table has no entry.
    error EmptyTable();

    /// @notice The lower bounds and the leaves describe tables of different sizes.
    error TableSizeMismatch(uint256 boundCount, uint256 leafCount);

    /// @notice The leaves of this table are already stored.
    error LeavesAlreadyStored();

    /// @dev Layout of the packed outcome word: value in bits 32 to 55, grams in bits 8 to 31,
    /// code in bits 0 to 7.
    uint8 internal constant GRAMS_SHIFT = 8;
    uint8 internal constant VALUE_SHIFT = 32;
    uint32 internal constant GRAMS_MASK = 0xFFFFFF;

    uint256 private constant BOUND_BYTES = 2;
    uint256 private constant WORD_BYTES = 8;

    /// @notice Stores one trivially encrypted leaf per outcome word, once per table.
    /// @dev The words are public, so trivial encryption leaks nothing. Storing the handles once is
    /// cheaper than encrypting them again on every lookup (PRD section 21, item 4).
    /// @param packedWords Outcome words, 8 bytes each, big endian.
    /// @param leaves Storage array that receives the leaf handles. It must be empty.
    function storeLeaves(bytes memory packedWords, euint64[] storage leaves) internal {
        if (leaves.length != 0) revert LeavesAlreadyStored();
        uint256 count = packedWords.length / WORD_BYTES;
        if (count == 0) revert EmptyTable();
        for (uint256 index = 0; index < count; ++index) {
            uint64 word;
            assembly ("memory-safe") {
                word := shr(192, mload(add(add(packedWords, 32), mul(index, 8))))
            }
            euint64 leaf = FHE.asEuint64(word);
            FHE.allowThis(leaf);
            leaves.push(leaf);
        }
    }

    /// @notice Selects the outcome word of the roll range that holds `roll`.
    /// @dev For `n` entries this is `n - 1` scalar comparisons and `n - 1` selects, with a depth
    /// of one comparison plus `ceil(log2 n)` selects.
    /// @param roll The encrypted 16 bit roll.
    /// @param lowerBounds Sorted lower bounds of the roll ranges, 2 bytes each, big endian.
    /// @param leaves One stored leaf handle per roll range.
    /// @return word The encrypted outcome word.
    function lookup(euint16 roll, bytes memory lowerBounds, euint64[] storage leaves) internal returns (euint64 word) {
        uint256 count = leaves.length;
        if (count == 0) revert EmptyTable();
        if (lowerBounds.length != count * BOUND_BYTES) {
            revert TableSizeMismatch(lowerBounds.length / BOUND_BYTES, count);
        }

        ebool[] memory atOrAbove = new ebool[](count - 1);
        for (uint256 entry = 1; entry < count; ++entry) {
            atOrAbove[entry - 1] = FHE.ge(roll, _lowerBoundAt(lowerBounds, entry));
        }
        return selectByFlags(atOrAbove, leaves);
    }

    /// @notice Selects the leaf of the last entry whose lower bound the key has reached.
    /// @dev The tree of every lookup. Bottom up pairwise merge: a part covers a run of consecutive
    /// entries, and joining two neighbors keeps the right part when the key has reached the right
    /// part's first lower bound. An odd part carries over to the next round. The flags must be
    /// monotone: a key that reached an entry has reached every entry before it.
    /// @param atOrAbove Flag `k - 1` says that the key is at or above the lower bound of entry `k`.
    /// @param leaves One stored leaf handle per entry, one more than there are flags.
    /// @return word The encrypted word of the selected entry.
    function selectByFlags(ebool[] memory atOrAbove, euint64[] storage leaves) internal returns (euint64 word) {
        uint256 count = leaves.length;
        if (count == 0) revert EmptyTable();
        if (atOrAbove.length + 1 != count) revert TableSizeMismatch(atOrAbove.length + 1, count);

        euint64[] memory values = new euint64[](count);
        // First entry that each part covers.
        uint256[] memory starts = new uint256[](count);
        for (uint256 index = 0; index < count; ++index) {
            values[index] = leaves[index];
            starts[index] = index;
        }

        while (count > 1) {
            uint256 merged = 0;
            for (uint256 left = 0; left + 1 < count; left += 2) {
                ebool inRightPart = atOrAbove[starts[left + 1] - 1];
                values[merged] = FHE.select(inRightPart, values[left + 1], values[left]);
                starts[merged] = starts[left];
                ++merged;
            }
            if (count % 2 == 1) {
                values[merged] = values[count - 1];
                starts[merged] = starts[count - 1];
                ++merged;
            }
            count = merged;
        }
        return values[0];
    }

    /// @notice Splits an outcome word into its three fields.
    /// @param word The encrypted outcome word.
    /// @return code Item code, 0 for an empty cell.
    /// @return grams Weight in grams.
    /// @return value Sale price of an item, 0 for a container, penalty of a hazard.
    function unpack(euint64 word) internal returns (euint8 code, euint32 grams, euint64 value) {
        code = FHE.asEuint8(word);
        grams = FHE.and(FHE.asEuint32(FHE.shr(word, GRAMS_SHIFT)), GRAMS_MASK);
        value = FHE.shr(word, VALUE_SHIFT);
    }

    /// @notice Whether an unpacked code lies in a closed range of codes, such as the hazards.
    /// @dev Both bounds count: direct items follow the hazards (ADR 0022), so `code >= first`
    /// alone would take them for hazards. Two scalar comparisons side by side and one AND, the
    /// same work for every code.
    /// @param code The encrypted code.
    /// @param first The first code of the range.
    /// @param last The last code of the range.
    /// @return inside True when `first <= code <= last`.
    function inCodeRange(euint8 code, uint8 first, uint8 last) internal returns (ebool inside) {
        return FHE.and(FHE.ge(code, first), FHE.le(code, last));
    }

    /// @notice `a - b`, or zero when `b` is larger: an encrypted balance never underflows.
    /// @param a The balance.
    /// @param b The amount to subtract.
    /// @param zero An encrypted zero the calling contract may use.
    /// @return difference The saturated difference.
    function saturatingSub(euint64 a, euint64 b, euint64 zero) internal returns (euint64 difference) {
        return FHE.select(FHE.ge(a, b), FHE.sub(a, b), zero);
    }

    function _lowerBoundAt(bytes memory lowerBounds, uint256 index) private pure returns (uint16 bound) {
        assembly ("memory-safe") {
            bound := shr(240, mload(add(add(lowerBounds, 32), mul(index, 2))))
        }
    }
}
