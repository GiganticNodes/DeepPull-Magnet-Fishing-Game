import {
  ADDRESS_CLAMP_TO_EDGE,
  FILTER_LINEAR,
  PIXELFORMAT_RGBA8,
  PIXELFORMAT_SRGBA8,
  Texture,
  type GraphicsDevice,
} from 'playcanvas';

/**
 * The small sprites of the sky's particles, drawn on a canvas in code (PRD 15.3 group 18:
 * effects are code, not files): a ripple ring and a glow dot. The rain streaks have their own
 * shader (`rain-streaks.ts`). Each is made once per graphics device and never destroyed while
 * the device lives.
 */

export type Painter = (context: CanvasRenderingContext2D, size: number) => void;

const textures = new WeakMap<GraphicsDevice, Map<string, Texture>>();

/**
 * A sprite painted on a canvas once per device and name (also the leaves of `FoliageRig`).
 *
 * @param srgb True for the color map of a particle emitter, which PlayCanvas reads as sRGB
 *   (it warns about a linear one); white sprites look the same either way.
 */
export function spriteTexture(
  device: GraphicsDevice,
  name: string,
  size: number,
  paint: Painter,
  srgb = false,
): Texture {
  let made = textures.get(device);
  if (made === undefined) {
    made = new Map();
    textures.set(device, made);
  }
  const existing = made.get(name);
  if (existing !== undefined) return existing;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  if (context !== null) paint(context, size);
  const texture = new Texture(device, {
    name,
    width: size,
    height: size,
    format: srgb ? PIXELFORMAT_SRGBA8 : PIXELFORMAT_RGBA8,
    mipmaps: true,
    minFilter: FILTER_LINEAR,
    magFilter: FILTER_LINEAR,
    addressU: ADDRESS_CLAMP_TO_EDGE,
    addressV: ADDRESS_CLAMP_TO_EDGE,
  });
  texture.setSource(canvas);
  made.set(name, texture);
  return texture;
}

/** A thin ring, the ripple a raindrop leaves on still water. */
export function rippleRingTexture(device: GraphicsDevice): Texture {
  return spriteTexture(
    device,
    'sky-ripple-ring',
    64,
    (context, size) => {
      const center = size / 2;
      context.strokeStyle = 'rgba(255,255,255,1)';
      context.lineWidth = size * 0.06;
      context.beginPath();
      context.arc(center, center, size * 0.4, 0, Math.PI * 2);
      context.stroke();
      context.strokeStyle = 'rgba(255,255,255,0.45)';
      context.lineWidth = size * 0.035;
      context.beginPath();
      context.arc(center, center, size * 0.27, 0, Math.PI * 2);
      context.stroke();
    },
    true,
  );
}

/** A round glow with a bright core: a firefly's light. */
export function glowDotTexture(device: GraphicsDevice): Texture {
  return spriteTexture(
    device,
    'sky-glow-dot',
    32,
    (context, size) => {
      const center = size / 2;
      const gradient = context.createRadialGradient(center, center, 0, center, center, center);
      gradient.addColorStop(0, 'rgba(255,255,255,1)');
      gradient.addColorStop(0.25, 'rgba(255,255,255,0.8)');
      gradient.addColorStop(1, 'rgba(255,255,255,0)');
      context.fillStyle = gradient;
      context.fillRect(0, 0, size, size);
    },
    true,
  );
}
