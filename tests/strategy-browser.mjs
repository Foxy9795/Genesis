import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const output = process.env.GENESIS_EVIDENCE ?? 'test-results/strategy';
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
  const ledger = page.getByRole('dialog', {name: 'Treasury & supplies'});
  const read = () => page.evaluate(() => JSON.parse(window.render_game_to_text()));
  const capture = (name) => page.screenshot({path: output + '/' + name + '.png'});

  await page.goto(process.env.GENESIS_URL ?? 'http://127.0.0.1:5173/');
  const names = await page.evaluate(async () => {
    const {createUnitEntity, generateWorldBoxWorld, BIOME_ENUM} = await import('/sim/worldBoxGen.ts');
    const {applyWorldBoxPower, stepWorldSimulationTick} = await import('/sim/worldBoxSim.ts');
    const {addSupplyRoute} = await import('/sim/supplyRoutes.ts');
    const {saveWorldBoxSnapshot} = await import('/sim/storage.ts');
    const world = generateWorldBoxWorld('Continents', 42077, 0, 1, 0, {mode: 'versus_bot', autoStartVersus: true});
    world.mode = 'sandbox';
    world.sandboxRules.unlimitedResources = true;
    world.heights.fill(1.25);
    world.biomes.fill(BIOME_ENUM.plains);
    world.fertility.fill(0.7);
    world.moisture.fill(0.5);
    world.trees.fill(0);
    world.fires.fill(0);
    world.month = 5;
    const player = world.kingdoms[world.playerKingdomId];
    const rival = world.kingdoms[world.botKingdomId];
    const capital = world.cities[player.capitalCityId];
    capital.food = 160;
    player.gold = 120;
    const x = capital.x + (capital.x < 0 ? 105 : -105);
    const z = capital.z;
    const founded = applyWorldBoxPower(world, 'found_colony', x, z, {sizeKey: 'S'});
    if (!founded.entitiesChanged) throw new Error(founded.toast);
    const frontier = Object.values(world.cities).find((city) => city.kingdomId === player.id && city.id !== capital.id);
    frontier.name = 'Marchford';
    frontier.food = 5;
    world.units = world.units.filter((u) => u.cityId !== frontier.id || u.role === 'farmer');
    const farm = world.buildings.find((building) => building.cityId === frontier.id && building.kind === 'farm');
    world.buildings.push({...farm, id: 'marchford-market', kind: 'market'});
    const road = addSupplyRoute(world, player.id, capital.id, frontier.id, 'food');
    if (!road.ok) throw new Error(road.message);
    for (let i = 0; i < 4; i++) {
      world.units.push(createUnitEntity(world, rival.race, x + 6 + i, z + 6, 'heavy', rival.id, rival.capitalCityId, () => 0.42));
    }
    stepWorldSimulationTick(world);
    if (!frontier.siege?.blockaded) throw new Error('Expected a starting blockade.');
    const saved = saveWorldBoxSnapshot(world, 'Marchford under siege');
    if (!saved.ok) throw new Error(saved.message);
    return {frontier: frontier.id};
  });

  await page.reload();
  await button('Load').click();
  await button('Pause simulation').click();
  await page.getByRole('button', {name: 'Pause simulation', exact: true, pressed: true}).waitFor();
  await button('Open treasury and supplies').click();
  await ledger.getByLabel('Settlement', {exact: true}).selectOption({label: 'Marchford'});
  await ledger.getByText(/Under siege .*occupation/).waitFor();
  await ledger.getByText('Shipment stopped by siege').waitFor();
  const before = await read();
  assert.equal(before.cities.find(({id}) => id === names.frontier).siege.blockaded, true);
  await capture('blockade');

  await button('Open market').click();
  await page.getByLabel('Trading hub').selectOption({label: 'Marchford'});
  await page.getByText('Lift the siege of Marchford to reopen its market.').waitFor();
  const food = page.getByRole('group', {name: 'Food', exact: true});
  assert.ok(await food.getByRole('button', {name: /^Buy 10 /}).isDisabled());
  await capture('market-closed');
  await button('Close').click();

  await button('Locate Home').click();
  await button('Powers').click();
  await button('Peace').click();
  await page.mouse.click(713, 525);
  await page.waitForFunction((id) => !JSON.parse(window.render_game_to_text()).cities.find((city) => city.id === id).siege, names.frontier);
  await button('8x').click();
  await page.waitForFunction(() => JSON.parse(window.render_game_to_text()).supplyRoutes.some((road) => road.status === 'delivered'));
  await button('Pause simulation').click();
  await button('Open treasury and supplies').click();
  await ledger.getByLabel('Settlement', {exact: true}).selectOption({label: 'Marchford'});
  await ledger.getByText('Delivered last month').waitFor();
  await capture('supplies-restored');
  const after = await read();
  assert.equal(after.cities.find(({id}) => id === names.frontier).owner, before.playerId);
  assert.deepEqual(errors, []);
  await writeFile(output + '/report.json', JSON.stringify({
    activeSiege: before.cities.find(({id}) => id === names.frontier).siege,
    roadDuring: before.supplyRoutes[0], roadAfter: after.supplyRoutes[0], errors,
  }, null, 2));
} finally {
  await browser.close();
}
