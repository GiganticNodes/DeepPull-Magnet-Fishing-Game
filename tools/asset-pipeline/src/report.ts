import type { LayoutIssue } from '@deeppull/game-data';

import type { ImpostorEntry } from './impostor/impostors.ts';
import type { TextureMode } from './options.ts';
import type { FileTextureMode } from './process-model.ts';
import type { TextureRecord } from './textures.ts';

/** PRD 19: initial payload at most 12 MB compressed (decimal megabytes). */
export const INITIAL_PAYLOAD_BUDGET_BYTES = 12_000_000;

export type ModelKind = 'slot' | 'location-part' | 'location-ground';

/** One written GLB. Paths are relative to the repository root, with forward slashes. */
export interface ModelEntry {
  readonly kind: ModelKind;
  /** Asset id (`A-001`) for slots and parts, location slug for grounds. */
  readonly asset: string;
  /** Manifest slot id, or null for location parts and grounds. */
  readonly slot: string | null;
  /** Manifest group for slots, `locations` for grounds, `location-parts` for parts. */
  readonly group: string;
  readonly source: string;
  readonly output: string;
  /** Site path the game loads, for example `/assets/models/landmarks/jetty-village-pond.glb`. */
  readonly url: string;
  readonly sourceBytes: number;
  readonly outputBytes: number;
  readonly triangles: number;
  readonly trianglesPerLod: Readonly<Record<string, number>>;
  readonly vertices: number;
  readonly textureMode: FileTextureMode;
  readonly textures: readonly TextureRecord[];
  readonly animations: readonly string[];
  /** Meshes that keep float positions, with the reason (empty for every current export). */
  readonly floatPositions: readonly string[];
  /** Largest bounds difference of a mesh after quantization, in millimeters. */
  readonly maxPositionErrorMm: number;
  readonly sourceSha256: string;
  readonly outputSha256: string;
  /** Source hash plus pipeline version and texture settings: equal keys skip the rebuild. */
  readonly cacheKey: string;
}

export interface LocationEntry {
  readonly location: string;
  readonly layout: string;
  /** Written JSON, or null when the location could not be written. */
  readonly output: string | null;
  readonly url: string | null;
  readonly groundUrl: string | null;
  readonly placements: number;
  /** Asset ids placed by the layout that have no model slot and ship as location parts. */
  readonly parts: readonly string[];
  readonly issues: readonly LayoutIssue[];
}

export interface UnmappedAsset {
  readonly asset: string;
  readonly folder: string;
  readonly reason: string;
  /** True when a location places it, so it ships as a location part anyway. */
  readonly shippedAsLocationPart: boolean;
}

export interface UnfilledSlotEntry {
  readonly slot: string;
  readonly group: string;
  readonly reason: string;
}

export interface UnbuiltSlotEntry {
  readonly slot: string;
  readonly asset: string;
  readonly folder: string;
}

export interface PipelineReport {
  readonly generatedBy: string;
  readonly pipelineVersion: number;
  readonly textures: {
    readonly requested: TextureMode;
    readonly used: 'ktx2' | 'png';
    readonly toktx: string | null;
    readonly note: string | null;
  };
  readonly payload: {
    readonly files: number;
    readonly bytes: number;
    readonly budgetBytes: number;
    readonly withinBudget: boolean;
    readonly byGroup: Readonly<Record<string, { readonly files: number; readonly bytes: number }>>;
  };
  readonly models: readonly ModelEntry[];
  readonly locations: readonly LocationEntry[];
  readonly unmapped: {
    /** Asset folders that fill no model slot, with the reason. */
    readonly assets: readonly UnmappedAsset[];
    /** Model slots that no asset fills. */
    readonly slots: readonly UnfilledSlotEntry[];
    /** Slots an asset maps to, whose GLB the Blender lane has not exported yet. */
    readonly slotsNotBuilt: readonly UnbuiltSlotEntry[];
    /** Folders with a GLB that the generation manifest does not list. */
    readonly unknownFolders: readonly string[];
    /** Location slugs without a complete folder yet. */
    readonly locationsNotBuilt: readonly string[];
  };
  /**
   * The far pictures of the slots the game draws as impostors (`impostor/impostors.ts`); absent
   * in reports written before the step existed.
   */
  readonly impostors?: readonly ImpostorEntry[];
  readonly removed: readonly string[];
  /**
   * Outputs of the previous run kept because their job failed in this one (a failed export or
   * optimization, or a location whose layout breaks the contract or whose models failed): the
   * file stays, and so do its entries here and in the available list.
   */
  readonly kept: readonly string[];
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

export function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(2)} MB`;
}

/** The payload totals of the written models. */
export function payloadOf(models: readonly ModelEntry[]): PipelineReport['payload'] {
  const byGroup: Record<string, { files: number; bytes: number }> = {};
  let bytes = 0;
  for (const model of models) {
    bytes += model.outputBytes;
    const group = (byGroup[model.group] ??= { files: 0, bytes: 0 });
    group.files += 1;
    group.bytes += model.outputBytes;
  }
  const sorted = Object.fromEntries(Object.entries(byGroup).sort(([a], [b]) => a.localeCompare(b)));
  return {
    files: models.length,
    bytes,
    budgetBytes: INITIAL_PAYLOAD_BUDGET_BYTES,
    withinBudget: bytes <= INITIAL_PAYLOAD_BUDGET_BYTES,
    byGroup: sorted,
  };
}

/** The closing summary of a run, one line per fact. */
export function summaryLines(
  report: PipelineReport,
  counts: { written: number; unchanged: number },
): string[] {
  const kinds = (kind: ModelEntry['kind']) =>
    report.models.filter((model) => model.kind === kind).length;
  const sourceBytes = report.models.reduce((sum, model) => sum + model.sourceBytes, 0);
  const { payload } = report;
  const lines = [
    '',
    `Models: ${payload.files} (${kinds('slot')} slots, ${kinds('location-part')} location parts, ${kinds('location-ground')} location grounds); written ${counts.written}, unchanged ${counts.unchanged}, removed ${report.removed.length}, kept from the previous run after a failure ${report.kept.length}.`,
    `Locations written: ${report.locations.filter((location) => location.output !== null).length} of ${report.locations.length} found; not built yet: ${report.unmapped.locationsNotBuilt.join(', ') || 'none'}.`,
    `Impostors: ${(report.impostors ?? []).map((entry) => entry.slot).join(', ') || 'none'}.`,
    `Textures: ${report.textures.used === 'ktx2' ? `KTX2 with ${report.textures.toktx ?? 'toktx'}` : 'PNG kept as baked'}${report.textures.note === null ? '' : ` (${report.textures.note})`}.`,
    `Payload: ${megabytes(payload.bytes)} of models (from ${megabytes(sourceBytes)} of sources) against the PRD 19 initial payload budget of ${megabytes(payload.budgetBytes)}: ${payload.withinBudget ? 'within' : `over by ${megabytes(payload.bytes - payload.budgetBytes)}`}. The budget covers what loads before play; lake and region assets stream on demand.`,
    `  By group: ${Object.entries(payload.byGroup)
      .map(([group, value]) => `${group} ${megabytes(value.bytes)} (${value.files})`)
      .join(', ')}.`,
  ];
  return [...lines, ...mappingLines(report)];
}

/** The mapping gaps, warnings, and errors of a run. */
export function mappingLines(report: PipelineReport): string[] {
  const { unmapped } = report;
  const lines = [
    `Asset folders without a model slot: ${unmapped.assets.length} (${unmapped.assets.filter((asset) => asset.shippedAsLocationPart).length} ship as location parts).`,
    `Model slots without an asset: ${unmapped.slots.map((slot) => slot.slot).join(', ') || 'none'}.`,
    `Model slots mapped but not exported yet: ${unmapped.slotsNotBuilt.map((slot) => `${slot.slot} (${slot.asset})`).join(', ') || 'none'}.`,
  ];
  if (unmapped.unknownFolders.length > 0) {
    lines.push(
      `Folders the generation manifest does not list: ${unmapped.unknownFolders.join(', ')}.`,
    );
  }
  if (report.warnings.length > 0) {
    lines.push(
      `Warnings: ${report.warnings.length}.`,
      ...report.warnings.map((warning) => `  ${warning}`),
    );
  }
  if (report.errors.length > 0) {
    lines.push(`Errors: ${report.errors.length}.`, ...report.errors.map((error) => `  ${error}`));
  }
  return lines;
}
