/**
 * What the physics of the player's vehicle tells the audio (audio v2), written once per physics
 * step without allocation and read by the audio's frame loop: the pedals, each wheel's contact,
 * spring, and grip, and the crashes and scrapes the hull met with the material it met. Public,
 * purely physical facts: nothing confidential reaches it.
 */

/** The most wheels a vehicle has (the heavy truck has six). */
export const MAX_WHEELS = 8;

/** What a crash met (`impact-material.ts`); `post` is a lamp post, a sign's post, or a pole. */
export type ImpactMaterial =
  'metal' | 'post' | 'wood' | 'glass' | 'stone' | 'bush' | 'tree' | 'body' | 'car';

/** Crashes kept until the audio reads them. */
const IMPACT_SLOTS = 4;

export interface VehicleFeed {
  /** Grows by one every physics step the player drives. */
  steps: number;
  /** The pedal, 0 to 1, and the brake pressure, 0 to 1 (`drive-intent.ts`). */
  throttle: number;
  brake: number;
  /** True while the driver holds the brakes on with the handbrake (Space at the wheel). */
  handbrake: boolean;
  wheels: number;
  /** Per wheel: on the ground, the spring's length (m), and the share of its grip used. */
  readonly contact: Uint8Array;
  readonly spring: Float32Array;
  readonly grip: Float32Array;
  /** The springs' rest length and travel, m. */
  restLength: number;
  travel: number;
  /** Crashes not yet read: speed (m/s), material, and whether a car was met. */
  readonly impactSpeed: Float32Array;
  readonly impactMaterial: ImpactMaterial[];
  readonly impactCar: Uint8Array;
  impactCount: number;
  /** The hull sliding along something: its speed (m/s) and material, and the step it was seen. */
  scrapeSpeed: number;
  scrapeMaterial: ImpactMaterial;
  scrapeStep: number;
}

export const vehicleFeed: VehicleFeed = {
  steps: 0,
  throttle: 0,
  brake: 0,
  handbrake: false,
  wheels: 0,
  contact: new Uint8Array(MAX_WHEELS),
  spring: new Float32Array(MAX_WHEELS),
  grip: new Float32Array(MAX_WHEELS),
  restLength: 0.3,
  travel: 0.2,
  impactSpeed: new Float32Array(IMPACT_SLOTS),
  impactMaterial: Array.from({ length: IMPACT_SLOTS }, (): ImpactMaterial => 'stone'),
  impactCar: new Uint8Array(IMPACT_SLOTS),
  impactCount: 0,
  scrapeSpeed: 0,
  scrapeMaterial: 'stone',
  scrapeStep: -1,
};

/** The wheel readout of the vehicle controller the feed needs (Rapier's ray cast vehicle). */
export interface WheelReadout {
  wheelIsInContact(index: number): boolean;
  wheelSuspensionLength(index: number): number | null;
  wheelSuspensionForce(index: number): number | null;
  wheelFrictionSlip(index: number): number | null;
  wheelForwardImpulse(index: number): number | null;
  wheelSideImpulse(index: number): number | null;
}

/** Records one physics step of the driven vehicle. */
export function noteVehicleStep(
  controller: WheelReadout,
  wheelCount: number,
  suspension: { readonly restLength: number; readonly travel: number },
  throttle: number,
  brake: number,
  step: number,
  handbrake = false,
): void {
  const feed = vehicleFeed;
  feed.steps += 1;
  feed.throttle = Math.abs(throttle);
  feed.brake = brake;
  feed.handbrake = handbrake;
  feed.restLength = suspension.restLength;
  feed.travel = suspension.travel;
  const wheels = Math.min(MAX_WHEELS, wheelCount);
  feed.wheels = wheels;
  for (let index = 0; index < wheels; index += 1) {
    const contact = controller.wheelIsInContact(index);
    feed.contact[index] = contact ? 1 : 0;
    feed.spring[index] = controller.wheelSuspensionLength(index) ?? suspension.restLength;
    if (!contact) {
      feed.grip[index] = 0;
      continue;
    }
    const hold =
      (controller.wheelSuspensionForce(index) ?? 0) *
      (controller.wheelFrictionSlip(index) ?? 0) *
      step;
    const used = Math.hypot(
      controller.wheelForwardImpulse(index) ?? 0,
      controller.wheelSideImpulse(index) ?? 0,
    );
    feed.grip[index] = hold > 0 ? used / hold : 0;
  }
}

/** Records a crash of the driven vehicle: how fast, into what, and whether a car was met. */
export function noteVehicleImpact(speed: number, material: ImpactMaterial, metCar: boolean): void {
  const feed = vehicleFeed;
  const slot = Math.min(feed.impactCount, IMPACT_SLOTS - 1);
  feed.impactSpeed[slot] = speed;
  feed.impactMaterial[slot] = material;
  feed.impactCar[slot] = metCar ? 1 : 0;
  feed.impactCount = slot + 1;
}

/** Records the hull sliding along something this step. */
export function noteVehicleScrape(speed: number, material: ImpactMaterial): void {
  vehicleFeed.scrapeSpeed = speed;
  vehicleFeed.scrapeMaterial = material;
  vehicleFeed.scrapeStep = vehicleFeed.steps;
}

/** Hands the crashes not yet read to `take`, oldest first, and forgets them. */
export function takeVehicleImpacts(
  take: (speed: number, material: ImpactMaterial, metCar: boolean) => void,
): void {
  const feed = vehicleFeed;
  for (let index = 0; index < feed.impactCount; index += 1) {
    take(
      feed.impactSpeed[index] ?? 0,
      feed.impactMaterial[index] ?? 'stone',
      feed.impactCar[index] === 1,
    );
  }
  feed.impactCount = 0;
}
