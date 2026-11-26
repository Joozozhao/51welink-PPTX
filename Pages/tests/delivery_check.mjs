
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
  const dupBtn = await page.$('.deck-item:first-child button[data-testid="duplicate-item"]');
  assert(dupBtn, 'duplicate button exists');
  await dupBtn.click();
  await page.waitForTimeout(200);

  deckItems = await page.$$('.deck-item');
  console.log('Deck items count after duplicate button:', deckItems.length);
  assert.equal(deckItems.length, 4, 'Should have 4 deck items after duplicating');

  // 测试上下排序
  const item1Title = await page.evaluate(() => document.querySelectorAll('.deck-item-title')[0].textContent.trim());
  const item2Title = await page.evaluate(() => document.querySelectorAll('.deck-item-title')[1].textContent.trim());
  console.log('Before move:', { item1Title, item2Title });

  // 点击第2个 item 的“上移”按钮
  const moveUpBtn = await page.$('.deck-item:nth-child(2) button[data-testid="move-up"]');
  assert(moveUpBtn, 'move up button should exist');
  await moveUpBtn.click();
  await page.waitForTimeout(200);

  const newItem1Title = await page.evaluate(() => document.querySelectorAll('.deck-item-title')[0].textContent.trim());
  console.log('After move up:', { newItem1Title });
  assert.equal(newItem1Title, item2Title, 'Item should move up');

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
  await page.click('#deck-tools summary');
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
  await page.click('#deck-tools summary');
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
  assert(await page.locator('.panel-actions').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight + 1), 'Export actions stay on-screen');
  assert.equal(await page.locator('.deck-item:nth-child(3)').getAttribute('data-page-id'), 'retired-page-fixture');
  assert(await page.locator('#export-pdf').isDisabled(), 'Missing slides require an explicit decision before export');
  await page.getByRole('button', {name: '替换缺失的第 3 页'}).click();
  await page.locator('.card[data-page-id="corp-case-finance"] .card-thumb').click();
  await page.locator('#page-preview-add').click();
  assert.equal(await page.locator('.deck-item:nth-child(3)').getAttribute('data-page-id'), mixed[2]);
  await page.click('#deck-undo');
  assert.equal(await page.locator('.deck-item:nth-child(3)').getAttribute('data-page-id'), 'retired-page-fixture');
  await page.getByRole('button', {name: '跳过缺失的第 3 页'}).click();
  await page.selectOption('#deck-insert', '2');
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

  await page.selectOption('#template-choice', 'sms-client-brief');
  await page.click('#apply-template');
  await page.fill('[data-deck-field="customer"]', '短信验收客户');
  await page.fill('[data-deck-field="project"]', '短信项目验收');
  await page.fill('[data-deck-field="date"]', '2026-11-26');
  await page.click('#deck-tools summary');
  const [templateDownload] = await Promise.all([page.waitForEvent('download'), page.click('#export-json')]);
  const templatePath = path.join(output, 'sms-template.deck.json');
  await templateDownload.saveAs(templatePath);
  await page.selectOption('#template-choice', 'gmp-hospital');
  await page.click('#apply-template');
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
  assert.equal(await page.getByTestId('page-group').count(), catalog.pageGroups.length);
  await page.fill('#filter-search', '银行金融 典型短信场景');
  await page.waitForFunction(() => document.querySelectorAll('.card-group').length === 1);
  assert.equal(await groupCard.getByTestId('preview-page').count(), finance.pages.length);
  assert.equal(await groupCard.getByTestId('add-page').count(), 0);
  await page.selectOption('#deck-insert', '1');
  await groupCard.getByTestId('preview-page').last().click();
  assert.equal(await page.locator('#page-preview-add').innerText(), '整组加入');
  await page.locator('#page-preview-add').click();
  assert.deepEqual(await draftPages(), [original[0], ...finance.pages, original[1]]);
  assert.equal(await page.locator('#deck-insert option[value="2"]').count(), 0);

  await groupInDeck.press('Alt+ArrowUp');
  assert.deepEqual(await draftPages(), [...finance.pages, ...original]);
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
  await page.click('#cancel-replace');
  assert(await groupCard.getByTestId('add-group').isEnabled());
  assert.deepEqual(pageErrors, [], 'No runtime errors during grouped assembly');
  console.log('Industry group search, whole-group insertion, fixed order, undo, capacity and reload passed');

  await importPages('推荐方案验收草稿', original);
  await page.selectOption('#filter-source', 'UMC');
  await page.selectOption('#filter-tag', '短信');
  const groups = new Map(catalog.pageGroups.map(group => [group.id, group.pages]));
  for (const template of catalog.templates) {
    const choice = page.locator('[data-recommendation-id="' + template.id + '"]');
    await choice.click();
    assert.equal(await choice.getAttribute('aria-pressed'), 'true');
    assert.equal(new URL(page.url()).search, '?template=' + template.id);
    assert.equal(await page.locator('#recommendation-title').innerText(), template.title);
    const entries = await page.locator('#page-grid > .card').evaluateAll(cards =>
      cards.map(card => card.dataset.groupId || card.dataset.pageId));
    assert.deepEqual(entries.flatMap(id => groups.get(id) || [id]), template.pages, template.title);
    assert.deepEqual(await draftPages(), original);
  }
  const recommendation = catalog.templates.find(template => template.id === 'sms-finance-brief');
  await page.locator('[data-recommendation-id="sms-finance-brief"]').click();
  await page.reload({waitUntil: 'networkidle'});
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
  await page.click('#filter-clear');
  assert.equal(new URL(page.url()).search, '');
  assert.equal(await page.locator('#page-grid > .card').count(), libraryCards);
  assert.deepEqual(pageErrors, [], 'No runtime errors when filtering or applying recommendations');
  console.log('Recommended decks filter in order, compose with search, survive reload and support full apply with undo');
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
    const previous = await mobilePage.locator('.deck-item:nth-child(2)').getAttribute('data-page-id');
    await mobilePage.locator('.deck-item:nth-child(2) [data-testid="move-up"]').tap();
    assert.equal(await mobilePage.locator('.deck-item:first-child').getAttribute('data-page-id'), previous);
    await mobilePage.screenshot({ path: path.join(output, 'ui-375-drawer.png'), fullPage: false });
    await mobilePage.locator('#panel-close').tap();
  }

  await mobilePage.locator('[data-recommendation-id="sms-finance-brief"]').tap();
  assert.equal(await mobilePage.locator('#recommendation-title').innerText(), recommendation.title);
  assert(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  await mobilePage.locator('#apply-recommendation').tap();
  assert.equal(await mobilePage.locator('#deck-toggle').getAttribute('aria-expanded'), 'true');
  assert.equal(await mobilePage.getByTestId('deck-count').innerText(), String(recommendation.pages.length));

  await mobileContext.close();

  const hostModes = await browser.newPage();
  await hostModes.route('**/api/health', route => route.fulfill({status: 404, body: 'Static host'}));
  await hostModes.goto(base, {waitUntil: 'networkidle'});
  await hostModes.waitForSelector('#export-mode[data-mode="print"]');
  assert.equal(await hostModes.locator('#export-pdf').innerText(), '打印 / 另存为 PDF');
  assert(await hostModes.locator('#export-pptx').isHidden());
  await hostModes.goto(pathToFileURL(path.resolve(here, '../index.html')).href);
  await hostModes.waitForSelector('#export-mode[data-mode="file"]');
  assert(await hostModes.locator('#export-pdf').isDisabled());
  assert(await hostModes.locator('#catalog-error').isVisible());
  await hostModes.close();
  console.log('Static and local-file capabilities displayed correctly');
  console.log('ALL PLAYWRIGHT TESTS PASSED!');
} finally {
  await browser.close();
}

