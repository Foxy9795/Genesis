import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const out = process.env.GENESIS_EVIDENCE ?? 'test-results/atlas';
await mkdir(out, {recursive: true});
const browser = await chromium.launch({
  channel: process.env.GENESIS_BROWSER ?? 'chrome',
  args: ['--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({viewport: {width: 1366, height: 900}});
const errors = [];
const checks = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
const button = (name) => page.getByRole('button', {name, exact: true});
const state = () => page.evaluate(() => JSON.parse(window.render_game_to_text()));
const atlas = page.getByRole('dialog', {name: 'World Atlas'});

try {
  await page.goto(process.env.GENESIS_URL ?? 'http://127.0.0.1:5173/');
  await page.getByTestId('start-button').waitFor();
  await page.waitForTimeout(1200);
  await page.screenshot({path: out + '/title.png'});
  await page.evaluate(() => {
    const random = Math.random;
    try {
      Math.random = () => 0.5;
      document.querySelector('[data-testid="start-button"]').click();
    } finally {
      Math.random = random;
    }
  });
  await button('World Atlas').click();
  await atlas.waitFor();
  const paused = await state();
  await atlas.getByRole('button', {name: /^Select .+ on map$/}).first().click();
  await atlas.getByText(/Brigard ·/).waitFor();
  await button('Supplies').click();
  await atlas.getByText(/Food [0-9]+ · Water [0-9]+/).waitFor();
  await button('Territory').click();
  assert.equal(await button('Territory').getAttribute('aria-pressed'), 'true');
  await button('Minerals').click();
  const surface = button('Select map position');
  await surface.focus();
  await surface.press('ArrowRight');
  await surface.press('ArrowDown');
  await atlas.getByText(/Ore [0-9]+%/).waitFor();
  await atlas.getByLabel('Landmark name').fill('East ridge');
  await button('Save pin').click();
  assert.equal((await state()).landmarks[0].name, 'East ridge');
  assert.equal((await state()).ticks, paused.ticks);
  await page.screenshot({path: out + '/world-atlas.png'});
  checks.push('Keyboard selection, map layers, pause and pin creation');
  await button('Forecast here').click();
  const location = page.locator('select').filter({has: page.locator('option[value="cursor"]')});
  assert.equal(await location.inputValue(), 'cursor');
  await location.locator('option:checked').filter({hasText: /Atlas point/}).waitFor({state: 'attached'});
  await button('Close').click();
  await button('World Atlas').click();
  await button('East ridge').click();
  await button('Fly to').click();
  await atlas.waitFor({state: 'hidden'});
  await page.waitForTimeout(1200);
  await page.screenshot({path: out + '/landmark-camera.png'});
  checks.push('Atlas coordinates preselect the forecast target and fly-to closes the atlas');

  await page.getByRole('button', {name: /Menu/}).click();
  await button('Quick Save').click();
  await page.getByText(/Saved ".+Durable IDB|Saved ".+\[Local\]/).first().waitFor();
  await button('Saves').click();
  await button('Load').first().click();
  await button('World Atlas').click();
  await button('East ridge').waitFor();
  assert.equal((await state()).landmarks.length, 1);
  await button('Remove East ridge').click();
  assert.deepEqual((await state()).landmarks, []);
  await page.keyboard.press('Escape');
  await atlas.waitFor({state: 'hidden'});
  checks.push('Saved pin survives checkpoint reload and can be removed');

  const graphics = await page.evaluate(async () => {
    const gl = document.querySelector('canvas').getContext('webgl2');
    const extension = gl.getExtension('WEBGL_debug_renderer_info');
    window.genesisRenderSamples = [];
    await new Promise((resolve) => setTimeout(resolve, 3500));
    const frames = window.genesisRenderSamples.sort((a, b) => a - b);
    delete window.genesisRenderSamples;
    return {
      renderer: extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : null,
      frames: frames.length,
      meanFps: frames.length * 1000 / frames.reduce((sum, frame) => sum + frame, 0),
      p95Ms: frames[Math.ceil(frames.length * 0.95) - 1],
    };
  });
  assert.deepEqual(errors, []);
  await writeFile(out + '/report.json', JSON.stringify({checks, graphics, errors}, null, 2));
} catch (error) {
  await page.screenshot({path: out + '/failure.png'}).catch(() => {});
  await writeFile(out + '/report.json', JSON.stringify({checks, errors, failure: error.message}, null, 2));
  throw error;
} finally {
  await browser.close();
}
