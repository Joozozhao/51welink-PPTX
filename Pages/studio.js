/* ============================================================
   组装站 · studio.js
   纯前端实现：
   - 页面库：GET ./pages.json，缩略图网格 + 分类/来源/标签/搜索
   - 组装：插入（可重复）、拖拽与键盘排序、缺页修复、撤销
   - 方案：命名 / localStorage 自动保存 / 刷新恢复 / 命名另存 / JSON 导入导出
   - 预览：单页 dialog iframe、整册 dialog iframe 序列（?page=N&total=T）
   - 导出：本机服务下载 PDF / PPTX；
           静态站回退为 renderer.js 构造打印文档，等 __deckReady 后 window.print()
   安全：所有外部数据只经 textContent 注入；无 eval；导入 JSON 结构校验。
   ============================================================ */
(function () {
  'use strict';

  var MAX_PAGES = 100;
  var LS_DRAFT = 'pages-studio.v1:draft';
  var LS_SCHEMES = 'pages-studio.v1:schemes';
  var UNDO_MS = 5000;
  var MAX_HISTORY = 20;
  var HEALTH_TIMEOUT_MS = 4000;
  var DECK_READY_TIMEOUT_MS = 45000;
  var LOCAL_DEPLOYMENT_PAGES = ['umc-biz-gmp', 'umc-biz-gmp-feat', 'studio-gmp-deployment'];
  var DEFAULT_FILTERS = { q: '', category: 'all', source: 'all', tag: 'all', template: '' };

  var $ = function (sel, root) { return (root || document).querySelector(sel); };

  var els = {};
  var EL_IDS = [
    'cat-list', 'filter-source', 'filter-tag', 'filter-search', 'search-clear', 'active-filters',
    'filter-clear', 'filter-empty-clear', 'result-count', 'filter-tools',
    'filter-fields', 'filter-page-mode', 'filter-recommendation-mode', 'filter-tag-search', 'filter-tag-empty',
    'catalog-loading', 'catalog-error', 'catalog-error-msg', 'catalog-retry', 'catalog-error-actions',
    'library-empty', 'filter-empty', 'page-grid',
    'recommendations', 'empty-recommendations', 'recommendation-list',
    'recommendation-title', 'recommendation-summary', 'apply-recommendation',
    'local-deployment', 'local-deployment-mark',
    'main', 'workspace-bottom', 'deck-panel', 'panel-close', 'panel-backdrop', 'deck-toggle', 'deck-count-toggle',
    'deck-title', 'autosave-status', 'storage-warning', 'deck-empty', 'deck-list', 'deck-count', 'deck-hint',
    'deck-undo', 'insert-tools', 'deck-insert', 'deck-issue', 'deck-tools',
    'placement-guide', 'placement-label', 'placement-cancel',
    'deck-fields', 'cover-live-preview', 'cover-live-stage',
    'export-menu', 'export-toggle', 'export-label', 'export-help',
    'export-pdf', 'export-pptx', 'print-fallback', 'export-mode', 'preview-deck',
    'export-json', 'import-json', 'import-json-input', 'clear-deck',
    'save-scheme', 'scheme-form', 'scheme-name', 'scheme-cancel', 'scheme-list',
    'page-preview-dialog', 'page-preview-title', 'page-preview-meta', 'page-preview-frame',
    'page-preview-add', 'page-preview-prev', 'page-preview-next', 'page-preview-index',
    'deck-preview-dialog', 'deck-preview-title', 'deck-preview-body', 'deck-preview-jump',
    'deck-preview-prev', 'deck-preview-next', 'deck-preview-export', 'deck-preview-export-label',
    'toasts', 'status-live'
  ];

  var state = {
    catalog: null,          // pages.json 原始对象
    pageById: new Map(),
    groupByPageId: new Map(),
    filters: Object.assign({}, DEFAULT_FILTERS),
    deck: { title: '', pages: [], fields: {} },
    deckEntries: [],
    history: [],
    insertIndex: null,
    replaceIndex: null,
    previewPageId: null,
    previewOrder: [],
    schemes: {},            // name -> { title, pages, savedAt }
    exportMode: 'checking',
    pptxExport: false,
    exporting: false,
    rendererPromise: null,
    storageOK: true,
    dragIndex: null
  };

  /* ---------------- 通用工具 ---------------- */

  function debounce(fn, ms) {
    var t = 0;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  }

  function timeStr(iso) {
    var d = iso ? new Date(iso) : new Date();
    if (isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('zh-CN', { hour12: false });
  }

  function dateTimeStr(iso) {
    var d = iso ? new Date(iso) : new Date();
    if (isNaN(d.getTime())) return '';
    return d.toLocaleString('zh-CN', { hour12: false });
  }

  function todayDateStr() {
    var d = new Date();
    return String(d.getFullYear()) + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  }

  function announce(msg) {
    // 变更文本触发 aria-live 朗读
    els['status-live'].textContent = '';
    setTimeout(function () { els['status-live'].textContent = msg; }, 30);
  }

  function baseUrl() { return new URL('./', location.href); }

  function pageThumbUrl(p) {
    if (!p.thumbnail || typeof p.thumbnail !== 'string') return null;
    return new URL(p.thumbnail, baseUrl()).href;
  }

  function icon(name) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    var use = document.createElementNS(ns, 'use');
    svg.classList.add('icon');
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', './assets/studio-icons.svg#' + name);
    svg.appendChild(use);
    return svg;
  }

  function safeFileName(s) {
    var v = String(s || '未命名方案').replace(/[\/:*?"<>|\x00-\x1f]/g, '_').trim();
    return (v || '未命名方案').slice(0, 80);
  }

  function downloadBlob(blob, name) {
    var a = document.createElement('a');
    var url = URL.createObjectURL(blob);
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
      a.remove();
    }, 4000);
  }

  function setBusy(btn, busy, busyText, idleText) {
    if (busy) {
      btn.dataset.idleText = idleText || btn.textContent;
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      btn.textContent = busyText || '处理中…';
    } else {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      if (btn.dataset.idleText) btn.textContent = btn.dataset.idleText;
    }
  }

  /* ---------------- 本地存储（失败可见） ---------------- */

  function lsGet(key) {
    try {
      var v = localStorage.getItem(key);
      return v ? JSON.parse(v) : null;
    } catch (e) { return null; }
  }

  function lsSet(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
      return true;
    } catch (e) {
      storageFail();
      return false;
    }
  }

  function storageFail() {
    if (!state.storageOK) return;
    state.storageOK = false;
    els['storage-warning'].hidden = false;
    toast('本地存储不可用：方案不会被自动保存', { type: 'error' });
  }

  function saveDraft() {
    var ok = lsSet(LS_DRAFT, Object.assign({}, state.deck, {savedAt: new Date().toISOString()}));
    if (ok) {
      els['autosave-status'].textContent = '已自动保存到当前浏览器 ' + timeStr();
    }
  }
  function loadDraft() {
    var d = lsGet(LS_DRAFT);
    if (d && Array.isArray(d.pages)) {
      state.deck = storedDeck(d);
      if (!state.deck.fields.date && (!d.fields || d.fields.date === undefined)) {
        state.deck.fields.date = todayDateStr();
      }
    } else {
      state.deck.fields.date = todayDateStr();
    }
  }

  function storedDeck(value) {
    var fields = {};
    ['customer', 'project', 'date'].forEach(function (key) {
      var text = value.fields && value.fields[key];
      if (typeof text === 'string' && text.length <= 60 &&
          (key !== 'date' || /^\d{4}-\d{2}-\d{2}$/.test(text))) fields[key] = text;
    });
    return {
      title: typeof value.title === 'string' ? value.title.slice(0, 160) : '',
      pages: value.pages.filter(function (id) { return typeof id === 'string' && id.trim() && id.length <= 160; }).slice(0, MAX_PAGES),
      fields: fields
    };
  }

  function rememberDeck() {
    state.history.push(storedDeck(state.deck));
    if (state.history.length > MAX_HISTORY) state.history.shift();
  }

  function finishDeckChange(focusSpec) {
    state.insertIndex = null;
    state.replaceIndex = null;
    saveDraft();
    renderDeck(focusSpec);
  }

  function syncTitleAttr() {
    els['deck-title'].title = state.deck.title.trim() || '点击编辑方案名称';
  }

  function restoreDeck(deck) {
    state.deck = deck;
    els['deck-title'].value = deck.title;
    syncTitleAttr();
    syncFields();
    finishDeckChange();
  }

  function undoDeck() {
    if (!state.history.length) return;
    restoreDeck(state.history.pop());
    announce('已撤销上一次编排操作');
  }

  /* ---------------- Toast（含 5 秒撤销） ---------------- */

  function toast(msg, opts) {
    opts = opts || {};
    var duration = opts.duration || (opts.action ? UNDO_MS : 4000);
    var t = document.createElement('div');
    t.className = 'toast' + (opts.type ? ' toast-' + opts.type : '');
    t.dataset.testid = 'toast';
    t.setAttribute('role', 'status');

    var span = document.createElement('span');
    span.className = 'toast-msg';
    span.textContent = msg;
    t.appendChild(span);

    var dismissed = false;
    function dismiss() {
      if (dismissed) return;
      dismissed = true;
      t.classList.add('hide');
      setTimeout(function () { t.remove(); }, 220);
    }

    if (opts.action) {
      var act = document.createElement('button');
      act.type = 'button';
      act.className = 'toast-action';
      act.dataset.testid = opts.action.testid || 'toast-action';
      act.textContent = opts.action.label;
      act.addEventListener('click', function () { opts.action.fn(); dismiss(); });
      t.appendChild(act);
    }

    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'toast-close';
    close.dataset.testid = 'toast-close';
    close.setAttribute('aria-label', '关闭提示');
    close.appendChild(icon('x'));
    close.addEventListener('click', dismiss);
    t.appendChild(close);

    while (els.toasts.children.length >= 2) {
      els.toasts.firstElementChild.remove();
    }
    els.toasts.appendChild(t);
    setTimeout(dismiss, duration);
  }

  /* ---------------- URL Query 双向同步 ---------------- */

  function readQuery() {
    var sp = new URLSearchParams(location.search);
    state.filters.q = sp.get('q') || '';
    state.filters.category = sp.get('category') || 'all';
    state.filters.source = sp.get('source') || 'all';
    state.filters.tag = sp.get('tag') || 'all';
    state.filters.template = sp.get('template') || '';
  }

  function writeQuery() {
    var sp = new URLSearchParams();
    var f = state.filters;
    if (f.q) sp.set('q', f.q);
    if (f.category !== 'all') sp.set('category', f.category);
    if (f.source !== 'all') sp.set('source', f.source);
    if (f.tag !== 'all') sp.set('tag', f.tag);
    if (f.template) sp.set('template', f.template);
    var qs = sp.toString();
    history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
  }

  function filtersActive() {
    var f = state.filters;
    return !!(f.q || f.category !== 'all' || f.source !== 'all' || f.tag !== 'all' || f.template);
  }

  function setFilter(patch) {
    Object.keys(patch).forEach(function (k) { state.filters[k] = patch[k]; });
    writeQuery();
    renderGrid();
  }

  function clearFilters() {
    setFilter(DEFAULT_FILTERS);
    els['filter-tag-search'].value = '';
    syncFilterControls();
    els['filter-tools'].open = false;
    els['filter-search'].focus();
  }

  /* ---------------- 页面库加载 ---------------- */

  function showState(name) {
    var map = {
      loading: els['catalog-loading'],
      error: els['catalog-error'],
      libraryEmpty: els['library-empty'],
      filterEmpty: els['filter-empty'],
      grid: els['page-grid']
    };
    Object.keys(map).forEach(function (k) { map[k].hidden = k !== name; });
  }

  function validateCatalog(data) {
    if (!data || data.schemaVersion !== 1 || !Array.isArray(data.pages)) {
      throw new Error('pages.json 格式不符合约定（需要 schemaVersion: 1 与 pages 数组）');
    }
    data.pages = data.pages.filter(function (p) {
      return p && typeof p.id === 'string' && typeof p.file === 'string';
    });
    if (!Array.isArray(data.categories)) data.categories = [];
    if (!Array.isArray(data.templates)) data.templates = [];
    return data;
  }

  function indexPages() {
    state.pageById = new Map();
    state.catalog.pages.forEach(function (p) { state.pageById.set(p.id, p); });
    state.groupByPageId.clear();
    var groups = state.catalog.pageGroups || [];
    if (!Array.isArray(groups)) throw new Error('卡片组目录格式不正确');
    groups.forEach(function (group) {
      if (!group.id || !group.title || !Array.isArray(group.pages) || !group.pages.length || group.pages.length > MAX_PAGES) {
        throw new Error('卡片组配置不正确');
      }
      var legacyCount = group.legacyPageCount;
      if (legacyCount !== undefined && (!Number.isInteger(legacyCount) || legacyCount < 2 || legacyCount >= group.pages.length)) {
        throw new Error('卡片组旧版页数不正确：' + group.id);
      }
      group.pages.forEach(function (id) {
        if (!state.pageById.has(id) || state.groupByPageId.has(id)) {
          throw new Error('卡片组引用了缺失或重复的页面：' + id);
        }
        state.groupByPageId.set(id, group);
      });
    });
  }

  function fetchCatalog() {
    if (location.protocol === 'file:') {
      var link = document.createElement('a');
      link.href = 'http://127.0.0.1:4173/Pages/';
      link.className = 'btn btn-primary';
      link.textContent = '打开本机服务';
      els['catalog-error-actions'].replaceChildren(link);
      els['catalog-error-msg'].textContent = '请从资料中心的网站入口访问，或在项目目录启动本机服务后打开。';
      els['catalog-retry'].hidden = true;
      showState('error');
      return;
    }
    showState('loading');
    els['result-count'].textContent = '';
    fetch('./pages.json', { cache: 'no-cache' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + res.statusText);
        return res.json();
      })
      .then(function (data) {
        state.catalog = validateCatalog(data);
        indexPages();
        buildFilterControls();
        renderTemplateChoices();
        renderGrid();
        renderDeck(); // 清单中的标题/缺失标记随目录刷新
      })
      .catch(function (e) {
        console.error('[pages-studio] 页面库加载失败', e);
        state.catalog = null;
        state.pageById.clear();
        state.groupByPageId.clear();
        els.recommendations.hidden = true;
        els['filter-recommendation-mode'].hidden = true;
        setFilterMode(false);
        els['empty-recommendations'].hidden = true;
        els['catalog-error-msg'].textContent = '无法读取页面库（' + e.message + '）。请确认服务已启动且清单已生成。';
        showState('error');
        renderDeck();
      });
  }

  function renderTemplateChoices() {
    var choices = els['recommendation-list'];
    choices.replaceChildren();
    var templates = state.catalog.templates;
    templates.forEach(function (template) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-small recommendation-option';
      button.dataset.recommendationId = template.id;
      button.textContent = template.shortTitle || template.title;
      button.setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-controls', 'page-grid');
      choices.appendChild(button);
    });
    els['filter-recommendation-mode'].hidden = templates.length === 0;
    els['empty-recommendations'].hidden = templates.length === 0;
    setFilterMode(templates.length > 0 && state.filters.source === 'all' && state.filters.tag === 'all');
  }

  function setFilterMode(showRecommendations) {
    els['filter-page-mode'].setAttribute('aria-pressed', String(!showRecommendations));
    els['filter-recommendation-mode'].setAttribute('aria-pressed', String(showRecommendations));
    els['filter-fields'].hidden = showRecommendations;
    els['recommendation-list'].hidden = !showRecommendations;
    if (!showRecommendations) revealSelectedTag();
  }

  function templateById(id) {
    return state.catalog && state.catalog.templates.find(function (template) { return template.id === id; });
  }

  function selectRecommendation(id) {
    var template = id === state.filters.template ? null : templateById(id);
    setFilter(Object.assign({}, DEFAULT_FILTERS, { template: template ? template.id : '' }));
    els['filter-tag-search'].value = '';
    syncFilterControls();
    closePopover(els['filter-tools'], !template);
    if (template) els['recommendation-title'].focus({ preventScroll: true });
    announce(template ? '已筛选「' + template.title + '」，共 ' + pagesForTemplate(template).length + ' 页' : '已清除方案筛选');
  }

  function deploymentAvailable() {
    return LOCAL_DEPLOYMENT_PAGES.every(function (id) { return state.pageById.has(id); });
  }

  function deploymentIncluded() {
    return deploymentAvailable() && LOCAL_DEPLOYMENT_PAGES.every(function (id) { return state.deck.pages.includes(id); });
  }

  function withLocalDeployment(pages) {
    var result = pages.slice();
    var index = result.findIndex(function (id) { return LOCAL_DEPLOYMENT_PAGES.includes(id); });
    if (index < 0) {
      index = result.findIndex(function (id) {
        var page = state.pageById.get(id);
        return id === 'studio-sms-delivery' || id === 'umc-sec-cases' || id === 'corp-sec-clients' ||
          (page && (page.category === 'case' || page.category === 'end'));
      });
    }
    if (index < 0) index = result.length;
    // Keep existing pages in place and insert only the missing parts of the product.
    LOCAL_DEPLOYMENT_PAGES.forEach(function (id) {
      var existing = result.indexOf(id);
      if (existing >= 0) index = Math.max(index, existing + 1);
      else result.splice(index++, 0, id);
    });
    return result;
  }

  function pagesForTemplate(template) {
    return deploymentIncluded() ? withLocalDeployment(template.pages) : template.pages;
  }

  function deploymentCapacityError() {
    if (!deploymentAvailable()) return 'GMP 产品页尚未加载';
    var missing = LOCAL_DEPLOYMENT_PAGES.filter(function (id) { return !state.deck.pages.includes(id); });
    var remaining = MAX_PAGES - state.deck.pages.length;
    if (missing.length && remaining < missing.length) {
      return '本地化部署需要 ' + missing.length + ' 个空位，方案还剩 ' + remaining + ' 个';
    }
    return '';
  }

  function toggleLocalDeployment() {
    if (!deploymentAvailable()) return;
    if (deploymentIncluded()) {
      rememberDeck();
      state.replaceIndex = null;
      var before = state.deck.pages.length;
      state.deck.pages = state.deck.pages.filter(function (id) { return !LOCAL_DEPLOYMENT_PAGES.includes(id); });
      var removed = before - state.deck.pages.length;
      finishDeckChange();
      var removeMsg = '已移除 ' + removed + ' 页本地化部署产品';
      toast(removeMsg, { action: { label: '撤销', testid: 'toast-undo', fn: undoDeck } });
      announce(removeMsg);
      return;
    }
    var capError = deploymentCapacityError();
    if (capError) {
      toast(capError, { type: 'error' });
      announce(capError);
      return;
    }
    state.replaceIndex = null;
    var pages = withLocalDeployment(state.deck.pages);
    var count = pages.length - state.deck.pages.length;
    rememberDeck();
    state.deck.pages = pages;
    finishDeckChange();
    var message = '已加入 ' + count + ' 页本地化部署产品';
    toast(message, {type: 'success'});
    announce(message);
  }

  function updateRecommendation(template, pages) {
    els['recommendation-list'].querySelectorAll('[data-recommendation-id]').forEach(function (button) {
      button.setAttribute('aria-pressed', String(Boolean(template && template.id === button.dataset.recommendationId)));
    });
    els.recommendations.hidden = !template;
    if (!template) return;
    els['recommendation-title'].textContent = template.title;
    els['recommendation-summary'].textContent = template.summary || '';
    els['recommendation-summary'].hidden = !template.summary;
    var apply = els['apply-recommendation'];
    apply.textContent = '套用整套 · ' + pages.length + ' 页';
    apply.disabled = pages.length > MAX_PAGES;
    apply.title = apply.disabled ? '加上本地化部署后超过 ' + MAX_PAGES + ' 页' : '';
  }

  function applyTemplate(template) {
    if (!template) return false;
    var pages = pagesForTemplate(template);
    if (pages.length > MAX_PAGES) return false;
    rememberDeck();
    restoreDeck({title: template.title, pages: pages.slice(), fields: {project: template.title, date: todayDateStr()}});
    els['deck-list'].parentElement.scrollTop = 0;
    var message = '已套用「' + template.title + '」，共 ' + pages.length + ' 页';
    toast(message, {type: 'success'});
    announce(message);
    return true;
  }

  function coverFieldsHash(page) {
    if (!page || !Array.isArray(page.fields) || !page.fields.length) return '';
    var params = new URLSearchParams();
    page.fields.forEach(function (key) {
      var val = state.deck.fields && state.deck.fields[key];
      if (typeof val === 'string' && val) params.set(key, val);
    });
    return params.toString();
  }

  function syncCoverLivePreview(cover) {
    var stage = els['cover-live-stage'];
    if (!stage || !cover) return;
    Array.prototype.forEach.call(stage.querySelectorAll('[data-live-field]'), function (el) {
      var key = el.dataset.liveField;
      var val = (state.deck.fields && typeof state.deck.fields[key] === 'string') ? state.deck.fields[key] : '';
      if (key === 'project') {
        el.textContent = val || '客户汇报';
        el.hidden = false;
      } else {
        el.textContent = val;
        el.hidden = !val;
      }
    });
  }

  function syncFields() {
    els['deck-fields'].querySelectorAll('input[data-deck-field]').forEach(function (input) {
      input.value = state.deck.fields[input.dataset.deckField] || '';
    });
    var cover = coverPageWithFields();
    if (cover) syncCoverLivePreview(cover);
  }

  /* ---------------- 筛选控件 ---------------- */

  function categories() {
    var cats = state.catalog.categories;
    if (cats.length) return cats;
    var seen = new Map();
    state.catalog.pages.forEach(function (p) {
      var c = p.category || 'other';
      if (!seen.has(c)) seen.set(c, { id: c, label: c });
    });
    return Array.from(seen.values());
  }

  function catLabel(id) {
    var found = categories().filter(function (c) { return c.id === id; })[0];
    return found ? (found.label || found.id) : (id || '未分类');
  }

  function sourceOf(p) {
    return (p.source && typeof p.source.deck === 'string') ? p.source.deck : '未知来源';
  }

  function buildFilterControls() {
    var pages = state.catalog.pages;

    // 分类按钮
    var list = els['cat-list'];
    Array.prototype.slice.call(list.querySelectorAll('li[data-dynamic]')).forEach(function (li) { li.remove(); });
    categories().forEach(function (c) {
      var li = document.createElement('li');
      li.dataset.dynamic = '1';
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cat-item';
      btn.dataset.testid = 'filter-category';
      btn.dataset.category = c.id;
      if (c.id === 'industry') {
        var star = document.createElement('span');
        star.className = 'category-star';
        star.setAttribute('aria-hidden', 'true');
        star.textContent = '★';
        btn.appendChild(star);
      }
      var label = document.createElement('span');
      label.className = 'cat-label';
      label.textContent = c.label || c.id;
      btn.appendChild(label);
      li.appendChild(btn);
      list.appendChild(li);
    });

    // 来源
    var sources = [];
    var seenSrc = new Set();
    pages.forEach(function (p) {
      var s = sourceOf(p);
      if (!seenSrc.has(s)) { seenSrc.add(s); sources.push(s); }
    });
    sources.sort();
    fillFilterOptions(els['filter-source'], sources, '全部来源');

    // 标签
    var tags = new Set();
    pages.forEach(function (p) {
      if (Array.isArray(p.tags)) {
        p.tags.forEach(function (t) { if (typeof t === 'string' && t) tags.add(t); });
      }
    });
    fillFilterOptions(els['filter-tag'], Array.from(tags).sort(), '全部标签');
    els['filter-tag-search'].disabled = false;

    // 用 URL 中的值还原控件（非法值回落到 all）
    if (!categories().some(function (c) { return c.id === state.filters.category; })) {
      state.filters.category = 'all';
    }
    if (sources.indexOf(state.filters.source) < 0) state.filters.source = 'all';
    if (!tags.has(state.filters.tag) && state.filters.tag !== 'all') state.filters.tag = 'all';
    if (!templateById(state.filters.template)) state.filters.template = '';

    syncFilterControls();
    writeQuery();
  }

  function syncSearchBox() {
    var hasValue = Boolean(els['filter-search'].value);
    els['search-clear'].hidden = !hasValue;
    els['filter-search'].parentElement.classList.toggle('has-value', hasValue);
  }

  function syncFilterControls() {
    els['filter-search'].value = state.filters.q;
    ['source', 'tag'].forEach(function (key) {
      els['filter-' + key].querySelectorAll('input').forEach(function (option) {
        option.checked = option.value === state.filters[key];
      });
    });
    filterTagOptions();
    syncSearchBox();
    syncCategoryActive();
  }

  function fillFilterOptions(list, values, allLabel) {
    var options = document.createDocumentFragment();
    ['all'].concat(values).forEach(function (value) {
      var option = document.createElement('label');
      option.className = 'filter-option';
      var radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = list.id;
      radio.value = value;
      var label = document.createElement('span');
      label.textContent = value === 'all' ? allLabel : value;
      option.append(radio, label);
      options.appendChild(option);
    });
    list.replaceChildren(options);
  }

  function filterTagOptions() {
    var query = els['filter-tag-search'].value.trim().toLowerCase();
    var found = false;
    els['filter-tag'].querySelectorAll('input').forEach(function (radio) {
      var allTags = radio.value === 'all';
      var matches = !allTags && radio.value.toLowerCase().includes(query);
      if (matches) found = true;
      radio.parentElement.hidden = !allTags && !radio.checked && !matches;
    });
    els['filter-tag-empty'].hidden = !query || found;
  }

  function revealSelectedTag() {
    var list = els['filter-tag'];
    var checked = list.querySelector('input:checked');
    if (!checked || !list.clientHeight) return;
    var option = checked.parentElement;
    var top = option.offsetTop;
    var bottom = top + option.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }

  function syncCategoryActive() {
    var btns = els['cat-list'].querySelectorAll('[data-category]');
    Array.prototype.forEach.call(btns, function (b) {
      var active = b.dataset.category === state.filters.category &&
        (state.filters.category !== 'all' || !state.filters.template);
      b.classList.toggle('is-active', active);
      if (active) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    });
  }

  /* ---------------- 页面库网格 ---------------- */

  function applyFilters(templatePages) {
    var f = state.filters;
    var terms = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    var pages = templatePages ? templatePages.map(function (id) { return state.pageById.get(id); }).filter(Boolean) : state.catalog.pages;
    return pages.filter(function (p) {
      if (f.category !== 'all' && (p.category || 'other') !== f.category) return false;
      if (f.source !== 'all' && sourceOf(p) !== f.source) return false;
      if (f.tag !== 'all' && !(Array.isArray(p.tags) && p.tags.indexOf(f.tag) >= 0)) return false;
      if (!terms.length) return true;
      var searchText = [p.title, p.id, sourceOf(p), p.source && p.source.slideId, p.industry]
        .concat(p.tags || []).join(' ').toLowerCase();
      return terms.every(function (term) { return searchText.includes(term); });
    });
  }

  function buildPageThumb(p) {
    var thumb = document.createElement('button');
    thumb.type = 'button';
    thumb.className = 'card-thumb';
    thumb.dataset.testid = 'preview-page';
    thumb.setAttribute('aria-label', '预览页面：' + (p.title || p.id));
    var thumbUrl = pageThumbUrl(p);
    if (thumbUrl) {
      var img = new Image();
      img.loading = 'lazy';
      img.decoding = 'async';
      img.alt = '';
      img.draggable = false;
      img.src = thumbUrl;
      img.addEventListener('error', function () {
        img.replaceWith(thumbFallback(p));
      });
      thumb.appendChild(img);
    } else {
      thumb.appendChild(thumbFallback(p));
    }
    thumb.addEventListener('click', function () { openPagePreview(p); });
    return thumb;
  }

  function buildCard(p) {
    var card = document.createElement('article');
    card.className = 'card';
    card.dataset.testid = 'page-card';
    card.dataset.pageId = p.id;
    card.appendChild(buildPageThumb(p));
    var source = sourceOf(p) + (p.source && p.source.slideId ? ' · ' + p.source.slideId : '');
    buildCardBody(card, p.id, p.title || p.id, catLabel(p.category) + ' · ' + source);
    return card;
  }

  function buildGroupCard(group) {
    var card = document.createElement('article');
    card.className = 'card card-group';
    card.dataset.testid = 'page-group';
    card.dataset.groupId = group.id;

    var pages = document.createElement('ol');
    pages.className = 'group-pages';
    var titlePrefix = group.title + ' · ';
    group.pages.forEach(function (id, index) {
      var page = state.pageById.get(id);
      var item = document.createElement('li');
      var thumb = buildPageThumb(page);
      var caption = document.createElement('span');
      caption.className = 'group-page-title';
      var pageTitle = pageTitleOf(id);
      caption.textContent = (index + 1) + '. ' + (pageTitle.startsWith(titlePrefix) ? pageTitle.slice(titlePrefix.length) : pageTitle);
      thumb.appendChild(caption);
      item.appendChild(thumb);
      pages.appendChild(item);
    });
    card.appendChild(pages);
    buildCardBody(card, group.pages[0], group.title, '行业场景 · ' + group.pages.length + ' 页', true);
    return card;
  }

  function buildCardBody(card, id, titleText, metadata, grouped) {
    var body = document.createElement('div');
    body.className = 'card-body';
    var heading = document.createElement('h3');
    heading.className = 'card-title';
    heading.dataset.testid = 'page-card-title';
    if (grouped) heading.appendChild(icon('layers'));
    heading.append(titleText);
    heading.title = titleText;

    var meta = document.createElement('p');
    meta.className = 'card-meta';
    meta.textContent = metadata;
    meta.title = metadata;

    var picked = document.createElement('span');
    picked.className = 'card-picked';
    picked.hidden = true;

    var add = document.createElement('button');
    add.type = 'button';
    add.className = 'card-add';
    add.dataset.testid = grouped ? 'add-group' : 'add-page';
    add.dataset.memberId = id;
    add.append(icon('plus'), document.createElement('span'));
    body.append(heading, meta, add);
    card.append(body, picked);
  }

  function thumbFallback(p) {
    var d = document.createElement('span');
    d.className = 'thumb-fallback';
    d.textContent = '缩略图缺失 · ' + p.id;
    return d;
  }

  function renderActiveFilters(template) {
    var bar = els['active-filters'];
    bar.textContent = '';
    var chips = [];
    if (state.filters.q) {
      chips.push({ label: '关键词：' + state.filters.q, patch: { q: '' } });
    }
    if (state.filters.source !== 'all') {
      chips.push({ label: '来源：' + state.filters.source, patch: { source: 'all' } });
    }
    if (state.filters.tag !== 'all') {
      chips.push({ label: '标签：' + state.filters.tag, patch: { tag: 'all' } });
    }
    if (template) {
      chips.push({ label: '方案：' + (template.shortTitle || template.title), patch: { template: '' } });
    }
    bar.hidden = chips.length === 0;
    if (!chips.length) return;
    chips.forEach(function (chip) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'filter-chip';
      btn.setAttribute('aria-label', '移除筛选 ' + chip.label);
      btn.append(chip.label, icon('x'));
      btn.addEventListener('click', function () {
        setFilter(chip.patch);
        syncFilterControls();
      });
      bar.appendChild(btn);
    });
    if (chips.length > 1) {
      var reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'filter-chip-reset';
      reset.textContent = '清空全部';
      reset.addEventListener('click', clearFilters);
      bar.appendChild(reset);
    }
  }

  function renderGrid() {
    if (!state.catalog) return;
    var template = templateById(state.filters.template);
    var templatePages = template ? pagesForTemplate(template) : null;
    updateRecommendation(template, templatePages);
    var total = state.catalog.pages.length;
    if (!total) { showState('libraryEmpty'); els['result-count'].textContent = ''; return; }

    var list = applyFilters(templatePages);
    els['page-grid'].textContent = '';
    var frag = document.createDocumentFragment();
    var shownGroups = new Set();
    var matchedPages = 0;
    var previewOrder = [];
    list.forEach(function (p) {
      var group = state.groupByPageId.get(p.id);
      if (!group) {
        frag.appendChild(buildCard(p));
        matchedPages += 1;
        previewOrder.push(p.id);
      } else if (!shownGroups.has(group.id)) {
        shownGroups.add(group.id);
        frag.appendChild(buildGroupCard(group));
        matchedPages += group.pages.length;
        group.pages.forEach(function (gid) { previewOrder.push(gid); });
      }
    });
    state.previewOrder = previewOrder;
    els['page-grid'].appendChild(frag);

    showState(list.length ? 'grid' : 'filterEmpty');
    els['result-count'].textContent = filtersActive() ? '匹配 ' + matchedPages + ' 页' : total + ' 页';
    els['result-count'].title = '匹配 ' + matchedPages + ' 页，共 ' + total + ' 页';
    els['filter-clear'].hidden = !filtersActive();
    els['filter-tools'].classList.toggle('has-filters', Boolean(template) || state.filters.source !== 'all' || state.filters.tag !== 'all');
    renderActiveFilters(template);
    els['page-grid'].parentElement.scrollTop = 0;
    updateCardControls();
  }

  function updateCardControls() {
    var counts = new Map();
    state.deckEntries.forEach(function (entry) {
      var key = entry.group || entry.id;
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    els['page-grid'].querySelectorAll('.card').forEach(function (card) {
      var add = card.querySelector('[data-testid="add-page"], [data-testid="add-group"]');
      var id = add.dataset.memberId;
      var group = state.groupByPageId.get(id);
      var count = counts.get(group || id) || 0;
      var picked = card.querySelector('.card-picked');
      picked.textContent = count > 1 ? '已加入 ' + count + ' 次' : '已加入';
      picked.hidden = count === 0;
      card.classList.toggle('is-picked', count > 0);
      updateAddButton(add, id);
      if (count) add.setAttribute('aria-description', picked.textContent);
      else add.removeAttribute('aria-description');
    });
  }

  function addError(group) {
    if (state.replaceIndex !== null) return group ? '请先结束单页替换，再加入卡片组' : '';
    var remaining = MAX_PAGES - state.deck.pages.length;
    if (group && remaining < group.pages.length) {
      return '整组需要 ' + group.pages.length + ' 个空位，方案还剩 ' + remaining + ' 个';
    }
    return remaining < 1 ? '一个方案最多 ' + MAX_PAGES + ' 页' : '';
  }

  function updateAddButton(button, id) {
    var group = state.groupByPageId.get(id);
    var replacing = state.replaceIndex !== null;
    var label = group ? '整组加入' : (replacing ? '替换第 ' + (state.replaceIndex + 1) + ' 页' : '加入方案');
    var error = addError(group);
    if (button.classList.contains('card-add')) button.lastElementChild.textContent = replacing && !group ? '替换' : '添加';
    else button.textContent = label;
    button.setAttribute('aria-label', label + '：' + (group ? group.title : pageTitleOf(id)));
    button.title = error || label;
    button.disabled = !!error;
  }

  /* ---------------- 组装清单 ---------------- */

  function coverPageWithFields() {
    return state.deck.pages.map(function (id) { return state.pageById.get(id); }).find(function (p) {
      return p && Array.isArray(p.fields) && p.fields.length;
    });
  }

  function updateActionStates() {
    var n = state.deck.pages.length;
    var missing = state.catalog ? state.deck.pages.filter(function (id) { return !state.pageById.has(id); }).length : 0;
    var blockExport = !n || !state.catalog || missing > 0 || state.exporting;
    els['deck-count'].textContent = String(n);
    els['deck-count-toggle'].textContent = String(n);
    els['deck-empty'].hidden = n > 0;
    els['deck-list'].hidden = n === 0;
    els['deck-hint'].hidden = n === 0;
    var canPdf = !blockExport && ['api', 'print'].includes(state.exportMode);
    els['export-pdf'].disabled = !canPdf;
    els['export-pptx'].disabled = blockExport || !state.pptxExport;
    els['print-fallback'].disabled = blockExport;
    els['deck-preview-export'].disabled = !canPdf;
    els['deck-preview-export-label'].textContent = state.exportMode === 'print' ? '打印 / 另存 PDF' : '导出 PDF';
    els['export-label'].textContent = state.exporting ? '导出中…' : '导出';
    els['export-toggle'].setAttribute('aria-busy', String(state.exporting));
    var exportHelp = els['export-help'];
    exportHelp.textContent = missing ? '先替换或跳过缺失页面。' :
      (!n && state.catalog ? '加入页面后可导出。' : '');
    exportHelp.hidden = !exportHelp.textContent;
    els['preview-deck'].disabled = !n || !state.catalog;
    els['export-json'].disabled = n === 0;
    els['import-json'].disabled = !state.catalog;
    els['clear-deck'].disabled = n === 0;
    els['save-scheme'].disabled = n === 0;
    els['deck-undo'].disabled = state.history.length === 0;
    var deployment = els['local-deployment'];
    var available = deploymentAvailable();
    var included = deploymentIncluded();
    var deploymentChanged = deployment.classList.contains('is-included') !== included;
    var capError = deploymentCapacityError();
    deployment.classList.toggle('is-included', included);
    deployment.disabled = !available;
    deployment.setAttribute('aria-pressed', String(included));
    deployment.title = included ? '已加入当前方案，点击可移除本地化部署' :
      (capError || '自动补入业务介绍章节：GMP 产品介绍、功能和部署架构');
    deployment.setAttribute('aria-label', included ? '本地化部署已加入当前方案' : '本地化部署');
    els['local-deployment-mark'].textContent = included ? '✓' : '+';
    if (deploymentChanged && templateById(state.filters.template)) renderGrid();
    var cover = coverPageWithFields();
    els['deck-fields'].hidden = !cover;
    if (cover) {
      els['deck-fields'].querySelectorAll('.field').forEach(function (row) {
        var input = row.querySelector('input[data-deck-field]');
        row.hidden = input ? cover.fields.indexOf(input.dataset.deckField) < 0 : false;
      });
    }
    syncCoverLivePreview(cover);
    var issue = els['deck-issue'];
    issue.textContent = missing ? '有 ' + missing + ' 页缺失。替换或跳过后可导出演示。' : '';
    issue.hidden = !issue.textContent;
  }

  function deckEntries() {
    var entries = [];
    var pages = state.deck.pages;
    for (var start = 0; start < pages.length;) {
      var id = pages[start];
      var group = state.groupByPageId.get(id);
      var count = 1;
      if (group) {
        var firstMismatch = group.pages.findIndex(function (member, offset) { return pages[start + offset] !== member; });
        if (firstMismatch < 0) count = group.pages.length;
        else if (group.legacyPageCount && firstMismatch >= group.legacyPageCount) count = group.legacyPageCount;
        else group = null;
      }
      entries.push({ id: id, group: group, start: start, count: count });
      start += count;
    }
    return entries;
  }

  function buildDeckItem(entry, i) {
    var id = entry.id;
    var group = entry.group;
    var p = state.pageById.get(id);
    var titleText = group ? group.title : (p ? p.title || id : id);
    var pageNumber = entry.start + 1;
    var position = group && entry.count > 1 ? '第 ' + pageNumber + '–' + (entry.start + entry.count) + ' 页' : '第 ' + pageNumber + ' 页';
    var itemLabel = group ? '「' + group.title + '」卡片组' : position;
    var li = document.createElement('li');
    li.className = 'deck-item' + (group ? ' is-group' : '') + (state.catalog && !p ? ' is-missing' : '');
    li.dataset.testid = 'deck-item';
    li.dataset.index = String(i);
    li.dataset.pageId = id;
    if (group) li.dataset.groupId = group.id;
    li.draggable = true;
    li.tabIndex = 0;
    li.setAttribute('aria-label', position + '：' + titleText + (group ? '卡片组' : ''));

    var entryBody = document.createElement('div');
    entryBody.className = 'deck-entry';
    var drag = document.createElement('span');
    drag.className = 'deck-drag';
    drag.setAttribute('aria-hidden', 'true');
    drag.appendChild(icon('grip-vertical'));
    var members = document.createElement('div');
    members.className = 'deck-members';
    state.deck.pages.slice(entry.start, entry.start + entry.count).forEach(function (memberId, offset) {
      members.appendChild(buildDeckMember(memberId, entry.start + offset));
    });

    var meta = document.createElement('div');
    meta.className = 'deck-meta';
    var title = document.createElement('span');
    title.className = 'deck-item-title';
    title.textContent = titleText;
    title.title = titleText;
    var sub = document.createElement('span');
    sub.className = 'deck-item-sub';
    sub.textContent = group ? '行业场景 · ' + entry.count + ' 页' :
      (p ? catLabel(p.category) + ' · ' + sourceOf(p) : (state.catalog ? '页面缺失' : '等待页面库'));
    meta.appendChild(title);
    meta.appendChild(sub);

    var tools = document.createElement('details');
    tools.className = 'deck-item-tools';
    tools.setAttribute('name', 'page-actions');
    var toggle = document.createElement('summary');
    toggle.className = 'icon-btn deck-item-toggle';
    toggle.dataset.testid = 'item-actions';
    toggle.setAttribute('aria-label', itemLabel + '操作');
    toggle.title = itemLabel + '操作';
    toggle.appendChild(icon('ellipsis'));
    var actions = document.createElement('div');
    actions.className = 'deck-actions';
    actions.appendChild(rowButton('arrow-up', '上移', itemLabel, 'move-up', 'up', i === 0));
    actions.appendChild(rowButton('arrow-down', '下移', itemLabel, 'move-down', 'down', i === state.deckEntries.length - 1));
    if (p || !state.catalog) {
      actions.appendChild(rowButton('copy', '复制', itemLabel, 'duplicate-item', 'dup', state.deck.pages.length + entry.count > MAX_PAGES));
      actions.appendChild(rowButton('trash-2', '移除', itemLabel, 'remove-item', 'remove'));
    } else {
      var recovery = document.createElement('div');
      recovery.className = 'deck-missing-actions';
      ['替换', '跳过'].forEach(function (label, index) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-small';
        button.textContent = label;
        button.dataset.act = index ? 'remove' : 'replace';
        button.setAttribute('aria-label', label + '缺失的' + position);
        recovery.appendChild(button);
      });
      meta.appendChild(recovery);
    }
    entryBody.append(drag, members, meta);
    tools.append(toggle, actions);
    li.append(entryBody, tools);
    return li;
  }

  function buildDeckMember(id, index) {
    var p = state.pageById.get(id);
    var member = document.createElement('div');
    member.className = 'deck-member';
    var no = document.createElement('span');
    no.className = 'deck-no';
    no.textContent = String(index + 1);
    var thumb = document.createElement(p ? 'button' : 'span');
    thumb.className = 'deck-thumb';
    if (p) {
      thumb.type = 'button';
      thumb.dataset.act = 'preview';
      thumb.dataset.previewIndex = String(index);
      thumb.setAttribute('aria-label', '预览第 ' + (index + 1) + ' 页：' + pageTitleOf(id));
      var url = pageThumbUrl(p);
      if (url) {
        var img = new Image();
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.draggable = false;
        img.src = url;
        img.addEventListener('error', function () { img.remove(); }, {once: true});
        thumb.appendChild(img);
      }
    }
    member.append(no, thumb);
    return member;
  }

  function rowButton(iconName, label, itemLabel, testid, act, disabled) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-small' + (act === 'remove' ? ' btn-danger-ghost' : '');
    b.dataset.testid = testid;
    b.dataset.act = act;
    b.setAttribute('aria-label', label + itemLabel);
    b.append(icon(iconName), label);
    b.disabled = !!disabled;
    return b;
  }

  function renderDeck(focusSpec) {
    state.deckEntries = deckEntries();
    var list = els['deck-list'];
    list.textContent = '';
    var frag = document.createDocumentFragment();
    state.deckEntries.forEach(function (entry, i) { frag.appendChild(buildDeckItem(entry, i)); });
    list.appendChild(frag);
    renderInsertControls();
    updateCardControls();
    updateActionStates();

    if (focusSpec) {
      var items = list.children;
      var idx = Math.min(focusSpec.index, items.length - 1);
      var item = items[idx];
      if (item) {
        var target = focusSpec.act && focusSpec.act !== 'item'
          ? item.querySelector('[data-act="' + focusSpec.act + '"]')
          : item;
        if (target && target.closest('.deck-item-tools')) {
          var tools = target.closest('.deck-item-tools');
          tools.open = true;
          if (target.disabled) target = tools.querySelector('summary');
        }
        (target && !target.disabled ? target : item).focus();
      }
    }
  }

  function renderInsertControls() {
    var select = els['deck-insert'];
    select.replaceChildren(new Option('末尾', ''));
    state.deckEntries.forEach(function (entry) {
      var label = '第 ' + (entry.start + 1) + ' 页之前';
      if (entry.group) label += ' · ' + entry.group.title;
      select.appendChild(new Option(label, String(entry.start)));
    });
    select.value = state.insertIndex === null ? '' : String(state.insertIndex);
    select.disabled = state.replaceIndex !== null;
    els['insert-tools'].hidden = !state.catalog || !state.deck.pages.length;
    updatePlacementGuide();
  }

  function updatePlacementGuide() {
    var replacing = state.replaceIndex !== null;
    var index = replacing ? state.replaceIndex : state.insertIndex;
    els['placement-guide'].hidden = index === null;
    els['placement-label'].textContent = index === null ? '' :
      (replacing ? '请选择单页替换第 ' + (index + 1) + ' 页' : '下一次添加将插入第 ' + (index + 1) + ' 页前');
    els['placement-cancel'].textContent = replacing ? '取消替换' : '加到末尾';
  }

  function chooseReplacement(index) {
    state.replaceIndex = index;
    renderInsertControls();
    updateCardControls();
    updateActionStates();
    if (index !== null) {
      if (document.body.classList.contains('panel-open')) setPanelOpen(false);
      els['filter-search'].focus();
      els['placement-guide'].parentElement.scrollTop = 0;
    }
  }

  function focusItem(i) {
    var items = els['deck-list'].children;
    if (!items.length) return;
    var idx = Math.max(0, Math.min(i, items.length - 1));
    items[idx].focus();
  }

  function pageTitleOf(id) {
    var p = state.pageById.get(id);
    return p ? (p.title || p.id) : id;
  }

  function addPage(id) {
    if (!state.pageById.has(id)) return false;
    var group = state.groupByPageId.get(id);
    var error = addError(group);
    if (error) {
      toast(error, { type: 'error' });
      return false;
    }
    var hadCover = Boolean(coverPageWithFields());
    var replacing = state.replaceIndex !== null;
    var index = replacing ? state.replaceIndex : (state.insertIndex ?? state.deck.pages.length);
    rememberDeck();
    state.deck.pages.splice(index, replacing ? 1 : 0, ...(group ? group.pages : [id]));
    if (!hadCover && coverPageWithFields()) {
      var changedFields = false;
      if (!state.deck.fields.date) {
        state.deck.fields.date = todayDateStr();
        changedFields = true;
      }
      if (!state.deck.fields.project && state.deck.title.trim()) {
        state.deck.fields.project = state.deck.title.trim().slice(0, 60);
        changedFields = true;
      }
      if (changedFields) syncFields();
    }
    finishDeckChange();
    var msg = group ? '已加入「' + group.title + '」整组，共 ' + group.pages.length + ' 页' :
      (replacing ? '已替换' : '已加入') + '第 ' + (index + 1) + ' 页：' + pageTitleOf(id);
    if (group || replacing) toast(msg, {type: 'success'});
    announce(msg);
    return true;
  }

  function moveItem(from, to, focusAct) {
    var entry = state.deckEntries[from];
    var target = state.deckEntries[to];
    if (!entry || !target || from === to) return;
    var destination = from < to ? target.start + target.count - entry.count : target.start;
    rememberDeck();
    var moved = state.deck.pages.splice(entry.start, entry.count);
    state.deck.pages.splice(destination, 0, ...moved);
    finishDeckChange({ index: to, act: focusAct || 'item' });
    announce((entry.group ? entry.group.title + '卡片组' : '第 ' + (entry.start + 1) + ' 页') + '已移至第 ' + (destination + 1) + ' 页');
  }

  function duplicateItem(i) {
    var entry = state.deckEntries[i];
    if (state.deck.pages.length + entry.count > MAX_PAGES) {
      toast('一个方案最多 ' + MAX_PAGES + ' 页，无法复制', { type: 'error' });
      return;
    }
    rememberDeck();
    var end = entry.start + entry.count;
    state.deck.pages.splice(end, 0, ...state.deck.pages.slice(entry.start, end));
    finishDeckChange({ index: i + 1, act: 'dup' });
    announce('已复制' + (entry.group ? entry.group.title + '卡片组' : '第 ' + (entry.start + 1) + ' 页'));
  }

  function removeItem(i) {
    var entry = state.deckEntries[i];
    rememberDeck();
    state.deck.pages.splice(entry.start, entry.count);
    finishDeckChange({index: i});
    if (!state.deck.pages.length) els['deck-undo'].focus();
    var msg = '已移除「' + (entry.group ? entry.group.title + '卡片组' : pageTitleOf(entry.id)) + '」';
    toast(msg);
    announce(msg);
  }

  function clearDeck() {
    var n = state.deck.pages.length;
    if (!n) return;
    rememberDeck();
    state.deck.pages = [];
    finishDeckChange();
    els['deck-tools'].open = false;
    els['deck-undo'].focus();
    announce('已清空全部 ' + n + ' 页');
  }

  /* ---------------- 拖拽排序 ---------------- */

  function clearDropMarks() {
    var marked = els['deck-list'].querySelectorAll('.drop-before, .drop-after');
    Array.prototype.forEach.call(marked, function (el) {
      el.classList.remove('drop-before', 'drop-after');
    });
  }

  function onDragStart(e) {
    var li = e.target.closest('.deck-item');
    if (!li) return;
    state.dragIndex = Number(li.dataset.index);
    li.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', String(state.dragIndex)); } catch (err) { /* noop */ }
  }

  function onDragOver(e) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    clearDropMarks();
    var li = e.target.closest('.deck-item');
    if (li) {
      var r = li.getBoundingClientRect();
      var after = e.clientY > r.top + r.height / 2;
      li.classList.add(after ? 'drop-after' : 'drop-before');
    }
  }

  function onDrop(e) {
    e.preventDefault();
    clearDropMarks();
    if (state.dragIndex == null) return;
    var from = state.dragIndex;
    state.dragIndex = null;
    var li = e.target.closest('.deck-item');
    var to;
    if (li) {
      var r = li.getBoundingClientRect();
      var after = e.clientY > r.top + r.height / 2;
      to = Number(li.dataset.index) + (after ? 1 : 0);
    } else {
      to = state.deckEntries.length;
    }
    if (to > from) to -= 1;
    if (to !== from) moveItem(from, to);
  }

  function onDragEnd() {
    state.dragIndex = null;
    clearDropMarks();
    var dragging = els['deck-list'].querySelectorAll('.dragging');
    Array.prototype.forEach.call(dragging, function (el) { el.classList.remove('dragging'); });
  }

  /* ---------------- 键盘排序（Alt+↑/↓ 移动，↑/↓ 移动焦点） ---------------- */

  function onDeckKeydown(e) {
    var li = e.target.closest('.deck-item');
    if (!li) return;
    var i = Number(li.dataset.index);
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      moveItem(i, i + (e.key === 'ArrowUp' ? -1 : 1));
    } else if (!e.altKey && e.key === 'ArrowUp') {
      e.preventDefault();
      focusItem(i - 1);
    } else if (!e.altKey && e.key === 'ArrowDown') {
      e.preventDefault();
      focusItem(i + 1);
    }
  }

  /* ---------------- 命名方案（localStorage，仅本浏览器） ---------------- */

  function loadSchemes() {
    var s = lsGet(LS_SCHEMES);
    state.schemes = Object.assign(Object.create(null), s && !Array.isArray(s) && typeof s === 'object' ? s : {});
  }

  function renderSchemes() {
    var ul = els['scheme-list'];
    ul.textContent = '';
    var names = Object.keys(state.schemes).filter(function (name) {
      return state.schemes[name] && Array.isArray(state.schemes[name].pages);
    }).sort(function (a, b) {
      return String(state.schemes[b].savedAt || '').localeCompare(String(state.schemes[a].savedAt || ''));
    });
    if (!names.length) {
      var empty = document.createElement('li');
      empty.className = 'scheme-empty';
      empty.textContent = '暂无命名方案。调整好页序后可「另存当前方案」。';
      ul.appendChild(empty);
      return;
    }
    names.forEach(function (name) {
      var sch = state.schemes[name];
      var li = document.createElement('li');
      li.className = 'scheme-row';
      li.dataset.testid = 'scheme-row';

      var info = document.createElement('div');
      info.className = 'scheme-info';
      var nm = document.createElement('span');
      nm.className = 'scheme-name';
      nm.textContent = name;
      var meta = document.createElement('span');
      meta.className = 'scheme-meta';
      var count = Array.isArray(sch.pages) ? sch.pages.length : 0;
      meta.textContent = count + ' 页 · ' + (sch.savedAt ? dateTimeStr(sch.savedAt) : '未知时间');
      info.appendChild(nm);
      info.appendChild(meta);
      li.appendChild(info);

      var load = document.createElement('button');
      load.type = 'button';
      load.className = 'btn btn-small';
      load.dataset.testid = 'scheme-load';
      load.textContent = '载入';
      load.setAttribute('aria-label', '载入方案 ' + name);
      load.addEventListener('click', function () { loadScheme(name); });
      li.appendChild(load);

      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'icon-btn danger';
      del.dataset.testid = 'scheme-delete';
      del.textContent = '✕';
      del.setAttribute('aria-label', '删除方案 ' + name);
      del.addEventListener('click', function () { deleteScheme(name); });
      li.appendChild(del);

      ul.appendChild(li);
    });
  }

  function saveSchemeAs(name) {
    var existed = Object.prototype.hasOwnProperty.call(state.schemes, name);
    state.schemes[name] = {
      title: state.deck.title || name,
      pages: state.deck.pages.slice(),
      fields: Object.assign({}, state.deck.fields),
      savedAt: new Date().toISOString()
    };
    if (lsSet(LS_SCHEMES, state.schemes)) {
      toast((existed ? '已覆盖保存' : '已保存') + '方案「' + name + '」到当前浏览器', { type: 'success' });
    }
    renderSchemes();
  }

  function loadScheme(name) {
    var sch = state.schemes[name];
    if (!sch || !Array.isArray(sch.pages)) return;
    rememberDeck();
    restoreDeck(storedDeck(sch));
    closePopover(els['deck-tools'], true);
    toast('已载入方案「' + name + '」', {type: 'success'});
    announce('已载入方案 ' + name + '，共 ' + state.deck.pages.length + ' 页');
  }

  function deleteScheme(name) {
    var sch = state.schemes[name];
    if (!sch) return;
    delete state.schemes[name];
    lsSet(LS_SCHEMES, state.schemes);
    renderSchemes();
    toast('已删除方案「' + name + '」', {
      action: {
        label: '撤销', testid: 'toast-undo',
        fn: function () {
          state.schemes[name] = sch;
          lsSet(LS_SCHEMES, state.schemes);
          renderSchemes();
        }
      }
    });
  }

  /* ---------------- JSON 导入 / 导出 ---------------- */

  function deckPayload() {
    return {
      schemaVersion: 1,
      title: state.deck.title.trim() || '未命名方案',
      pages: state.deck.pages.slice(),
      fields: Object.assign({}, state.deck.fields),
      meta: { app: 'pages-studio', savedAt: new Date().toISOString() }
    };
  }

  function exportJson() {
    if (!state.deck.pages.length) {
      toast('方案为空，请先加入页面', { type: 'error' });
      return;
    }
    var payload = deckPayload();
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    downloadBlob(blob, safeFileName(payload.title) + '.deck.json');
    toast('已下载方案 JSON（' + payload.pages.length + ' 页）', { type: 'success' });
  }

  function importJsonFile(file) {
    if (!state.catalog) return;
    if (file.size > 128 * 1024) {
      toast('导入失败：方案文件过大', {type: 'error'});
      return;
    }
    Promise.all([file.text(), getRenderer()]).then(function (results) {
      var data = JSON.parse(results[0]);
      if (data && typeof data === 'object' && !Array.isArray(data) && data.schemaVersion === undefined) data.schemaVersion = 1;
      var deck = results[1].readDeck(data);
      var missing = deck.pages.filter(function (id) { return !state.pageById.has(id); }).length;
      rememberDeck();
      restoreDeck(deck);
      var msg = '已导入 ' + deck.pages.length + ' 页' + (missing ? '，含 ' + missing + ' 页缺失' : '');
      toast(msg);
      announce(msg);
    }).catch(function (e) {
      toast('导入失败：' + e.message, { type: 'error' });
    });
  }

  /* ---------------- 预览 ---------------- */

  var deckPreviewSyncLock = 0;

  function showDialog(dlg) {
    if (dlg.open) return;
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
  }

  function openPagePreview(p) {
    els['page-preview-title'].textContent = p.title || p.id;
    var tags = Array.isArray(p.tags) && p.tags.length ? ' · 标签：' + p.tags.join(' / ') : '';
    var meta = [catLabel(p.category), sourceOf(p) + (p.source && p.source.slideId ? ' / ' + p.source.slideId : ''), p.industry, p.updatedAt];
    els['page-preview-meta'].textContent = meta.filter(Boolean).join(' · ') + tags;
    var previewUrl = new URL(p.file, baseUrl()).href;
    var previewHash = Array.isArray(p.fields) && p.fields.length ? coverFieldsHash(p) : '';
    els['page-preview-frame'].src = previewUrl + (previewHash ? '#' + previewHash : '');
    state.previewPageId = p.id;
    var idx = state.previewOrder.indexOf(p.id);
    var total = state.previewOrder.length;
    els['page-preview-index'].textContent = idx >= 0 ? (idx + 1) + ' / ' + total : '';
    els['page-preview-prev'].disabled = idx <= 0;
    els['page-preview-next'].disabled = idx < 0 || idx >= total - 1;
    updateAddButton(els['page-preview-add'], p.id);
    showDialog(els['page-preview-dialog']);
  }

  function stepPagePreview(delta) {
    var idx = state.previewOrder.indexOf(state.previewPageId);
    if (idx < 0) return;
    var next = state.pageById.get(state.previewOrder[idx + delta]);
    if (next) openPagePreview(next);
  }

  function openDeckPreview(index) {
    if (!state.catalog || !state.deck.pages.length) return;
    var payload = deckPayload();
    getRenderer().then(function (renderer) {
      var pages = renderer.resolveDeckPages(payload, state.catalog, {baseUrl: baseUrl().href, allowMissing: true});
      var startIndex = Math.max(0, Math.min(pages.length - 1, Number(index) || 0));
      els['deck-preview-title'].textContent = payload.title + ' · 共 ' + pages.length + ' 页';
      var body = els['deck-preview-body'];
      var jump = els['deck-preview-jump'];
      body.replaceChildren();
      jump.replaceChildren();
      pages.forEach(function (p, i) {
        var fig = document.createElement('figure');
        fig.className = 'deck-preview-figure';
        var cap = document.createElement('figcaption');
        cap.textContent = p.number + ' / ' + pages.length + ' · ' + p.title;
        fig.appendChild(cap);
        if (p.url) {
          var frame = document.createElement('iframe');
          frame.title = '第 ' + p.number + ' 页：' + p.title;
          frame.loading = i === startIndex ? 'eager' : 'lazy';
          frame.src = p.url;
          fig.appendChild(frame);
        } else {
          var miss = document.createElement('div');
          miss.className = 'deck-preview-missing';
          miss.textContent = '页面缺失：' + p.id;
          fig.appendChild(miss);
        }
        body.appendChild(fig);
        jump.appendChild(new Option('第 ' + p.number + ' 页 · ' + p.title, String(i)));
      });
      showDialog(els['deck-preview-dialog']);
      jump.value = String(startIndex);
      jumpToPreview();
    }).catch(function (error) {
      toast('无法打开预览：' + error.message, {type: 'error'});
    });
  }

  function syncDeckPreviewControls() {
    var total = els['deck-preview-body'].children.length;
    var idx = Number(els['deck-preview-jump'].value) || 0;
    els['deck-preview-prev'].disabled = !total || idx <= 0;
    els['deck-preview-next'].disabled = !total || idx >= total - 1;
  }

  function jumpToPreview() {
    var index = Number(els['deck-preview-jump'].value) || 0;
    var figure = els['deck-preview-body'].children[index];
    deckPreviewSyncLock = Date.now() + 120;
    if (figure) figure.scrollIntoView({block: 'start'});
    syncDeckPreviewControls();
  }

  function stepDeckPreview(delta) {
    var body = els['deck-preview-body'];
    var total = body.children.length;
    if (!total) return;
    var jump = els['deck-preview-jump'];
    var next = Math.max(0, Math.min(total - 1, (Number(jump.value) || 0) + delta));
    jump.value = String(next);
    jumpToPreview();
  }

  function syncDeckPreviewOnScroll() {
    if (Date.now() < deckPreviewSyncLock) return;
    var body = els['deck-preview-body'];
    var figures = body.children;
    if (!figures.length) return;
    var active = 0;
    if (body.scrollTop + body.clientHeight >= body.scrollHeight - 8) {
      active = figures.length - 1;
    } else {
      var anchor = body.scrollTop + body.clientHeight * 0.38;
      var bestDist = Infinity;
      for (var i = 0; i < figures.length; i++) {
        var fig = figures[i];
        var dist = Math.abs(fig.offsetTop + fig.offsetHeight / 2 - anchor);
        if (dist < bestDist) {
          bestDist = dist;
          active = i;
        }
      }
    }
    var nextVal = String(active);
    if (els['deck-preview-jump'].value !== nextVal) {
      els['deck-preview-jump'].value = nextVal;
    }
    syncDeckPreviewControls();
  }

  /* ---------------- 文件导出 ---------------- */

  function setExportMode(mode, pptxExport) {
    state.exportMode = mode;
    state.pptxExport = mode === 'api' && pptxExport === true;
    els['export-pptx'].hidden = !state.pptxExport;
    els['export-pdf'].textContent = mode === 'print' ? '打印 / 另存为 PDF' : '导出 PDF';
    var el = els['export-mode'];
    el.dataset.mode = mode;
    if (mode === 'api') {
      el.textContent = state.pptxExport ? '本机下载 · PPTX 文字可编辑' : '本机下载 PDF';
    } else if (mode === 'print') {
      el.textContent = 'PPTX 下载需要本机服务';
    } else if (mode === 'file') {
      el.textContent = '请通过网站或本机服务打开';
    } else {
      el.textContent = '正在检测导出方式…';
    }
    updateActionStates();
  }

  function checkApi() {
    if (location.protocol === 'file:') {
      setExportMode('file');
      return;
    }
    var ctl = new AbortController();
    var timer = setTimeout(function () { ctl.abort(); }, HEALTH_TIMEOUT_MS);
    fetch('/api/health', { cache: 'no-store', signal: ctl.signal })
      .then(function (res) {
        clearTimeout(timer);
        var ct = res.headers.get('content-type') || '';
        if (!res.ok || ct.indexOf('json') < 0) { setExportMode('print'); return null; }
        return res.json().then(function (j) {
          setExportMode(j && j.pdfExport === true ? 'api' : 'print', j && j.pptxExport);
        });
      })
      .catch(function () {
        clearTimeout(timer);
        setExportMode('print');
      });
  }

  function filenameFromDisposition(disposition) {
    if (!disposition) return null;
    var star = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
    if (star) {
      try { return decodeURIComponent(star[1].trim().replace(/^"|"$/g, '')); } catch (e) { /* fall through */ }
    }
    var plain = /filename="?([^";]+)"?/i.exec(disposition);
    return plain ? plain[1].trim() : null;
  }

  function getRenderer() {
    if (!state.rendererPromise) {
      state.rendererPromise = import('./renderer.js')
        .then(function (m) {
          if (!m || typeof m.buildDeckDocument !== 'function') {
            throw new Error('renderer.js 未导出 buildDeckDocument');
          }
          return m;
        })
        .catch(function (e) {
          state.rendererPromise = null; // 允许重试
          console.error('[pages-studio] renderer 加载失败', e);
          throw new Error('组装器 renderer.js 尚未就绪，请稍后重试');
        });
    }
    return state.rendererPromise;
  }

  function waitDeckReady(w, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var start = Date.now();
      var waitingPromise = false;
      (function poll() {
        if (w.closed) {
          var e = new Error('打印窗口已被关闭');
          e.silent = true;
          reject(e);
          return;
        }
        try {
          var r = w.__deckReady;
          if (r === true || (w.document && w.document.documentElement && w.document.documentElement.dataset.ready === 'true')) {
            resolve();
            return;
          }
          if (!waitingPromise && r && typeof r.then === 'function') {
            waitingPromise = true;
            r.then(function () {
              resolve();
            }, function (err) {
              reject(err || new Error('页面资源渲染失败'));
            });
          }
        } catch (err) { /* 跨域防御 */ }
        if (Date.now() - start > timeoutMs) {
          reject(new Error('等待页面渲染超时（' + Math.round(timeoutMs / 1000) + ' 秒）'));
          return;
        }
        setTimeout(poll, 150);
      })();
    });
  }

  function exportViaApi(payload, format) {
    var btn = els['export-' + format];
    var mime = format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    state.exporting = true;
    setBusy(btn, true, '正在导出…');
    updateActionStates();
    fetch(format === 'pdf' ? '/api/export' : '/api/export/pptx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
      .then(function (res) {
        var ct = res.headers.get('content-type') || '';
        if (res.ok && ct.indexOf(mime) >= 0) {
          return res.blob().then(function (blob) {
            var name = filenameFromDisposition(res.headers.get('content-disposition'))
              || safeFileName(payload.title) + '.' + format;
            downloadBlob(blob, name);
            if (format === 'pdf') els['print-fallback'].hidden = true;
            toast(format.toUpperCase() + ' 已下载到本机', { type: 'success' });
          });
        }
        return res.json()
          .catch(function () { return null; })
          .then(function (j) {
            var detail = j && j.error ? String(j.error) : 'HTTP ' + res.status;
            throw new Error(detail);
          });
      })
      .catch(function (e) {
        toast(format.toUpperCase() + ' 导出失败：' + e.message, { type: 'error', duration: 8000 });
        if (format === 'pdf') els['print-fallback'].hidden = false;
      })
      .finally(function () {
        state.exporting = false;
        setBusy(btn, false);
        updateActionStates();
      });
  }

  function exportViaPrint(payload) {
    if (!state.catalog) {
      toast('页面库尚未加载成功，无法生成打印文档', { type: 'error' });
      return;
    }
    // 同步打开窗口，避免被弹窗拦截
    var w = window.open('', '_blank');
    if (!w) {
      toast('浏览器拦截了弹出窗口，请允许本站的弹窗后重试', { type: 'error', duration: 8000 });
      return;
    }
    w.document.write(
      '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>准备打印…</title></head>' +
      '<body><p style="font:16px/1.8 -apple-system,PingFang SC,Microsoft YaHei,sans-serif;padding:3em;color:#1B2A4A">' +
      '正在准备打印文档，请稍候…</p></body></html>'
    );
    var btn = state.exportMode === 'api' ? els['print-fallback'] : els['export-pdf'];
    state.exporting = true;
    setBusy(btn, true, '正在准备打印…');
    updateActionStates();
    getRenderer()
      .then(function (m) {
        var html = m.buildDeckDocument(payload, state.catalog, { baseUrl: baseUrl().href });
        if (w.closed) return null;
        w.document.open();
        w.document.write(html);
        w.document.close();
        return waitDeckReady(w, DECK_READY_TIMEOUT_MS).then(function () {
          w.focus();
          w.print();
          toast('已打开打印视图，请选择「另存为 PDF」', { type: 'success', duration: 6000 });
        });
      })
      .catch(function (e) {
        if (e && e.silent) return; // 用户自己关了窗口
        if (!w.closed) {
          w.document.body.textContent = '生成打印文档失败：' + e.message;
        }
        toast('生成打印文档失败：' + e.message, { type: 'error', duration: 8000 });
      })
      .finally(function () {
        state.exporting = false;
        setBusy(btn, false);
        updateActionStates();
      });
  }

  function onExport(format, print) {
    if (els['export-' + format].disabled) return;
    closePopover(els['export-menu'], true);
    if (print || state.exportMode === 'print') exportViaPrint(deckPayload());
    else exportViaApi(deckPayload(), format);
  }

  /* ---------------- 移动端抽屉 ---------------- */

  var drawerMedia = window.matchMedia('(max-width: 1023px)');

  function setPanelOpen(open, restoreFocus) {
    open = open && drawerMedia.matches;
    document.body.classList.toggle('panel-open', open);
    els['panel-backdrop'].hidden = !open;
    els['deck-toggle'].setAttribute('aria-expanded', String(open));
    els['deck-panel'].inert = drawerMedia.matches && !open;
    els.main.inert = open;
    els['workspace-bottom'].inert = open;
    if (open) els['panel-close'].focus();
    else {
      els['deck-tools'].open = false;
      if (restoreFocus && drawerMedia.matches) els['deck-toggle'].focus();
    }
  }

  function closePopover(details, restoreFocus) {
    details.open = false;
    if (restoreFocus) details.querySelector('summary').focus();
  }

  /* ---------------- 事件绑定 ---------------- */

  function bindEvents() {
    // 筛选
    var debouncedSearch = debounce(function () {
      setFilter({ q: els['filter-search'].value });
    }, 200);
    els['filter-search'].addEventListener('input', function () {
      syncSearchBox();
      debouncedSearch();
    });
    els['search-clear'].addEventListener('click', function () {
      els['filter-search'].value = '';
      syncSearchBox();
      setFilter({ q: '' });
      els['filter-search'].focus();
    });
    els['filter-page-mode'].addEventListener('click', function () { setFilterMode(false); });
    els['filter-recommendation-mode'].addEventListener('click', function () { setFilterMode(true); });
    els['filter-tools'].addEventListener('toggle', function () {
      if (els['filter-tools'].open) revealSelectedTag();
    });
    els['filter-source'].addEventListener('change', function (e) {
      setFilter({ source: e.target.value });
    });
    els['filter-tag'].addEventListener('change', function (e) {
      setFilter({ tag: e.target.value });
      filterTagOptions();
    });
    els['filter-tag-search'].addEventListener('input', function () {
      filterTagOptions();
      els['filter-tag'].scrollTop = 0;
    });
    els['cat-list'].addEventListener('click', function (e) {
      var btn = e.target.closest('[data-category]');
      if (!btn) return;
      setFilter({ category: btn.dataset.category, template: '' });
      syncCategoryActive();
    });
    els['filter-clear'].addEventListener('click', clearFilters);
    els['filter-empty-clear'].addEventListener('click', clearFilters);
    els['catalog-retry'].addEventListener('click', fetchCatalog);
    els['empty-recommendations'].addEventListener('click', function () {
      if (drawerMedia.matches) setPanelOpen(false);
      setFilterMode(true);
      els['filter-tools'].open = true;
      els['filter-recommendation-mode'].focus();
    });
    els['recommendation-list'].addEventListener('click', function (e) {
      var button = e.target.closest('[data-recommendation-id]');
      if (button) selectRecommendation(button.dataset.recommendationId);
    });
    els['apply-recommendation'].addEventListener('click', function () {
      var template = templateById(state.filters.template);
      if (!applyTemplate(template)) return;
      if (drawerMedia.matches) setPanelOpen(true);
      else els['preview-deck'].focus();
    });
    els['local-deployment'].addEventListener('click', toggleLocalDeployment);

    // 网格：加入方案
    els['page-grid'].addEventListener('click', function (e) {
      var add = e.target.closest('.card-add');
      if (add) addPage(add.dataset.memberId);
    });

    // 方案标题（自动保存并联动封面默认项目名称）
    els['deck-title'].addEventListener('input', function () {
      var prevTitle = state.deck.title;
      state.deck.title = els['deck-title'].value;
      syncTitleAttr();
      if (coverPageWithFields()) {
        var prevProject = prevTitle.trim().slice(0, 60);
        if (!state.deck.fields.project || state.deck.fields.project === prevProject) {
          var nextProject = state.deck.title.trim().slice(0, 60);
          if (nextProject) state.deck.fields.project = nextProject;
          else delete state.deck.fields.project;
          syncFields();
        }
      }
      saveDraft();
    });
    els['deck-fields'].addEventListener('input', function (e) {
      var field = e.target.dataset.deckField;
      if (!field) return;
      if (e.target.value) state.deck.fields[field] = e.target.value;
      else delete state.deck.fields[field];
      syncCoverLivePreview(coverPageWithFields());
      saveDraft();
    });
    els['cover-live-preview'].addEventListener('click', function () {
      var cover = coverPageWithFields();
      var idx = cover ? state.deck.pages.indexOf(cover.id) : 0;
      openDeckPreview(idx >= 0 ? idx : 0);
    });
    els['deck-undo'].addEventListener('click', undoDeck);
    els['deck-insert'].addEventListener('change', function () {
      state.insertIndex = els['deck-insert'].value === '' ? null : Number(els['deck-insert'].value);
      updatePlacementGuide();
      els['placement-guide'].parentElement.scrollTop = 0;
    });
    els['placement-cancel'].addEventListener('click', function () {
      state.insertIndex = null;
      chooseReplacement(null);
      els['filter-search'].focus();
    });

    // 清单：按钮操作 + 拖拽 + 键盘
    els['deck-list'].addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-act]');
      if (!btn) return;
      var li = btn.closest('.deck-item');
      var i = Number(li.dataset.index);
      if (btn.dataset.act === 'up') moveItem(i, i - 1, 'up');
      else if (btn.dataset.act === 'down') moveItem(i, i + 1, 'down');
      else if (btn.dataset.act === 'dup') duplicateItem(i);
      else if (btn.dataset.act === 'remove') removeItem(i);
      else if (btn.dataset.act === 'replace') chooseReplacement(state.deckEntries[i].start);
      else if (btn.dataset.act === 'preview') openDeckPreview(Number(btn.dataset.previewIndex));
    });
    els['deck-list'].addEventListener('dragstart', onDragStart);
    els['deck-list'].addEventListener('dragover', onDragOver);
    els['deck-list'].addEventListener('drop', onDrop);
    els['deck-list'].addEventListener('dragend', onDragEnd);
    els['deck-list'].addEventListener('keydown', onDeckKeydown);

    els['clear-deck'].addEventListener('click', clearDeck);

    // 命名方案
    els['save-scheme'].addEventListener('click', function () {
      els['scheme-form'].hidden = false;
      els['scheme-name'].value = state.deck.title || '';
      els['scheme-name'].focus();
    });
    els['scheme-cancel'].addEventListener('click', function () {
      els['scheme-form'].hidden = true;
      els['save-scheme'].focus();
    });
    els['scheme-form'].addEventListener('submit', function (e) {
      e.preventDefault();
      var name = els['scheme-name'].value.trim();
      if (!name) {
        toast('请填写方案名称', { type: 'error' });
        els['scheme-name'].focus();
        return;
      }
      saveSchemeAs(name);
      els['scheme-form'].hidden = true;
      els['save-scheme'].focus();
    });

    // JSON 导入导出
    els['export-json'].addEventListener('click', exportJson);
    els['import-json'].addEventListener('click', function () {
      closePopover(els['deck-tools'], true);
      els['import-json-input'].click();
    });
    els['import-json-input'].addEventListener('change', function () {
      var f = els['import-json-input'].files && els['import-json-input'].files[0];
      els['import-json-input'].value = '';
      if (f) importJsonFile(f);
    });

    // 预览与导出
    els['preview-deck'].addEventListener('click', function () { openDeckPreview(0); });
    els['page-preview-prev'].addEventListener('click', function () { stepPagePreview(-1); });
    els['page-preview-next'].addEventListener('click', function () { stepPagePreview(1); });
    els['deck-preview-prev'].addEventListener('click', function () { stepDeckPreview(-1); });
    els['deck-preview-next'].addEventListener('click', function () { stepDeckPreview(1); });
    els['deck-preview-jump'].addEventListener('change', jumpToPreview);
    var previewScrollRaf = 0;
    els['deck-preview-body'].addEventListener('scroll', function () {
      if (previewScrollRaf) return;
      previewScrollRaf = requestAnimationFrame(function () {
        previewScrollRaf = 0;
        syncDeckPreviewOnScroll();
      });
    }, { passive: true });
    els['deck-preview-export'].addEventListener('click', function () {
      if (els['deck-preview-export'].disabled) return;
      els['deck-preview-dialog'].close();
      onExport('pdf');
    });
    els['page-preview-add'].addEventListener('click', function () {
      if (addPage(state.previewPageId)) els['page-preview-dialog'].close();
    });
    els['export-pdf'].addEventListener('click', function () { onExport('pdf'); });
    els['export-pptx'].addEventListener('click', function () { onExport('pptx'); });
    els['print-fallback'].addEventListener('click', function () { onExport('pdf', true); });

    // 对话框关闭
    Array.prototype.forEach.call(document.querySelectorAll('.preview-dialog'), function (dlg) {
      Array.prototype.forEach.call(dlg.querySelectorAll('[data-close]'), function (btn) {
        btn.addEventListener('click', function () { dlg.close(); });
      });
      dlg.addEventListener('click', function (e) {
        if (e.target === dlg) dlg.close(); // 点击背板关闭
      });
    });
    els['page-preview-dialog'].addEventListener('close', function () {
      state.previewPageId = null;
      els['page-preview-frame'].src = 'about:blank';
    });
    els['deck-preview-dialog'].addEventListener('close', function () {
      els['deck-preview-body'].textContent = '';
    });

    // 移动端抽屉
    els['deck-toggle'].addEventListener('click', function () { setPanelOpen(true); });
    els['panel-close'].addEventListener('click', function () { setPanelOpen(false, true); });
    els['panel-backdrop'].addEventListener('click', function () { setPanelOpen(false, true); });
    drawerMedia.addEventListener('change', function () {
      setPanelOpen(false, els['deck-panel'].contains(document.activeElement));
    });
    document.addEventListener('click', function (e) {
      document.querySelectorAll('.popover[open], .deck-item-tools[open]').forEach(function (details) {
        if (!details.contains(e.target)) closePopover(details);
      });
    }, true);
    document.addEventListener('keydown', function (e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      var target = e.target;
      var inField = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      if (els['page-preview-dialog'].open) {
        if (e.key === 'ArrowLeft') { e.preventDefault(); stepPagePreview(-1); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); stepPagePreview(1); }
        return;
      }
      if (els['deck-preview-dialog'].open) {
        if (!inField && e.key === 'ArrowLeft') { e.preventDefault(); stepDeckPreview(-1); }
        else if (!inField && e.key === 'ArrowRight') { e.preventDefault(); stepDeckPreview(1); }
        return;
      }
      if (e.key === '/' && !inField && !(drawerMedia.matches && document.body.classList.contains('panel-open'))) {
        e.preventDefault();
        els['filter-search'].focus();
        els['filter-search'].select();
        return;
      }
      if (e.key !== 'Escape') return;
      var details = $('.popover[open], .deck-item-tools[open]');
      if (details) closePopover(details, true);
      else if (document.body.classList.contains('panel-open')) setPanelOpen(false, true);
    });
  }

  /* ---------------- 初始化 ---------------- */

  function init() {
    EL_IDS.forEach(function (id) { els[id] = document.getElementById(id); });
    bindEvents();
    readQuery();
    loadDraft();
    els['deck-title'].value = state.deck.title;
    syncTitleAttr();
    syncFields();
    loadSchemes();
    renderSchemes();
    renderDeck();
    setPanelOpen(false);
    fetchCatalog();
    checkApi();
  }

  init();
})();
