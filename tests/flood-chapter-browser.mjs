import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const output = process.env.GENESIS_EVIDENCE ?? 'test-results/flood-chapter';
await mkdir(output, {recursive: true});
const browser = await chromium.launch({channel: 'chrome', args: ['--enable-unsafe-swiftshader']});
const page = await browser.newPage({viewport: {width: 1366, height: 900}});
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => {if (message.type() === 'error') errors.push(message.text());});
const button = (name) => page.getByRole('button', {name, exact: true});
const read = () => page.evaluate(() => JSON.parse(window.render_game_to_text()));
try {
  await page.goto(process.env.GENESIS_URL ?? 'http://127.0.0.1:5181/');
  await page.evaluate(async () => {
    const {createCampaignWorld, getCampaignChapter} = await import('/sim/storyCampaign.ts');
    const {saveWorldBoxSnapshotAsync} = await import('/sim/storage.ts');
    const old = createCampaignWorld('citadel', ['supplies', 'supplies', 'engineering']);
    old.matchOutcome = 'victory';
    old.outcomeReason = getCampaignChapter('citadel').epilogue;
    const saved = await saveWorldBoxSnapshotAsync(old, 'The Crown at Gildenfast', true);
    if (!saved.ok) throw new Error(saved.message);
  });
  await page.reload();
  await button('Play Story Campaign').click();
  await button('Continue campaign').click();
  await page.getByRole('heading', {name: 'Chapter complete', exact: true}).waitFor();
  await page.getByRole('radio', {name: /Engineers/}).check();
  await button('Next chapter').click();
  await page.getByRole('heading', {name: 'Chapter 5 · The River Breaks', exact: true}).waitFor();
  await page.getByRole('list', {name: 'Mission objectives'}).getByText('Washed out', {exact: true}).waitFor();
  await page.screenshot({path: `${output}/briefing.png`});
  const before = await read();
  assert.equal(before.supplyRoutes[0].status, 'blocked');
  assert.ok(before.floods.length);
  await button('Rebuild causeway · 45 gold').click();
  const rebuilt = await read();
  const gold = (state) => state.civilizations.find((civ) => civ.id === state.playerId).gold;
  assert.equal(gold(before) - gold(rebuilt), 45);
  assert.equal(rebuilt.campaign.objectives[0].value, 'Flooded');
  await page.screenshot({path: `${output}/crossing-rebuilt.png`});
  await button('Campaign objectives').click();
  assert.equal(await button('Rebuild causeway · 45 gold').count(), 0);
  await button('Treasury & supplies').click();
  const ledger = page.getByRole('dialog', {name: 'Treasury & supplies'});
  const recipient = rebuilt.cities.find((city) => city.name === 'Gildenfast');
  assert.equal(await ledger.getByLabel('Settlement', {exact: true}).inputValue(), recipient.id);
  await ledger.getByRole('button', {name: 'Build farm', exact: true}).click();
  await ledger.getByRole('status').filter({hasText: /Built Granary Farm/}).waitFor();
  for (let i = 0; i < 4; i++) await ledger.getByRole('button', {name: 'Buy 10 food', exact: true}).click();
  await button('Close treasury').click();
  await button('8x').click();
  await page.getByRole('heading', {name: 'Chapter complete', exact: true}).waitFor({timeout: 60_000});
  const final = await read();
  assert.deepEqual(final.campaign.rewards, ['supplies', 'supplies', 'engineering', 'engineering']);
  assert.ok(final.campaign.deliveredWater >= 16);
  assert.equal(final.campaign.stableMonths, 2);
  assert.deepEqual(errors, []);
  await page.screenshot({path: `${output}/victory.png`});
  await button('Next chapter').click();
  await page.getByRole('heading', {name: 'Chapter 6 · The Salt Crossing', exact: true}).waitFor();
  await writeFile(`${output}/report.json`, JSON.stringify({chapter: final.campaign.chapter, repairedFor: gold(before) - gold(rebuilt),
    waterDelivered: final.campaign.deliveredWater, stableMonths: final.campaign.stableMonths, errors}, null, 2));
} catch (error) {
  await page.screenshot({path: `${output}/failure.png`, timeout: 5_000}).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
