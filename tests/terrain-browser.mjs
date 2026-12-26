import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const output = process.env.GENESIS_EVIDENCE ?? 'test-results/terrain';
await mkdir(output, {recursive: true});
const browser = await chromium.launch({
  channel: process.env.GENESIS_BROWSER ?? 'chrome',
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({viewport: {width: 1366, height: 900}});
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  const button = (name) => page.getByRole('button', {name, exact: typeof name === 'string'});
  const results = {};
  const read = () => page.evaluate(() => JSON.parse(window.render_game_to_text()).tileUnderBrush);
  const waitForTile = (biome) => page.waitForFunction(
    (wanted) => JSON.parse(window.render_game_to_text()).tileUnderBrush?.biome === wanted, biome);
  const capture = (name) => page.screenshot({path: output + '/' + name + '.png'});
  await page.goto(process.env.GENESIS_URL ?? 'http://127.0.0.1:5173/');
  await page.getByTestId('start-button').waitFor();
  await page.waitForFunction(() => document.querySelector('canvas')?.width > 200);
  await page.waitForTimeout(3800);
  await capture('battle-footing');
  await page.evaluate(async () => {
    const {generateWorldBoxWorld, BIOME_ENUM} = await import('/sim/worldBoxGen.ts');
    const {saveWorldBoxSnapshot} = await import('/sim/storage.ts');
    const world = generateWorldBoxWorld('Continents', 42077, 0, 1, 0, {mode: 'versus_bot', autoStartVersus: true});
    world.mode = 'sandbox';
    world.matchPhase = 'active';
    world.sandboxRules.unlimitedResources = true;
    world.heights.fill(1.25);
    world.biomes.fill(BIOME_ENUM.plains);
    world.moisture.fill(0.42);
    world.fertility.fill(0.66);
    world.trees.fill(0);
    const saved = saveWorldBoxSnapshot(world, 'Terrain workshop');
    if (!saved.ok) throw new Error(saved.message);
  });
  await page.reload();
  await button('Load').click();
  await button('Pause simulation').click();
  await page.getByRole('button', {name: 'Pause simulation', exact: true, pressed: true}).waitFor();
  await button('Locate Home').click();
  await page.waitForTimeout(1600);
  const cursor = {x: 746, y: 615};
  const point = () => page.mouse.move(cursor.x, cursor.y);
  const cast = () => page.mouse.click(cursor.x, cursor.y);
  await button('Nature').click();
  await button('Gravel Soil').click();
  await button('L').click();
  await point();
  await waitForTile('Grassland Plains');
  results.grassland = await read();
  await cast();
  await waitForTile('Rocky Ground');
  results.gravel = await read();
  assert.equal(results.gravel.elev, results.grassland.elev);
  assert.ok(results.gravel.fertilityPct < results.grassland.fertilityPct);
  await capture('gravel');

  await button('Create Forest').click();
  await button('Dense').click();
  await point();
  await cast();
  await waitForTile('Woodland Forest');
  results.forest = await read();
  assert.ok(results.forest.moisturePct > results.gravel.moisturePct);
  await capture('forest');

  await button('Meadow Soil').click();
  await point();
  await cast();
  await waitForTile('Grassland Plains');
  results.meadow = await read();
  assert.ok(results.meadow.fertilityPct >= 75);

  await button('Sand').click();
  await point();
  await cast();
  await waitForTile('Sandy Shore');
  results.sand = await read();
  assert.ok(results.sand.moisturePct <= 32);
  await capture('sand');

  await button('Meadow Soil').click();
  await point();
  await cast();
  await waitForTile('Grassland Plains');
  await button('World').click();
  await button('Raise').click();
  await point();
  await cast();
  await page.waitForFunction((height) =>
    JSON.parse(window.render_game_to_text()).tileUnderBrush?.elev > height, results.meadow.elev);
  results.raised = await read();
  await button('Flatten').click();
  await point();
  await cast();
  await page.getByText(/Flattened terrain toward/).waitFor();
  await capture('flattened');
  assert.deepEqual(errors, []);
  await writeFile(output + '/report.json', JSON.stringify({results, errors}, null, 2));
} finally {
  await browser.close();
}
