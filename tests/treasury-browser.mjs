import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const output = process.env.GENESIS_EVIDENCE ?? 'test-results/treasury';
await mkdir(output, {recursive: true});
const browser = await chromium.launch({
  channel: process.env.GENESIS_BROWSER ?? 'chrome',
  args: ['--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({viewport: {width: 1366, height: 900}});
page.setDefaultTimeout(30_000);
const errors = [];
const checks = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
const button = (name) => page.getByRole('button', {name, exact: true});
const readWorld = () => page.evaluate(() => JSON.parse(window.render_game_to_text()));
const getPlayer = (world) => world.civilizations.find(({id}) => id === world.playerId);
const ledger = page.getByRole('dialog', {name: 'Treasury & supplies'});
const openLedger = async () => {
  await button('Open treasury and supplies').click();
  await ledger.waitFor();
};

try {
  await page.goto(process.env.GENESIS_URL ?? 'http://127.0.0.1:5173/');
  await button('Conquest vs Rival God').waitFor();
  await page.evaluate(() => {
    const random = Math.random;
    try {
      Math.random = () => 0.5;
      [...document.querySelectorAll('button')].find((element) => element.textContent.includes('Conquest vs Rival God')).click();
    } finally {
      Math.random = random;
    }
  });
  await button('Manual capital placement').click();
  await button('Auto-Place Capital').click();
  await button('Pause simulation').click();
  await page.getByRole('button', {name: 'Pause simulation', exact: true, pressed: true}).waitFor();
  await openLedger();
  const initial = await readWorld();
  assert.equal(initial.mode, 'versus_bot');
  assert.equal(initial.phase, 'setup');
  await ledger.getByText(getPlayer(initial).name, {exact: true}).waitFor();
  await ledger.getByText('Research upkeep', {exact: true}).waitFor();
  await ledger.getByRole('rowheader', {name: 'Water'}).waitFor();
  const pausedFrameCount = await page.evaluate(async () => {
    window.genesisRenderSamples = [];
    await new Promise((resolve) => setTimeout(resolve, 750));
    const count = window.genesisRenderSamples.length;
    delete window.genesisRenderSamples;
    return count;
  });
  assert.ok(pausedFrameCount <= 3, 'rendered ' + pausedFrameCount + ' paused frames');
  const firstCity = initial.cities.find(({owner}) => owner === initial.playerId);
  assert.equal(await ledger.getByLabel('Settlement').inputValue(), firstCity.id);
  await button('Open market').click();
  await page.getByText(/needs a Market building/).waitFor();
  assert.equal(await page.getByLabel('Trading hub').inputValue(), firstCity.id);
  assert.ok(await page.getByRole('button', {name: /^Buy 10 /}).first().isDisabled());
  assert.equal((await readWorld()).ticks, initial.ticks);
  checks.push('Treasury and market identify the correct player and city, pause time and rendering, and gate orders on a Market');
  await button('Close').click();

  await button('Locate Home').click();
  await button('Command').click();
  await page.getByRole('button', {name: /^Market\b/}).first().click();
  await page.waitForFunction(() => JSON.parse(window.render_game_to_text()).activePower === 'build_market');
  await page.waitForTimeout(1500);
  for (const [x, y] of [[683, 465], [695, 475], [660, 468], [705, 495], [730, 523], [635, 497], [683, 580], [760, 465], [605, 453], [683, 425], [705, 442]]) {
    await page.mouse.click(x, y);
    await page.waitForTimeout(120);
    if (getPlayer(await readWorld()).gold < getPlayer(initial).gold) break;
  }
  const built = await readWorld();
  assert.equal(getPlayer(initial).gold - getPlayer(built).gold, 70);
  await openLedger();
  await page.screenshot({path: output + '/treasury.png'});
  await button('Open market').click();
  await page.getByLabel('Units per trade').selectOption('5');
  const food = page.getByRole('group', {name: 'Food', exact: true});
  const buy = food.getByRole('button', {name: /^Buy 5 for \d+g$/});
  const buyQuote = Number((await buy.textContent()).match(/(\d+)g/)[1]);
  await buy.click();
  const bought = await readWorld();
  assert.equal(getPlayer(built).gold - getPlayer(bought).gold, buyQuote);
  const foodAt = (world) => world.cities.find((city) => city.id === firstCity.id).food;
  assert.equal(foodAt(bought) - foodAt(built), 5);
  const sell = food.getByRole('button', {name: /^Sell 5 for \d+g$/});
  const sellQuote = Number((await sell.textContent()).match(/(\d+)g/)[1]);
  await sell.click();
  const sold = await readWorld();
  assert.equal(getPlayer(sold).gold - getPlayer(bought).gold, sellQuote);
  assert.ok(getPlayer(sold).gold < getPlayer(built).gold);
  assert.equal(foodAt(sold), foodAt(built));
  assert.equal(getPlayer(sold).marketTrade, sellQuote - buyQuote);
  assert.equal(sold.ticks, initial.ticks);
  await page.screenshot({path: output + '/market.png'});
  checks.push('A Conquest Market costs 70 gold, food stock and treasury match each five-unit quote, and the round trip loses gold');
  await button('Close').click();

  await page.setViewportSize({width: 412, height: 820});
  await openLedger();
  const bounds = await ledger.boundingBox();
  assert.ok(bounds.width < 412 && bounds.height <= 820);
  await page.screenshot({path: output + '/treasury-mobile.png'});
  await page.keyboard.press('Escape');
  await ledger.waitFor({state: 'hidden'});
  checks.push('Treasury fits a 412px screen and Escape closes it');
  assert.deepEqual(errors, []);
  await writeFile(output + '/report.json', JSON.stringify({checks, errors}, null, 2));
} catch (error) {
  await page.screenshot({path: output + '/failure.png'}).catch(() => {});
  await writeFile(output + '/report.json', JSON.stringify({checks, errors, failure: error.message}, null, 2));
  throw error;
} finally {
  await browser.close();
}
