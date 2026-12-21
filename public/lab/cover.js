// Where a point of the camera picture ends up on screen, when the video fills it with
// object-fit: cover. Nothing here uses the browser.

/**
 * @param {{width: number, height: number}} video its size in pixels, as videoWidth and videoHeight
 *   report it. Phones swap them when turned, so this covers portrait and landscape alike.
 * @param {{width: number, height: number}} screen the element's size in CSS pixels
 */
export function coverLayout(video, screen) {
  const scale = Math.max(screen.width / video.width, screen.height / video.height);
  return {
    scale,
    left: (screen.width - video.width * scale) / 2,
    top: (screen.height - video.height * scale) / 2,
  };
}

/**
 * Turns landmarks from 0 to 1 across the video into screen pixels.
 * The rear camera isn't mirrored, so neither is this.
 * @param {{x: number, y: number}[]} points
 */
export function toScreen(points, video, screen) {
  const { scale, left, top } = coverLayout(video, screen);
  return points.map(({ x, y }) => ({ x: left + x * video.width * scale, y: top + y * video.height * scale }));
}

/**
 * The vertical field of view, in degrees, of what's visible on screen.
 * A 3D camera with this view sees the room the same size as the video shows it.
 * @param {number} longSideDegrees what the video's long side spans
 */
export function visibleFov(video, screen, longSideDegrees) {
  const { scale } = coverLayout(video, screen);
  const longSide = Math.max(video.width, video.height);
  // In video pixels, the distance at which one pixel is one unit across.
  const focal = longSide / 2 / Math.tan((longSideDegrees * Math.PI) / 360);
  const visibleHeight = screen.height / scale;
  return (2 * Math.atan(visibleHeight / 2 / focal) * 180) / Math.PI;
}
