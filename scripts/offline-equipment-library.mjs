import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { FORMCAD_EQUIPMENT_FAMILIES, equipmentAnalyticVolume } from '../src/static/formcad-equipment.js';
import { resolveStudioV5Datums } from '../src/static/studio-v5-modeling.js';

const channel = process.argv[2] || 'chrome';
const html = resolve('dist/Datumleaf.html');
const reportPath = resolve(process.argv[3] || 'reports/library-' + channel + '/report.json');
const dir = dirname(reportPath);
await mkdir(dir, { recursive: true });
const hashFile = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const dependencies = ['src/static/formcad-equipment.js', 'src/static/studio-v5-modeling.js', 'tests/assembly-runtime/two-part-constrained.partmode.json'];
const verifier = 'scripts/offline-equipment-library.mjs';
const report = {
  schema: 'datumleaf.offline-equipment-library/v1', ok: false, htmlSha256: await hashFile(html),
  verifier: { path: verifier, sha256: await hashFile(verifier),
    dependencies: await Promise.all(dependencies.map(async path => ({ path, sha256: await hashFile(path) }))) },
  environment: { platform: process.platform, browserChannel: channel, browserExecutable: channel, offline: true, protocol: 'file:', freshContext: true, headless: true },
  checks: {}, inserted: [], errors: [], networkRequests: [],
};
const browser = await chromium.launch({ channel, headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
let page;
const doc = () => page.evaluate(() => JSON.parse(window.__bwStudio.docJson()));
const revision = () => page.evaluate(() => window.__bwStudio.documentRevision());
async function settle(prior) {
  await page.waitForFunction(old => {
    const s = window.__bwStudio;
    return s && s.documentRevision() > old && s.documentRevision() === s.appliedRevision() && s.mode().kind === 'idle';
  }, prior, { timeout: 90000 });
  assert.deepEqual(await page.evaluate(() => window.__bwStudio.errors()), []);
}
async function open(file) {
  await page?.context().close();
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, offline: true, acceptDownloads: true });
  context.on('request', request => { if (/^https?:/.test(request.url())) report.networkRequests.push(request.url()); });
  page = await context.newPage();
  page.on('pageerror', error => report.errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.goto(pathToFileURL(html).href);
  report.environment.browser = browser.version();
  report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  await settle(-1);
  const before = await revision();
  await page.locator('#bw-open-file').setInputFiles(file);
  await settle(before);
}
async function verify(project, id, family) {
  const part = project.partDefinitions.find(part => part.id === id);
  assert.equal(part.extensions.formcadEquipment.familyId, family.id);
  assert.equal(part.metadata.designStatus, 'generic-reference');
  for (const [key, value] of Object.entries(family.exampleEdit)) assert.equal(part.parameters.find(p => p.name === key).value, value);
  const datums = resolveStudioV5Datums(project, id);
  assert(part.referenceGeometry.length >= 6);
  const frames = part.referenceGeometry.map(datum => datums.resolve(datum.id));
  const body = await page.evaluate(id => {
    const result = window.__bwStudio.bodyResults().find(item => item.occurrenceInstance?.definition?.partId === id);
    return result && { volume: result.geometry?.volume, valid: result.geometry?.brepValid, error: result.error, lastValid: result.lastValid };
  }, id);
  assert(body?.valid && !body.error && !body.lastValid);
  const expected = equipmentAnalyticVolume(family.id, family.exampleEdit);
  assert(Math.abs(body.volume - expected) < Math.max(1e-5, expected * 1e-8), family.id);
  return { id, family: family.id, frames, volume: body.volume, expected };
}
try {
  await open(resolve('tests/assembly-runtime/two-part-constrained.partmode.json'));
  const initial = await doc();
  for (const [index, family] of FORMCAD_EQUIPMENT_FAMILIES.entries()) {
    const before = await revision();
    await page.locator('[data-workspace="assembly"]').click();
    await page.locator('[data-assembly-command="insert"]:visible').first().click();
    const form = page.locator('#bw-v5-command-form');
    await form.locator('[name="definition"]').selectOption('equipment:' + family.id);
    await form.locator('[name="x"]').fill(String(1000 + 1000 * index));
    await form.locator('[name="fixed"]').check();
    for (const [key, value] of Object.entries(family.exampleEdit)) {
      const input = form.locator('[name="equipment-' + key + '"]');
      if (index === 0) {
        await input.fill('-5');
        await form.locator('#bw-v5-command-apply').click();
        await page.waitForFunction(() => document.getElementById('bw-v5-command-error').textContent.trim() !== '');
        assert.equal(await revision(), before);
        assert.deepEqual(await doc(), initial);
        report.checks.invalidInput = { preserved: true };
      }
      await input.fill(String(value));
    }
    if (index === 1) await page.screenshot({ path: resolve(dir, 'library.png') });
    await form.locator('#bw-v5-command-apply').click();
    await settle(before);
    const project = await doc();
    assert.equal(project.projectId, initial.projectId);
    assert.equal(project.partDefinitions.length, initial.partDefinitions.length + index + 1);
    const part = project.partDefinitions.find(item => item.extensions?.formcadEquipment?.familyId === family.id);
    report.inserted.push(await verify(project, part.id, family));
  }
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#bw-save-file').click()]);
  const saved = resolve(dir, 'library.mcad');
  await download.saveAs(saved);
  await open(saved);
  const reopened = await doc();
  for (const [i, entry] of report.inserted.entries()) assert.deepEqual(await verify(reopened, entry.id, FORMCAD_EQUIPMENT_FAMILIES[i]), entry);
  report.checks.freshReopen = { count: report.inserted.length, sha256: await hashFile(saved) };
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.networkRequests, []);
  report.ok = true;
} catch (error) {
  report.failure = String(error.stack || error);
  report.dialog = await page?.locator('#bw-v5-command-error').textContent().catch(() => null);
  await page?.screenshot({ path: resolve(dir, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await browser.close();
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log(reportPath, report.ok, report.inserted.length, report.dialog || '');
}
