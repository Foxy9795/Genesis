import assert from 'node:assert/strict';
import test from 'node:test';
import {hydrateSavedWorld, serializeWorldState} from '../sim/storage';
import {BIOME_ENUM, generateWorldBoxWorld, GRID_SIZE} from '../sim/worldBoxGen';
import {createPlayerVisibility} from '../sim/visibility';
import {getSupplyStatus, mapPointAt, paintMap, readMapLandmarks} from '../sim/worldMap';

const world = generateWorldBoxWorld('Continents', 42077, 0, 1, 0, {mode: 'versus_bot', autoStartVersus: true});

test('atlas selection is north-up, centered and clamped to the navigable edge', () => {
  assert.deepEqual(mapPointAt(0.5, 0.5, 2000), {x: 0, z: 0});
  assert.deepEqual(mapPointAt(1.2, -0.2, 2000), {x: 960, z: -960});
  assert.deepEqual(mapPointAt(0.25, 0.75, 2000), {x: -500, z: 500});
});

test('landmarks round-trip with the world and invalid or duplicate pins are dropped', () => {
  const snapshot = serializeWorldState(world);
  assert.equal(hydrateSavedWorld(snapshot)?.mapLandmarks, undefined);
  snapshot.mapLandmarks = [
    {id: 1, name: '  Western pass  ', x: -62, z: 521},
    {id: 1, name: 'Duplicate', x: 10, z: 20},
    {id: 2, name: 'Outside world', x: world.worldSize, z: 0},
    {id: 3, name: 'Invalid coordinate', x: Infinity, z: 0},
    {id: 4, name: ' ', x: 10, z: 20},
  ];
  const hydrated = hydrateSavedWorld(snapshot)!;
  assert.deepEqual(hydrated.mapLandmarks, [{id: 1, name: 'Western pass', x: -62, z: 521}]);
  assert.deepEqual(hydrateSavedWorld(serializeWorldState(hydrated))?.mapLandmarks, hydrated.mapLandmarks);
  assert.equal(readMapLandmarks(Array.from({length: 10}, (_, i) => ({id: i + 1, name: 'X', x: 0, z: 0})), world.worldSize).length, 8);
});

test('atlas raster preserves terrain under fog and highlights resources without mutating the world', () => {
  const rival = Object.values(world.cities).find((city) => city.kingdomId === world.botKingdomId)!;
  const tile = rival.gz * GRID_SIZE + rival.gx;
  const offset = tile * 4;
  const pixels = new Uint8ClampedArray(GRID_SIZE * GRID_SIZE * 4);
  const readPixel = () => Array.from(pixels.slice(offset, offset + 4));
  const oldHeight = world.heights[tile];
  const oldBiome = world.biomes[tile];
  const oldStarIron = world.starIron[tile];
  const oldOwner = world.territory[tile];
  try {
    world.heights[tile] = 1;
    world.biomes[tile] = BIOME_ENUM.forest;
    world.starIron[tile] = 0.65;
    world.territory[tile] = rival.numericId;
    paintMap(world, 'terrain', true, '#2563eb', '#dc2626', pixels);
    const terrain = readPixel();
    paintMap(world, 'resources', true, '#2563eb', '#dc2626', pixels);
    assert.deepEqual(readPixel(), terrain);
    paintMap(world, 'territory', true, '#2563eb', '#dc2626', pixels);
    assert.deepEqual(readPixel(), terrain);
    paintMap(world, 'territory', false, '#2563eb', '#dc2626', pixels);
    assert.notDeepEqual(readPixel(), terrain);
    paintMap(world, 'resources', false, '#2563eb', '#dc2626', pixels);
    assert.ok(readPixel()[2] > 200);
    assert.ok(Math.abs(world.starIron[tile] - 0.65) < 1e-6);
    assert.equal(world.territory[tile], rival.numericId);
    assert.equal(createPlayerVisibility(world)(rival.x, rival.z), false);
  } finally {
    world.heights[tile] = oldHeight;
    world.biomes[tile] = oldBiome;
    world.starIron[tile] = oldStarIron;
    world.territory[tile] = oldOwner;
  }
});

test('supply alerts distinguish food, water and combined shortages', () => {
  const city = Object.values(world.cities)[0];
  assert.equal(getSupplyStatus({...city, food: 0, water: 0}), 'Low food & water');
  assert.equal(getSupplyStatus({...city, food: 0, water: 100}), 'Low food');
  assert.equal(getSupplyStatus({...city, food: 100, water: 0}), 'Low water');
  assert.equal(getSupplyStatus({...city, food: 100, water: 100}), 'Supplied');
});
