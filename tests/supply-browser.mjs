import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const output = process.env.GENESIS_EVIDENCE ?? 'test-results/supply';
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
  const button = (name) => page.getByRole('button', {name, exact: true});
  const read = () => page.evaluate(() => JSON.parse(window.render_game_to_text()));
  await page.goto(process.env.GENESIS_URL ?? 'http://127.0.0.1:5173/');
  const names = await page.evaluate(async () => {
    const {generateWorldBoxWorld, BIOME_ENUM} = await import('/sim/worldBoxGen.ts');
    const {applyWorldBoxPower} = await import('/sim/worldBoxSim.ts');
    const {saveWorldBoxSnapshot} = await import('/sim/storage.ts');
    const world = generateWorldBoxWorld('Continents', 42077, 0, 1, 0, {mode: 'versus_bot', autoStartVersus: true});
    world.mode = 'sandbox';
    world.matchPhase = 'active';
    world.sandboxRules.unlimitedResources = true;
    world.heights.fill(1.1);
    world.biomes.fill(BIOME_ENUM.plains);
    world.moisture.fill(0.12);
    const kingdom = world.kingdoms[world.playerKingdomId];
    const capital = world.cities[kingdom.capitalCityId];
    const towardsCenter = capital.x < 0 ? 1 : -1;
    const result = applyWorldBoxPower(world, 'found_colony', capital.x + 105 * towardsCenter, capital.z, {sizeKey: 'S'});
    if (!result.entitiesChanged) throw new Error(result.toast);
    const colony = Object.values(world.cities).find((city) => city.kingdomId === kingdom.id && city.id !== capital.id);
    colony.name = 'Springford';
    colony.water = 0;
    capital.water = 120;
    const saved = saveWorldBoxSnapshot(world, 'Road workshop');
    if (!saved.ok) throw new Error(saved.message);
    return {capital: capital.name, colony: colony.name, colonyId: colony.id};
  });
  await page.reload();
  await button('Load').click();
  await button('Pause simulation').click();
  await page.getByRole('button', {name: 'Pause simulation', exact: true, pressed: true}).waitFor();
  const ledger = page.getByRole('dialog', {name: 'Treasury & supplies'});
  await button('Open treasury and supplies').click();
  await ledger.waitFor();
  await ledger.getByLabel('Send from').selectOption({label: names.capital});
  await ledger.getByLabel('Deliver to').selectOption({label: names.colony});
  await ledger.getByLabel('Cargo').selectOption('water');
  await ledger.getByRole('button', {name: 'Open road'}).click();
  await ledger.getByText(/Supply road opened/).waitFor();
  assert.equal((await read()).supplyRoutes[0].status, 'waiting');
  await button('Close treasury').click();
  await button('8x').click();
  await page.waitForFunction(() => JSON.parse(window.render_game_to_text()).supplyRoutes.some((road) =>
    road.status === 'delivered' && road.delivered > 0,
  ));
  await button('Pause simulation').click();
  await button('Open treasury and supplies').click();
  await ledger.getByText(/Delivered last month/).waitFor();
  const snapshot = await read();
  assert.ok(snapshot.cities.find(({id}) => id === names.colonyId).water >= snapshot.supplyRoutes[0].delivered);
  await page.screenshot({path: output + '/shipment.png'});
  await button('Close treasury').click();
  await button('World Atlas').click();
  await button('Supplies').click();
  await page.screenshot({path: output + '/atlas.png'});
  await page.keyboard.press('Escape');
  await button('Locate Home').click();
  await page.waitForTimeout(1200);
  await page.screenshot({path: output + '/roads.png'});
  await button('Open treasury and supplies').click();
  await ledger.getByRole('button', {name: 'Close water road to Springford'}).click();
  assert.deepEqual((await read()).supplyRoutes, []);
  assert.deepEqual(errors, []);
  await writeFile(output + '/report.json', JSON.stringify({shipment: snapshot.supplyRoutes[0], errors}, null, 2));
} finally {
  await browser.close();
}
