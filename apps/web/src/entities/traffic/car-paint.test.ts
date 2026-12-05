import {
  AppBase,
  AppOptions,
  BLEND_NORMAL,
  Entity,
  Mesh,
  MeshInstance,
  NullGraphicsDevice,
  RenderComponentSystem,
  SHADERLANGUAGE_GLSL,
  StandardMaterial,
  Texture,
} from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { PAINT_PALETTE } from '../../systems/traffic/car-paint.ts';
import { paintChunk, preparePaint, setCarPaint } from './car-paint.ts';

const device = new NullGraphicsDevice({ width: 1, height: 1 });

// The engine's shader chunks of a device are registered when an application starts on it.
const app = new AppBase(document.createElement('canvas'));
const options = new AppOptions();
options.graphicsDevice = device;
options.componentSystems = [RenderComponentSystem];
app.init(options);

/** The value of a shader parameter set on a material or a mesh instance. */
function parameter(
  owner: { getParameter: (name: string) => object | undefined } | undefined,
  name: string,
): unknown {
  return (owner?.getParameter(name) as { data?: unknown } | undefined)?.data;
}

function texturedMaterial(blended: boolean): StandardMaterial {
  const material = new StandardMaterial();
  material.name = blended ? 'ambient-sedan_hero' : 'ambient-sedan_hero_opaque';
  material.diffuseMap = new Texture(device, { width: 4, height: 4 });
  if (blended) material.blendType = BLEND_NORMAL;
  material.update();
  return material;
}

/** A car root with a body part of `opaque` and a glass part of `glass`. */
function carRoot(opaque: StandardMaterial, glass: StandardMaterial): Entity {
  const root = new Entity('car', app);
  const mesh = new Mesh(device);
  root.addComponent('render', {
    meshInstances: [new MeshInstance(mesh, opaque), new MeshInstance(mesh, glass)],
  });
  return root;
}

describe('the paint chunk', () => {
  it('repaints the albedo texture before the vertex colour multiplies it', () => {
    const chunk = paintChunk(device);
    expect(chunk).toContain('uniform vec3 uPaintTarget;');
    const repaint = chunk.indexOf('dAlbedo *= carRepaint(albedoTexture);');
    expect(repaint).toBeGreaterThan(0);
    expect(chunk).not.toContain('dAlbedo *= albedoTexture;');
    const vertex = chunk.indexOf('vVertexColor');
    if (vertex >= 0) expect(vertex).toBeGreaterThan(repaint);
  });
});

describe('painting a traffic car', () => {
  it('gives the opaque body one shared paint material and leaves the glass alone', () => {
    const opaque = texturedMaterial(false);
    const glass = texturedMaterial(true);
    const first = preparePaint(device, carRoot(opaque, glass), 'ambient-car-1');
    const second = preparePaint(device, carRoot(opaque, glass), 'ambient-car-1');
    expect(first).toHaveLength(1);
    const painted = first[0]?.material;
    expect(painted).not.toBe(opaque);
    expect(painted?.name).toBe('ambient-sedan_hero_opaque#paint');
    expect(second[0]?.material).toBe(painted);
    expect(
      painted?.getShaderChunks(SHADERLANGUAGE_GLSL).get('diffusePS') as string | undefined,
    ).toContain('carRepaint');
    // The source material, which the parked cars of the lots draw, keeps the stock chunk.
    expect(opaque.getShaderChunks(SHADERLANGUAGE_GLSL).get('diffusePS')).toBeUndefined();
    // No paint until a car is painted: the factory look.
    expect(parameter(painted ?? undefined, 'uPaintAmount')).toBe(0);
  });

  it('sets the colour per car, and the factory paint turns the repaint off', () => {
    const instances = preparePaint(
      device,
      carRoot(texturedMaterial(false), texturedMaterial(true)),
      'ambient-car-3',
    );
    const red = PAINT_PALETTE.findIndex((choice) => choice.name === 'red');
    setCarPaint(instances, red);
    expect(parameter(instances[0], 'uPaintAmount')).toBe(1);
    expect(Array.from(parameter(instances[0], 'uPaintTarget') as Float32Array)).toEqual(
      expect.arrayContaining([expect.any(Number)]),
    );
    const factory = PAINT_PALETTE.findIndex((choice) => choice.hex === undefined);
    setCarPaint(instances, factory);
    expect(parameter(instances[0], 'uPaintAmount')).toBe(0);
  });
});
