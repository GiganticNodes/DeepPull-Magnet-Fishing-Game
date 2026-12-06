import {
  Color,
  Entity,
  Mesh,
  MeshInstance,
  SEMANTIC_TANGENT,
  StandardMaterial,
  type AppBase,
  type GraphNode,
} from 'playcanvas';

import { LAMP_NODES } from '../vehicles/vehicle-lamps.ts';
import {
  STICKER_SHEET,
  type CosmeticTextureSet,
  type StickerDesign,
  type VehicleLook,
} from '../../systems/cosmetics/cosmetic-looks.ts';
import {
  chainScale,
  stickerQuad,
  toNodeFrame,
  type ChainLink,
  type StickerSpot,
} from '../../systems/cosmetics/sticker-spots.ts';
import { TextureSetLease } from './cosmetic-texture-cache.ts';
import { MaterialSwap, textureRemap } from './material-swap.ts';

/**
 * The equipped cosmetics on one placed vehicle model (PRD 8.18): the paint finish swapped onto
 * its materials (`MaterialSwap`, the lamps excluded so their lenses keep glowing) and the sticker
 * as a decal on each side (`sticker-spots.ts`). `wear` follows the equipped word; sets load on
 * demand and a change while one loads wins over it.
 */

const LAMPS: ReadonlySet<string> = new Set(LAMP_NODES);

function isLamp(node: GraphNode): boolean {
  return LAMPS.has(node.name);
}

/** Alpha below this is cut away around a sticker's outline. */
const STICKER_ALPHA_TEST = 0.5;

/** The rest links from `root` (exclusive) down to `node`: translation and uniform scale. */
function chainTo(root: GraphNode, node: GraphNode): ChainLink[] {
  const links: ChainLink[] = [];
  for (let at: GraphNode | null = node; at !== null && at !== root; at = at.parent) {
    const position = at.getLocalPosition();
    links.unshift({
      translation: [position.x, position.y, position.z],
      scale: at.getLocalScale().x,
    });
  }
  return links;
}

export class VehicleDressing {
  private readonly app: AppBase;
  private readonly root: Entity;
  private readonly spot: StickerSpot | undefined;
  private paint: CosmeticTextureSet | undefined;
  private paintLease: TextureSetLease | undefined;
  private swap: MaterialSwap | undefined;
  private sticker: StickerDesign | undefined;
  private stickerLease: TextureSetLease | undefined;
  private decals: { entity: Entity; mesh: Mesh }[] = [];
  private stickerMaterial: StandardMaterial | undefined;
  private disposed = false;

  constructor(app: AppBase, root: Entity, spot: StickerSpot | undefined) {
    this.app = app;
    this.root = root;
    this.spot = spot;
  }

  /** Shows `look`: changes only what differs from what is worn. */
  wear(look: VehicleLook): void {
    if (this.disposed) return;
    if (look.paint !== this.paint) this.wearPaint(look.paint);
    if (look.sticker !== this.sticker) this.wearSticker(look.sticker);
  }

  private wearPaint(paint: CosmeticTextureSet | undefined): void {
    this.swap?.dispose();
    this.swap = undefined;
    this.paintLease?.release();
    this.paintLease = undefined;
    this.paint = paint;
    if (paint === undefined) return;
    const lease = new TextureSetLease(this.app, paint);
    this.paintLease = lease;
    void lease.ready.then((set) => {
      if (set === undefined || lease !== this.paintLease || this.disposed) return;
      const remap = textureRemap(this.root, set, isLamp);
      if (remap !== undefined) this.swap = new MaterialSwap(this.root, remap, { skip: isLamp });
    });
  }

  private wearSticker(design: StickerDesign | undefined): void {
    this.removeDecals();
    this.sticker = design;
    if (design === undefined || this.spot === undefined || STICKER_SHEET === undefined) {
      this.stickerMaterial?.destroy();
      this.stickerMaterial = undefined;
      this.stickerLease?.release();
      this.stickerLease = undefined;
      return;
    }
    const lease = this.stickerLease ?? new TextureSetLease(this.app, STICKER_SHEET);
    this.stickerLease = lease;
    const spot = this.spot;
    void lease.ready.then((sheet) => {
      if (sheet === undefined || this.disposed || this.sticker !== design) return;
      if (this.decals.length > 0) return;
      let material = this.stickerMaterial;
      if (material === undefined) {
        material = new StandardMaterial();
        material.name = 'vehicle-sticker';
        material.diffuse = Color.WHITE;
        material.diffuseMap = sheet.albedo;
        material.opacityMap = sheet.albedo;
        material.opacityMapChannel = 'a';
        material.alphaTest = STICKER_ALPHA_TEST;
        material.normalMap = sheet.normal;
        material.aoMap = sheet.orm;
        material.aoMapChannel = 'r';
        material.useMetalness = true;
        material.metalness = 1;
        material.metalnessMap = sheet.orm;
        material.metalnessMapChannel = 'b';
        material.gloss = 1;
        material.glossMap = sheet.orm;
        material.glossMapChannel = 'g';
        material.glossInvert = true;
        material.update();
        this.stickerMaterial = material;
      }
      for (const [side, nodeName] of [
        [1, spot.driverNode],
        [-1, spot.passengerNode],
      ] as const) {
        const node = this.root.findByName(nodeName);
        if (node === null) continue;
        this.decals.push(this.decal(node, spot, design, side, material));
      }
    });
  }

  /** One sticker quad hung under the node that draws its panel. */
  private decal(
    node: GraphNode,
    spot: StickerSpot,
    design: StickerDesign,
    side: 1 | -1,
    material: StandardMaterial,
  ): { entity: Entity; mesh: Mesh } {
    const quad = stickerQuad(spot, design, side);
    const mesh = new Mesh(this.app.graphicsDevice);
    mesh.setPositions(quad.positions);
    mesh.setNormals(quad.normals);
    mesh.setUvs(0, quad.uvs);
    mesh.setVertexStream(SEMANTIC_TANGENT, quad.tangents, 4);
    mesh.setIndices(quad.indices);
    mesh.update();
    const entity = new Entity(`sticker-${side > 0 ? 'driver' : 'passenger'}`, this.app);
    entity.addComponent('render', {
      meshInstances: [new MeshInstance(mesh, material)],
      castShadows: false,
      receiveShadows: true,
    });
    // The quad is built in the model frame: the entity undoes the node's rest chain.
    const chain = chainTo(this.root, node);
    const [x, y, z] = toNodeFrame([0, 0, 0], chain);
    const scale = 1 / chainScale(chain);
    entity.setLocalPosition(x, y, z);
    entity.setLocalScale(scale, scale, scale);
    node.addChild(entity);
    return { entity, mesh };
  }

  private removeDecals(): void {
    for (const { entity, mesh } of this.decals) {
      entity.destroy();
      mesh.destroy();
    }
    this.decals = [];
  }

  /** Takes everything off and frees the sets; call before the model goes. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.swap?.dispose();
    this.swap = undefined;
    this.paintLease?.release();
    this.paintLease = undefined;
    this.removeDecals();
    this.stickerLease?.release();
    this.stickerLease = undefined;
    this.stickerMaterial?.destroy();
    this.stickerMaterial = undefined;
  }
}
