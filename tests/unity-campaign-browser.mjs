import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const output = process.env.GENESIS_EVIDENCE ?? 'test-results/unity-campaign';
const endpoint = process.env.GENESIS_WEBVIEW_CDP ?? 'http://127.0.0.1:9224';
const origin = 'https://campaign.genesis.local';
const playerPid = process.env.GENESIS_WINDOW_PID;
const probeFile = process.env.GENESIS_WINDOW_PROBE;
const legacyStoryFixture = process.env.GENESIS_LEGACY_STORY_FIXTURE;
const reedwatchFixture = process.env.GENESIS_REEDWATCH_FIXTURE;
const windowProof = {};
const exec = promisify(execFile);

async function checkWindow(name, mode) {
  if (!playerPid || !probeFile) return;
  const args = [probeFile, playerPid, mode];
  const {stdout} = await exec('python', args);
  windowProof[name] = JSON.parse(stdout);
}

await mkdir(output, {recursive: true});
await expectCampaign();

async function expectCampaign() {
  const browser = await chromium.connectOverCDP(endpoint);
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? await context.waitForEvent('page');
  page.setDefaultTimeout(45_000);
  const errors = [];
  const assetOrigins = new Set();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (request.url().startsWith('http')) assetOrigins.add(new URL(request.url()).origin);
  });
  const button = (name) => page.getByRole('button', {name, exact: true});
  try {
    await page.waitForURL(origin + '/index.html?campaign=1');
    await page.getByRole('dialog', {name: 'The River Crown'}).waitFor();
    if (legacyStoryFixture) {
      const checkpoint = JSON.parse(await readFile(legacyStoryFixture, 'utf8'));
      await page.evaluate((slot) => localStorage.setItem('genesis_river_crown_checkpoint', JSON.stringify(slot)), checkpoint);
      await page.reload();
      await button('Continue campaign').click();
      await page.getByRole('heading', {name: 'Chapter complete', exact: true}).waitFor();
      await button('Next chapter').click();
      if (checkpoint.data.campaign.chapter === 'river-breaks') {
        await page.getByRole('heading', {name: 'Chapter 6 · The Salt Crossing', exact: true}).waitFor();
        await button('Launch expedition · 68 gold').click();
        await page.getByRole('region', {name: 'Campaign progress'}).getByText('At sea', {exact: true}).waitFor();
      } else {
        await page.getByRole('heading', {name: 'Chapter 5 · The River Breaks', exact: true}).waitFor();
        await button('Rebuild causeway · 45 gold').click();
        await page.getByRole('region', {name: 'Campaign progress'}).getByText('Flooded', {exact: true}).waitFor();
      }
    } else {
      await button('Begin Chapter 1').click();
    }
    await button('Campaign objectives').waitFor();
    await page.getByRole('button', {name: /Menu/}).click();
    await button('Main menu').click();
    await button('Return without saving').click();
    await page.getByTestId('start-button').waitFor();
    const fullscreen = button('Fullscreen');
    await fullscreen.waitFor();
    const originalWidth = await page.evaluate(() => window.innerWidth);
    const location = await fullscreen.boundingBox();
    assert.ok(location.x >= originalWidth / 2 && location.y < 32, 'Fullscreen is at the top right');
    assert.match(await fullscreen.innerText(), /Alt \+ Enter/);
    await checkWindow('windowed', 'embedded');
    await fullscreen.click();
    await button('Exit fullscreen').waitFor();
    await page.waitForFunction((width) => window.innerWidth > width, originalWidth);
    await checkWindow('fullscreen', 'embedded');
    await page.screenshot({path: output + '/complete-fullscreen.png'});
    await page.keyboard.press('Alt+Enter');
    await fullscreen.waitFor();
    await page.waitForFunction((width) => window.innerWidth === width, originalWidth);
    await checkWindow('restored', 'embedded');
    if (playerPid && probeFile) {
      await checkWindow('nativeMaximize', 'maximize');
      await page.waitForFunction((width) => window.innerWidth > width, originalWidth);
      await checkWindow('maximized', 'embedded');
      await checkWindow('nativeRestore', 'restore');
      await page.waitForFunction((width) => window.innerWidth === width, originalWidth);
    }
    await page.getByTestId('start-button').click();
    await button('World Atlas').click();
    const atlas = page.getByRole('dialog', {name: 'World Atlas'});
    await atlas.waitFor();
    await button('Supplies').click();
    await atlas.getByRole('button', {name: /^Select .+ on map$/}).first().click();
    assert.ok(await atlas.locator('canvas').count());
    await atlas.getByLabel('Landmark name').fill('Unity field camp');
    await button('Save pin').click();
    await button('Unity field camp').waitFor();
    await page.screenshot({path: output + '/complete-atlas.png'});
    await button('Forecast here').click();
    await page.getByText('WHAT IF? PREDICTIVE EXPERIMENT LAB', {exact: true}).waitFor();
    const timing = page.locator('select').filter({has: page.locator('option[value="approximate"]')});
    await timing.selectOption('approximate');
    await button('Run Cloned Simulation').click();
    await page.getByText(/Intervention Status:/).waitFor();
    await page.screenshot({path: output + '/complete-what-if.png'});
    await button('Close').click();
    await page.getByRole('button', {name: /Menu/}).click();
    await button('Quick Save').click();
    await page.getByText(/Saved ".+Durable IDB/).first().waitFor();
    if (!await button('Saves').isVisible()) await button('More tools').click();
    await button('Saves').click();
    await button('Load').first().click();
    await button('World Atlas').click();
    await button('Unity field camp').waitFor();
    await page.keyboard.press('Escape');
    await atlas.waitFor({state: 'hidden'});
    await button('Return to Unity').click();
    const leave = page.getByRole('dialog', {name: 'Return to Unity?'});
    await leave.waitFor();
    await button('Cancel').click();
    await leave.waitFor({state: 'hidden'});
    if (reedwatchFixture) {
      const checkpoint = JSON.parse(await readFile(reedwatchFixture, 'utf8'));
      await page.evaluate((slot) => localStorage.setItem('genesis_river_crown_checkpoint', JSON.stringify({...slot, savedAtMs: Date.now() + 1000})), checkpoint);
      await page.reload();
      await button('Continue campaign').click();
      const closeBriefing = button('Close campaign briefing');
      if (await closeBriefing.isVisible()) await closeBriefing.click();
      const progress = page.getByRole('region', {name: 'Campaign progress'});
      await progress.getByRole('button', {name: 'Open Reedwatch food road', exact: true}).click();
      await progress.getByText('At peace with the Crown', {exact: true}).waitFor();
      await progress.getByRole('button', {name: 'Locate objective', exact: true}).click();
      await page.waitForTimeout(1000);
      assert.equal(await page.locator('.canvas-wrapper canvas').evaluate((canvas) => canvas.getContext('webgl2').getContextAttributes().alpha), false);
      await page.screenshot({path: output + '/complete-reedwatch.png'});
    }
    assert.deepEqual([...assetOrigins].filter((value) => value !== origin), []);
    assert.deepEqual(errors, []);
    await writeFile(output + '/complete-campaign.json', JSON.stringify({
      origin, assetOrigins: [...assetOrigins], errors, windowProof,
      checks: [legacyStoryFixture ? 'Windows continues an older completed campaign checkpoint and uses the next chapter’s action' :
        'Windows campaign entry opens The River Crown and begins a mission', 'Top-right fullscreen control and Alt + Enter restore', 'Win32 client coverage and maximize when the probe is enabled', 'Return to Unity preserves the running session on cancel', 'Enter simulation', 'Atlas supplies and pin', 'Cloned forecast',
        'IndexedDB save and reload restores landmark', ...(reedwatchFixture ? ['Reedwatch opens its food road and renders with an opaque canvas'] : [])],
    }, null, 2));
  } catch (error) {
    await page.screenshot({path: output + '/complete-failure.png'}).catch(() => {});
    await writeFile(output + '/complete-campaign.json', JSON.stringify({errors, failure: error.message}, null, 2));
    throw error;
  } finally {
    await browser.close().catch(() => {});
  }
}
