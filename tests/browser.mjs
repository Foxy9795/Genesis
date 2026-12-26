import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const url = process.env.GENESIS_URL ?? 'http://127.0.0.1:5173/';
const output = process.env.GENESIS_EVIDENCE ?? 'test-results/browser';
await mkdir(output, {recursive: true});
const browser = await chromium.launch({
  channel: process.env.GENESIS_BROWSER || undefined,
  args: process.env.GENESIS_BROWSER
    ? ['--enable-unsafe-swiftshader']
    : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({viewport: {width: 1366, height: 900}});
page.setDefaultTimeout(30000);
const errors = [];
const observations = [];
let rendering;
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text());
});
const readWorld = () => page.evaluate(() => JSON.parse(window.render_game_to_text()));
const button = (name) => page.getByRole('button', {name, exact: true});
try {
  await page.goto(url, {waitUntil: 'domcontentloaded', timeout: 60000});
  await button('ENTER SIMULATION').waitFor();
  await page.waitForFunction(() => typeof window.render_game_to_text === 'function');
  await page.locator('canvas').waitFor();
  await page.waitForTimeout(600);
  await page.screenshot({path: output + '/menu.png', timeout: 60000});
  await button('Settings').click();
  await button('Performance').click();
  await button('120').click();
  await page.getByText(/Active: 128×128 Terrain/).waitFor();
  await button('Close').click();
  observations.push('Performance graphics preset and 120 FPS target are selectable');
  await button('Conquest vs Rival God').click();
  await button('Manual capital placement').click();
  await button('Auto-Place Capital').click();
  await page.waitForFunction(() => Boolean(JSON.parse(window.render_game_to_text()).playerId));
  const founded = await readWorld();
  assert.equal(founded.mode, 'versus_bot');
  assert.equal(founded.phase, 'setup');
  assert.equal(founded.civilizations.length, 2);
  await page.getByRole('button', {name: 'START BATTLE'}).click();
  await page.getByText(/Both sides need four months/, {exact: false}).waitFor();
  assert.equal((await readWorld()).phase, 'setup');
  observations.push('Competitive capital auto-placement and immediate battle rejection');

  await button('Locate Home').click();
  await page.locator('select').filter({has: page.locator('option[value="recover"]')}).selectOption('recover');
  assert.equal((await readWorld()).civilizations.find((city) => city.id === founded.playerId).order, 'retreat');
  await page.locator('select').filter({has: page.locator('option[value="recover"]')}).selectOption('attack');
  assert.equal((await readWorld()).civilizations.find((city) => city.id === founded.playerId).order, 'none');
  await button('Command').click();
  await page.waitForTimeout(1200);
  const playerOrder = async () => (await readWorld()).civilizations.find((city) => city.id === founded.playerId).order;
  const placeFlag = async (name, order) => {
    await page.getByRole('button', {name}).first().click();
    await page.waitForFunction((tool) => JSON.parse(window.render_game_to_text()).activePower === tool, order + '_flag');
    await page.waitForTimeout(1500);
    for (const [x, y] of [[683, 465], [695, 475], [660, 468], [705, 495], [730, 523], [635, 497], [683, 580]]) {
      await page.mouse.click(x, y);
      if (await playerOrder() === order) return;
    }
    assert.fail('Could not click a valid ' + order + ' target near the capital');
  };
  await placeFlag(/^Rally Flag/, 'rally');
  await button('Locate Flag').click();
  await page.getByRole('button', {name: 'Remove Rally'}).click();
  assert.equal(await playerOrder(), 'none');
  await button('Locate Home').click();
  await page.waitForTimeout(1200);
  await placeFlag(/^Hold Point/, 'hold');
  await page.screenshot({path: output + '/hold-point.png', timeout: 60000});
  await button('Clear Orders').click();
  assert.equal(await playerOrder(), 'none');
  observations.push('Recover to Aggressive, Rally placement and removal, Hold placement and cancellation');

  const canvas = page.locator('canvas');
  const canvasBounds = await canvas.boundingBox();
  assert.deepEqual(canvasBounds, {x: 0, y: 0, width: 1366, height: 900});
  await button('Codex').click();
  await page.getByText('GENESIS CODEX', {exact: false}).first().waitFor();
  assert.deepEqual(await canvas.boundingBox(), canvasBounds);
  const paused = await readWorld();
  await page.waitForTimeout(250);
  assert.equal((await readWorld()).ticks, paused.ticks);
  await button('Close').click();
  observations.push('Codex pauses simulation and preserves full canvas');

  await page.getByRole('button', {name: 'Menu'}).click();
  await button('Quick Save').click();
  await page.getByText(/saved|checkpoint/i).filter({visible: true}).first().waitFor();
  await button('Saves').click();
  await button('Save Checkpoint').click();
  await page.getByText(/Saved.*Checkpoint 1/).first().waitFor();
  await page.screenshot({path: output + '/checkpoints.png', timeout: 60000});
  await button('Load').first().click();
  await page.getByText(/Loaded/).first().waitFor();
  await page.waitForTimeout(3000);
  await page.screenshot({path: output + '/conquest.png', timeout: 60000});
  observations.push('Quick Save and checkpoint panel');
  await button('What If?').click();
  await page.getByText(/What.If/i).last().waitFor();
  await page.locator('select').filter({has: page.locator('option[value="do_nothing"]')}).selectOption('do_nothing');
  await page.locator('select').filter({has: page.locator('option[value="3"]')}).selectOption('3');
  const precedingForecast = await readWorld();
  await button('Run Cloned Simulation').click();
  await page.getByText(/Intervention Status/).waitFor();
  assert.deepEqual(await readWorld(), precedingForecast);
  await page.screenshot({path: output + '/what-if.png', timeout: 60000});
  observations.push('Accurate three-month What If forecast preserves the live state');
  await button('Close').click();
  rendering = await page.evaluate(async () => {
    const gl = document.querySelector('canvas').getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    window.genesisRenderSamples = [];
    await new Promise((resolve) => setTimeout(resolve, 8000));
    const samples = window.genesisRenderSamples.sort((a, b) => a - b);
    delete window.genesisRenderSamples;
    if (samples.length < 4) throw new Error('Insufficient rendered frames to summarize');
    const average = samples.reduce((sum, ms) => sum + ms, 0) / samples.length;
    const quantile = (p) => samples[Math.ceil(samples.length * p) - 1];
    return {
      renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'Unavailable',
      viewport: [innerWidth, innerHeight],
      preset: 'Performance',
      samples: samples.length,
      meanFps: 1000 / average, meanMs: average, medianMs: quantile(.5),
      p95Ms: quantile(.95), p99Ms: quantile(.99), maxMs: quantile(1),
      jsHeapBytes: performance.memory?.usedJSHeapSize,
    };
  });
  assert.deepEqual(errors, []);
} catch (error) {
  await page.screenshot({path: output + '/failure.png', timeout: 15000}).catch(() => {});
  throw error;
} finally {
  await writeFile(output + '/observations.json', JSON.stringify({observations, errors, rendering}, null, 2));
  await browser.close();
}
console.log(observations.join('\n'));
