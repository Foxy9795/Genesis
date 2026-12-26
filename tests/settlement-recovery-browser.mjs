import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const out = process.env.GENESIS_EVIDENCE ?? 'test-results/settlement-recovery';
await mkdir(out, {recursive: true});
const browser = await chromium.launch({channel: 'chrome', args: ['--enable-unsafe-swiftshader']});
try {
  const page = await browser.newPage({viewport: {width: 1366, height: 900}});
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {if (message.type() === 'error') errors.push(message.text());});
  const button = (name) => page.getByRole('button', {name, exact: true});
  await page.goto(process.env.GENESIS_URL ?? 'http://127.0.0.1:5181/');
  const cityInfo = await page.evaluate(async () => {
    const {BIOME_ENUM, generateWorldBoxWorld} = await import('/sim/worldBoxGen.ts');
    const {saveWorldBoxSnapshot} = await import('/sim/storage.ts');
    const world = generateWorldBoxWorld('Continents', 42077, 0, 1, 0, {mode: 'versus_bot', autoStartVersus: true});
    world.mode = 'sandbox';
    world.sandboxRules.unlimitedResources = true;
    world.heights.fill(1);world.biomes.fill(BIOME_ENUM.plains);
    world.trees.fill(0);world.fertility.fill(.83);world.fires.fill(0);
    const player = world.kingdoms[world.playerKingdomId];
    player.gold = 5000;
    const city = world.cities[player.capitalCityId];
    city.food = city.water = 0;
    for (const unit of world.units) {
      if (unit.cityId === city.id && unit.role === 'farmer') unit.role = 'citizen';
    }
    if (!saveWorldBoxSnapshot(world, 'Shortage test').ok) throw new Error('Unable to save fixture.');
    return {id: city.id, name: city.name};
  });
  await page.reload();
  await button('Load').click();
  await button('Pause simulation').click();
  const snapshot = () => page.evaluate(() => JSON.parse(window.render_game_to_text()));
  await button('Civilization advisor').click();
  await page.getByText('Food Famine — ' + cityInfo.name, {exact: true}).waitFor();
  await page.getByText('Water Crisis — ' + cityInfo.name, {exact: true}).waitFor();
  await button('Settlement supplies').first().click();
  const ledger = page.getByRole('dialog', {name: 'Treasury & supplies'});
  assert.equal(await ledger.getByLabel('Settlement', {exact: true}).inputValue(), cityInfo.id);
  const before = (await snapshot()).cities.find((c) => c.id === cityInfo.id);
  await ledger.getByRole('button', {name: 'Assign farmers', exact: true}).click();
  await ledger.getByRole('status').filter({hasText: /Assigned [1-9]/}).waitFor();
  await page.screenshot({path: out + '/assigned-farmers.png'});
  await ledger.getByRole('button', {name: 'Collect rainwater', exact: true}).click();
  await ledger.getByRole('status').filter({hasText: /Rain collected 12 Water/}).waitFor();
  await ledger.getByRole('button', {name: 'Build cistern', exact: true}).click();
  await ledger.getByRole('status').filter({hasText: /Built Granary/}).waitFor();
  const after = (await snapshot()).cities.find((c) => c.id === cityInfo.id);
  assert.equal(after.water - before.water, 12);
  await page.screenshot({path: out + '/water-recovery.png'});
  await button('Fix shortages').click();
  await ledger.getByRole('status').filter({hasText: /Spent [1-9]\d* gold/}).waitFor();
  const relieved = (await snapshot()).cities.find((c) => c.id === cityInfo.id);
  assert.ok(relieved.food > before.food);
  assert.ok(relieved.water >= after.water);
  await page.screenshot({path: out + '/fix-shortages.png'});
  assert.deepEqual(errors, []);
  await writeFile(out + '/report.json', JSON.stringify({city: cityInfo.name, initialWater: before.water, collectedWater: after.water,
    relievedFood: relieved.food, relievedWater: relieved.water, errors}, null, 2));
} finally {
  await browser.close();
}
