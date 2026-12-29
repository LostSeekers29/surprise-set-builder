// Use a fresh browser context with synthetic data, independent of spot rates.
const { chromium } = require('playwright-core');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');

async function check() {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 950 }, reducedMotion: 'reduce'
    });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
    await page.route(/^https?:/, route => route.abort());
    await page.goto(pathToFileURL(resolve('index.html')).href);
    // Wait for IndexedDB to finish before checking the initial render.
    await page.locator("#kSpots").filter({ hasText: /^75$/ }).waitFor();
    assert.equal(await page.inputValue('#gName'), '75-Spot Silver Stack');
    await page.screenshot({ path: resolve(process.env.RUNNER_TEMP || tmpdir(), 'builder.png') });
    await page.click('#btnListing');
    assert.match(await page.locator('dialog textarea').nth(1).inputValue(), /75 spots/);
    await page.getByRole('button', {name: 'Close', exact: true}).click();
    await page.click('#btnDup');
    await page.fill('#gName', 'Regression example');
    await page.click('#pPlus');
    const price = await page.inputValue('#gPrice');
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => localStorage.getItem('bbb.state.mirror')?.includes('Regression example'));
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#gName').value === 'Regression example');
    assert.equal(await page.inputValue('#gPrice'), price);
    await page.getByText('Library', {exact: true}).click();
    await page.setInputFiles('#libImport', 'examples/sample-set.json');
    await page.locator('#libRows tr').filter({hasText: 'Moonlight Medals'}).waitFor();
    assert.equal(await page.locator('#libRows tr').count(), 5);
    assert.deepEqual(errors, []);
    console.log('Verified starter, listing, duplicate, edited price, persistence and sample import.');
  } finally {
    await browser.close();
  }
}

check().catch(error => { console.error(error); process.exitCode = 1; });
