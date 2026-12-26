import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const output = process.env.GENESIS_EVIDENCE ?? 'test-results/flooding';
await mkdir(output, {recursive: true});
const browser = await chromium.launch({
  channel: process.env.GENESIS_BROWSER ?? 'chrome', args: ['--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({viewport: {width: 1280, height: 840}});
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  const button = (name) => page.getByRole('button', {name, exact: true});
  const state = () => page.evaluate(() => JSON.parse(window.render_game_to_text()));
  await page.goto(process.env.GENESIS_URL ?? 'http://127.0.0.1:5181/');
  await page.evaluate(async () => {
    const {BIOME_ENUM, generateWorldBoxWorld, GRID_SIZE} = await import('/sim/worldBoxGen.ts');
    const {saveWorldBoxSnapshot} = await import('/sim/storage.ts');
    const world = generateWorldBoxWorld('Continents', 42077, 0, 1, 0, {mode: 'versus_bot', autoStartVersus: true});
    world.mode = 'sandbox';
    world.sandboxRules.unlimitedResources = true;
    const player = world.kingdoms[world.playerKingdomId];
    const city = world.cities[player.capitalCityId];
    for (let z = city.gz - 7; z <= city.gz + 7; z++) for (let x = city.gx - 7; x <= city.gx + 7; x++) {
      const cell = z * GRID_SIZE + x;
      world.heights[cell] = x === city.gx + 3 ? 3.5 : 1.05;
      world.biomes[cell] = BIOME_ENUM.plains;
      world.trees[cell] = 0;
    }
    const result = saveWorldBoxSnapshot(world, 'Flood basin');
    if (!result.ok) throw new Error(result.message);
  });
  await page.reload();
  await button('Load').click();
  await button('Pause simulation').click();
  await button('Locate Home').click();
  await button('Nature').click();
  await button('Flood').click();
  await page.waitForTimeout(800);
  await page.mouse.click(640, 448);
  await page.waitForFunction(() => JSON.parse(window.render_game_to_text()).floods.length > 0);
  const flooded = await state();
  assert.ok(flooded.floods[0].tiles > 1);
  assert.equal(flooded.floods[0].source, 'cast');
  await page.screenshot({path: output + '/browser-flood.png'});
  await button('8x').click();
  await page.waitForFunction(() => JSON.parse(window.render_game_to_text()).floods.length === 0, {timeout: 25000});
  const receded = await state();
  await page.screenshot({path: output + '/browser-receded.png'});
  assert.deepEqual(errors, []);
  await writeFile(output + '/report.json', JSON.stringify({flooded: flooded.floods, receded: receded.floods, errors}, null, 2));
} finally {
  await browser.close();
}
