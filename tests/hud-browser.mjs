import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const output = process.env.GENESIS_EVIDENCE ?? 'test-results/hud';
await mkdir(output, {recursive: true});
const browser = await chromium.launch({channel: 'chrome', args: ['--enable-unsafe-swiftshader']});
try {
  const page = await browser.newPage({viewport: {width: 1366, height: 900}});
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {if (message.type() === 'error') errors.push(message.text());});
  await page.goto(process.env.GENESIS_URL ?? 'http://127.0.0.1:5181/');
  await page.getByTestId('start-button').click();
  await page.getByLabel('Manage kingdom').selectOption({index: 1});
  await page.getByRole('button', {name: 'Pause simulation'}).click();
  const menu = page.getByRole('button', {name: /^(≡ )?Menu$/});
  const treasury = page.getByRole('button', {name: 'Open treasury and supplies'});
  const more = page.getByRole('button', {name: 'More tools'});
  const atlas = page.getByRole('button', {name: 'World Atlas', exact: true});
  const fullscreen = page.getByRole('button', {name: 'Fullscreen', exact: true});
  const locateHome = page.getByRole('button', {name: 'Locate Home', exact: true});
  const measurements = [];
  for (const width of [1366, 950, 390]) {
    await page.setViewportSize({width, height: 900});
    await page.waitForFunction((target) => window.innerWidth === target, width);
    for (const control of [menu, treasury, atlas, fullscreen, page.getByLabel('Manage kingdom')]) {
      const rect = await control.boundingBox();
      assert.ok(rect && rect.x >= 0 && rect.x + rect.width <= width, 'Primary HUD controls fit inside the viewport');
    }
    assert.equal(await fullscreen.locator('kbd').isVisible(), width >= 640);
    if (width <= 1050) {
      const tools = page.getByLabel('Atlas Overlay');
      assert.equal(await tools.isVisible(), false);
      await more.click();
      assert.equal(await more.getAttribute('aria-expanded'), 'true');
      await tools.selectOption('fertility');
      await tools.selectOption('natural');
      await page.getByRole('button', {name: 'Codex', exact: true}).focus();
      await page.keyboard.press('Escape');
      assert.equal(await more.getAttribute('aria-expanded'), 'false');
      assert.ok(await more.evaluate((button) => button === document.activeElement));
    } else {
      assert.equal(await more.isVisible(), false);
    }
    if (width < 640) {
      const orders = page.getByRole('button', {name: 'Realm orders'});
      assert.equal(await locateHome.isVisible(), false);
      await orders.click();
      await locateHome.click();
      await orders.click();
      assert.equal(await locateHome.isVisible(), false);
    }
    const state = await page.evaluate(() => typeof window.render_game_to_text === 'function'
      ? JSON.parse(window.render_game_to_text()) : null);
    if (state) assert.equal(state.status, 'PLAYING');
    measurements.push({width, menu: await menu.boundingBox(), treasury: await treasury.boundingBox()});
    await page.screenshot({path: output + '/hud-' + width + '.png'});
  }
  await treasury.click();
  const ledger = page.getByRole('dialog', {name: 'Treasury & supplies'});
  await ledger.waitFor();
  const fix = await ledger.getByRole('button', {name: 'Fix shortages'}).boundingBox();
  assert.ok(fix && fix.y + fix.height < 900, 'The primary settlement relief action is above the fold on mobile');
  await page.screenshot({path: output + '/treasury-390.png'});
  await ledger.getByRole('button', {name: 'Close treasury'}).click();
  await menu.click();
  await page.getByRole('button', {name: 'Settings', exact: true}).click();
  await page.getByText(/Wide map views use a lower render scale/).waitFor();
  assert.deepEqual(errors, []);
  await writeFile(output + '/report.json', JSON.stringify({measurements, errors}, null, 2));
} finally {
  await browser.close();
}
