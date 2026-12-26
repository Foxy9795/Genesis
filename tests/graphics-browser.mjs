import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const output = process.env.GENESIS_EVIDENCE ?? 'test-results/graphics';
const preset = process.env.GENESIS_PRESET ?? 'High';
await mkdir(output, {recursive: true});
const browser = await chromium.launch({
  channel: process.env.GENESIS_BROWSER ?? 'chrome',
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({viewport: {width: 1366, height: 900}, deviceScaleFactor: 1.5});
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  const button = (name) => page.getByRole('button', {name, exact: true});
  await page.goto(process.env.GENESIS_URL ?? 'http://127.0.0.1:4173/');
  await button('Settings').click();
  await button(preset).click();
  await button('Close').click();
  await page.waitForTimeout(5200);
  assert.deepEqual(errors, []);
  await page.screenshot({path: output + '/title-battle.png'});
  await page.evaluate(() => {
    const random = Math.random;
    try {
      Math.random = () => 0.4719;
      document.querySelector('[data-testid="start-button"]').click();
    } finally {
      Math.random = random;
    }
  });
  await page.getByLabel('Manage kingdom').selectOption({index: 1});
  await button('Locate Home').click();
  const pause = button('Pause simulation');
  await pause.click();
  await page.getByRole('button', {name: 'Pause simulation', exact: true, pressed: true}).waitFor();
  const renderer = await page.locator('canvas').evaluate((canvas) => {
    const gl = canvas.getContext('webgl2');
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return {gpu: info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL), buffer: [canvas.width, canvas.height]};
  });
  const results = {};
  const capture = async (name) => {
    await page.waitForTimeout(1800);
    if (await pause.getAttribute('aria-pressed') !== 'true') await pause.click();
    assert.equal(await pause.getAttribute('aria-pressed'), 'true');
    results[name] = await page.evaluate(async () => {
      window.genesisRenderSamples = [];
      const start = performance.now();
      await new Promise((resolve) => setTimeout(resolve, 5000));
      const elapsed = performance.now() - start;
      const samples = window.genesisRenderSamples.sort((a, b) => a - b);
      delete window.genesisRenderSamples;
      if (samples.length === 0) throw new Error('No frames captured');
      const p95Ms = samples[Math.ceil(samples.length * 0.95) - 1];
      const canvas = document.querySelector('canvas');
      return {samples: samples.length, captureMs: elapsed, meanFps: 1000 * samples.length / samples.reduce((a, b) => a + b, 0),
        p95Ms, renderBuffer: [canvas.width, canvas.height]};
    });
    assert.equal(await pause.getAttribute('aria-pressed'), 'true');
    await page.screenshot({path: output + '/' + name + '.png'});
  };
  await capture('settlement');
  await page.mouse.move(700, 490);
  await page.mouse.wheel(0, 1600);
  await capture('landscape');
  await page.mouse.wheel(0, 5200);
  await capture('coastline');
  await button('Locate Home').click();
  await page.waitForTimeout(1300);
  await page.mouse.move(730, 510);
  await page.mouse.wheel(0, -575);
  await page.waitForTimeout(1200);
  await page.screenshot({path: output + '/detail.png'});
  await page.mouse.wheel(0, -1350);
  await page.waitForTimeout(1200);
  await page.screenshot({path: output + '/ground.png'});
  if (preset === 'High' && process.env.GENESIS_CHECK_ZOOM_DETAIL === '1') {
    const width = await page.locator('canvas').evaluate((canvas) => canvas.width);
    assert.ok(results.settlement.renderBuffer[0] > results.landscape.renderBuffer[0]);
    assert.ok(results.landscape.renderBuffer[0] > results.coastline.renderBuffer[0]);
    assert.equal(width, results.settlement.renderBuffer[0], 'Close zoom restores the full render resolution');
  }

  if (process.env.GENESIS_CHECK_DEPLOYMENT === '1') {
    await page.reload();
    await button('Conquest vs Rival God').click();
    await button('Manual capital placement').click();
    const zones = button('Deployment zones');
    const atlas = page.locator('select').filter({has: page.locator('option[value="territory"]')});
    assert.equal(await atlas.inputValue(), 'natural');
    await zones.click();
    assert.equal(await atlas.inputValue(), 'territory');
    assert.equal(await zones.getAttribute('aria-pressed'), 'true');
    await zones.click();
    assert.equal(await atlas.inputValue(), 'natural');
    await button('Auto-Place Capital').click();
    await button('Locate Home').click();
    await page.waitForTimeout(1200);
    await page.screenshot({path: output + '/conquest-natural.png'});
  }
  assert.deepEqual(errors, []);
  await writeFile(output + '/report.json', JSON.stringify({preset, renderer, results, errors}, null, 2));
} finally {
  await browser.close();
}
