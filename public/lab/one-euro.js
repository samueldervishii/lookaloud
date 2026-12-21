// The One Euro filter (Casiez, Roussel and Vogel, 2012): calm when still, quick when moving.
// Nothing here uses the browser.

/**
 * @param {object} [options]
 * @param {number} [options.minCutoff] Hz. Lower is calmer at rest, but lags more.
 * @param {number} [options.beta] How much faster it follows per unit of speed per second.
 * @param {number} [options.derivativeCutoff] Hz, for the speed estimate.
 */
export function createOneEuro({ minCutoff = 1, beta = 0.007, derivativeCutoff = 1 } = {}) {
  let value = null;
  let speed = 0;
  let time = 0;

  const smoothing = (cutoff, seconds) => {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / seconds);
  };

  return {
    /** @param {number} raw @param {number} now milliseconds */
    filter(raw, now) {
      const seconds = (now - time) / 1000;
      if (value === null || !(seconds > 0)) {
        // The first value, or a repeated timestamp, which would divide by zero.
        value ??= raw;
        time = now;
        return value;
      }
      const rawSpeed = (raw - value) / seconds;
      speed += smoothing(derivativeCutoff, seconds) * (rawSpeed - speed);
      const cutoff = minCutoff + beta * Math.abs(speed);
      value += smoothing(cutoff, seconds) * (raw - value);
      time = now;
      return value;
    },

    reset() {
      value = null;
      speed = 0;
    },
  };
}

/** Filters points of several coordinates, such as the 21 landmarks of a hand. */
export function createPointsFilter(count, options) {
  const filters = Array.from({ length: count }, () => ({
    x: createOneEuro(options),
    y: createOneEuro(options),
  }));
  return {
    /** @param {{x: number, y: number}[]} points */
    filter(points, now) {
      return points.map(({ x, y }, i) => ({ x: filters[i].x.filter(x, now), y: filters[i].y.filter(y, now) }));
    },
  };
}
