#!/usr/bin/env node
/**
 * shared/build/migrate-assets.mjs — 批量迁移公共资源引用路径
 * 将各 deck 中的 assets/icons/、assets/client_、assets/clients/ 替换为 shared/assets/ 路径
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../..');

const decks = ['UMC', 'Corp', 'Push', 'GMP', 'Voice', 'One', 'Yangzijiang_SMS'];
let totalReplacements = 0;

for (const deck of decks) {
  const htmlPath = path.join(root, deck, 'index.html');
  if (!fs.existsSync(htmlPath)) {
    console.log(`SKIP ${deck}: index.html not found`);
    continue;
  }
  let content = fs.readFileSync(htmlPath, 'utf8');
  const original = content;

  // 替换 icons 路径（避免重复替换已迁移的）
  content = content.replaceAll(
    /(?<!\.\.\/shared\/)assets\/icons\//g,
    '../shared/assets/icons/'
  );
  // 替换 client_*.png 路径
  content = content.replaceAll(
    /(?<!\.\.\/shared\/assets\/clients\/)assets\/client_/g,
    '../shared/assets/clients/client_'
  );
  // 替换 clients/ 子目录路径
  content = content.replaceAll(
    /(?<!\.\.\/shared\/)assets\/clients\//g,
    '../shared/assets/clients/'
  );

  if (content !== original) {
    fs.writeFileSync(htmlPath, content, 'utf8');
    const count = (original.match(/assets\/(icons|clients|client_)/g) || []).length;
    totalReplacements += count;
    console.log(`OK   ${deck}: ${count} replacements`);
  } else {
    console.log(`SKIP ${deck}: no changes needed`);
  }
}

// 处理 shared/pages/ 下的公共页（路径深度不同）
const sharedPagesDir = path.join(root, 'shared/pages');
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith('.html')) {
      let content = fs.readFileSync(full, 'utf8');
      const original = content;
      // shared/pages/<cat>/<file>.html 到根目录是 ../../../
      content = content.replaceAll(
        /(?<!\.\.\/\.\.\/\.\.\/shared\/)assets\/icons\//g,
        '../../../shared/assets/icons/'
      );
      content = content.replaceAll(
        /(?<!\.\.\/\.\.\/\.\.\/shared\/assets\/clients\/)assets\/client_/g,
        '../../../shared/assets/clients/client_'
      );
      content = content.replaceAll(
        /(?<!\.\.\/\.\.\/\.\.\/shared\/)assets\/clients\//g,
        '../../../shared/assets/clients/'
      );
      if (content !== original) {
        fs.writeFileSync(full, content, 'utf8');
        const rel = path.relative(root, full);
        console.log(`OK   ${rel}`);
        totalReplacements++;
      }
    }
  }
}
if (fs.existsSync(sharedPagesDir)) walk(sharedPagesDir);

console.log(`\nTotal files updated: ${totalReplacements}`);
