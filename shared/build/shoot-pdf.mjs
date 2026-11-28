#!/usr/bin/env node
/**
 * shared/build/shoot-pdf.mjs — 通用幻灯片截图（隐藏下载按钮，用于 PDF/PPTX）
 * 用法: node shared/build/shoot-pdf.mjs <DeckDir> [--wait 1100]
 * 或被其他脚本 import { shootPdf } 后调用 shootPdf(deckDir)
 */
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { resolveRequire, findChromiumExecutable, loadDeckConfig } from './lib.mjs';

export async function shootPdf(deckDir, options = {}) {
  const config = loadDeckConfig(deckDir);
  const revealWait = options.revealWait ?? config.revealWait + 200;
  const require = resolveRequire(deckDir);
  const { chromium } = require('playwright');
  const executablePath = findChromiumExecutable(chromium);

  const outputDir = path.join(deckDir, 'build', 'shots-pdf');
  fs.mkdirSync(outputDir, { recursive: true });

  const browser = await chromium.launch(executablePath ? { executablePath } : {});
  try {
    const page = await browser.newPage({ viewport: config.viewport });
    await page.goto(pathToFileURL(path.join(deckDir, 'index.html')).href);
    await page.addStyleTag({
      content: '.deck-download { display: none !important; }',
    });
    await page.waitForTimeout(2500);
    const total = await page.evaluate(() => deck.slides.length);
    if (config.expectedSlides && total !== config.expectedSlides) {
      throw new Error(`Expected ${config.expectedSlides} slides, found ${total}`);
    }
    for (let i = 0; i < total; i++) {
      await page.evaluate(n => deck.showSlide(n), i);
      await page.waitForTimeout(revealWait);
      await page.screenshot({
        path: path.join(outputDir, `slide-${String(i + 1).padStart(2, '0')}.png`),
      });
    }
    console.log(`${config.name}: ${total} slides shot (no download buttons)`);
  } finally {
    await browser.close();
  }
}

// CLI 入口
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const deckDir = path.resolve(process.argv[2] || process.cwd());
  const waitArg = process.argv.indexOf('--wait');
  const revealWait = waitArg >= 0 ? Number(process.argv[waitArg + 1]) : undefined;
  await shootPdf(deckDir, { revealWait });
}
