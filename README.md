# 微网通联 · 产品资料中心

统一品牌规范下的云通信产品演示文稿与公共页面库。支持在线浏览、组装导出 PDF、下载 PPTX。

## 快速开始

```bash
# 启动公共页面组装站（本机）
node Pages/build/serve.mjs
# 打开 http://127.0.0.1:4173/Pages/
```

## 目录结构

```
pptx/
├── index.html              # 资料中心首页（导航入口）
├── Pages/                  # 公共页面组装站：选页 → 排序 → 导出 PDF
├── shared/                 # 公共层
│   ├── design-system.css   # 品牌设计规范（唯一 token 源）
│   ├── page-contract.md    # 公共页入库契约
│   ├── pages/              # 38+ 公共幻灯页（cover/section/content/data/case/end）
│   └── assets/             # 公共图标、客户 Logo、品牌资源
├── Corp/                   # 企业与全业务介绍
├── UMC/                    # 云通信业务介绍（不含消息推送）
├── Push/                   # 云通信业务介绍（含消息推送）
├── GMP/                    # GMP 本地化部署消息平台
├── GMP_Hospital/           # GMP 医院行业方案
├── GMP_Quote/              # GMP 报价文件
├── Voice/                  # 语音通信服务解决方案
├── One/                    # 一键登录产品介绍
├── Yangzijiang_SMS/        # 扬子江短信方案
├── Logo/                   # 品牌 Logo 源文件与导出图
└── pack.sh / publish.sh    # 打包发布脚本
```

## 常用操作

### 查看某个演示
直接用浏览器打开对应目录的 `index.html`，或启动本机服务后访问。

### 导出 PDF
- **网页方式**：打开 Pages 站，选页后点击「导出 PDF」。
- **CLI 方式**：
  ```bash
  cd Pages/build
  node export-deck.mjs ../decks/example.deck.json
  ```

### 导出 PPTX
各 deck 目录下：
```bash
cd <Deck>/build
node make-pptx.mjs
```

### 新增公共页
1. 将单页 HTML 放入 `shared/pages/<category>/<page-id>.html`
2. 按 `shared/page-contract.md` 添加元数据注释头
3. 运行扫描：
   ```bash
   cd Pages/build
   node scan-pages.mjs
   python3 verify.py
   ```

## 品牌规范

- 主色：海军蓝 `#0A1F44`、通信蓝 `#2E6FE8`、品牌红 `#F02D4E`
- 字体：Archivo / PingFang SC / Noto Sans SC
- 设计 token 唯一来源：`shared/design-system.css`

## 发布

```bash
./pack.sh        # 生成 pptx.zip（排除构建产物、私有工具）
./publish.sh     # 打包 + git commit + push
```

## 文档

- [公共页面库实施方案](PAGE-LIBRARY-PLAN.md)
- [Pages 站使用说明](Pages/README.md)
- [首版验收记录](Pages/ACCEPTANCE.md)
