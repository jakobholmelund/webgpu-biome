/** Fit a 3:2 camera to the ball silhouette in each supplied image.
 * Only the centre and diameter are observed. Lens, pitch and light
 * are estimates from the framing and the direction of the shadow. */
const high = { x: 906, y: 800, diameter: 680, down: 31, azimuth: 317, elevation: 21 };
export const TURF_SHOTS = {
  low: { x: 1248, y: 855, diameter: 587, down: 13, azimuth: 306, elevation: 23 },
  high,
  collar: high,
};
export type TurfShot = keyof typeof TURF_SHOTS;

export function studyCamera(key: TurfShot, ball: { x: number; y: number; z: number }, radius: number,
  ground: (x: number, z: number) => number) {
  const shot = TURF_SHOTS[key];
  const yaw = 0.38;
  const fov = 32;
  const pitch = -shot.down * Math.PI / 180;
  const focal = 832 / Math.tan(fov * Math.PI / 360);
  const distance = radius * Math.hypot(1, 2 * focal / shot.diameter);
  // The centre of a sphere's projected ellipse is slightly further
  // from the principal point than the projection of its centre.
  const metres = (distance - radius * radius / distance) / focal;
  const across = (shot.x - 1248) * metres;
  const above = (832 - shot.y) * metres;
  const ahead = Math.cos(pitch) * distance - Math.sin(pitch) * above;
  const x = ball.x + Math.sin(yaw) * ahead - Math.cos(yaw) * across;
  const z = ball.z + Math.cos(yaw) * ahead + Math.sin(yaw) * across;
  const eye = ball.y - ground(x, z) - Math.sin(pitch) * distance - Math.cos(pitch) * above;
  return { x, z, eye, yaw, pitch, fov };
}
