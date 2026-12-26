import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const output = process.env.GENESIS_EVIDENCE ?? 'test-results/second-act';
await mkdir(output, {recursive: true});
const browser = await chromium.launch({channel: 'chrome', args: ['--enable-unsafe-swiftshader']});
const page = await browser.newPage({viewport: {width: 1366, height: 900}});
page.setDefaultTimeout(65_000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => {if (message.type() === 'error') errors.push(message.text());});
const button = (name) => page.getByRole('button', {name, exact: true});
const read = () => page.evaluate(() => JSON.parse(window.render_game_to_text()));
const brief = page.getByRole('dialog', {name: 'The River Crown'});
const proof = [];
const next = async (name) => {
  await button('Next chapter').click();
  await brief.getByRole('heading', {name, exact: true}).waitFor();
};
const completed = async (chapter, heading = 'Chapter complete') => {
  await page.getByRole('heading', {name: heading, exact: true}).waitFor();
  const state = await read();
  assert.equal(state.campaign.chapter, chapter);
  assert.equal(state.outcome, 'victory');
  proof.push(chapter);
  await page.screenshot({path: `${output}/${chapter}.png`});
  return state;
};
try {
  await page.goto(process.env.GENESIS_URL ?? 'http://127.0.0.1:5181/');
  await page.evaluate(async () => {
    const {createCampaignWorld} = await import('/sim/storyCampaign.ts');
    const {saveWorldBoxSnapshotAsync} = await import('/sim/storage.ts');
    const victory = createCampaignWorld('river-breaks', ['engineering', 'engineering', 'engineering', 'engineering']);
    victory.matchOutcome = 'victory';
    const result = await saveWorldBoxSnapshotAsync(victory, 'The River Breaks', true);
    if (!result.ok) throw new Error(result.message);
  });
  await page.reload();
  await button('Play Story Campaign').click();
  await button('Continue campaign').click();
  await next('Chapter 6 · The Salt Crossing');
  await button('Launch expedition · 68 gold').click();
  await page.getByRole('region', {name: 'Campaign progress'}).getByText('At sea', {exact: true}).waitFor();
  await button('8x').click();
  assert.equal((await completed('salt-crossing')).campaign.expeditionLanded, true);

  await next('Chapter 7 · The Winter Academy');
  await button('Open Tech Tree').click();
  await page.getByRole('button', {name: /^Irrigation & Levees/}).click();
  await page.getByRole('button', {name: /^Medical Sanitation/}).click();
  await button('8x').click();
  await completed('winter-academy');

  await next('Chapter 8 · The Guild Charter');
  await button('Build Ironmarket exchange · 70 gold').click();
  await page.getByLabel('Trading hub').selectOption({label: 'Ironmarket'});
  const ore = page.getByRole('group', {name: 'Ore', exact: true});
  await page.getByLabel('Units per trade').selectOption('50');
  await ore.getByRole('button', {name: /^Sell 50/}).click();
  if ((await read()).outcome === 'ongoing') {
    await page.getByLabel('Units per trade').selectOption('10');
    await ore.getByRole('button', {name: /^Sell 10/}).click();
  }
  assert.ok((await completed('guild-charter')).campaign.exportGold >= 95);

  await next('Chapter 9 · The Three Banners');
  await button('Open diplomacy').click();
  assert.equal(await button('Ally').count(), 2);
  await button('Ally').nth(0).click();
  await button('Ally').nth(1).click();
  await button('Close').click();
  await button('Campaign objectives').click();
  await button('Sign relief accord').click();
  await completed('three-banners');

  await next('Chapter 10 · The Siege of Two Gates');
  await brief.getByRole('button', {name: 'Treasury & supplies', exact: true}).click();
  const treasury = page.getByRole('dialog', {name: 'Treasury & supplies'});
  await treasury.getByLabel('Send from').selectOption({label: 'Southgate'});
  await treasury.getByLabel('Deliver to').selectOption({label: 'Northgate'});
  await treasury.getByRole('button', {name: 'Open road', exact: true}).click();
  for (const city of ['Southgate', 'Northgate']) {
    await treasury.getByLabel('Settlement', {exact: true}).selectOption({label: city});
    await treasury.getByRole('button', {name: 'Build farm', exact: true}).click();
    await treasury.getByRole('status').filter({hasText: /Built Granary Farm/}).waitFor();
    await treasury.getByRole('button', {name: 'Assign farmers', exact: true}).click();
  }
  await button('Close treasury').click();
  await button('Campaign objectives').click();
  await button('Hold Northgate').click();
  await button('8x').click();
  const final = await completed('two-gates', 'Campaign complete');
  assert.equal(final.campaign.rewards.length, 9);
  assert.deepEqual(errors, []);
  await writeFile(`${output}/report.json`, JSON.stringify({chapters: proof, final: final.campaign.chapter, errors}, null, 2));
} catch (error) {
  await page.screenshot({path: `${output}/failure.png`, timeout: 5_000}).catch(() => {});
  const state = await read().catch(() => null);
  await writeFile(`${output}/failure.json`, JSON.stringify({error: error.message, chapters: proof, state, errors}, null, 2));
  throw error;
} finally {
  await browser.close();
}
