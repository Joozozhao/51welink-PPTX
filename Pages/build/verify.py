import os, sys, json, re
from pathlib import Path

root = Path(__file__).resolve().parent.parent.parent
pages_dir = root / 'Pages'
shared_pages = root / 'shared' / 'pages'

print('== 1. 检验 pages.json 与 catalog.js 清单 ==')
pages_json_path = pages_dir / 'pages.json'
catalog_js_path = pages_dir / 'catalog.js'
assert pages_json_path.exists(), 'pages.json 不存在'
assert catalog_js_path.exists(), 'catalog.js 不存在'

catalog = json.loads(pages_json_path.read_text('utf-8'))
assert catalog_js_path.read_text('utf-8').strip().removeprefix('window.PAGES_CATALOG = ').removesuffix(';').strip() and json.loads(catalog_js_path.read_text('utf-8').strip().removeprefix('window.PAGES_CATALOG = ').removesuffix(';')) == catalog, 'catalog.js 与 pages.json 不同步'
assert catalog.get('schemaVersion') == 1, 'schemaVersion 必须为 1'
assert catalog.get('designSystemVersion') == 'welink-v1', 'designSystemVersion 错误'
pages = catalog.get('pages', [])
assert len(pages) >= 20, f'入库页面至少 20 页，当前为 {len(pages)}'
assert len({p['id'] for p in pages}) == len(pages), '检测到重复页面 id'

categories = {c['id'] for c in catalog.get('categories', [])}
required_cats = {'cover', 'section', 'content', 'industry', 'data', 'case', 'end'}
assert required_cats.issubset(categories), f'缺少分类: {required_cats - categories}'

print(f'pages.json 清单正确，包含 {len(pages)} 页，覆盖 {len(categories)} 个分类。')

print('== 2. 检验页面文件与静态契约 ==')
banned_words = ['一键认证', '一健认证', '中间号', '聚WE', '聚WU']
for p in pages:
    f_path = (pages_dir / p['file']).resolve()
    assert (pages_dir / p['thumbnail']).exists(), f"{p['id']} 缩略图丢失"
    assert f_path.exists(), f"页面 HTML 丢失: {p['file']}"
    content = f_path.read_text('utf-8')
    assert '<section class="slide' in content, f"{p['id']} 缺少 slide section"
    assert '@page-id: ' + p['id'] in content, f"{p['id']} 缺少 @page-id 元信息注释"
    if p['category'] == 'section':
        assert 'data-deck-chapter' in content, f"{p['id']} 缺少章节编号标记"
    if p.get('updatedAt'):
        assert p.get('industry') and p.get('source', {}).get('deck'), f"{p['id']} 缺少行业或来源"
    for field in p.get('fields', []):
        assert f'data-deck-field="{field}"' in content, f"{p['id']} 缺少字段 {field}"
    # 检查已移除业务（限定在 body 正文内）
    body_text = content[content.find('<body>'):] if '<body>' in content else content
    for bw in banned_words:
        assert bw not in body_text, f"{p['id']} 正文包含已移除业务词: {bw}"

print(f'全量 {len(pages)} 个单页 HTML 文件均存在，静态契约自检通过，无违规废弃业务。')

print('== 3. 检验 design-system.css 规范文件 ==')
ds_path = root / 'shared' / 'design-system.css'
assert ds_path.exists(), 'shared/design-system.css 不存在'
ds_content = ds_path.read_text('utf-8')
assert '--navy: #0A1F44;' in ds_content, '缺少核心 token --navy'
assert '--red: #F02D4E;' in ds_content, '缺少核心 token --red'
print('shared/design-system.css 规范源检验通过。')

print('== 4. 检验 example.deck.json 组装方案 ==')
deck_path = pages_dir / 'decks' / 'example.deck.json'
assert deck_path.exists(), 'example.deck.json 不存在'
deck = json.loads(deck_path.read_text('utf-8'))
assert deck.get('schemaVersion') == 1, 'deck.schemaVersion 必须为 1'
page_ids = set(p['id'] for p in pages)
for pid in deck.get('pages', []):
    assert pid in page_ids, f'方案引用未知页面: {pid}'
print(f'example.deck.json 正确，引用了 {len(deck.get("pages", []))} 页。')

print('== 5. 检验起步模板 ==')
templates = json.loads((pages_dir / 'decks' / 'templates.json').read_text('utf-8'))
assert templates == catalog.get('templates'), '模板配置与页面清单不一致'
assert len({t['id'] for t in templates}) == len(templates), '检测到重复模板 id'
for template in templates:
    assert template['title'] and 1 <= len(template['pages']) <= 100, f"模板无效: {template['id']}"
    assert set(template['pages']) <= page_ids, f"模板引用未知页面: {template['id']}"

print('== 6. 检验行业卡片组 ==')
groups = json.loads((pages_dir / 'decks' / 'page-groups.json').read_text('utf-8'))
assert groups == catalog.get('pageGroups'), '卡片组配置与页面清单不一致'
assert len({group['id'] for group in groups}) == len(groups), '检测到重复卡片组 id'
assert all(group['title'] and 1 <= len(group['pages']) <= 100 for group in groups), '行业卡片组缺少标题或页面'
grouped = [page_id for group in groups for page_id in group['pages']]
assert len(grouped) == len(set(grouped)), '行业页面重复入组'
assert grouped == [p['id'] for p in pages if p['category'] == 'industry'], '行业页面与卡片组顺序不一致'
print(f'检验通过 {len(groups)} 个卡片组，共 {len(grouped)} 页。')

group_by_page = {page_id: group['pages'] for group in groups for page_id in group['pages']}
for template in templates:
    selection = template['pages']
    index = 0
    while index < len(selection):
        members = group_by_page.get(selection[index], [selection[index]])
        assert selection[index:index + len(members)] == members, f"模板须按顺序包含整组行业页: {template['id']}"
        index += len(members)
print(f'检验通过 {len(templates)} 套方案的选页与组内顺序。')

print('All static verifications PASSED.')
