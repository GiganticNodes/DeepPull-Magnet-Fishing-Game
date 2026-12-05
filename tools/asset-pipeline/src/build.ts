import { existsSync } from 'node:fs';
import { readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';

import {
  CREEK_TOWARD_METERS,
  LAKE_AREA_RADIUS_METERS,
  LOCATION_SLUGS,
  STRUCTURE_ASSETS,
  isLocationSlug,
  parseShippedLocation,
  validateLocationLayout,
  type CreekEnds,
  type LayoutIssue,
  type LocationLayout,
  type LocationSlug,
  type SectionPoint,
  type ShippedLocation,
  type ShippedPlacement,
} from '@deeppull/game-data';
import type { NodeIO } from '@gltf-transform/core';

import { readGenerationManifest, type SourceAsset } from './catalog.ts';
import { runImpostors, type ImpostorJob } from './impostor/impostors.ts';
import { impostorLayoutOf } from './impostor/layout.ts';
import { fileSha256, formatJson, isInside, sha256, writeIfChanged } from './files.ts';
import {
  acrossOnCircle,
  crossSectionAt,
  deckTopAt,
  finestTriangles,
  placeTriangles,
  roadProfile,
  spanClearance,
  type Clearance,
  type Triangle,
} from './location-measure.ts';
import { buildMapping, type AssetResolution } from './mapping.ts';
import { glassCacheTag } from './optimize/glass.ts';
import type { PipelineOptions } from './options.ts';
import { LOCATION_SOURCE_CATEGORY, REPO_ROOT, displayPath, publicUrl } from './paths.ts';
import {
  PIPELINE_VERSION,
  createIO,
  optimizeModel,
  type TextureStrategy,
} from './process-model.ts';
import {
  mappingLines,
  payloadOf,
  summaryLines,
  type LocationEntry,
  type ModelEntry,
  type ModelKind,
  type PipelineReport,
  type UnbuiltSlotEntry,
  type UnmappedAsset,
} from './report.ts';
import { STANDING_HEIGHTS, standingHeight, standingHeightProblem } from './standing-height.ts';
import { detectToktx, runCommand, type CommandRunner } from './textures.ts';
import { listModelSlots, readWebManifest, type CatalogData } from './web-manifest.ts';

export type GameData = CatalogData;

export interface PipelineDependencies {
  readonly gameData: GameData;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly runner?: CommandRunner;
  readonly log?: (line: string) => void;
  readonly warn?: (line: string) => void;
  /** Root that report paths are relative to (the repository root). */
  readonly displayRoot?: string;
}

export interface PipelineRun {
  readonly exitCode: 0 | 1;
  /** The report of the run; undefined when there was nothing to do or for a dry run. */
  readonly report: PipelineReport | undefined;
}

interface ModelJob {
  readonly kind: ModelKind;
  readonly asset: string;
  readonly slot: string | null;
  readonly group: string;
  readonly source: string;
  readonly output: string;
  readonly url: string;
}

interface LocationPlan {
  readonly slug: LocationSlug;
  readonly layoutFile: string;
  readonly groundFile: string;
  readonly layout: LocationLayout | undefined;
  readonly issues: LayoutIssue[];
  readonly errors: string[];
}

/** The generated list the game manifest reads to mark slots available. */
export interface AvailableModels {
  readonly generatedBy: string;
  readonly models: readonly string[];
  readonly locations: readonly string[];
  /** Model slots with a baked impostor (`impostor/impostors.ts`). */
  readonly impostors: readonly string[];
}

const GENERATED_BY = '@deeppull/asset-pipeline (pnpm --filter @deeppull/asset-pipeline build)';

const TOKTX_MISSING_WARNING =
  'KTX-Software toktx was not found (TOKTX_PATH is not set and toktx is not on PATH). Textures stay PNG in every file; install KTX-Software 4 or later and rerun to write KTX2 textures.';

function isHidden(name: string): boolean {
  return name.startsWith('_') || name.startsWith('.');
}

/** Every `<category>/<slug>` folder of the source, with whether its `<slug>.glb` exists. */
async function scanSource(source: string): Promise<Map<string, boolean>> {
  const folders = new Map<string, boolean>();
  for (const category of await readdir(source, { withFileTypes: true })) {
    if (!category.isDirectory() || isHidden(category.name)) continue;
    const categoryPath = path.join(source, category.name);
    for (const slug of await readdir(categoryPath, { withFileTypes: true })) {
      if (!slug.isDirectory() || isHidden(slug.name)) continue;
      folders.set(
        `${category.name}/${slug.name}`,
        existsSync(path.join(categoryPath, slug.name, `${slug.name}.glb`)),
      );
    }
  }
  return folders;
}

async function readPreviousReport(file: string): Promise<PipelineReport | undefined> {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8')) as Partial<PipelineReport>;
    return Array.isArray(parsed.models) && Array.isArray(parsed.locations)
      ? (parsed as PipelineReport)
      : undefined;
  } catch {
    return undefined;
  }
}

function sourceGlb(source: string, asset: SourceAsset): string {
  return path.join(source, asset.category, asset.slug, `${asset.slug}.glb`);
}

async function planLocations(
  source: string,
  assetsById: ReadonlyMap<string, SourceAsset>,
  warnings: string[],
): Promise<{ plans: LocationPlan[]; notBuilt: string[] }> {
  const root = path.join(source, LOCATION_SOURCE_CATEGORY);
  const plans: LocationPlan[] = [];
  const notBuilt: string[] = [];
  if (existsSync(root)) {
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (entry.isDirectory() && !isHidden(entry.name) && !isLocationSlug(entry.name)) {
        warnings.push(
          `${LOCATION_SOURCE_CATEGORY}/${entry.name} is not one of the locations ${LOCATION_SLUGS.join(', ')}.`,
        );
      }
    }
  }
  for (const slug of LOCATION_SLUGS) {
    const folder = path.join(root, slug);
    const layoutFile = path.join(folder, 'layout.json');
    const groundFile = path.join(folder, `${slug}.glb`);
    if (!existsSync(layoutFile) || !existsSync(groundFile)) {
      notBuilt.push(slug);
      continue;
    }
    const errors: string[] = [];
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(layoutFile, 'utf8')) as unknown;
    } catch (error) {
      errors.push(
        `${slug}: layout.json is not valid JSON (${error instanceof Error ? error.message : String(error)}).`,
      );
      plans.push({ slug, layoutFile, groundFile, layout: undefined, issues: [], errors });
      continue;
    }
    const { layout, issues } = validateLocationLayout(raw, slug, {
      assetSlugOf: (id) => assetsById.get(id)?.slug,
    });
    for (const issue of issues) {
      const line = `${slug}: layout.json ${issue.path === '' ? '' : `${issue.path} `}${issue.message}`;
      if (issue.severity === 'error') errors.push(line);
      else warnings.push(line);
    }
    plans.push({ slug, layoutFile, groundFile, layout, issues: [...issues], errors });
  }
  return { plans, notBuilt };
}

/**
 * Runs the pipeline: maps every Blender asset to its model slot, plans the location grounds
 * and the parts their layouts place, optimizes every GLB that changed, writes the location
 * JSON, the generated list of available models, and the report, and removes outputs that no
 * longer have a source. Exit code 1 when any file failed.
 */
export async function runPipeline(
  options: PipelineOptions,
  dependencies: PipelineDependencies,
): Promise<PipelineRun> {
  const log =
    dependencies.log ??
    ((line: string) => {
      console.log(line);
    });
  const warn =
    dependencies.warn ??
    ((line: string) => {
      console.warn(`Warning: ${line}`);
    });
  const runner = dependencies.runner ?? runCommand;
  const displayRoot = dependencies.displayRoot ?? REPO_ROOT;
  const shown = (file: string) => displayPath(file, displayRoot);
  const errors: string[] = [];
  const warnings: string[] = [];

  for (const [file, what] of [
    [options.source, 'Source folder'],
    [options.generationManifest, 'Generation manifest'],
  ] as const) {
    if (existsSync(file)) continue;
    if (options.sourceExplicit) {
      log(`${what} not found: ${shown(file)}.`);
      return { exitCode: 1, report: undefined };
    }
    // A checkout without the Blender sources (CI): nothing to do, and no output is touched.
    log(`${what} not found: ${shown(file)}. Nothing to do; the existing outputs stay as they are.`);
    return { exitCode: 0, report: undefined };
  }

  const assets = await readGenerationManifest(options.generationManifest);
  const assetsById = new Map(assets.map((asset) => [asset.id, asset]));
  const webManifest = await readWebManifest(options.webManifest);
  const slots = listModelSlots(webManifest, dependencies.gameData);
  const mapping = buildMapping(
    assets,
    slots,
    dependencies.gameData,
    webManifest.wearableCategories,
  );
  errors.push(...mapping.errors);

  const folders = await scanSource(options.source);
  const known = new Set(assets.map((asset) => `${asset.category}/${asset.slug}`));
  const unknownFolders = [...folders]
    .filter(
      ([folder, hasGlb]) =>
        hasGlb && !known.has(folder) && !folder.startsWith(`${LOCATION_SOURCE_CATEGORY}/`),
    )
    .map(([folder]) => folder)
    .sort();
  const hasGlb = (asset: SourceAsset) => folders.get(`${asset.category}/${asset.slug}`) === true;

  const { plans, notBuilt } = await planLocations(options.source, assetsById, warnings);

  // Jobs: model slots, then the parts and grounds of the valid locations.
  const jobs = new Map<string, ModelJob>();
  const addJob = (job: ModelJob) => {
    const existing = jobs.get(job.output);
    if (existing !== undefined && existing.asset !== job.asset) {
      errors.push(`${existing.asset} and ${job.asset} would both write ${shown(job.output)}.`);
      return;
    }
    jobs.set(job.output, job);
  };
  const slotsNotBuilt: UnbuiltSlotEntry[] = [];
  for (const asset of assets) {
    const resolution = mapping.resolutions.get(asset.id);
    if (resolution?.kind !== 'slot') continue;
    if (!hasGlb(asset)) {
      slotsNotBuilt.push({
        slot: resolution.slot.id,
        asset: asset.id,
        folder: `${asset.category}/${asset.slug}`,
      });
      continue;
    }
    const output = path.join(
      options.out,
      'models',
      resolution.slot.group,
      `${resolution.slot.id}.glb`,
    );
    addJob({
      kind: 'slot',
      asset: asset.id,
      slot: resolution.slot.id,
      group: resolution.slot.group,
      source: sourceGlb(options.source, asset),
      output,
      url: resolution.slot.url,
    });
  }

  const partAssets = new Set<string>();
  for (const plan of plans) {
    if (plan.layout === undefined) continue;
    const parts: SourceAsset[] = [];
    for (const placement of plan.layout.placements) {
      const asset = assetsById.get(placement.asset);
      if (asset === undefined) continue;
      if (!hasGlb(asset)) {
        plan.errors.push(
          `${plan.slug}: placement asset ${asset.id} (${asset.slug}) has no exported GLB yet.`,
        );
      } else if (mapping.resolutions.get(asset.id)?.kind !== 'slot') {
        parts.push(asset);
      }
    }
    if (plan.errors.length > 0) continue;
    for (const asset of parts) {
      partAssets.add(asset.id);
      const output = path.join(options.out, 'models', 'locations', 'parts', `${asset.slug}.glb`);
      addJob({
        kind: 'location-part',
        asset: asset.id,
        slot: null,
        group: 'location-parts',
        source: sourceGlb(options.source, asset),
        output,
        url: publicUrl(options.out, output),
      });
    }
    const output = path.join(options.out, 'models', 'locations', `${plan.slug}.glb`);
    addJob({
      kind: 'location-ground',
      asset: plan.slug,
      slot: null,
      group: 'locations',
      source: plan.groundFile,
      output,
      url: publicUrl(options.out, output),
    });
  }
  for (const plan of plans) errors.push(...plan.errors);

  const unmappedAssets: UnmappedAsset[] = assets
    .map((asset) => ({ asset, resolution: mapping.resolutions.get(asset.id) }))
    .filter(
      (
        entry,
      ): entry is { asset: SourceAsset; resolution: Exclude<AssetResolution, { kind: 'slot' }> } =>
        entry.resolution !== undefined && entry.resolution.kind !== 'slot',
    )
    .map(({ asset, resolution }) => ({
      asset: asset.id,
      folder: `${asset.category}/${asset.slug}`,
      reason: resolution.reason,
      shippedAsLocationPart: partAssets.has(asset.id),
    }));
  for (const asset of unmappedAssets) {
    if (mapping.resolutions.get(asset.asset)?.kind === 'unmapped') {
      warnings.push(`${asset.asset} (${asset.folder}) is unmapped: ${asset.reason}`);
    }
  }
  for (const folder of unknownFolders)
    warnings.push(`${folder} has a GLB but is not in the generation manifest.`);

  const sortedJobs = [...jobs.values()].sort((a, b) => a.output.localeCompare(b.output));

  // Textures.
  let strategy: TextureStrategy = { mode: 'png' };
  let toktxNote: string | null = null;
  let toktxPath: string | null = null;
  if (options.textureMode !== 'png') {
    const detection = await detectToktx(options.toktx, dependencies.env, runner);
    if (detection.available) {
      strategy = { mode: 'ktx2', toktx: detection.toktx, runner };
      toktxPath = `${shown(detection.toktx.path)} ${detection.toktx.version}`;
    } else if (options.textureMode === 'ktx2') {
      log(`--texture-mode ktx2 needs toktx: ${detection.reason}.`);
      return { exitCode: 1, report: undefined };
    } else {
      warn(TOKTX_MISSING_WARNING);
      toktxNote = detection.reason;
    }
  } else {
    toktxNote = '--texture-mode png';
  }
  const textureFingerprint = strategy.mode === 'png' ? 'png' : `ktx2:${strategy.toktx.version}`;

  const unmapped: PipelineReport['unmapped'] = {
    assets: unmappedAssets,
    slots: mapping.unfilledSlots.map(({ slot, reason }) => ({
      slot: slot.id,
      group: slot.group,
      reason,
    })),
    slotsNotBuilt,
    unknownFolders,
    locationsNotBuilt: notBuilt,
  };

  if (options.dryRun) {
    log(
      `Dry run: ${sortedJobs.length} GLB files would be written, ${plans.filter((plan) => plan.errors.length === 0).length} location layouts.`,
    );
    for (const job of sortedJobs)
      log(`  ${job.asset.padEnd(14)} ${shown(job.source)} -> ${shown(job.output)}`);
    const dryReport: PipelineReport = {
      generatedBy: GENERATED_BY,
      pipelineVersion: PIPELINE_VERSION,
      textures: {
        requested: options.textureMode,
        used: strategy.mode,
        toktx: toktxPath,
        note: toktxNote,
      },
      payload: payloadOf([]),
      models: [],
      locations: [],
      unmapped,
      removed: [],
      kept: [],
      errors,
      warnings,
    };
    for (const line of mappingLines(dryReport)) log(line);
    return { exitCode: errors.length > 0 ? 1 : 0, report: undefined };
  }

  // Optimize.
  const previous = await readPreviousReport(options.report);
  const previousByOutput = new Map((previous?.models ?? []).map((model) => [model.output, model]));
  const io = await createIO();
  const models: ModelEntry[] = [];
  const failedUrls = new Set<string>();
  const kept: string[] = [];
  /**
   * Keeps the file and the report entry of the previous run for an output whose job failed now,
   * so one broken export or layout never removes what the game already ships. Returns false
   * when there is nothing to keep.
   */
  const keepPrevious = (output: string): boolean => {
    const entry = previousByOutput.get(output);
    if (entry === undefined || models.some((model) => model.output === output)) return false;
    if (!existsSync(path.resolve(displayRoot, output))) return false;
    models.push(entry);
    kept.push(output);
    return true;
  };
  let written = 0;
  let unchanged = 0;
  for (const [index, job] of sortedJobs.entries()) {
    const progress = `[${String(index + 1).padStart(String(sortedJobs.length).length)}/${sortedJobs.length}]`;
    try {
      const sourceBytes = new Uint8Array(await readFile(job.source));
      const sourceSha256 = sha256(sourceBytes);
      const cacheKey = sha256(
        `${PIPELINE_VERSION}|${textureFingerprint}|${sourceSha256}${glassCacheTag(sourceBytes)}`,
      );
      const cached = previousByOutput.get(shown(job.output));
      if (
        !options.force &&
        cached?.cacheKey === cacheKey &&
        (await fileSha256(job.output)) === cached.outputSha256
      ) {
        // A person or animal kept from the last run is still measured: the ranges may be newer.
        if (job.slot !== null && STANDING_HEIGHTS[job.slot] !== undefined) {
          const kept = await io.readBinary(new Uint8Array(await readFile(job.output)));
          const problem = standingHeightProblem(job.slot, standingHeight(kept));
          if (problem !== undefined) throw new Error(problem);
        }
        models.push({
          ...cached,
          kind: job.kind,
          asset: job.asset,
          slot: job.slot,
          group: job.group,
          source: shown(job.source),
          url: job.url,
        });
        unchanged += 1;
        continue;
      }
      const result = await optimizeModel(io, sourceBytes, strategy);
      // A person or animal of the wrong size is never shipped (`STANDING_HEIGHTS`).
      if (job.slot !== null && STANDING_HEIGHTS[job.slot] !== undefined) {
        const problem = standingHeightProblem(
          job.slot,
          standingHeight(await io.readBinary(result.bytes)),
        );
        if (problem !== undefined) throw new Error(problem);
      }
      await writeIfChanged(job.output, result.bytes);
      written += 1;
      models.push({
        kind: job.kind,
        asset: job.asset,
        slot: job.slot,
        group: job.group,
        source: shown(job.source),
        output: shown(job.output),
        url: job.url,
        sourceBytes: sourceBytes.byteLength,
        outputBytes: result.bytes.byteLength,
        triangles: result.stats.triangles,
        trianglesPerLod: result.stats.lods,
        vertices: result.stats.vertices,
        textureMode: result.textureMode,
        textures: result.textures,
        animations: result.stats.animations,
        floatPositions: result.floatPositions,
        maxPositionErrorMm: Math.round(result.maxPositionError * 1e6) / 1e3,
        sourceSha256,
        outputSha256: sha256(result.bytes),
        cacheKey,
      });
      for (const reason of result.floatPositions)
        warnings.push(`${job.asset}: float positions kept for ${reason}.`);
      log(
        `${progress} ${job.asset.padEnd(12)} ${(job.slot ?? job.kind).padEnd(28)} ${(sourceBytes.byteLength / 1e6).toFixed(2).padStart(6)} MB -> ${(result.bytes.byteLength / 1e6).toFixed(2).padStart(6)} MB  ${result.textureMode}`,
      );
    } catch (error) {
      failedUrls.add(job.url);
      errors.push(
        `${job.asset} (${shown(job.source)}): ${error instanceof Error ? error.message : String(error)}`,
      );
      const stays = keepPrevious(shown(job.output));
      log(`${progress} ${job.asset} failed${stays ? '; the file of the previous run stays' : ''}.`);
    }
  }

  // Location JSON.
  const modelByUrl = new Map(models.map((model) => [model.url, model]));
  const previousModelByUrl = new Map((previous?.models ?? []).map((model) => [model.url, model]));
  const previousLocations = new Map(
    (previous?.locations ?? []).map((location) => [location.location, location]),
  );
  const assetSlugOf = (id: string) => assetsById.get(id)?.slug;
  const sourceOfAsset = (id: string) => {
    const asset = assetsById.get(id);
    return asset === undefined ? undefined : sourceGlb(options.source, asset);
  };
  const locations: LocationEntry[] = [];
  const locationOutputs = new Set<string>();
  for (const plan of plans) {
    const entry = (
      output: string | null,
      url: string | null,
      groundUrl: string | null,
    ): LocationEntry => ({
      location: plan.slug,
      layout: shown(plan.layoutFile),
      output,
      url,
      groundUrl,
      placements: plan.layout?.placements.length ?? 0,
      parts: [
        ...new Set(
          plan.layout?.placements
            .map((placement) => placement.asset)
            .filter((id) => partAssets.has(id)) ?? [],
        ),
      ].sort(),
      issues: plan.issues,
    });
    /**
     * A location that cannot be written now keeps the JSON of the previous run, and with it the
     * ground and the parts that JSON names; without one it ships nothing.
     */
    const keepLocation = async (): Promise<void> => {
      const before = previousLocations.get(plan.slug);
      const output = before?.output ?? null;
      const file = output === null ? undefined : path.resolve(displayRoot, output);
      if (before === undefined || output === null || file === undefined || !existsSync(file)) {
        locations.push(entry(null, null, null));
        return;
      }
      for (const url of await shippedModelUrls(file)) {
        const model = previousModelByUrl.get(url);
        if (model !== undefined) keepPrevious(model.output);
      }
      locationOutputs.add(output);
      kept.push(output);
      locations.push({ ...entry(output, before.url, before.groundUrl), parts: before.parts });
      warnings.push(`${plan.slug}: the location JSON of the previous run stays.`);
    };
    const layout = plan.layout;
    if (layout === undefined || plan.errors.length > 0) {
      await keepLocation();
      continue;
    }
    const groundOutput = path.join(options.out, 'models', 'locations', `${plan.slug}.glb`);
    const groundUrl = publicUrl(options.out, groundOutput);
    const placements: ShippedPlacement[] = [];
    const missing: string[] = [];
    const usable = (url: string) => modelByUrl.has(url) && !failedUrls.has(url);
    for (const placement of layout.placements) {
      const resolution = mapping.resolutions.get(placement.asset);
      const slot = resolution?.kind === 'slot' ? resolution.slot : null;
      const model = slot?.url ?? `/assets/models/locations/parts/${placement.slug}.glb`;
      if (!usable(model)) missing.push(placement.asset);
      placements.push({
        asset: placement.asset,
        slug: placement.slug,
        slot: slot?.id ?? null,
        model,
        ...pick(placement),
      });
    }
    if (!usable(groundUrl)) missing.push(`${plan.slug} ground`);
    if (missing.length > 0) {
      errors.push(
        `${plan.slug}: not written, these models failed: ${[...new Set(missing)].join(', ')}.`,
      );
      await keepLocation();
      continue;
    }
    let measured: BridgeSpanMeasures | undefined;
    if (layout.frame === 'bridge-span') {
      try {
        measured = await measureBridgeSpan(io, layout, plan.groundFile, sourceOfAsset);
      } catch (error) {
        errors.push(
          `${plan.slug}: the ground could not be measured: ${error instanceof Error ? error.message : String(error)}`,
        );
        await keepLocation();
        continue;
      }
    }
    const shipped: ShippedLocation = {
      location: layout.location,
      lakeId: layout.lakeId,
      frame: layout.frame,
      units: layout.units,
      ground: layout.ground,
      groundModel: groundUrl,
      water: layout.water,
      fishingSpot: layout.fishingSpot,
      river: layout.river,
      span:
        layout.span === null || measured === undefined
          ? null
          : { ...layout.span, profile: measured.profile, clearance: measured.clearance },
      creek: measured?.creek ?? null,
      placements,
    };
    // The game reads the file with the same contract: never ship one it would refuse.
    const check = parseShippedLocation(shipped, plan.slug, { assetSlugOf });
    const problems = check.issues.filter((issue) => issue.severity === 'error');
    if (check.location === undefined || problems.length > 0) {
      errors.push(
        ...problems.map(
          (issue) =>
            `${plan.slug}: shipped ${issue.path === '' ? '' : `${issue.path} `}${issue.message}`,
        ),
      );
      await keepLocation();
      continue;
    }
    const output = path.join(options.out, 'locations', `${plan.slug}.json`);
    await writeIfChanged(output, await formatJson(shipped));
    locationOutputs.add(shown(output));
    locations.push(entry(shown(output), publicUrl(options.out, output), groundUrl));
  }

  // Remove the outputs of the previous run that this run no longer produces: their source is
  // gone, or nothing maps or places it any more. Outputs whose job failed were kept above.
  const current = new Set([...models.map((model) => model.output), ...locationOutputs]);
  const removed: string[] = [];
  const previousOutputs = [
    ...(previous?.models ?? []).map((model) => model.output),
    ...(previous?.locations ?? []).flatMap((location) =>
      location.output === null ? [] : [location.output],
    ),
  ];
  for (const output of new Set(previousOutputs)) {
    if (current.has(output)) continue;
    const file = path.resolve(displayRoot, output);
    if (!isInside(options.out, file) || !existsSync(file)) continue;
    await rm(file, { force: true });
    removed.push(output);
  }

  // Impostors: the far pictures of the slots the game draws as impostors, from the same sources.
  const impostorJobs: ImpostorJob[] = webManifest.impostorModels.flatMap((slot) => {
    const job = sortedJobs.find((each) => each.slot === slot);
    return job === undefined || failedUrls.has(job.url)
      ? []
      : [{ slot, source: job.source, layout: impostorLayoutOf(slot, webManifest.namedModels) }];
  });
  const impostorStep = await runImpostors(impostorJobs, {
    io,
    out: options.out,
    toktx: strategy.mode === 'ktx2' ? strategy.toktx : undefined,
    runner,
    previous: previous?.impostors ?? [],
    force: options.force,
    shown,
    resolve: (output) => path.resolve(displayRoot, output),
    log,
  });
  errors.push(...impostorStep.errors);
  removed.push(...impostorStep.removed);
  if (strategy.mode !== 'ktx2' && impostorJobs.length > 0) {
    warnings.push('Impostors need KTX2 textures (toktx): the impostors of the previous run stay.');
  }

  const available: AvailableModels = {
    generatedBy: GENERATED_BY,
    models: models.flatMap((model) => (model.slot === null ? [] : [model.slot])).sort(),
    locations: locations
      .flatMap((location) => (location.output === null ? [] : [location.location]))
      .sort(),
    impostors: impostorStep.entries.map((entry) => entry.slot).sort(),
  };
  await writeIfChanged(options.available, await formatJson(available));

  const report: PipelineReport = {
    generatedBy: GENERATED_BY,
    pipelineVersion: PIPELINE_VERSION,
    textures: {
      requested: options.textureMode,
      used: strategy.mode,
      toktx: toktxPath,
      note: toktxNote,
    },
    payload: payloadOf(models),
    models: models.sort((a, b) => a.output.localeCompare(b.output)),
    locations,
    impostors: [...impostorStep.entries].sort((a, b) => a.slot.localeCompare(b.slot)),
    unmapped,
    removed: removed.sort(),
    kept: [...new Set(kept)].sort(),
    errors,
    warnings,
  };
  await writeIfChanged(options.report, await formatJson(report));

  for (const line of summaryLines(report, { written, unchanged })) log(line);
  log(`Report: ${shown(options.report)}; available models: ${shown(options.available)}.`);
  return { exitCode: errors.length > 0 ? 1 : 0, report };
}

/** The model files a shipped location JSON names: its ground and every placement's model. */
async function shippedModelUrls(file: string): Promise<string[]> {
  try {
    const raw = JSON.parse(await readFile(file, 'utf8')) as {
      readonly groundModel?: unknown;
      readonly placements?: unknown;
    };
    const urls = typeof raw.groundModel === 'string' ? [raw.groundModel] : [];
    if (Array.isArray(raw.placements)) {
      for (const placement of raw.placements as unknown[]) {
        const model = (placement as { readonly model?: unknown } | null)?.model;
        if (typeof model === 'string') urls.push(model);
      }
    }
    return urls;
  } catch {
    return [];
  }
}

/** Road profile samples over the Bridge Creek span, in meters along the road. */
const PROFILE_STEP_METERS = 0.5;
/** Cross section samples across the creek, in meters. */
const CREEK_STEP_METERS = 0.25;
/** The creek ends are measured this far inside the area edge, on the ground's rim triangles. */
const CREEK_INSET_METERS = 0.01;

interface BridgeSpanMeasures {
  readonly profile: SectionPoint[];
  readonly clearance: Clearance;
  readonly creek: CreekEnds;
}

/**
 * Measures Bridge Creek on its exported GLBs: the surface the road follows over the span (the
 * ground's approaches and the deck of the structures the layout places, at their finest level),
 * the roadway through those structures (clear width and height, `spanClearance`), and the
 * creek's cross section along the area edge on both sides, where the game's channel
 * strip starts.
 */
async function measureBridgeSpan(
  io: NodeIO,
  layout: LocationLayout,
  groundFile: string,
  sourceOf: (assetId: string) => string | undefined,
): Promise<BridgeSpanMeasures> {
  const span = layout.span;
  if (span === null) throw new Error('the layout has no span.');
  const ground = finestTriangles(await io.read(groundFile));
  const models = new Map<string, Triangle[]>();
  const structures: Triangle[] = [];
  for (const placement of layout.placements) {
    if (!STRUCTURE_ASSETS.has(placement.asset)) continue;
    let triangles = models.get(placement.asset);
    if (triangles === undefined) {
      const file = sourceOf(placement.asset);
      if (file === undefined) throw new Error(`${placement.asset} has no source GLB.`);
      triangles = finestTriangles(await io.read(file));
      models.set(placement.asset, triangles);
    }
    for (const triangle of placeTriangles(triangles, placement)) structures.push(triangle);
  }
  const profile = roadProfile([...ground, ...structures], {
    half: (span.roadMeters[1] - span.roadMeters[0]) / 2,
    step: PROFILE_STEP_METERS,
    start: 0,
  });
  const [from, to] = CREEK_TOWARD_METERS;
  const section = (sign: 1 | -1) =>
    crossSectionAt(ground, {
      across: acrossOnCircle(LAKE_AREA_RADIUS_METERS, CREEK_INSET_METERS, sign),
      from,
      to,
      step: CREEK_STEP_METERS,
    });
  // The roadway through the bridge, from the deck the road crosses at the middle of the span.
  const middle = profile.reduce((best, point) =>
    Math.abs(point[0]) < Math.abs(best[0]) ? point : best,
  );
  const clearance = spanClearance(structures, deckTopAt(structures, middle[0], middle[1]));
  return { profile, clearance, creek: { left: section(-1), right: section(1) } };
}

function pick(placement: LocationLayout['placements'][number]) {
  return {
    across: placement.across,
    up: placement.up,
    toward: placement.toward,
    rotationY: placement.rotationY,
    scale: placement.scale,
  };
}
