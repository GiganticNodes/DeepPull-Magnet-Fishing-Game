# 0009: Tripo generated base meshes for characters and animals

- Status: accepted
- Date: 2026-11-16

## Context

The town characters, the player, and the animals were first sculpted by scripts in the Blender asset kit (`assets-src/asset for game/_pipeline/`). In the developer's review the generated faces, hair, hands, and clothing stayed far from the reference sheets. `CLAUDE.md` section 10 allows AI generated meshes only after their license terms are confirmed and recorded, and only after retopology to the poly budget. `CREDITS.md` asks for an ADR for any third party license other than CC0.

## Decision

The developer generates the base mesh and base color of each character and animal in Tripo (tripo3d.ai), from the reference sheet in the asset folder. The account is on a paid plan (confirmed by the developer on 2026-11-16).

Tripo's help center states that models made on a paid plan may be used commercially, and that the copyright of generated models belongs to the user. The pages are listed in `assets-src/licenses/tripo.md`. Free plan outputs are not used, because Tripo's own pages disagree about the rights to them.

Agents never call Tripo. They take the developer's GLB from the asset folder and rebuild it with the asset kit:

- real scale and orientation
- decimation to the LOD budgets of `docs/style-guide-3d.md`
- our own armature, weights, and actions under the existing bone and action names
- an own baked texture set
- LODs, export, validation, and a reproducible script

Any rig that comes inside the Tripo file is discarded. Every rebuilt asset's `report.md` names its Tripo source file under "Third party inputs".

## Consequences

- Silhouettes and proportions come from Tripo's reading of the reference sheets.
- Materials and shading follow ADR 0007.
- The Tripo source GLBs stay next to the rebuilt assets in `assets-src/asset for game/`. Because the copyright belongs to the account holder, publishing them in this public repository is the developer's decision.
- If Tripo's terms change, the outputs generated before the change keep the terms recorded in `assets-src/licenses/tripo.md`.
