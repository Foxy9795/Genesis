const SUN_STEPS = [1, 2, 3.5, 6, 10, 16, 24];
const SKY_DIRECTIONS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];

/** Bake sky and sunlight exposure from the same vertex heights the player sees. */
export function bakeTerrainOcclusion(
  heights: Float32Array,
  exposure: Float32Array,
  stride: number,
  spacing: number,
  sun: readonly [number, number, number],
): void {
  const limit = stride - 1;
  const horizontal = Math.max(1e-6, Math.hypot(sun[0], sun[2]));
  const sunX = sun[0] / horizontal;
  const sunZ = sun[2] / horizontal;
  const sunSlope = sun[1] / horizontal;
  const clampGrid = (coord: number) => Math.min(limit, Math.max(0, coord));
  const trace = SUN_STEPS.map((distance) => ({
    x: sunX * distance, z: sunZ * distance, meters: distance * spacing,
  }));
  const sample = (x: number, z: number) => {
    const x0 = Math.min(Math.floor(x), limit - 1), z0 = Math.min(Math.floor(z), limit - 1);
    const row = z0 * stride + x0;
    const u = x - x0, v = z - z0;
    const b = heights[row + 1], c = heights[row + stride];
    if (u + v <= 1) return heights[row] * (1 - u - v) + b * u + c * v;
    return heights[row + stride + 1] * (u + v - 1) + b * (1 - v) + c * (1 - u);
  };

  for (let z = 0; z <= limit; z++) {
    for (let x = 0; x <= limit; x++) {
      const i = z * stride + x;
      const y = heights[i];
      let enclosure = 0;
      for (const [dx, dz] of SKY_DIRECTIONS) {
        const near = heights[clampGrid(z + dz) * stride + clampGrid(x + dx)];
        const far = heights[clampGrid(z + dz * 3) * stride + clampGrid(x + dx * 3)];
        const run = spacing * (dx && dz ? Math.SQRT2 : 1);
        enclosure += Math.max(0, (near - y) / run, (far - y) / (3 * run));
      }
      exposure[2 * i] = 1 - Math.min(0.38, enclosure * 0.072);
      let blocked = 0;
      const receivingHeight = Math.max(0, y);
      for (const step of trace) {
        const sx = x + step.x, sz = z + step.z;
        if (sx < 0 || sz < 0 || sx > limit || sz > limit) break;
        const slope = (sample(sx, sz) - receivingHeight - 0.32) / step.meters;
        blocked = Math.max(blocked, Math.min(1, (slope - sunSlope + 0.018) * 6));
      }
      exposure[2 * i + 1] = 1 - 0.77 * blocked * blocked * (3 - 2 * blocked);
    }
  }
}
