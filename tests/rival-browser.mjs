import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const output = process.env.GENESIS_EVIDENCE ?? 'test-results/rival';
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
  const openIntel = async () => {
    await button('Civs & AI').click();
    await button('Civ AI Intel').click();
  };
  const capture = (name) => page.screenshot({path: output + '/' + name + '.png'});

  await page.goto(process.env.GENESIS_URL ?? 'http://127.0.0.1:5173/');
  const capital = await page.evaluate(async () => {
    const {BIOME_ENUM, generateWorldBoxWorld, GRID_SIZE} = await import('/sim/worldBoxGen.ts');
    const {setKingdomDiplomacy, stepWorldSimulationTick} = await import('/sim/worldBoxSim.ts');
    const {saveWorldBoxSnapshot} = await import('/sim/storage.ts');
    const world = generateWorldBoxWorld('Continents', 42077, 0, 1, 0, {mode: 'versus_bot', autoStartVersus: true});
    world.victoryCondition = 'technological';
    world.heights.fill(1.3);
    world.biomes.fill(BIOME_ENUM.plains);
    world.moisture.fill(0.48);
    world.fertility.fill(0.75);
    world.fires.fill(0);
    const rival = world.kingdoms[world.botKingdomId];
    rival.gold = 410;
    rival.essence = 110;
    world.botAi.powerCooldown = 0;
    const city = world.cities[rival.capitalCityId];
    city.food = city.water = 105;
    setKingdomDiplomacy(world, world.playerKingdomId, rival.id, 'peace');
    world.fires[city.gz * GRID_SIZE + city.gx] = 1;
    stepWorldSimulationTick(world);
    if (world.botAi.activeStrategy !== 'Extinguishing Wildfire') throw new Error(world.botAi.chosenReason);
    world.fires.fill(0);
    const saved = saveWorldBoxSnapshot(world, 'Rival wildfire response');
    if (!saved.ok) throw new Error(saved.message);
    return city.name;
  });

  await page.reload();
  await button('Load').click();
  await button('Pause simulation').click();
  await openIntel();
  await page.getByText('Rival strategy · Extinguishing Wildfire', {exact: true}).waitFor();
  const fire = await read();
  assert.match(fire.rivalReason, new RegExp(capital));
  await capture('wildfire');
  await button('Close').click();
  await button('8x').click();
  await page.waitForFunction(() => JSON.parse(window.render_game_to_text()).rivalStrategy === 'Racing for Technology');
  await button('Pause simulation').click();
  await openIntel();
  await page.getByText('Rival strategy · Racing for Technology', {exact: true}).waitFor();
  const research = await read();
  await capture('research');
  assert.match(research.rivalReason, /seven technologies/);
  assert.deepEqual(errors, []);
  await writeFile(output + '/report.json', JSON.stringify({
    duringFire: [fire.rivalStrategy, fire.rivalReason],
    afterFire: [research.rivalStrategy, research.rivalReason], errors,
  }, null, 2));
} finally {
  await browser.close();
}
