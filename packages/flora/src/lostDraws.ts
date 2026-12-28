// Every kind of plant and every level of detail draws its own part of one list, and an indirect draw can start past the
// list's head only on a device with WebGPU's "indirect-first-instance". Without it such a draw is left out, and no error says so.

const FEATURE = "indirect-first-instance";
let said = false;

/** Says once in the console that plants will be missing, if the device cannot start a draw past the head of its list and one of `draws` does. */
export function warnOfLostDraws(renderer: object, draws: ArrayLike<number>): void {
  if (said) return;
  const device = (renderer as { backend?: { device?: { features?: { has(name: string): boolean } } | null } }).backend?.device;
  if (!device?.features || device.features.has(FEATURE)) return;
  // (Five numbers a draw; the last is where it starts.)
  let lost = false;
  for (let i = 4; i < draws.length; i += 5) lost ||= draws[i] > 0;
  if (!lost) return;
  said = true;
  console.warn(
    `webgpu-flora: this WebGPU device lacks the feature "${FEATURE}", so many plants will not be drawn: only the first group in each list is. ` +
      `three.js asks for the feature itself when it makes the device, if the graphics card and browser have it. ` +
      `If you make the device yourself, add "${FEATURE}" to requiredFeatures in requestDevice().`,
  );
}
