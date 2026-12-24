/*
 * Design Studio prototype — shared behaviour for every page.
 * No framework, no network. Exposes window.DS.
 *   DS.theme   — dark (default) / light / system, persisted in localStorage
 *   DS.hash    — read/write "#key=value&..." deep-link state
 *   DS.menu    — multi-level menus (main menu, context menu, dropdowns) with keyboard navigation
 *   DS.dialog  — open/close [data-dialog] scrims, Esc + scrim click + focus return
 *   DS.toast   — transient message
 *   DS.fields  — label scrubbing + math expressions in number fields
 *   DS.dock    — prototype-only state switcher (annotation, not product UI)
 */
(function () {
  'use strict';
  var DS = (window.DS = window.DS || {});

  /* ---------------- Logo (own mark: overlapping square + circle; accent blue + neutral white) ---------------- */
  DS.LOGO =
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<rect x="2" y="2" width="20" height="20" rx="6" fill="#0B6FC4"/>' +
    '<rect x="6" y="6" width="8" height="8" rx="1.5" fill="#FFFFFF"/>' +
    '<circle cx="14.5" cy="14.5" r="4.5" fill="#8CCBFA" fill-opacity="0.9"/>' +
    '</svg>';
  document.addEventListener('DOMContentLoaded', function () {
    document.querySelectorAll('[data-logo]').forEach(function (el) { el.innerHTML = DS.LOGO; });
  });

  /* ---------------- Hash state ---------------- */
  DS.hash = {
    get: function () {
      var out = {};
      location.hash.replace(/^#/, '').split('&').forEach(function (kv) {
        if (!kv) return;
        var p = kv.split('=');
        out[decodeURIComponent(p[0])] = p.length > 1 ? decodeURIComponent(p[1]) : '1';
      });
      return out;
    },
    set: function (patch) {
      var cur = DS.hash.get();
      Object.keys(patch).forEach(function (k) { if (patch[k] == null || patch[k] === '') delete cur[k]; else cur[k] = patch[k]; });
      var s = Object.keys(cur).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(cur[k]); }).join('&');
      history.replaceState(null, '', s ? '#' + s : location.pathname + location.search);
    }
  };

  /* ---------------- Theme ---------------- */
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
  DS.theme = {
    pref: function () { return DS.hash.get().theme || localStorage.getItem('ds-theme') || 'dark'; },
    apply: function () {
      var p = DS.theme.pref();
      var resolved = p === 'system' ? (mq && mq.matches ? 'light' : 'dark') : p;
      document.documentElement.setAttribute('data-theme', resolved);
      document.dispatchEvent(new CustomEvent('ds:theme', { detail: resolved }));
    },
    set: function (p) {
      localStorage.setItem('ds-theme', p);
      if (DS.hash.get().theme) DS.hash.set({ theme: null });
      DS.theme.apply();
    },
    toggle: function () { DS.theme.set(document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light'); }
  };
  DS.theme.apply();
  if (mq && mq.addEventListener) mq.addEventListener('change', DS.theme.apply);
  window.addEventListener('hashchange', DS.theme.apply);

  /* ---------------- Helpers ---------------- */
  DS.$ = function (s, r) { return (r || document).querySelector(s); };
  DS.$$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  DS.icon = function (name, cls) { return '<svg class="i ' + (cls || '') + '" aria-hidden="true"><use href="#i-' + name + '"/></svg>'; };
  /* Shorthand in markup: <i data-i="name" data-cls="i--sm"></i> expands to the sprite <svg>. */
  DS.expandIcons = function (root) {
    (root || document).querySelectorAll('i[data-i]').forEach(function (el) {
      el.outerHTML = DS.icon(el.getAttribute('data-i'), el.getAttribute('data-cls') || '');
    });
  };
  if (document.body) DS.expandIcons();
  document.addEventListener('DOMContentLoaded', function () {
    DS.expandIcons();
    new MutationObserver(function (muts) {
      for (var k = 0; k < muts.length; k++) if (muts[k].addedNodes.length) { DS.expandIcons(); break; }
    }).observe(document.body, { childList: true, subtree: true });
  });
  DS.isTyping = function (e) {
    var t = e.target;
    return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  };
  DS.esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };

  /* Place a floating element next to an anchor rect, flipping to stay in the viewport. */
  DS.place = function (el, rect, placement) {
    placement = placement || 'bottom-start';
    el.style.left = '0px'; el.style.top = '0px';
    var w = el.offsetWidth, h = el.offsetHeight, vw = innerWidth, vh = innerHeight, gap = 4, x, y;
    if (placement.indexOf('right') === 0) { x = rect.right + gap; y = rect.top - 4; if (x + w > vw - 8) x = rect.left - w - gap; }
    else if (placement.indexOf('left') === 0) { x = rect.left - w - gap; y = rect.top; if (x < 8) x = rect.right + gap; }
    else if (placement.indexOf('top') === 0) { x = placement === 'top-center' ? rect.left + rect.width / 2 - w / 2 : rect.left; y = rect.top - h - gap; if (y < 8) y = rect.bottom + gap; }
    else { x = placement === 'bottom-end' ? rect.right - w : placement === 'bottom-center' ? rect.left + rect.width / 2 - w / 2 : rect.left; y = rect.bottom + gap; if (y + h > vh - 8) y = rect.top - h - gap; }
    x = Math.max(8, Math.min(x, vw - w - 8));
    y = Math.max(8, Math.min(y, vh - h - 8));
    el.style.left = Math.round(x) + 'px'; el.style.top = Math.round(y) + 'px';
  };

  /* ---------------- Menu ----------------
   * item: { label, kbd, icon, sub:[...], checked, disabled, danger, action(), sep:true, heading:'...' }
   */
  var menuStack = []; // [{el, items, anchorEl, opts}]
  function renderMenu(items, level, compact) {
    var el = document.createElement('div');
    el.className = 'menu' + (compact ? ' menu--compact' : '');
    el.setAttribute('role', 'menu');
    el.dataset.level = level;
    items.forEach(function (it, idx) {
      if (it.sep) { var s = document.createElement('div'); s.className = 'menu__sep'; s.setAttribute('role', 'separator'); el.appendChild(s); return; }
      if (it.heading) { var hd = document.createElement('div'); hd.className = 'menu__heading'; hd.textContent = it.heading; el.appendChild(hd); return; }
      var b = document.createElement('button');
      var checked = typeof it.checked === 'function' ? it.checked() : it.checked;
      b.className = 'menu__item' + (it.sub ? ' has-sub' : '') + (it.danger ? ' is-danger' : '') + (checked !== undefined ? ' has-check' : '');
      b.setAttribute('role', checked !== undefined ? 'menuitemcheckbox' : 'menuitem');
      if (checked !== undefined) b.setAttribute('aria-checked', checked ? 'true' : 'false');
      if (it.disabled) b.setAttribute('aria-disabled', 'true');
      if (it.sub) b.setAttribute('aria-haspopup', 'menu');
      b.tabIndex = -1;
      b.dataset.idx = idx;
      b.innerHTML = (it.icon ? '<span class="lead">' + DS.icon(it.icon) + '</span>' : '') +
        '<span class="label">' + DS.esc(it.label) + '</span>' + (it.kbd ? '<span class="kbd-hint">' + it.kbd + '</span>' : '');
      el.appendChild(b);
    });
    return el;
  }
  function closeFrom(level) {
    while (menuStack.length > level) {
      var m = menuStack.pop();
      m.el.remove();
      if (m.anchorEl) m.anchorEl.setAttribute('aria-expanded', 'false');
    }
  }
  function openSub(parentLevel, btn) {
    var parent = menuStack[parentLevel];
    var it = parent.items[+btn.dataset.idx];
    if (!it || !it.sub) return;
    if (menuStack[parentLevel + 1] && menuStack[parentLevel + 1].fromBtn === btn) return;
    closeFrom(parentLevel + 1);
    var el = renderMenu(it.sub, parentLevel + 1, parent.opts.compact);
    document.body.appendChild(el);
    DS.place(el, btn.getBoundingClientRect(), 'right-start');
    menuStack.push({ el: el, items: it.sub, anchorEl: null, fromBtn: btn, opts: parent.opts });
    DS.$$('.menu__item', parent.el).forEach(function (x) { x.classList.toggle('is-active', x === btn); });
    wire(el, parentLevel + 1);
    return el;
  }
  function activate(level, btn) {
    var m = menuStack[level];
    var it = m.items[+btn.dataset.idx];
    if (!it || it.disabled) return;
    if (it.sub) { var el = openSub(level, btn); if (el) focusItem(el, 0); return; }
    var onClose = menuStack[0] && menuStack[0].opts.onClose;
    closeFrom(0);
    if (onClose) onClose();
    if (it.action) it.action();
  }
  function items(el) { return DS.$$('.menu__item:not([aria-disabled="true"])', el); }
  function focusItem(el, i) { var list = items(el); if (!list.length) return; i = (i + list.length) % list.length; list[i].focus(); }
  function wire(el, level) {
    var hoverTimer;
    el.addEventListener('mouseover', function (e) {
      var b = e.target.closest('.menu__item'); if (!b) return;
      b.focus({ preventScroll: true });
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(function () {
        var it = menuStack[level] && menuStack[level].items[+b.dataset.idx];
        if (it && it.sub) openSub(level, b); else closeFrom(level + 1);
      }, 90);
    });
    el.addEventListener('click', function (e) { var b = e.target.closest('.menu__item'); if (b) activate(level, b); });
    el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    el.addEventListener('keydown', function (e) {
      var list = items(el), i = list.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); focusItem(el, i + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); focusItem(el, i - 1); }
      else if (e.key === 'Home') { e.preventDefault(); focusItem(el, 0); }
      else if (e.key === 'End') { e.preventDefault(); focusItem(el, list.length - 1); }
      else if (e.key === 'ArrowRight') { var b = list[i]; if (b && b.classList.contains('has-sub')) { e.preventDefault(); var s = openSub(level, b); if (s) focusItem(s, 0); } }
      else if (e.key === 'ArrowLeft' && level > 0) { e.preventDefault(); var from = menuStack[level].fromBtn; closeFrom(level); from.focus(); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (list[i]) activate(level, list[i]); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); var a = menuStack[0] && menuStack[0].anchorEl; if (level > 0) { var f = menuStack[level].fromBtn; closeFrom(level); f.focus(); } else { closeFrom(0); if (a) a.focus(); } }
      else if (e.key === 'Tab') { e.preventDefault(); }
    });
  }
  DS.menu = {
    /* opts: { anchor: Element, x, y, placement, compact, onClose } */
    open: function (list, opts) {
      opts = opts || {};
      closeFrom(0);
      if (DS.closePopovers && !(opts.anchor && opts.anchor.closest('.popover'))) DS.closePopovers();
      var el = renderMenu(list, 0, opts.compact);
      document.body.appendChild(el);
      var rect = opts.anchor ? opts.anchor.getBoundingClientRect() : { left: opts.x, right: opts.x, top: opts.y, bottom: opts.y, width: 0, height: 0 };
      DS.place(el, rect, opts.placement || 'bottom-start');
      if (opts.anchor) opts.anchor.setAttribute('aria-expanded', 'true');
      menuStack.push({ el: el, items: list, anchorEl: opts.anchor || null, opts: opts });
      wire(el, 0);
      if (opts.focusFirst !== false) focusItem(el, 0);
      else el.tabIndex = -1, el.focus();
      return el;
    },
    close: function () { closeFrom(0); },
    isOpen: function () { return menuStack.length > 0; },
    toggle: function (list, opts) {
      if (menuStack.length && menuStack[0].anchorEl && menuStack[0].anchorEl === opts.anchor) { closeFrom(0); return; }
      DS.menu.open(list, opts);
    }
  };
  document.addEventListener('pointerdown', function (e) {
    if (!menuStack.length) return;
    if (e.target.closest('.menu')) return;
    if (menuStack[0].anchorEl && menuStack[0].anchorEl.contains(e.target)) return;
    closeFrom(0);
  }, true);
  window.addEventListener('resize', function () { closeFrom(0); });

  /* ---------------- Dialog ---------------- */
  var lastFocus = [];
  DS.dialog = {
    open: function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      DS.menu.close();
      lastFocus.push(document.activeElement);
      el.hidden = false;
      var f = el.querySelector('[autofocus]') || el.querySelector('input, button, [tabindex="0"]');
      if (f) setTimeout(function () { f.focus(); }, 30);
      el.dispatchEvent(new CustomEvent('ds:open'));
    },
    close: function (id) {
      var el = typeof id === 'string' ? document.getElementById(id) : id;
      if (!el || el.hidden) return;
      el.hidden = true;
      el.dispatchEvent(new CustomEvent('ds:close'));
      var f = lastFocus.pop(); if (f && f.focus) f.focus();
    },
    top: function () { var open = DS.$$('[data-dialog]:not([hidden])'); return open[open.length - 1]; }
  };
  document.addEventListener('click', function (e) {
    var opener = e.target.closest('[data-open-dialog]');
    if (opener) { e.preventDefault(); DS.dialog.open(opener.getAttribute('data-open-dialog')); return; }
    var closer = e.target.closest('[data-close-dialog]');
    if (closer) { DS.dialog.close(closer.closest('[data-dialog]')); return; }
    if (e.target.matches('[data-dialog].scrim')) DS.dialog.close(e.target);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || DS.menu.isOpen()) return;
    var d = DS.dialog.top();
    if (d) { e.preventDefault(); e.stopImmediatePropagation(); DS.dialog.close(d); }
  }, true);
  /* Simple focus trap for open dialogs */
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Tab') return;
    var d = DS.dialog.top(); if (!d) return;
    var f = DS.$$('button:not([disabled]), input:not([disabled]), select, textarea, [tabindex="0"], a[href]', d).filter(function (x) { return x.offsetParent !== null; });
    if (!f.length) return;
    var first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  /* ---------------- Tooltip ([data-tip], optional [data-kbd]) ---------------- */
  var tipEl, tipTimer;
  function hideTip() { clearTimeout(tipTimer); if (tipEl) tipEl.remove(); tipEl = null; }
  document.addEventListener('mouseover', function (e) {
    var t = e.target.closest('[data-tip]');
    if (!t) return;
    clearTimeout(tipTimer);
    tipTimer = setTimeout(function () {
      if (t.getAttribute('aria-expanded') === 'true') return;
      hideTip();
      tipEl = document.createElement('div');
      tipEl.className = 'tooltip'; tipEl.setAttribute('role', 'tooltip');
      tipEl.innerHTML = DS.esc(t.getAttribute('data-tip')) + (t.dataset.kbd ? '<span class="kbd-hint">' + t.dataset.kbd + '</span>' : '');
      document.body.appendChild(tipEl);
      DS.place(tipEl, t.getBoundingClientRect(), t.dataset.tipPlace || 'bottom-center');
    }, 450);
  });
  document.addEventListener('mouseout', function (e) { if (e.target.closest('[data-tip]')) hideTip(); });
  document.addEventListener('pointerdown', hideTip, true);

  /* ---------------- Toast ---------------- */
  DS.toast = function (msg, ms) {
    var host = DS.$('.toast-host');
    if (!host) { host = document.createElement('div'); host.className = 'toast-host'; host.setAttribute('role', 'status'); host.setAttribute('aria-live', 'polite'); document.body.appendChild(host); }
    var t = document.createElement('div'); t.className = 'toast'; t.innerHTML = msg;
    host.appendChild(t);
    setTimeout(function () { t.remove(); }, ms || 2400);
  };

  /* ---------------- Number fields: scrub + math expressions ----------------
   * <label class="field"><span class="field__label" data-scrub>X</span><input data-num data-step="1" data-min="0"></label>
   * - Drag the label horizontally to change the value (Shift = x10, Alt = x0.1).
   * - Type an expression: 120/2, 16*3+4, (10+2)*4. Enter commits, Esc reverts.
   * - Arrow Up/Down nudge by step (Shift = x10).
   */
  function evaluate(expr) {
    var s = String(expr).replace(/[,\s]/g, '').replace(/[×x]/g, '*').replace(/÷/g, '/').replace(/[%°]$/, '');
    if (!/^[-+*/().\d]+$/.test(s)) return NaN;
    var i = 0;
    function num() { var m = /^\d*\.?\d+/.exec(s.slice(i)); if (!m) throw 0; i += m[0].length; return parseFloat(m[0]); }
    function factor() { var c = s[i]; if (c === '-') { i++; return -factor(); } if (c === '+') { i++; return factor(); } if (c === '(') { i++; var v = expr1(); if (s[i] !== ')') throw 0; i++; return v; } return num(); }
    function term() { var v = factor(); while (s[i] === '*' || s[i] === '/') { var op = s[i++]; var r = factor(); v = op === '*' ? v * r : v / r; } return v; }
    function expr1() { var v = term(); while (s[i] === '+' || s[i] === '-') { var op = s[i++]; var r = term(); v = op === '+' ? v + r : v - r; } return v; }
    try { var v = expr1(); return i === s.length && isFinite(v) ? v : NaN; } catch (e) { return NaN; }
  }
  DS.evaluate = evaluate;
  function fmt(v, input) {
    var dec = input.dataset.dec != null ? +input.dataset.dec : 2;
    var r = Math.round(v * Math.pow(10, dec)) / Math.pow(10, dec);
    return String(r) + (input.dataset.suffix || '');
  }
  function clamp(v, input) {
    if (input.dataset.min != null) v = Math.max(+input.dataset.min, v);
    if (input.dataset.max != null) v = Math.min(+input.dataset.max, v);
    return v;
  }
  function commit(input, v) {
    input.value = fmt(clamp(v, input), input);
    input.dataset.prev = input.value;
    input.closest('.field') && input.closest('.field').classList.remove('is-mixed', 'is-invalid');
    input.placeholder = '';
    input.dispatchEvent(new CustomEvent('ds:commit', { bubbles: true, detail: clamp(v, input) }));
  }
  DS.fields = { evaluate: evaluate, commit: commit };
  document.addEventListener('focusin', function (e) {
    var t = e.target;
    if (t.matches && t.matches('input[data-num]')) { t.dataset.prev = t.value; setTimeout(function () { t.select(); }, 0); }
  });
  document.addEventListener('keydown', function (e) {
    var t = e.target;
    if (!t.matches || !t.matches('input[data-num]')) return;
    var step = +(t.dataset.step || 1) * (e.shiftKey ? 10 : 1);
    if (e.key === 'Enter') { e.preventDefault(); var v = evaluate(t.value); if (isNaN(v)) { t.closest('.field').classList.add('is-invalid'); return; } commit(t, v); t.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); t.value = t.dataset.prev || ''; t.closest('.field').classList.remove('is-invalid'); t.blur(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); var cur = parseFloat(t.value); if (isNaN(cur)) cur = 0; commit(t, cur + (e.key === 'ArrowUp' ? step : -step)); t.select(); }
  });
  document.addEventListener('focusout', function (e) {
    var t = e.target;
    if (!t.matches || !t.matches('input[data-num]')) return;
    if (t.value === '' && t.placeholder === 'Mixed') return;
    if (t.value === t.dataset.prev) return;
    var v = evaluate(t.value);
    if (isNaN(v)) { t.value = t.dataset.prev || ''; t.closest('.field').classList.remove('is-invalid'); return; }
    commit(t, v);
  });
  document.addEventListener('pointerdown', function (e) {
    var lab = e.target.closest('[data-scrub]');
    if (!lab || e.button !== 0) return;
    var input = lab.parentElement.querySelector('input[data-num]');
    if (!input) return;
    e.preventDefault();
    var start = parseFloat(input.value); if (isNaN(start)) start = 0;
    var acc = 0, step = +(input.dataset.step || 1);
    document.body.classList.add('is-scrubbing');
    try { lab.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    function move(ev) {
      acc += ev.movementX || 0;
      var mult = ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1;
      commit(input, start + Math.round(acc / 2) * step * mult);
    }
    function up() {
      document.body.classList.remove('is-scrubbing');
      lab.removeEventListener('pointermove', move);
      lab.removeEventListener('pointerup', up);
      lab.removeEventListener('pointercancel', up);
    }
    lab.addEventListener('pointermove', move);
    lab.addEventListener('pointerup', up);
    lab.addEventListener('pointercancel', up);
  });

  /* ---------------- Prototype state dock (annotation only) ----------------
   * groups: [{ title, items: [{ label, run(), active() }] }], note: string
   */
  DS.dock = function (groups, note) {
    if (DS.hash.get().dock === '0') return { sync: function () {} };
    var el = document.createElement('aside');
    var open = DS.hash.get().dock === '1' || localStorage.getItem('ds-dock') === 'open';
    el.className = 'proto-dock' + (open ? '' : ' is-collapsed'); // collapsed by default so it never covers the canvas on first load
    el.setAttribute('aria-label', 'Prototype states (annotation, not part of the product UI)');
    var html = '<button class="proto-dock__toggle" type="button" aria-expanded="' + open + '">' + DS.icon('sliders-horizontal') + '<span>Prototype states</span></button>';
    groups.forEach(function (g, gi) {
      html += '<h4>' + DS.esc(g.title) + '</h4><div class="grid">';
      g.items.forEach(function (it, ii) { html += '<button type="button" data-g="' + gi + '" data-i="' + ii + '">' + DS.esc(it.label) + '</button>'; });
      html += '</div>';
    });
    if (note) html += '<p>' + note + '</p>';
    el.innerHTML = html;
    document.body.appendChild(el);
    function sync() {
      DS.$$('.grid button', el).forEach(function (b) {
        var it = groups[+b.dataset.g].items[+b.dataset.i];
        b.setAttribute('aria-pressed', it.active && it.active() ? 'true' : 'false');
      });
    }
    el.addEventListener('click', function (e) {
      if (e.target.closest('.proto-dock__toggle')) {
        el.classList.toggle('is-collapsed');
        e.target.closest('.proto-dock__toggle').setAttribute('aria-expanded', String(!el.classList.contains('is-collapsed')));
        localStorage.setItem('ds-dock', el.classList.contains('is-collapsed') ? 'collapsed' : 'open');
        return;
      }
      var b = e.target.closest('.grid button'); if (!b) return;
      groups[+b.dataset.g].items[+b.dataset.i].run();
      setTimeout(sync, 0);
    });
    document.addEventListener('ds:state', sync);
    document.addEventListener('ds:theme', sync);
    sync();
    return { sync: sync };
  };
})();
