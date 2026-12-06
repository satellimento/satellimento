/* Окно-помощник: подсказывает, где на сайте лежит функция.
   Ничего не генерирует. Единственная своя фраза: NOT_FOUND.
   Сейчас сопоставление идёт в браузере по ключевым словам; позже route()
   можно заменить запросом к бэкенду с классификатором (интерфейс тот же). */
(function () {
  'use strict';
  var NOT_FOUND = 'Данная функция на сайте не реализована';
  var CAT = window.SA_CATALOG || [];

  function norm(s) {
    return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/й/g, 'и')
      .replace(/[^a-zа-я0-9\s]/g, ' ').trim();
  }
  function stem(w) { return w.slice(0, 5); }
  function stems(s) {
    return norm(s).split(/\s+/).filter(function (w) { return w.length > 1; }).map(stem);
  }
  var index = CAT.map(function (e) {
    var set = {};
    stems(e.kw).forEach(function (s) { set[s] = 1; });
    return { e: e, set: set };
  });

  // Возвращает до 2 подходящих записей или [] (= «не реализовано»).
  function route(q) {
    var qs = stems(q);
    if (!qs.length) return [];
    var scored = index.map(function (it) {
      var n = 0;
      qs.forEach(function (s) { if (it.set[s]) n++; });
      return { e: it.e, n: n };
    }).filter(function (x) { return x.n > 0; })
      .sort(function (a, b) { return b.n - a.n; });
    if (!scored.length) return [];
    var best = scored[0].n;
    return scored.filter(function (x) { return x.n === best; }).slice(0, 2).map(function (x) { return x.e; });
  }

  function highlight(entry) {
    if (entry.tab) {
      var t = document.querySelector('.tab[data-tab="' + entry.tab + '"]');
      if (t && !t.classList.contains('on')) t.click();
    }
    setTimeout(function () {
      var el = document.querySelector(entry.sel);
      if (!el) return;
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el.classList.add('sa-hl');
      setTimeout(function () { el.classList.remove('sa-hl'); }, 3500);
    }, entry.tab ? 150 : 0);
  }

  function build() {
    var btn = document.createElement('button');
    btn.className = 'sa-fab'; btn.type = 'button';
    btn.setAttribute('aria-label', 'AI-агент помощник'); btn.textContent = 'AI-агент помощник';

    var box = document.createElement('div');
    box.className = 'sa-box'; box.hidden = true;
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Помощник по сайту');
    box.innerHTML =
      '<div class="sa-head"><span>Помощник</span><button type="button" class="sa-x" aria-label="Закрыть">×</button></div>' +
      '<div class="sa-log" aria-live="polite"></div>' +
      '<form class="sa-form" autocomplete="off"><input type="text" maxlength="200" placeholder="Что вы ищете?"><button type="submit">→</button></form>';
    var host = document.querySelector('.tb-right');
    if (host) host.insertBefore(btn, host.firstChild);
    else { btn.classList.add('sa-float'); document.body.appendChild(btn); }
    document.body.appendChild(box);

    var log = box.querySelector('.sa-log');
    var form = box.querySelector('form');
    var input = form.querySelector('input');

    function say(text, who, entry) {
      var m = document.createElement('div');
      m.className = 'sa-msg ' + who;
      if (entry) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'sa-link'; b.textContent = entry.where;
        b.onclick = function () { highlight(entry); };
        m.appendChild(b);
      } else {
        m.textContent = text;
      }
      log.appendChild(m);
      log.scrollTop = log.scrollHeight;
    }

    function toggle(open) {
      box.hidden = !open;
      if (open) { if (!log.children.length) say('Напишите, какую функцию ищете.', 'bot'); input.focus(); }
    }
    btn.onclick = function () { toggle(box.hidden); };
    box.querySelector('.sa-x').onclick = function () { toggle(false); };
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && !box.hidden) toggle(false); });

    form.onsubmit = function (ev) {
      ev.preventDefault();
      var q = input.value.trim();
      if (!q) return;
      input.value = '';
      say(q, 'me');
      var res = route(q);
      if (!res.length) { say(NOT_FOUND, 'bot'); return; }
      res.forEach(function (e) { say('', 'bot', e); });
      highlight(res[0]);
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
})();
