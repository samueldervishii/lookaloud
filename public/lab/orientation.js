// Turns the phone's orientation into a rotation for the 3D camera, so the hologram stays roughly
// where it was in the room when the phone turns. Quaternions are [x, y, z, w].
// Nothing here uses the browser.

const RADIANS = Math.PI / 180;

export function multiply([ax, ay, az, aw], [bx, by, bz, bw]) {
  return [
    ax * bw + aw * bx + ay * bz - az * by,
    ay * bw + aw * by + az * bx - ax * bz,
    az * bw + aw * bz + ax * by - ay * bx,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export const invert = ([x, y, z, w]) => [-x, -y, -z, w];

/**
 * Which way the back camera looks, for a deviceorientation event. Identity is the phone held
 * upright in portrait, looking north… or wherever alpha starts, which on iPhone is arbitrary.
 * @param {number} alpha @param {number} beta @param {number} gamma degrees, as the event has them
 * @param {number} screenAngle degrees the screen is turned, 0 in portrait
 */
export function deviceQuaternion(alpha, beta, gamma, screenAngle) {
  // The event's angles are Z-X'-Y'' rotations. As Euler angles in YXZ order, that's this.
  const [x, y, z] = [beta * RADIANS, alpha * RADIANS, -gamma * RADIANS];
  const [c1, c2, c3] = [Math.cos(x / 2), Math.cos(y / 2), Math.cos(z / 2)];
  const [s1, s2, s3] = [Math.sin(x / 2), Math.sin(y / 2), Math.sin(z / 2)];
  const euler = [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 - s1 * s2 * c3,
    c1 * c2 * c3 + s1 * s2 * s3,
  ];
  // The camera looks out of the back, not out of the top of the phone.
  const backCamera = multiply(euler, [-Math.SQRT1_2, 0, 0, Math.SQRT1_2]);
  const screen = (-screenAngle * RADIANS) / 2;
  return multiply(backCamera, [0, 0, Math.sin(screen), Math.cos(screen)]);
}

/** How the phone turned since `reference`, which is when the hologram was placed. */
export const turnedSince = (reference, now) => multiply(invert(reference), now);
