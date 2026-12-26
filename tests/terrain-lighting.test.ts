import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bakeTerrainOcclusion} from '../components/terrainOcclusion';

const stride = 17;
const spacing = 4;
const at = (x: number, z: number) => 2 * (z * stride + x);

test('level ground stays fully lit, including the heightfield edges', () => {
  const floors = new Float32Array(stride * stride).fill(2);
  const exposure = new Float32Array(floors.length * 2);
  bakeTerrainOcclusion(floors, exposure, stride, spacing, [0.8, 0.45, 0.3]);
  assert.ok(exposure.every((value) => value === 1));
});

test('a ridge shades the lee slope and a change of sun direction reverses the shadow', () => {
  const heights = new Float32Array(stride * stride);
  const exposure = new Float32Array(heights.length * 2);
  for (let z = 0; z < stride; z++) heights[z * stride + 8] = 19;
  bakeTerrainOcclusion(heights, exposure, stride, spacing, [1, 0.35, 0]);
  assert.ok(exposure[at(6, 8) + 1] < 0.5);
  assert.equal(exposure[at(10, 8) + 1], 1);
  assert.ok(exposure[at(7, 8)] < exposure[at(3, 8)]);
  bakeTerrainOcclusion(heights, exposure, stride, spacing, [-1, 0.35, 0]);
  assert.equal(exposure[at(6, 8) + 1], 1);
  assert.ok(exposure[at(10, 8) + 1] < 0.5);
});
