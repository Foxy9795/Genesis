export type FoundationPoint = {x: number; z: number};
const RECTANGLE: FoundationPoint[] = [
  {x: -1, z: 1}, {x: 0, z: 1}, {x: 1, z: 1}, {x: 1, z: 0},
  {x: 1, z: -1}, {x: 0, z: -1}, {x: -1, z: -1}, {x: -1, z: 0},
];
const CIRCLE = Array.from({length: 12}, (_, i) => {
  const angle = -i * Math.PI / 6;
  return {x: Math.cos(angle), z: Math.sin(angle)};
});

export function fitFoundation(
  sampleHeight: (x: number, z: number) => number,
  x: number, z: number, halfWidth: number, halfDepth: number, round: boolean,
) {
  const points = (round ? CIRCLE : RECTANGLE).map((p) => {
    const px = p.x * halfWidth;
    const pz = p.z * halfDepth;
    return {x: px, z: pz, height: sampleHeight(x + px, z + pz)};
  });
  const center = sampleHeight(x, z);
  const seat = Math.max(center, ...points.map((p) => p.height - .10));
  return {seat, points};
}

