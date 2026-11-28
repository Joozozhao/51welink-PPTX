#!/usr/bin/env node
/**
 * shared/build/make-pptx.mjs — 通用 PPTX 导出（图片拼接版）
 * 用法: node shared/build/make-pptx.mjs <DeckDir>
 * 前置: 先运行 shoot-pdf.mjs 生成 build/shots-pdf/*.png
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolveRequire, loadDeckConfig } from './lib.mjs';

export async function makePptx(deckDir) {
  const config = loadDeckConfig(deckDir);
  const require = resolveRequire(deckDir);
  const pptxgen = require('pptxgenjs');

  const shotsDir = path.join(deckDir, 'build', 'shots-pdf');
  if (!fs.existsSync(shotsDir)) {
    throw new Error(`未找到 ${shotsDir}，请先运行 shoot-pdf.mjs`);
  }
  const files = fs.readdirSync(shotsDir).filter(f => f.endsWith('.png')).sort();
  if (!files.length) throw new Error('shots-pdf 目录为空');

  const pptx = new pptxgen();
  pptx.defineLayout({ name: 'W16x9', width: 13.333, height: 7.5 });
  pptx.layout = 'W16x9';
  pptx.title = config.title || config.name;
  pptx.author = '微网通联';
  pptx.company = '北京微网通联股份有限公司';

  for (const f of files) {
    const slide = pptx.addSlide();
    slide.addImage({
      path: path.join(shotsDir, f),
      x: 0, y: 0, w: 13.333, h: 7.5,
    });
  }

  const output = path.join(deckDir, `${config.name}.pptx`);
  await pptx.writeFile({ fileName: output });
  console.log(`${config.name}.pptx slides: ${files.length}`);
}

// CLI 入口
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const deckDir = path.resolve(process.argv[2] || process.cwd());
  await makePptx(deckDir);
}
