import assert from 'node:assert/strict';
import {mkdir, mkdtemp, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';

const url = new URL(process.env.GENESIS_URL ?? 'http://127.0.0.1:41735/');
const output = process.env.GENESIS_EVIDENCE ?? 'test-results/product-browser';
const profile = await mkdtemp(join(tmpdir(), 'genesis-release-'));
await mkdir(output, {recursive: true});
const errors = [];
const origins = new Set();

async function open() {
  const context = await chromium.launchPersistentContext(profile, {
    channel: process.env.GENESIS_BROWSER ?? 'chrome',
    headless: false,
    viewport: null,
    args: ['--enable-unsafe-swiftshader', '--window-size=1366,900'],
  });
  const page = context.pages()[0];
  page.setDefaultTimeout(45_000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('request', (request) => {
    if (request.url().startsWith('http')) origins.add(new URL(request.url()).origin);
  });
  return {context, page};
}
const button = (page, name) => page.getByRole('button', {name, exact: true});

let session = await open();
try {
  let {page} = session;
  const music = await page.request.get(new URL('/audio/genesis-ambient.wav', url).href);
  assert.equal(music.status(), 404);
  await page.goto(url.href);
  await page.bringToFront();
  await button(page, 'Fullscreen').click();
  await page.waitForFunction(() => document.fullscreenElement !== null);
  await button(page, 'Exit fullscreen').click();
  await page.waitForFunction(() => document.fullscreenElement === null);
  await button(page, 'Settings').click();
  const master = page.getByRole('slider', {name: 'Master volume', exact: true});
  const mining = page.getByRole('slider', {name: 'Mining and rock impacts', exact: true});
  const ranged = page.getByRole('slider', {name: 'Arrows and ranged fire', exact: true});
  assert.equal(await page.getByRole('slider', {name: 'Music', exact: true}).count(), 0);
  await mining.press('Home');
  assert.equal(await mining.inputValue(), '0');
  assert.equal(await ranged.inputValue(), '60');
  await page.keyboard.press('Alt+Minus');
  assert.equal(await master.inputValue(), '95');
  await page.screenshot({path: output + '/audio-settings.png'});
  await button(page, 'Close').click();
  await button(page, 'Play Story Campaign').click();
  await page.getByRole('dialog', {name: 'The River Crown'}).waitFor();
  await button(page, 'Begin Chapter 1').click();
  await button(page, 'Campaign objectives').waitFor();
  await page.getByRole('button', {name: 'Pause simulation', exact: true, pressed: true}).waitFor();
  await button(page, 'Plan supplies').click();
  await page.getByRole('dialog', {name: 'Treasury & supplies'}).waitFor();
  await button(page, 'Close treasury').click();
  await button(page, 'Resume time').click();
  await page.getByRole('button', {name: '1x', exact: true, pressed: true}).waitFor();
  await page.getByRole('button', {name: /Menu/}).click();
  await button(page, 'Main menu').click();
  await button(page, 'Return without saving').click();
  await page.getByTestId('start-button').click();
  await button(page, 'World Atlas').click();
  const atlas = page.getByRole('dialog', {name: 'World Atlas'});
  await atlas.getByRole('button', {name: /^Select .+ on map$/}).first().click();
  await atlas.getByLabel('Landmark name').fill('Release checkpoint');
  await button(page, 'Save pin').click();
  await button(page, 'Release checkpoint').waitFor();
  await page.keyboard.press('Escape');

  await page.getByRole('button', {name: /Menu/}).click();
  await button(page, 'SFX: On').click();
  await button(page, 'Main menu').click();
  let confirmation = page.getByRole('dialog', {name: 'Return to the main menu?'});
  await confirmation.waitFor();
  await page.screenshot({path: output + '/save-and-return.png'});
  await confirmation.getByRole('button', {name: 'Cancel'}).click();
  await button(page, 'Resume').waitFor();
  await button(page, 'Main menu').click();
  await confirmation.getByRole('button', {name: 'Save and return'}).click();
  await page.getByTestId('start-button').waitFor();
  await session.context.close();

  session = await open();
  page = session.page;
  await page.goto(url.href);
  await button(page, 'Settings').click();
  assert.equal(await page.getByRole('slider', {name: 'Mining and rock impacts', exact: true}).inputValue(), '0');
  assert.equal(await page.getByRole('slider', {name: 'Master volume', exact: true}).inputValue(), '95');
  await button(page, 'Close').click();
  await button(page, 'Load').click();
  await button(page, 'World Atlas').click();
  await button(page, 'Release checkpoint').waitFor();
  await page.screenshot({path: output + '/restored-world.png'});
  await page.keyboard.press('Escape');
  await page.getByRole('button', {name: /Menu/}).click();
  await button(page, 'SFX: Off').waitFor();
  await button(page, 'Restart').click();
  confirmation = page.getByRole('dialog', {name: 'Restart this world?'});
  await confirmation.getByRole('button', {name: 'Restart without saving'}).click();
  await button(page, 'World Atlas').click();
  assert.equal(await button(page, 'Release checkpoint').count(), 0);
  assert.deepEqual([...origins], [url.origin]);
  assert.deepEqual(errors, []);
  await writeFile(output + '/report.json', JSON.stringify({
    address: url.origin, errors, checks: ['Independent persistent sound effect levels and master shortcut', 'Soundtrack omitted', 'Fullscreen and window restore', 'Plan supplies before starting campaign time', 'Cancellation', 'Save and return',
      'Identical checkpoint restored after browser restart', 'Persistent audio setting', 'Restart clears the live session'],
  }, null, 2));
} catch (error) {
  await session.page.screenshot({path: output + '/failure.png'}).catch(() => {});
  throw error;
} finally {
  await session.context.close();
}
