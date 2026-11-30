(function () {
  'use strict';
  function fit() {
    var scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    document.documentElement.style.setProperty('--page-scale', String(scale));
  }
  fit();
  window.addEventListener('resize', fit);
  var params = new URLSearchParams(location.search);
  var number = Number(params.get('page')), total = Number(params.get('total'));
  if (Number.isInteger(number) && number > 0 && number <= total && total <= 100) {
    var label = document.querySelector('.pageno');
    if (label) label.textContent = String(number).padStart(2, '0') + ' / ' + String(total).padStart(2, '0');
  }
  var chapter = Number(params.get('chapter'));
  if (Number.isInteger(chapter) && chapter > 0 && chapter <= total && total <= 100) {
    var chapterNumber = String(chapter).padStart(2, '0');
    document.querySelectorAll('[data-deck-chapter]').forEach(function (label) {
      label.textContent = label.dataset.deckChapter === 'number' ? chapterNumber : 'PART ' + chapterNumber;
    });
  }
  var fieldEls = Array.prototype.slice.call(document.querySelectorAll('[data-deck-field]'));
  fieldEls.forEach(function (label) {
    label.dataset.deckDefaultText = label.textContent;
    label.dataset.deckDefaultHidden = label.hidden ? '1' : '0';
  });
  function applyDeckFields(getter) {
    fieldEls.forEach(function (label) {
      var value = getter(label.dataset.deckField);
      if (typeof value === 'string' && value.length > 0 && value.length <= 60) {
        label.textContent = value;
        label.hidden = false;
      } else {
        label.textContent = label.dataset.deckDefaultText || '';
        label.hidden = label.dataset.deckDefaultHidden === '1';
      }
    });
  }
  function applyHashFields() {
    var fields = new URLSearchParams(location.hash.slice(1));
    applyDeckFields(function (key) { return fields.get(key); });
  }
  applyHashFields();
  window.addEventListener('hashchange', applyHashFields);
  var result;
  function notify() {
    if (parent !== window && result) parent.postMessage(result, '*');
  }
  window.addEventListener('message', function (event) {
    if (event.source !== parent || !event.data) return;
    if (event.data.type === 'welink-page-check') notify();
    else if (event.data.type === 'welink-deck-fields') {
      var payload = event.data.fields;
      applyDeckFields(function (key) {
        return payload && typeof payload === 'object' && typeof payload[key] === 'string' ? payload[key] : '';
      });
      fit();
    }
  });
  if (parent !== window) parent.postMessage({ type: 'welink-field-listener-ready' }, '*');
  window.__pageReady = Promise.all([document.fonts.ready].concat(Array.from(document.images, function (img) {
    img.loading = 'eager';
    if (img.complete) return img.naturalWidth ? Promise.resolve() : Promise.reject(new Error('图片无法加载：' + img.getAttribute('src')));
    return new Promise(function (resolve, reject) {
      img.addEventListener('load', resolve, {once:true});
      img.addEventListener('error', function () { reject(new Error('图片无法加载：' + img.getAttribute('src'))); }, {once:true});
    });
  }))).then(function () {
    result = {type:'welink-page-ready', ok:true};
    notify();
  }, function (error) {
    result = {type:'welink-page-ready', ok:false, error:error.message};
    notify();
    throw error;
  });
  window.__pageReady.catch(function () {});
})();
