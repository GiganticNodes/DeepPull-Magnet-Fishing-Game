import { useParent } from '@playcanvas/react/hooks';
import {
  Color,
  Entity,
  FILTER_LINEAR,
  FILTER_LINEAR_MIPMAP_LINEAR,
  Mesh,
  MeshInstance,
  PIXELFORMAT_SRGBA8,
  StandardMaterial,
  Texture,
  type GraphicsDevice,
} from 'playcanvas';
import { useEffect, useRef } from 'react';

import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { DISPLAY_FACE, canvasFont, loadCanvasFont } from '../../lib/canvas-fonts.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { DRESSING_BOXES, dressingLevelBounds } from '../../systems/placement/dressing-models.ts';
import { junctionSignposts } from '../../systems/placement/dressing.ts';
import { labelQuads, type LabelQuad } from '../../systems/placement/signposts.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';

/**
 * The names on the arms of the junctions' signposts (`junctionSignposts`): the place each arm's
 * road leads to, painted in the asset's dark green on both faces of the blank cream boards, in
 * the label areas the asset's report gives. One canvas atlas, one mesh, one draw call; shown as
 * far as the signpost model itself is drawn.
 */

/** Pixels per meter of a painted name. */
const PIXELS_PER_METER = 900;
/** The ink of the names: the dark green of the post and the boards' border line. */
const INK = '#1f3b2b';
/**
 * The face of the names: Lilita One, the display face of the interface, a sturdy painted letter
 * that stays legible on the narrow boards from a distance. It has one weight.
 */
const FONT_WEIGHT = 400;
/** The letters fill this share of the label's height, and keep this margin at each end. */
const LETTER_SHARE = 0.78;
const END_MARGIN_SHARE = 0.03;

interface Cell {
  readonly v0: number;
  readonly v1: number;
  readonly u1: number;
}

/** Paints every distinct name into one atlas, one row per name, and gives each its cell. */
function paintNames(quads: readonly LabelQuad[]): {
  canvas: HTMLCanvasElement;
  cells: Map<string, Cell>;
} {
  const names = [...new Set(quads.map((quad) => quad.text))];
  const width = Math.ceil(Math.max(...quads.map((quad) => quad.halfWidth * 2)) * PIXELS_PER_METER);
  const row = Math.ceil(Math.max(...quads.map((quad) => quad.halfHeight * 2)) * PIXELS_PER_METER);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = row * names.length;
  const context = canvas.getContext('2d');
  const cells = new Map<string, Cell>();
  for (const [index, name] of names.entries()) {
    // The widest quad of the name decides how much of the row it takes.
    const quadWidth = Math.max(
      ...quads.filter((quad) => quad.text === name).map((quad) => quad.halfWidth * 2),
    );
    const pixels = quadWidth * PIXELS_PER_METER;
    const top = index * row;
    cells.set(name, {
      v0: (top + row) / canvas.height,
      v1: top / canvas.height,
      u1: pixels / width,
    });
    if (context === null) continue;
    context.fillStyle = INK;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    let size = Math.round(row * LETTER_SHARE);
    context.font = canvasFont(FONT_WEIGHT, size, DISPLAY_FACE);
    const room = pixels * (1 - 2 * END_MARGIN_SHARE);
    const measured = context.measureText(name).width;
    if (measured > room) {
      size = Math.floor((size * room) / measured);
      context.font = canvasFont(FONT_WEIGHT, size, DISPLAY_FACE);
    }
    context.fillText(name, pixels / 2, top + row / 2 + size * 0.04);
  }
  return { canvas, cells };
}

function nameTexture(device: GraphicsDevice, canvas: HTMLCanvasElement): Texture {
  const texture = new Texture(device, {
    name: 'signpost-names',
    width: canvas.width,
    height: canvas.height,
    format: PIXELFORMAT_SRGBA8,
    mipmaps: true,
    minFilter: FILTER_LINEAR_MIPMAP_LINEAR,
    magFilter: FILTER_LINEAR,
    anisotropy: 4,
  });
  texture.setSource(canvas);
  return texture;
}

function namesMesh(device: GraphicsDevice, quads: readonly LabelQuad[], cells: Map<string, Cell>) {
  const positions = new Float32Array(quads.length * 12);
  const normals = new Float32Array(quads.length * 12);
  const uvs = new Float32Array(quads.length * 8);
  const indices = new Uint16Array(quads.length * 6);
  for (const [index, quad] of quads.entries()) {
    const cell = cells.get(quad.text) ?? { v0: 1, v1: 0, u1: 1 };
    // Left bottom, right bottom, right top, left top, for the reader of this face.
    const corners = [
      [-1, -1, 0, cell.v0],
      [1, -1, cell.u1, cell.v0],
      [1, 1, cell.u1, cell.v1],
      [-1, 1, 0, cell.v1],
    ] as const;
    for (const [corner, [across, up, u, v]] of corners.entries()) {
      const at = (index * 4 + corner) * 3;
      positions.set(
        [
          quad.center.x + quad.right.x * quad.halfWidth * across,
          quad.center.y + quad.halfHeight * up,
          quad.center.z + quad.right.z * quad.halfWidth * across,
        ],
        at,
      );
      normals.set([quad.normal.x, quad.normal.y, quad.normal.z], at);
      // The canvas is uploaded with its top row at v = 0, as the cells count their rows.
      uvs.set([u, v], (index * 4 + corner) * 2);
    }
    const base = index * 4;
    indices.set([base, base + 1, base + 2, base, base + 2, base + 3], index * 6);
  }
  const mesh = new Mesh(device);
  mesh.setPositions(positions);
  mesh.setNormals(normals);
  mesh.setUvs(0, uvs);
  mesh.setIndices(indices);
  mesh.update();
  return mesh;
}

/** Paint on the board: the texture's alpha cuts the letters out, lit like the board. */
function paintMaterial(texture: Texture): StandardMaterial {
  const material = new StandardMaterial();
  material.name = 'signpost-paint';
  material.diffuse = new Color(1, 1, 1);
  material.diffuseMap = texture;
  material.opacityMap = texture;
  material.opacityMapChannel = 'a';
  material.alphaTest = 0.45;
  material.useMetalness = true;
  material.metalness = 0;
  material.gloss = 0.3;
  material.update();
  return material;
}

/** The names on the junctions' signposts. Mounted with the dressing (`WorldDressing`). */
export function SignpostLabels() {
  const { app } = useEngine();
  const parent = useParent();
  const built = useRef<{ entity: Entity; posts: readonly { x: number; z: number }[] } | null>(null);
  useEffect(() => {
    const posts = junctionSignposts();
    const quads = posts.flatMap((post) => labelQuads(post.piece, post.piece.scale, post.labels));
    if (quads.length === 0) return undefined;
    let disposed = false;
    let dispose: (() => void) | undefined;
    // The names are painted once: wait for their face, or the boards keep the fallback face.
    void loadCanvasFont(canvasFont(FONT_WEIGHT, 64, DISPLAY_FACE)).then(() => {
      if (disposed) return;
      const device = app.graphicsDevice;
      const { canvas, cells } = paintNames(quads);
      const texture = nameTexture(device, canvas);
      const material = paintMaterial(texture);
      const mesh = namesMesh(device, quads, cells);
      const entity = new Entity('signpost-names', app);
      entity.addComponent('render', {
        meshInstances: [new MeshInstance(mesh, material)],
        castShadows: false,
        receiveShadows: true,
      });
      parent.addChild(entity);
      built.current = { entity, posts: posts.map(({ piece }) => ({ x: piece.x, z: piece.z })) };
      dispose = () => {
        built.current = null;
        entity.destroy();
        mesh.destroy();
        material.destroy();
        texture.destroy();
      };
    });
    return () => {
      disposed = true;
      dispose?.();
    };
  }, [app, parent]);

  useFrame(({ camera }) => {
    const current = built.current;
    if (current === null) return;
    const preset = QUALITY_PRESETS[useWorldStore.getState().quality];
    const box = DRESSING_BOXES['sign-direction'];
    const reach = dressingLevelBounds(box.kind, preset, 2).at(-1) ?? 0;
    const { x, z } = camera.getPosition();
    current.entity.enabled = current.posts.some(
      (post) => Math.hypot(post.x - x, post.z - z) <= reach,
    );
  });

  return null;
}
