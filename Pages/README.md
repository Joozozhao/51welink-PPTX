# 组装站

从公共页面库拼接演示，或从通用短信、行业短信和 GMP 医院的推荐方案开始。本机服务支持下载 PDF 和文字可编辑的 PPTX。

## 打开与使用

首次使用时安装 Node.js 和 Python 依赖。

```sh
cd Pages/build
npm ci
npx playwright install chromium
python3 -m pip install pypdf
cd ../..
node Pages/build/serve.mjs
```

打开本机组装站。点击顶部方案名可编辑名称，旁边可预览整册或选择导出格式。页面库支持按标题、行业、标签和来源搜索。右侧「当前方案」可拖动排序，也可点击页面行末尾打开移动、复制和移除操作。手机上从底部打开「当前方案」。[打开组装站](http://127.0.0.1:4173/Pages/)

在页面库点选「推荐方案」，页面按建议页序即时筛出。可继续搜索、逐页预览或选取素材。点击「套用整套」将完整方案载入组装清单，可通过「撤销」恢复原草稿。筛选状态随网址保存。点开右侧封面缩略图旁的名称，可编辑客户、项目和日期。章节编号和页码随清单顺序更新。

在「行业场景」中可逐页预览短信素材。点击卡片的「添加」，行业分析和典型场景会按固定顺序加入方案。组装清单按组移动、复制和移除，预览和导出按页展开。

草稿和命名方案保存在当前浏览器。「更多方案操作」提供加入位置、另存、下载和导入 JSON。旧方案引用了缺页时，原位置显示「替换」和「跳过」，处理后即可导出演示。

本机 PDF 使用 16:9 页面并修正中文字符映射。PPTX 将网页文字写入 PowerPoint 原生文本框，背景及复杂图形保留为图像。静态网站提供「打印 / 另存为 PDF」。解压发布包后，通过 HTTP 静态服务打开工作台。本机导出服务从 Git 工作副本启动。

## 文件与发布

- `pages.json`：公共页清单，包括标题、分类、标签、来源、HTML 和缩略图路径。
- `../shared/`：设计规范、公共页与缩略图。
- `renderer.js`：整册预览与 PDF 导出共用的组装器。
- `decks/` 包含示例方案、模板清单和 `page-groups.json`。行业页按 `page-groups.json` 中的页 ID 顺序入组。用户方案通过 JSON 导入和导出。
- `build/`：入库、缩略图、校验、CLI 导出与本机服务。

发布时以本仓库根目录为网站根目录，保留公共页引用的原素材路径。主资料中心有“公共页面组装站”入口。`pack.sh` 排除构建脚本、测试和构建产物；本机服务从 Git 工作副本启动，静态发布包走浏览器打印方式。

新增独立公共页后，可以只更新目录并生成该页缩略图。

```sh
node Pages/build/scan-pages.mjs --catalog-only
node Pages/build/gen-thumbs.mjs <page-id>
python3 Pages/build/verify.py
```

## 验收

服务运行时，`node Pages/tests/delivery_check.mjs` 检验桌面与触屏编排、缺页修复、30 页历史方案及模板字段恢复。`node Pages/tests/integration.mjs` 检验资源、PDF 文字层及五页可编辑 PPTX。

## 已交付样例

[9 页组装示例 PDF](examples/公共页面组装示例.pdf) 与 [对应方案 JSON](examples/example.deck.json) 已配套生成。方案包含三个来源和重复选页，可导入后继续调整。
