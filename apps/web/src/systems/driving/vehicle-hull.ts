/**
 * The collision box of the player's vehicle sits this far inside the outer size of the body (its
 * spec's width and length, the cab layout's half sizes), so it never pokes out of the model
 * (`DrivenVehicle`). The way out of the vehicle keeps the player clear of that box
 * (`clearOfBody` in `boarding.ts`).
 */
export const HULL_INSET_METERS = 0.05;
