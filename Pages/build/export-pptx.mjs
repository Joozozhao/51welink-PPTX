import {createRequire} from 'node:module';
import path from 'node:path';
import {resolveDeckPages} from '../renderer.js';
import {withRenderPage} from './local-render.mjs';

const require = createRequire(import.meta.url);
const PptxGenJS = require('pptxgenjs');
const {PNG} = require('pngjs');
const px = 1 / 144;
const width = 1920 * px;
const height = 1080 * px;

function extractSlideText() {
  const slide = document.querySelector('section.slide');
  const walker = document.createTreeWalker(slide, NodeFilter.SHOW_TEXT);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const result = [];

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const owner = node.parentElement;
    if (!(owner instanceof HTMLElement) || !node.textContent.trim()) continue;
    const style = getComputedStyle(owner);
    if (style.visibility !== 'visible') continue;
    let opacity = 1;
    for (let el = owner; el && slide.contains(el); el = el.parentElement) {
      opacity *= Number(getComputedStyle(el).opacity);
    }
    if (opacity < 0.001) continue;

    // Match the editable text technique used by UMC. CSS visuals stay in the background.
    const color = (style.color.match(/[\d.]+/g) || [0, 0, 0]).map(Number);
    const lines = [];
    const range = document.createRange();
    let offset = 0;
    for (const glyph of node.textContent) {
      range.setStart(node, offset);
      offset += glyph.length;
      range.setEnd(node, offset);
      const box = range.getBoundingClientRect();
      if (!box.width || !box.height || box.left < -1 || box.top < -1 || box.right > 1921 || box.bottom > 1081) continue;
      const last = lines.at(-1);
      if (last && Math.abs(last.y - box.y) < 1 && Math.abs(last.right - box.x) < 3) {
        last.text += glyph;
        last.right = box.right;
        last.h = Math.max(last.h, box.height);
      } else {
        lines.push({text: glyph, x: box.x, y: box.y, right: box.right, h: box.height});
      }
    }
    for (const line of lines) {
      if (!line.text.trim()) continue;
      const size = parseFloat(style.fontSize);
      const font = /[\u2E80-\uFFFF]/.test(line.text) ? 'Heiti SC' : 'Arial';
      const bold = Number(style.fontWeight) >= 600;
      const italic = style.fontStyle === 'italic';
      const text = style.textTransform === 'uppercase' ? line.text.toUpperCase()
        : style.textTransform === 'lowercase' ? line.text.toLowerCase() : line.text;
      const w = line.right - line.x;
      ctx.font = `${italic ? 'italic' : 'normal'} ${bold ? 'bold' : 'normal'} ${size}px "${font}"`;
      const spacing = Math.max(0, text.length - 1) ? (w - ctx.measureText(text).width) / (text.length - 1) : 0;
      result.push({...line, text, w, font, size, bold, italic, color: color.slice(0, 3), alpha: opacity * (color[3] ?? 1), spacing});
      owner.dataset.pptxText = '';
      if (style.backgroundClip === 'text') owner.dataset.pptxGradient = '';
    }
  }
  return result;
}

function textColor(run, background) {
  const color = run.color.slice();
  if (run.alpha < 0.999 && background) {
    const y = Math.max(0, Math.min(background.height - 1, Math.round(run.y + run.h / 2)));
    const samples = [0, 0, 0];
    let count = 0;
    for (let x = Math.max(0, Math.round(run.x)); x < Math.min(background.width, run.x + run.w); x += Math.max(1, Math.floor(run.w / 20))) {
      const offset = (y * background.width + x) * 4;
      color.forEach((_, channel) => { samples[channel] += background.data[offset + channel]; });
      count++;
    }
    if (count) {
      color.forEach((value, channel) => {
        color[channel] = value * run.alpha + samples[channel] / count * (1 - run.alpha);
      });
    }
  }
  return color.map(value => Math.round(value).toString(16).padStart(2, '0')).join('').toUpperCase();
}

export async function exportDeckToPptx(deck, catalog, {outputDir, baseUrl = 'http://pages.local/Pages/'} = {}) {
  const slides = resolveDeckPages(deck, catalog, {baseUrl});
  const pptx = new PptxGenJS();
  pptx.defineLayout({name: 'WELINK_16_9', width, height});
  pptx.layout = 'WELINK_16_9';
  pptx.title = deck.title || '演示文稿';
  pptx.author = '微网通联';
  pptx.lang = 'zh-CN';
  pptx.theme = {headFontFace: 'Heiti SC', bodyFontFace: 'Heiti SC', lang: 'zh-CN'};

  await withRenderPage(catalog, baseUrl, async page => {
    for (const item of slides) {
      try {
        const response = await page.goto(item.url, {waitUntil: 'load', timeout: 30000});
        if (!response?.ok()) throw new Error('公共页无法打开');
        await page.evaluate(async () => {
          if (!document.querySelector('section.slide') || !window.__pageReady) throw new Error('公共页缺少可用舞台');
          await window.__pageReady;
        });
        const runs = await page.evaluate(extractSlideText);
        if (!runs.length) throw new Error('公共页缺少可编辑文字');
        await page.addStyleTag({content: `
          .slide [data-pptx-text] { -webkit-text-fill-color: transparent !important; text-shadow: none !important; }
          .slide [data-pptx-gradient] { background-image: none !important; }
          .slide [data-pptx-text]::before, .slide [data-pptx-text]::after { -webkit-text-fill-color: currentColor; }
        `});
        const image = await page.screenshot({animations: 'disabled'});
        const pixels = runs.some(run => run.alpha < 0.999) ? PNG.sync.read(image) : null;
        const slide = pptx.addSlide();
        slide.addImage({data: 'image/png;base64,' + image.toString('base64'), x: 0, y: 0, w: width, h: height});
        for (const run of runs) {
          slide.addText(run.text, {
            x: Math.max(0, run.x) * px, y: Math.max(0, run.y - 2) * px,
            w: Math.min(run.w + 14, 1920 - run.x) * px, h: (run.h + 6) * px,
            fontFace: run.font, fontSize: run.size * 0.5, bold: run.bold, italic: run.italic,
            color: textColor(run, pixels), charSpacing: run.spacing * 0.5,
            margin: 0, wrap: false, valign: 'mid', lang: 'zh-CN'
          });
        }
      } catch (error) {
        throw new Error(`第 ${item.number} 页「${item.title}」：${error.message}`);
      }
    }
  });

  const output = path.join(outputDir, 'presentation.pptx');
  await pptx.writeFile({fileName: output, compression: true});
  return output;
}
