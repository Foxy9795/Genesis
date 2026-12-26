import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const output = process.env.GENESIS_EVIDENCE ?? 'test-results/world-feel';
await mkdir(output, {recursive: true});
const browser = await chromium.launch({channel: process.env.GENESIS_BROWSER ?? 'chrome', args: ['--enable-unsafe-swiftshader']});
const errors = [];
const url = process.env.GENESIS_URL ?? 'http://127.0.0.1:5173/';
function monitor(page) {
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
}
try {
  const lobbyPage = await browser.newPage({viewport: {width: 1366, height: 900}});
  monitor(lobbyPage);
  await lobbyPage.clock.install();
  const button = (name) => lobbyPage.getByRole('button', {name, exact: true});
  const state = () => lobbyPage.evaluate(() => JSON.parse(window.render_game_to_text()));
  await lobbyPage.goto(url);
  await button('Conquest vs Rival God').click();
  const lobby = lobbyPage.getByRole('dialog', {name: 'Prepare for Conquest'});
  assert.match(await lobby.getByRole('timer').innerText(), /4[345] seconds/);
  await lobby.getByLabel('Land type').selectOption('Pangaea');
  await lobby.getByLabel('People').selectOption('elf');
  await lobby.getByLabel('Starting economy').selectOption('agrarian');
  await lobby.getByLabel('Army equipment').selectOption('weapons');
  await lobby.getByLabel('Rival difficulty').selectOption('Hard');
  await lobby.getByLabel('Victory condition').selectOption('economic');
  await lobbyPage.screenshot({path: output + '/conquest-setup.png'});
  await button('Ready').click();
  assert.match(await button('Waiting for the rival').innerText(), /Waiting/);
  assert.equal((await state()).status, 'START');
  await lobbyPage.clock.fastForward(10_000);
  await lobbyPage.waitForFunction(() => JSON.parse(window.render_game_to_text()).status === 'PLAYING');
  const drafted = await state();
  assert.equal(drafted.terrain, 'Pangaea');
  assert.equal(drafted.phase, 'active');
  assert.equal(drafted.difficulty, 'Hard');
  assert.equal(drafted.victoryCondition, 'economic');
  assert.equal(drafted.civilizations.find((item) => item.id === drafted.playerId).race, 'elf');

  await lobbyPage.reload();
  await button('Conquest vs Rival God').click();
  await lobbyPage.clock.fastForward(46_000);
  await lobbyPage.waitForFunction(() => JSON.parse(window.render_game_to_text()).status === 'PLAYING');
  const automatic = await state();
  assert.equal(automatic.terrain, 'Continents');
  assert.equal(automatic.phase, 'active');
  await lobbyPage.close();

  const page = await browser.newPage({viewport: {width: 1366, height: 900}});
  monitor(page);
  const controls = (name) => page.getByRole('button', {name, exact: true});
  const read = () => page.evaluate(() => JSON.parse(window.render_game_to_text()));
  await page.goto(url);
  await page.getByTestId('start-button').click();
  const owner = page.getByLabel('Manage kingdom');
  assert.equal(await owner.inputValue(), '');
  assert.equal((await read()).playerId, null);
  await owner.selectOption({index: 1});
  assert.ok((await read()).playerId);
  await owner.selectOption('');
  await owner.blur();
  await page.waitForFunction(() => window.genesisCamera?.[2] > 100 && window.genesisCamera?.[3] === 0);
  const before = await page.evaluate(() => window.genesisCamera);
  await page.keyboard.down('d');
  await page.waitForFunction(([x, z]) => Math.hypot(window.genesisCamera[0] - x, window.genesisCamera[1] - z) > 28, before);
  await page.keyboard.up('d');
  const after = await page.evaluate(() => window.genesisCamera);
  assert.ok(Math.hypot(after[0] - before[0], after[1] - before[1]) > 25);
  assert.ok(Math.abs(after[2] - before[2]) < 0.1);
  assert.equal(after[3], before[3]);
  assert.equal(after[4], before[4]);
  await page.screenshot({path: output + '/overview.png'});

  await owner.selectOption({index: 1});
  await controls('Locate Home').click();
  await controls('Nature').click();
  await controls('Tornado').click();
  await page.waitForTimeout(1600);
  await page.mouse.click(770, 521);
  await page.waitForFunction(() => JSON.parse(window.render_game_to_text()).tornadoes.length > 0);
  await page.waitForTimeout(500);
  await page.screenshot({path: output + '/tornado.png'});
  await controls('Fire').click();
  await page.mouse.click(604, 554);
  await page.waitForTimeout(620);
  await page.screenshot({path: output + '/fire.png'});
  assert.deepEqual(errors, []);
  await writeFile(output + '/report.json', JSON.stringify({
    earlyStart: {terrain: drafted.terrain, phase: drafted.phase, race: 'elf'},
    timeout: {terrain: automatic.terrain, phase: automatic.phase},
    camera: {before, after}, errors,
  }, null, 2));
} catch (error) {
  if (errors.length) console.error(errors);
  throw error;
} finally {
  await browser.close();
}
