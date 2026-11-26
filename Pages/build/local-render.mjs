import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {findChromiumExecutable, repoRoot, resolveRequire} from '../../shared/build/lib.mjs';

const require = resolveRequire(path.dirname(fileURLToPath(import.meta.url)));
const {chromium} = require('playwright');
const root = fs.realpathSync(repoRoot);
const contentTypes = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.gif': 'image/gif', '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2'
};

export async function withRenderPage(catalog, baseUrl, render, document = null) {
  const origin = new URL(baseUrl).origin;
  const sources = new Set(catalog.pages.map(page => page.source?.deck));
  sources.add('shared');
  const executablePath = findChromiumExecutable(chromium);
  const browser = await chromium.launch(executablePath ? {executablePath} : {});
  try {
    const page = await browser.newPage({viewport: {width: 1920, height: 1080}, deviceScaleFactor: 1});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Serve the composition and repository assets under a single local origin.
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (document && url.href === document.url) {
        await route.fulfill({contentType: contentTypes['.html'], body: document.html});
        return;
      }
      if (url.origin !== origin) {
        await route.abort();
        return;
      }
      try {
        const pathname = decodeURIComponent(url.pathname);
        const [, source, ...segments] = pathname.split('/');
        const extension = path.extname(pathname).toLowerCase();
        if (!source || !sources.has(source) || segments.some(part => part.startsWith('.')) || !contentTypes[extension]) {
          throw new Error('资源不在公共页面库中');
        }
        const target = fs.realpathSync(path.resolve(root, '.' + pathname));
        if (!target.startsWith(root + path.sep)) throw new Error('资源不在项目目录中');
        await route.fulfill({contentType: contentTypes[extension], body: fs.readFileSync(target)});
      } catch (error) {
        errors.push(error.message + ' (' + url.pathname + ')');
        await route.fulfill({status: 404, body: 'Resource unavailable'});
      }
    });
    const result = await render(page);
    if (errors.length) throw new Error('页面渲染出错：' + errors.slice(0, 3).join('，'));
    return result;
  } finally {
    await browser.close();
  }
}
