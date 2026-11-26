/**
 * shared/build/lib.mjs — 公共构建工具函数
 * 统一依赖解析、Chromium 路径查找、Python 查找，消除硬编码。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(__dirname, '../..');

/**
 * 解析 Node 依赖，按优先级尝试：
 * 1. 调用方所在目录的 node_modules
 * 2. 环境变量 NODE_PATH
 * 3. 仓库内已知 build 目录的 node_modules
 */
export function resolveRequire(callerDir) {
  const candidates = [
    callerDir,
    process.env.NODE_PATH,
    path.join(repoRoot, 'Pages/build'),
    path.join(repoRoot, 'UMC/build'),
    path.join(repoRoot, 'Push/build'),
  ].filter(Boolean);

  for (const base of candidates) {
    try {
      const r = createRequire(path.join(base, '_loader.cjs'));
      r.resolve('playwright');
      return r;
    } catch {}
  }
  throw new Error(
    '未找到 playwright。请在对应 build/ 目录执行 npm install，或设置 NODE_PATH。'
  );
}

/**
 * 查找可用的 Chromium 可执行文件路径
 */
export function findChromiumExecutable(chromium) {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  }
  if (fs.existsSync(chromium.executablePath())) {
    return undefined; // 使用 Playwright 默认路径
  }
  // macOS 常见缓存路径
  const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (fs.existsSync(cache)) {
    for (const name of fs.readdirSync(cache)
      .filter(n => n.startsWith('chromium_headless_shell-'))
      .sort()
      .reverse()) {
      const candidate = path.join(
        cache,
        name,
        'chrome-headless-shell-mac-arm64/chrome-headless-shell'
      );
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

/**
 * 查找可用的 Python 3 解释器
 */
export function findPython() {
  if (process.env.PYTHON_BIN) return process.env.PYTHON_BIN;
  // 优先使用系统 python3
  return 'python3';
}

/**
 * 从 deck 目录名推断 deck 配置
 */
export function loadDeckConfig(deckDir) {
  const name = path.basename(deckDir);
  const configPath = path.join(deckDir, 'build', 'deck.config.json');
  const defaults = {
    name,
    title: name,
    expectedSlides: null,
    revealWait: 900,
    viewport: { width: 1920, height: 1080 },
  };
  if (fs.existsSync(configPath)) {
    return { ...defaults, ...JSON.parse(fs.readFileSync(configPath, 'utf8')) };
  }
  return defaults;
}
