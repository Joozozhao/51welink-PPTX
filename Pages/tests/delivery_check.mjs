
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const output = path.join(here, 'output');
fs.mkdirSync(output, { recursive: true });

const base = process.env.PAGES_BASE_URL || 'http://127.0.0.1:4173/Pages/';

let playwright;
const searchPaths = [
  '/Users/joozo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules',
  here
];
for (const p of searchPaths) {
  try {
    playwright = createRequire(path.join(p, 'dummy.cjs'))('playwright');
    break;
  } catch {}
}
if (!playwright) {
  try {
    playwright = (await import('playwright')).default;
  } catch {}
}
assert(playwright, 'Playwright is required');

const executablePath = '/Users/joozo/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell';

const browser = await playwright.chromium.launch({
  executablePath: fs.existsSync(executablePath) ? executablePath : undefined,
  headless: true
});

console.log('Browser launched successfully');

async function openDisclosure(page, selector) {
  const details = page.locator(selector);
  if (!await details.evaluate(el => el.open)) await details.locator('summary').click();
}

async function openFilterMode(page, selector) {
  await openDisclosure(page, '#filter-tools');
  const mode = page.locator(selector);
  if (await mode.getAttribute('aria-pressed') === 'false') await mode.click();
}

async function chooseRecommendation(page, id) {
  await openFilterMode(page, '#filter-recommendation-mode');
  await page.locator('[data-recommendation-id="' + id + '"]').click();
}

try {
  // 1. 1440px 桌面端视口测试
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true
  });
  const page = await context.newPage();
  
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  console.log('Navigating to', base);
  await page.goto(base, { waitUntil: 'networkidle' });

  // 检查横向无溢出
  const scrollWidth1440 = await page.evaluate(() => document.documentElement.scrollWidth);
  const clientWidth1440 = await page.evaluate(() => document.documentElement.clientWidth);
  console.log('1440px width check:', { scrollWidth1440, clientWidth1440 });
  assert(scrollWidth1440 <= clientWidth1440, '1440px horizontal overflow detected');

  await page.screenshot({ path: path.join(output, 'ui-1440-home.png'), fullPage: false });

  // 等待页面卡片加载
  await page.waitForSelector('.card', { state: 'visible' });
  const cards = await page.$$('.card');
  console.log('Found cards:', cards.length);
  const catalog = await (await context.request.get(new URL('pages.json', base).href)).json();
  const libraryCards = catalog.pages.length - catalog.pageGroups.reduce((total, group) => total + group.pages.length - 1, 0);
  assert.equal(cards.length, libraryCards, 'Industry pages appear as grouped cards');
  assert.equal(await page.getByTestId('preview-page').count(), catalog.pages.length, 'Every catalog page can be previewed');
  await openDisclosure(page, '#filter-tools');
  assert.equal(await page.locator('.filter-modes button').first().innerText(), '推荐方案');
  assert(await page.locator('#recommendation-list').isVisible());
  await page.keyboard.press('Escape');
  await page.locator('#empty-recommendations').click();
  assert(await page.locator('#filter-tools[open] #recommendation-list').isVisible());
  assert.equal(await page.locator('#recommendation-list button').count(), catalog.templates.length);
  await page.keyboard.press('Escape');
  assert(!await page.locator('#filter-popover').isVisible());
  assert.equal(await page.evaluate(() => document.activeElement.id), 'filter-trigger');

  await page.setViewportSize({ width: 821, height: 900 });
  const tabletSearch = await page.locator('#filter-search').boundingBox();
  assert(tabletSearch && tabletSearch.width >= 160 && tabletSearch.x + tabletSearch.width <= 821,
    'The unified dropdown leaves room for the search field on tablets');
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.fill('#filter-search', 'UMC 双机房');
  await page.waitForSelector('.card[data-page-id="umc-biz-umc"]:only-child');
  await page.fill('#filter-search', '');
  await page.waitForFunction(count => document.querySelectorAll('.card').length === count, libraryCards);

  // 测试加入页面与加入重复页
  // 点击第一张卡片的“加入”按钮两次
  const firstAddBtn = await page.$('.card:first-child button[data-testid="add-page"]');
  assert(firstAddBtn, 'First card add button exists');
  await firstAddBtn.click();
  await page.waitForTimeout(200);
  await firstAddBtn.click();
  await page.waitForTimeout(200);

  // 点击第二张卡片加入
  const secondAddBtn = await page.$('.card:nth-child(2) button[data-testid="add-page"]');
  assert(secondAddBtn, 'Second card add button exists');
  await secondAddBtn.click();
  await page.waitForTimeout(200);

  // 检查 deck-item 数量
  let deckItems = await page.$$('.deck-item');
  console.log('Deck items count:', deckItems.length);
  assert.equal(deckItems.length, 3, 'Should have 3 deck items (including duplicate)');
  assert.equal(await page.locator('.card:first-child .card-picked').innerText(), '已加入 2 次');

  // 在清单中点击复制 (duplicate) 按钮测试复制重复页
  await openDisclosure(page, '.deck-item:first-child .deck-item-tools');
  const dupBtn = await page.$('.deck-item:first-child button[data-testid="duplicate-item"]');
  assert(dupBtn, 'duplicate button exists');
  await dupBtn.click();
  await page.waitForTimeout(200);

  deckItems = await page.$$('.deck-item');
  console.log('Deck items count after duplicate button:', deckItems.length);
  assert.equal(deckItems.length, 4, 'Should have 4 deck items after duplicating');

  // 测试上下排序
  const lastItemId = await page.locator('.deck-item:last-child').getAttribute('data-page-id');
  await openDisclosure(page, '.deck-item:last-child .deck-item-tools');
  await page.locator('.deck-item:last-child').getByTestId('move-up').click();
  assert.equal(await page.locator('.deck-item:nth-child(3)').getAttribute('data-page-id'), lastItemId);

  await page.screenshot({ path: path.join(output, 'ui-deck-assembled.png'), fullPage: false });

  // 测试整册预览
  const previewDeckBtn = await page.$('#preview-deck');
  assert(previewDeckBtn, 'preview-deck button should exist');
  await previewDeckBtn.click();
  await page.waitForSelector('#deck-preview-dialog[open]', { state: 'visible', timeout: 5000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(output, 'ui-deck-preview.png'), fullPage: false });

  // 关闭整册预览
  const closePreviewBtn = await page.$('#deck-preview-dialog button[data-close]');
  if (closePreviewBtn) await closePreviewBtn.click();
  else await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const dialogHiddenAfterClose = await page.evaluate(() => {
    const dlg = document.getElementById('deck-preview-dialog');
    return window.getComputedStyle(dlg).display === 'none' && document.documentElement.scrollHeight <= document.documentElement.clientHeight;
  });
  assert(dialogHiddenAfterClose, 'Closed preview dialog must be display:none and not cause vertical page overflow');

  // 测试 JSON 导出
  await openDisclosure(page, '#deck-tools');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#export-json')
  ]);
  const downloadPath = path.join(output, 'exported-deck.json');
  await download.saveAs(downloadPath);
  const jsonContent = JSON.parse(fs.readFileSync(downloadPath, 'utf8'));
  console.log('Exported JSON pages count:', jsonContent.pages.length);
  assert.equal(jsonContent.pages.length, 4, 'Exported JSON should have 4 pages');

  // 测试刷新恢复
  await page.reload({ waitUntil: 'networkidle' });
  const restoredItems = await page.$$('.deck-item');
  console.log('Restored deck items after reload:', restoredItems.length);
  assert.equal(restoredItems.length, 4, 'Should restore 4 deck items from localStorage');

  // 测试清空后导入 JSON
  await openDisclosure(page, '#deck-tools');
  await page.click('#clear-deck');
  await page.waitForTimeout(200);
  const clearedItems = await page.$$('.deck-item');
  assert.equal(clearedItems.length, 0, 'Deck should be cleared');

  // 设置文件上传并导入
  const fileInput = await page.$('#import-json-input');
  assert(fileInput, 'import input exists');
  await fileInput.setInputFiles(downloadPath);
  await page.waitForTimeout(400);

  const importedItems = await page.$$('.deck-item');
  console.log('Imported deck items count:', importedItems.length);
  assert.equal(importedItems.length, 4, 'Should import 4 deck items from JSON');

  const mixed = Array.from({length: 30}, (_, i) => ['umc-cover', 'push-biz-push', 'corp-case-finance'][i % 3]);
  const fixture = {schemaVersion: 1, title: '三十页编排验收', pages: mixed.slice()};
  fixture.pages[2] = 'retired-page-fixture';
  await fileInput.setInputFiles({
    name: 'old.deck.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture))
  });
  await page.waitForFunction(() => document.querySelectorAll('.deck-item').length === 30);
  await openDisclosure(page, '#export-menu');
  assert(await page.locator('.panel-actions').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight + 1), 'Export actions stay on-screen');
  assert(await page.locator('.panel-actions').isVisible());
  assert.equal(await page.locator('.deck-item:nth-child(3)').getAttribute('data-page-id'), 'retired-page-fixture');
  assert(await page.locator('#export-pdf').isDisabled(), 'Missing slides require an explicit decision before export');
  await page.getByRole('button', {name: '替换缺失的第 3 页'}).click();
  await page.locator('.card[data-page-id="corp-case-finance"] .card-thumb').click();
  await page.locator('#page-preview-add').click();
  assert.equal(await page.locator('.deck-item:nth-child(3)').getAttribute('data-page-id'), mixed[2]);
  await page.click('#deck-undo');
  assert.equal(await page.locator('.deck-item:nth-child(3)').getAttribute('data-page-id'), 'retired-page-fixture');
  await page.getByRole('button', {name: '跳过缺失的第 3 页'}).click();
  await openDisclosure(page, '#deck-tools');
  await page.selectOption('#deck-insert', '2');
  assert(await page.locator('#placement-guide').isVisible());
  await page.locator('.card[data-page-id="corp-case-finance"] [data-testid="add-page"]').click();
  assert.equal(await page.locator('.deck-item:nth-child(3)').getAttribute('data-page-id'), mixed[2]);
  await page.locator('.deck-item:nth-child(3)').press('Alt+ArrowUp');
  assert.equal(await page.locator('.deck-item:nth-child(2)').getAttribute('data-page-id'), mixed[2]);
  await page.click('#preview-deck');
  await page.waitForSelector('#deck-preview-dialog[open]');
  await page.selectOption('#deck-preview-jump', '29');
  assert(await page.locator('#deck-preview-body').evaluate(el => el.scrollTop > 0));
  await page.locator('#deck-preview-dialog button[data-close]').click();
  await page.reload({waitUntil: 'networkidle'});
  assert.equal(await page.locator('.deck-item').count(), 30);
  assert.equal(await page.locator('.deck-item:nth-child(2)').getAttribute('data-page-id'), mixed[2]);
  console.log('30-page import, replacement, undo, insertion, keyboard order and jump passed');

  await chooseRecommendation(page, 'sms-client-brief');
  await page.click('#apply-recommendation');
  await page.locator('#deck-fields').waitFor({state: 'visible'});
  await page.locator('#cover-live-preview').waitFor({state: 'visible'});
  const [livePreviewBox, fieldsBodyBox] = await Promise.all([
    page.locator('#cover-live-preview').boundingBox(),
    page.locator('#deck-fields .fields-body').boundingBox()
  ]);
  assert(livePreviewBox && fieldsBodyBox && livePreviewBox.x + livePreviewBox.width <= fieldsBodyBox.x + 2, 'Live cover preview must sit left of the fields');
  const expectedToday = await page.evaluate(() => {
    const d = new Date();
    return String(d.getFullYear()) + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  });
  assert.equal(await page.locator('[data-deck-field="date"]').inputValue(), expectedToday);
  const liveCover = page.locator('#cover-live-stage');
  await liveCover.locator('[data-live-field="date"]').filter({hasText: expectedToday}).waitFor();
  await page.fill('#deck-title', '联动封面标题');
  assert.equal(await page.locator('[data-deck-field="project"]').inputValue(), '联动封面标题');
  await liveCover.locator('[data-live-field="project"]').filter({hasText: '联动封面标题'}).waitFor();
  await page.fill('#deck-title', '企业短信客户汇报');
  assert.equal(await page.locator('[data-deck-field="project"]').inputValue(), '企业短信客户汇报');
  await page.fill('[data-deck-field="customer"]', '短信验收客户');
  await page.fill('[data-deck-field="project"]', '短信项目验收');
  await page.fill('[data-deck-field="date"]', '2026-11-26');
  assert.equal(await page.locator('#deck-title').inputValue(), '企业短信客户汇报');
  await liveCover.locator('[data-live-field="customer"]').filter({hasText: '短信验收客户'}).waitFor();
  await liveCover.locator('[data-live-field="project"]').filter({hasText: '短信项目验收'}).waitFor();
  await liveCover.locator('[data-live-field="date"]').filter({hasText: '2026-11-26'}).waitFor();
  await page.click('#cover-live-preview');
  await page.waitForSelector('#deck-preview-dialog[open]');
  await page.locator('#deck-preview-dialog button[data-close]').click();
  await openDisclosure(page, '#deck-tools');
  const [templateDownload] = await Promise.all([page.waitForEvent('download'), page.click('#export-json')]);
  const templatePath = path.join(output, 'sms-template.deck.json');
  await templateDownload.saveAs(templatePath);
  await chooseRecommendation(page, 'gmp-hospital');
  await page.click('#apply-recommendation');
  assert(await page.locator('.deck-item[data-page-id="gmp-hospital-patient"]').count());
  await page.click('#preview-deck');
  await page.waitForSelector('#deck-preview-dialog[open]');
  const firstChapterSlide = page.frameLocator('#deck-preview-body figure:nth-child(2) iframe');
  const firstChapter = firstChapterSlide.locator('[data-deck-chapter=""]');
  await firstChapter.filter({hasText: 'PART 01'}).waitFor();
  assert.equal(await firstChapter.textContent(), 'PART 01');
  assert.equal(await firstChapterSlide.locator('[data-deck-chapter="number"]').textContent(), '01');
  await page.locator('#deck-preview-dialog button[data-close]').click();
  await page.locator('#import-json-input').setInputFiles(templatePath);
  await page.waitForFunction(() => document.querySelector('#deck-title').value === '企业短信客户汇报');
  await page.click('#preview-deck');
  const savedCover = page.frameLocator('#deck-preview-body figure:first-child iframe');
  await savedCover.locator('[data-deck-field="project"]').filter({hasText: '短信项目验收'}).waitFor();
  assert.equal(await savedCover.locator('[data-deck-field="project"]').textContent(), '短信项目验收');
  assert.equal(await savedCover.locator('[data-deck-field="customer"]').textContent(), '短信验收客户');
  assert.equal(await savedCover.locator('[data-deck-field="date"]').textContent(), '2026-11-26');
  await page.locator('#deck-preview-dialog button[data-close]').click();
  console.log('Both templates, dynamic chapters and exported cover fields passed');

  await page.screenshot({ path: path.join(output, 'ui-1440-final.png'), fullPage: false });

  const finance = catalog.pageGroups.find(group => group.id === 'sms-finance');
  async function importPages(title, pages) {
    await page.locator('#import-json-input').setInputFiles({
      name: 'industry-test.deck.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({schemaVersion: 1, title, pages}))
    });
    await page.waitForFunction(value => document.querySelector('#deck-title').value === value, title);
  }
  const draftPages = () => page.evaluate(() => JSON.parse(localStorage.getItem('pages-studio.v1:draft')).pages);
  const groupCard = page.locator('.card-group[data-group-id="sms-finance"]');
  const groupInDeck = page.locator('.deck-item[data-group-id="sms-finance"]');
  const original = ['umc-cover', 'push-end-thanks'];
  await importPages('行业卡片组验收', original);
  await page.locator('[data-category="industry"]').click();
  assert.equal(await page.locator('[data-category="industry"] .category-star[aria-hidden="true"]').innerText(), '★');
  assert.equal(await page.locator('.cat-item .category-star').count(), 1);
  assert.equal(await page.getByTestId('page-group').count(), catalog.pageGroups.length);
  await page.fill('#filter-search', '银行金融 典型短信场景');
  await page.waitForFunction(() => document.querySelectorAll('.card-group').length === 1);
  assert.equal(await groupCard.getByTestId('preview-page').count(), finance.pages.length);
  assert.equal(await groupCard.getByTestId('add-page').count(), 0);
  await openDisclosure(page, '#deck-tools');
  await page.selectOption('#deck-insert', '1');
  await groupCard.getByTestId('preview-page').last().click();
  assert.equal(await page.locator('#page-preview-add').innerText(), '整组加入');
  await page.locator('#page-preview-add').click();
  assert.deepEqual(await draftPages(), [original[0], ...finance.pages, original[1]]);
  assert.equal(await page.locator('#deck-insert option[value="2"]').count(), 0);

  await groupInDeck.press('Alt+ArrowUp');
  assert.deepEqual(await draftPages(), [...finance.pages, ...original]);
  await groupInDeck.getByTestId('item-actions').click();
  await groupInDeck.getByTestId('duplicate-item').click();
  assert.deepEqual(await draftPages(), [...finance.pages, ...finance.pages, ...original]);
  await groupInDeck.last().getByTestId('remove-item').click();
  assert.deepEqual(await draftPages(), [...finance.pages, ...original]);
  await page.click('#deck-undo');
  await page.reload({waitUntil: 'networkidle'});
  assert.equal(await groupInDeck.count(), 2);
  await groupCard.getByTestId('add-group').click();
  assert.deepEqual(await draftPages(), [...finance.pages, ...finance.pages, ...original, ...finance.pages]);
  await page.click('#deck-undo');
  assert.deepEqual(await draftPages(), [...finance.pages, ...finance.pages, ...original]);

  const legacyFinancePages = finance.pages.slice(0, 2);
  await importPages('旧版两页行业卡片组', [original[0], ...legacyFinancePages, original[1]]);
  assert.equal(await groupInDeck.count(), 1);
  assert.equal(await groupInDeck.locator('.deck-member').count(), 2);
  await groupInDeck.getByTestId('item-actions').click();
  await groupInDeck.getByTestId('duplicate-item').click();
  assert.deepEqual(await draftPages(), [original[0], ...legacyFinancePages, ...legacyFinancePages, original[1]]);
  await groupInDeck.last().getByTestId('remove-item').click();
  assert.deepEqual(await draftPages(), [original[0], ...legacyFinancePages, original[1]]);

  const almostFull = Array(99).fill('umc-cover');
  await importPages('卡片组容量验收', almostFull);
  assert(await groupCard.getByTestId('add-group').isDisabled());
  await groupCard.getByTestId('preview-page').first().click();
  assert(await page.locator('#page-preview-add').isDisabled());
  await page.locator('#page-preview-dialog button[data-close]').click();
  assert.deepEqual(await draftPages(), almostFull);
  await importPages('卡片组替换验收', ['retired-page-fixture']);
  await page.getByRole('button', {name: '替换缺失的第 1 页'}).click();
  assert(await groupCard.getByTestId('add-group').isDisabled());
  await page.getByRole('button', {name: '取消替换'}).click();
  assert(await groupCard.getByTestId('add-group').isEnabled());
  assert.deepEqual(pageErrors, [], 'No runtime errors during grouped assembly');
  console.log('Industry group search, whole-group insertion, fixed order, undo, capacity and reload passed');

  await importPages('推荐方案验收草稿', original);
  await openFilterMode(page, '#filter-page-mode');
  const sourceChoice = page.getByTestId('filter-source').getByRole('radio', { name: 'UMC', exact: true });
  const tagChoice = page.getByTestId('filter-tag').getByRole('radio', { name: '短信', exact: true });
  await sourceChoice.check();
  await page.fill('#filter-tag-search', '无匹配标签测试');
  assert(await page.locator('#filter-tag-empty').isVisible());
  await page.fill('#filter-tag-search', '短信');
  assert(!await page.locator('#filter-tag-empty').isVisible());
  await tagChoice.check();
  assert.equal(new URL(page.url()).searchParams.get('source'), 'UMC');
  assert.equal(new URL(page.url()).searchParams.get('tag'), '短信');
  await page.reload({waitUntil: 'networkidle'});
  await openDisclosure(page, '#filter-tools');
  assert(await page.locator('#filter-fields').isVisible(), 'A source/tag link opens the filter mode');
  assert(await sourceChoice.isChecked());
  assert(await tagChoice.isChecked());
  await page.waitForFunction(() => {
    const list = document.querySelector('#filter-tag').getBoundingClientRect();
    const tag = document.querySelector('#filter-tag input:checked').getBoundingClientRect();
    return tag.top >= list.top && tag.bottom <= list.bottom;
  });
  const groups = new Map(catalog.pageGroups.map(group => [group.id, group.pages]));
  for (const template of catalog.templates) {
    const choice = page.locator('[data-recommendation-id="' + template.id + '"]');
    await chooseRecommendation(page, template.id);
    assert.equal(await choice.getAttribute('aria-pressed'), 'true');
    assert(!await page.locator('#filter-popover').isVisible(), 'Choosing a recommendation closes the dropdown');
    assert.equal(new URL(page.url()).search, '?template=' + template.id);
    assert.equal(await page.locator('#recommendation-title').innerText(), template.title);
    const entries = await page.locator('#page-grid > .card').evaluateAll(cards =>
      cards.map(card => card.dataset.groupId || card.dataset.pageId));
    assert.deepEqual(entries.flatMap(id => groups.get(id) || [id]), template.pages, template.title);
    assert.deepEqual(await draftPages(), original);
  }
  const recommendation = catalog.templates.find(template => template.id === 'sms-finance-brief');
  await chooseRecommendation(page, 'sms-finance-brief');
  await page.reload({waitUntil: 'networkidle'});
  assert(await page.locator('#recommendations').isVisible(), 'A template link shows the summary');
  assert(!await page.locator('#filter-popover').isVisible(), 'A template link does not open the dropdown');
  assert.equal(await page.locator('#recommendation-title').innerText(), recommendation.title);
  await page.fill('#filter-search', '典型短信场景');
  await page.waitForFunction(() => document.querySelectorAll('#page-grid > .card').length === 1);
  assert.equal(await groupCard.getByTestId('preview-page').count(), finance.pages.length);
  await page.click('#apply-recommendation');
  assert.deepEqual(await draftPages(), recommendation.pages);
  assert.equal(await groupInDeck.count(), 1);
  assert.equal(await page.locator('[data-deck-field="project"]').inputValue(), recommendation.title);
  await page.click('#deck-undo');
  assert.deepEqual(await draftPages(), original);
  await openFilterMode(page, '#filter-page-mode');
  await page.click('#filter-clear');
  assert.equal(new URL(page.url()).search, '');
  assert.equal(await page.locator('#page-grid > .card').count(), libraryCards);
  assert.deepEqual(pageErrors, [], 'No runtime errors when filtering or applying recommendations');
  console.log('Recommended decks filter in order, compose with search, survive reload and support full apply with undo');

  const deployment = page.getByTestId('local-deployment');
  const deploymentPages = ['umc-biz-gmp', 'umc-biz-gmp-feat', 'studio-gmp-deployment'];
  const partialDeployment = [original[0], deploymentPages[1], original[1]];
  const completeDeployment = [original[0], ...deploymentPages, original[1]];
  await importPages('局部 GMP 产品页', partialDeployment);
  await deployment.click();
  assert.deepEqual(await draftPages(), completeDeployment);
  assert(await deployment.isEnabled());
  assert.equal(await deployment.getAttribute('aria-pressed'), 'true');
  assert.equal(await deployment.getAttribute('aria-label'), '本地化部署已加入当前方案');
  await deployment.click();
  assert.deepEqual(await draftPages(), original);
  assert.equal(await deployment.getAttribute('aria-pressed'), 'false');
  await page.click('#deck-undo');
  assert.deepEqual(await draftPages(), completeDeployment);
  await page.click('#deck-undo');
  assert.deepEqual(await draftPages(), partialDeployment);
  await deployment.click();
  await page.reload({waitUntil: 'networkidle'});
  assert(await deployment.isEnabled());
  assert.equal(await deployment.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await draftPages(), completeDeployment);

  for (const groupId of ['sms-property', 'sms-tourism']) {
    const template = catalog.templates.find(item => item.id === groupId + '-brief');
    const group = catalog.pageGroups.find(item => item.id === groupId);
    await chooseRecommendation(page, template.id);
    assert.equal(await page.locator('#apply-recommendation').innerText(), '套用整套 · ' + (template.pages.length + 3) + ' 页');
    const card = page.locator('.card-group[data-group-id="' + groupId + '"]');
    assert.equal(await card.getByTestId('preview-page').count(), 5);
    await page.click('#apply-recommendation');
    const caseIndex = template.pages.indexOf('umc-sec-cases');
    const expected = [...template.pages.slice(0, caseIndex), ...deploymentPages, ...template.pages.slice(caseIndex)];
    assert.deepEqual(await draftPages(), expected);
    const groupRow = page.locator('.deck-item[data-group-id="' + group.id + '"]');
    assert.equal(await groupRow.count(), 1);
    assert.deepEqual(expected.slice(expected.indexOf(group.pages[0]), expected.indexOf(group.pages[0]) + 5), group.pages);
  }

  const clientBrief = catalog.templates.find(template => template.id === 'sms-client-brief');
  await importPages('本地化部署页序验收起点', original);
  await chooseRecommendation(page, 'sms-client-brief');
  await page.click('#apply-recommendation');
  await page.fill('#deck-title', '本地化部署页序验收');
  await page.fill('[data-deck-field="customer"]', '页序验收客户');
  await openDisclosure(page, '#deck-tools');
  await page.selectOption('#deck-insert', '0');
  await deployment.click();
  const clientDeliveryIndex = clientBrief.pages.indexOf('studio-sms-delivery');
  const expectedClientBrief = [...clientBrief.pages.slice(0, clientDeliveryIndex), ...deploymentPages, ...clientBrief.pages.slice(clientDeliveryIndex)];
  assert.deepEqual(await draftPages(), expectedClientBrief);
  assert.equal(await page.locator('#deck-title').inputValue(), '本地化部署页序验收');
  assert.equal(await page.locator('[data-deck-field="customer"]').inputValue(), '页序验收客户');
  assert.equal(await page.locator('#deck-insert').inputValue(), '');
  await page.click('#deck-undo');
  assert.deepEqual(await draftPages(), clientBrief.pages);

  const hospitalBrief = catalog.templates.find(template => template.id === 'gmp-hospital');
  await chooseRecommendation(page, 'gmp-hospital');
  await page.click('#apply-recommendation');
  await chooseRecommendation(page, 'sms-client-brief');
  assert.deepEqual(await draftPages(), hospitalBrief.pages);
  await deployment.click();
  const hospitalFeatIndex = hospitalBrief.pages.indexOf('umc-biz-gmp-feat');
  const expectedHospitalBrief = [...hospitalBrief.pages.slice(0, hospitalFeatIndex + 1), 'studio-gmp-deployment', ...hospitalBrief.pages.slice(hospitalFeatIndex + 1)];
  assert.deepEqual(await draftPages(), expectedHospitalBrief);
  await page.click('#deck-undo');
  assert.deepEqual(await draftPages(), hospitalBrief.pages);
  console.log('Local deployment ignores manual insertion position, keeps deck fields and reuses partial GMP pages');

  await importPages('部署容量验收', almostFull);
  assert(await deployment.isEnabled());
  assert.match(await deployment.getAttribute('title'), /还剩 1 个/);
  await deployment.click();
  assert.deepEqual(await draftPages(), almostFull);
  await page.locator('.toast.toast-error').first().waitFor({state: 'visible'});
  await importPages('部署替换验收', ['retired-page-fixture']);
  await page.getByRole('button', {name: '替换缺失的第 1 页'}).click();
  assert(await deployment.isEnabled());
  await deployment.click();
  assert.equal(await page.locator('#placement-guide').isHidden(), true);
  assert.deepEqual(await draftPages(), ['retired-page-fixture', ...deploymentPages]);
  await page.getByRole('button', {name: '替换缺失的第 1 页'}).click();
  await page.getByRole('button', {name: '取消替换'}).click();
  assert(await deployment.isEnabled());
  assert.deepEqual(pageErrors, [], 'No runtime errors during local deployment assembly');
  console.log('Local deployment reuses pages, survives undo and reload, follows recommendations and respects assembly limits');
  await context.close();

  // 2. 375px 移动端视口测试（无横向溢出）
  const mobileContext = await browser.newContext({
    viewport: { width: 375, height: 667 },
    hasTouch: true,
    isMobile: true
  });
  const mobilePage = await mobileContext.newPage();
  await mobilePage.goto(base, { waitUntil: 'networkidle' });
  await mobilePage.locator('.card [data-testid="add-page"]').first().tap();
  await mobilePage.locator('.card [data-testid="add-page"]').nth(1).tap();

  const scrollWidth375 = await mobilePage.evaluate(() => document.documentElement.scrollWidth);
  const clientWidth375 = await mobilePage.evaluate(() => document.documentElement.clientWidth);
  console.log('375px width check:', { scrollWidth375, clientWidth375 });
  assert(scrollWidth375 <= clientWidth375, '375px horizontal overflow detected: ' + scrollWidth375 + ' > ' + clientWidth375);

  await mobilePage.screenshot({ path: path.join(output, 'ui-375-home.png'), fullPage: false });

  await mobilePage.locator('[data-category="industry"]').tap();
  await mobilePage.getByTestId('add-group').first().tap();
  assert.equal(await mobilePage.getByTestId('deck-count-toggle').innerText(), String(2 + catalog.pageGroups[0].pages.length));
  assert(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));

  // 打开移动端抽屉
  const toggleBtn = await mobilePage.$('#deck-toggle');
  if (toggleBtn) {
    await toggleBtn.tap();
    await mobilePage.waitForTimeout(300);
    const scrollWidth375Drawer = await mobilePage.evaluate(() => document.documentElement.scrollWidth);
    console.log('375px drawer width check:', { scrollWidth375Drawer });
    assert(scrollWidth375Drawer <= 375, '375px drawer horizontal overflow');
    await openDisclosure(mobilePage, '#deck-tools');
    assert(await mobilePage.locator('.tools-body').evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
    }), 'Scheme tools fit above the drawer on mobile');
    await mobilePage.locator('#deck-tools summary').tap();
    const previous = await mobilePage.locator('.deck-item:nth-child(2)').getAttribute('data-page-id');
    await mobilePage.locator('.deck-item:nth-child(2)').getByTestId('item-actions').tap();
    await mobilePage.locator('.deck-item:nth-child(2) [data-testid="move-up"]').tap();
    assert.equal(await mobilePage.locator('.deck-item:first-child').getAttribute('data-page-id'), previous);
    await mobilePage.screenshot({ path: path.join(output, 'ui-375-drawer.png'), fullPage: false });
    await mobilePage.locator('#panel-close').tap();
  }

  await openFilterMode(mobilePage, '#filter-page-mode');
  await mobilePage.getByTestId('filter-source').getByRole('radio', { name: 'Push', exact: true }).tap();
  assert.equal(new URL(mobilePage.url()).searchParams.get('source'), 'Push');
  await openFilterMode(mobilePage, '#filter-recommendation-mode');
  assert(await mobilePage.locator('#filter-popover').evaluate(el => {
    const rect = el.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
  }), 'The unified filter dropdown fits within the mobile viewport');
  await mobilePage.locator('[data-recommendation-id="sms-finance-brief"]').tap();
  assert.equal(await mobilePage.locator('#recommendation-title').innerText(), recommendation.title);
  assert(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  await mobilePage.locator('#apply-recommendation').tap();
  assert.equal(await mobilePage.locator('#deck-toggle').getAttribute('aria-expanded'), 'true');
  assert.equal(await mobilePage.getByTestId('deck-count').innerText(), String(recommendation.pages.length));
  await mobilePage.locator('#panel-close').tap();
  const mobileDeployment = mobilePage.getByTestId('local-deployment');
  assert(await mobileDeployment.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
  }));
  await mobileDeployment.tap();
  assert(await mobileDeployment.isEnabled());
  assert.equal(await mobileDeployment.getAttribute('aria-pressed'), 'true');
  const newDeploymentPages = deploymentPages.filter(id => !recommendation.pages.includes(id));
  assert.equal(await mobilePage.getByTestId('deck-count-toggle').innerText(), String(recommendation.pages.length + newDeploymentPages.length));
  await mobileDeployment.tap();
  assert.equal(await mobileDeployment.getAttribute('aria-pressed'), 'false');

  await mobileContext.close();

  const hostModes = await browser.newPage();
  await hostModes.route('**/api/health', route => route.fulfill({status: 404, body: 'Static host'}));
  await hostModes.goto(base, {waitUntil: 'networkidle'});
  await openDisclosure(hostModes, '#export-menu');
  await hostModes.waitForSelector('#export-mode[data-mode="print"]');
  assert.equal(await hostModes.locator('#export-pdf').innerText(), '打印 / 另存为 PDF');
  assert(await hostModes.locator('#export-pptx').isHidden());
  await hostModes.goto(pathToFileURL(path.resolve(here, '../index.html')).href);
  await openDisclosure(hostModes, '#export-menu');
  await hostModes.waitForSelector('#export-mode[data-mode="file"]');
  assert(await hostModes.locator('#export-pdf').isDisabled());
  assert(await hostModes.locator('#catalog-error').isVisible());
  await hostModes.close();
  console.log('Static and local-file capabilities displayed correctly');
  console.log('ALL PLAYWRIGHT TESTS PASSED!');
} finally {
  await browser.close();
}

