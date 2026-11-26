#!/usr/bin/env node
/**
 * export-deck.mjs — 从 deck.json 导出可搜索文字层 PDF（通用化管线）
 * 复用 UMC 验证过的打印参数、页面尺寸与 normalize-pdf.py 字符映射修复。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {buildDeckDocument} from '../renderer.js';
import {findPython} from '../../shared/build/lib.mjs';
import {withRenderPage} from './local-render.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const pagesDir = path.dirname(dir);

export async function exportDeckToPdf(deck, catalog, options = {}) {
  const outputRoot = options.outputDir || path.join(dir, 'generated');
  fs.mkdirSync(outputRoot, { recursive: true });
  const outputDir = options.uniqueJob ? fs.mkdtempSync(path.join(outputRoot, 'export-')) : outputRoot;

  const baseUrl = options.baseUrl || 'http://pages.local/Pages/';
  const html = buildDeckDocument(deck, catalog, { baseUrl });

  const safeName = Array.from((deck.title || 'deck').replace(/[/\\?%*:|"<>]/g, '_').trim()).slice(0, 48).join('') || 'deck';
  const htmlPath = path.join(outputDir, safeName + '.assembled.html');
  fs.writeFileSync(htmlPath, html, 'utf8');

  const pdfPath = path.join(outputDir, safeName + '.raw.pdf');
  const finalPdfPath = path.join(outputDir, safeName + '.pdf');
  const renderUrl = new URL('__assembled__.html', baseUrl).href;
  await withRenderPage(catalog, baseUrl, async page => {
    await page.goto(renderUrl, {waitUntil: 'load', timeout: 30000});
    await page.evaluate(() => window.__deckReady);
    await page.pdf({
      path: pdfPath,
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: false,
      tagged: true
    });
  }, {url: renderUrl, html});

  // 运行 normalize-pdf.py 修正 CJK 字体映射
  const normalizeScript = path.join(dir, 'normalize-pdf.py');
  const pythonBin = findPython();

  fs.copyFileSync(pdfPath, finalPdfPath);
  const normRes = spawnSync(pythonBin, [normalizeScript, finalPdfPath], { encoding: 'utf8' });
  if (normRes.status !== 0) {
    throw new Error('PDF 中文文字映射修正失败：' + normRes.stderr);
  } else {
    console.log(normRes.stdout.trim());
  }

  fs.unlinkSync(pdfPath);
  return finalPdfPath;
}

// 命令行入口
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const inputFile = process.argv[2] || path.join(pagesDir, 'decks', 'example.deck.json');
  const resolved = path.resolve(process.cwd(), inputFile);
  const deck = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  const catalog = JSON.parse(fs.readFileSync(path.join(pagesDir, 'pages.json'), 'utf8'));

  console.log('Exporting deck: ' + resolved + ' (' + deck.pages.length + ' pages)...');
  exportDeckToPdf(deck, catalog)
    .then(pdf => console.log('Successfully exported PDF: ' + pdf))
    .catch(err => {
      console.error('Export failed:', err);
      process.exit(1);
    });
}
