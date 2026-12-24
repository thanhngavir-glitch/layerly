/*
 * Design Studio editor prototype — interaction logic.
 * The canvas is a static HTML mock rendered at 0.5 scale (1 world px = 2 design px);
 * zoom label = scale × 50%. Everything here simulates behaviour for review; there is no document model.
 *
 * Deep-link hash keys (combine with &):
 *   sel=none|frame|text|component|instance|variant|vector|multi|shape   tab=design|prototype
 *   pop=color|gradient|image|libraries|interaction|thread                menu=main|context|zoom|move|region|shape|creation|text|file
 *   dialog=share|variables|libraries|palette|shortcuts                   mode=comment|history|present|observe|assets
 *   rulers=1  zoom=<percent>  measure=1  guides=1  layoutguides=1  outline=1  theme=light|dark  file=<name>  dock=0
 */
(function () {
  'use strict';
  var $ = DS.$, $$ = DS.$$, icon = DS.icon, esc = DS.esc;
  var body = document.body, viewport = $('#viewport'), world = $('#world'), overlay = $('#overlay');

  /* ======================================================================
     State
     ====================================================================== */
  var S = {
    tool: 'move', tab: 'design', sel: [], mode: null, // mode: vector | comment | history
    t: { x: 70, y: 90, s: 1 },
    rulers: false, pixelGrid: true, layoutGuides: false, outline: false, cursors: true, stickies: true, annotations: false,
    observe: null, leftView: 'file', measuring: false, spaceHand: false, versionViewing: null,
    expanded: { sec: true, onb: true, signin: false, home: false, btnset: true }
  };
  var nodeIndex = {}, parentOf = {};
  (function index(list, parent) {
    list.forEach(function (n) { nodeIndex[n.id] = n; parentOf[n.id] = parent; if (n.children) index(n.children, n.id); });
  })(ED.layers, null);
  var sizing = {
    onb: { w: 'Fixed', h: 'Fixed' }, signin: { w: 'Fixed', h: 'Fixed' }, home: { w: 'Fixed', h: 'Fixed' },
    'home-list': { w: 'Fill', h: 'Hug' }, 'home-header': { w: 'Fill', h: 'Hug' }, 'home-card': { w: 'Fill', h: 'Fixed' },
    'onb-cta': { w: 'Fill', h: 'Hug' }, 'onb-login': { w: 'Fill', h: 'Hug' }, 'signin-btn': { w: 'Fill', h: 'Hug' }
  };
  function nodeEl(id) { return world.querySelector('[data-node="' + id + '"]'); }
  function people(id) { return ED.people.filter(function (p) { return p.id === id; })[0]; }
  function personColor(k) { var p = people(k); return p ? p.color : k === 'lp' ? '--mp-3' : '--mp-2'; }
  var PNAMES = { lp: ['Lan Phạm', 'LP', '--mp-3'], ma: ['Minh Anh', 'MA', '--mp-1'], qh: ['Quốc Huy', 'QH', '--mp-4'], tv: ['Thảo Vy', 'TV', '--mp-5'] };
  function avatarHtml(k, cls) { var p = PNAMES[k]; return '<span class="avatar ' + (cls || '') + '" style="--c: var(' + p[2] + ')">' + p[1] + '</span>'; }
  function emit() { document.dispatchEvent(new Event('ds:state')); }

  /* ======================================================================
     Viewport transform, rulers, pixel grid
     ====================================================================== */
  function applyTransform() {
    var t = S.t;
    world.style.transform = 'translate(' + t.x + 'px,' + t.y + 'px) scale(' + t.s + ')';
    world.style.setProperty('--s', t.s);
    var z = t.s * 50;
    $('#zoom-label').textContent = (z < 10 ? z.toFixed(1).replace(/\.0$/, '') : Math.round(z)) + '%';
    body.classList.toggle('zoom-hi', z >= 400);
    var g = t.s / 2; // 1 design px on screen
    var pg = $('#pixel-grid');
    pg.style.backgroundImage = 'linear-gradient(to right, var(--pixel-grid) 1px, transparent 1px), linear-gradient(to bottom, var(--pixel-grid) 1px, transparent 1px)';
    pg.style.backgroundSize = g + 'px ' + g + 'px';
    pg.style.backgroundPosition = t.x + 'px ' + t.y + 'px';
    drawRulers(); drawOverlay(); drawProto(); drawPins(); placeCursors();
  }
  function zoomAt(newS, px, py) {
    newS = Math.max(0.04, Math.min(512, newS));
    var t = S.t;
    if (px == null) { px = viewport.clientWidth / 2; py = viewport.clientHeight / 2; }
    t.x = px - (px - t.x) * (newS / t.s);
    t.y = py - (py - t.y) * (newS / t.s);
    t.s = newS;
    applyTransform();
  }
  var LEVELS = [0.04, 0.1, 0.2, 0.5, 1, 2, 4, 8, 16, 32, 64, 128, 256, 512];
  function zoomStep(dir) {
    var s = S.t.s, next = dir > 0 ? LEVELS.filter(function (l) { return l > s + 1e-6; })[0] : LEVELS.filter(function (l) { return l < s - 1e-6; }).pop();
    if (next) zoomAt(next);
  }
  function worldBounds(ids) {
    var r = null;
    ids.forEach(function (id) {
      var el = nodeEl(id); if (!el) return;
      var b = elWorldRect(el);
      r = r ? { l: Math.min(r.l, b.l), t: Math.min(r.t, b.t), r: Math.max(r.r, b.r), b: Math.max(r.b, b.b) } : b;
    });
    return r;
  }
  function elWorldRect(el) {
    var vr = viewport.getBoundingClientRect(), er = el.getBoundingClientRect(), t = S.t;
    var l = (er.left - vr.left - t.x) / t.s, tp = (er.top - vr.top - t.y) / t.s;
    return { l: l, t: tp, r: l + er.width / t.s, b: tp + er.height / t.s };
  }
  function fitTo(b, pad) {
    pad = pad || 60;
    var vw = viewport.clientWidth, vh = viewport.clientHeight - 70;
    var s = Math.min((vw - pad * 2) / (b.r - b.l), (vh - pad * 2) / (b.b - b.t));
    s = Math.max(0.04, Math.min(512, s));
    S.t.s = s;
    S.t.x = (vw - (b.r - b.l) * s) / 2 - b.l * s;
    S.t.y = (vh - (b.b - b.t) * s) / 2 - b.t * s + 10;
    applyTransform();
  }
  function zoomFit() { fitTo(worldBounds(['sec', 'btnset', 'logo'])); }
  function zoomSelection() { if (S.sel.length) fitTo(worldBounds(S.sel), 80); }
  function zoomTo(percent) {
    if (S.sel.length) { var b = worldBounds(S.sel), cx = (b.l + b.r) / 2, cy = (b.t + b.b) / 2; S.t.s = percent / 50; S.t.x = viewport.clientWidth / 2 - cx * S.t.s; S.t.y = viewport.clientHeight / 2 - cy * S.t.s; applyTransform(); }
    else zoomAt(percent / 50);
  }

  function drawRulers() {
    if (!S.rulers) return;
    var t = S.t, top = $('#ruler-top'), left = $('#ruler-left');
    var perPx = 2 / t.s; // design px per screen px
    var steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000], step = steps.filter(function (s) { return s / perPx >= 50; })[0] || 5000;
    function build(len, offset) {
      var html = '', start = Math.floor((-offset) * perPx / step) * step, end = (len - offset) * perPx;
      for (var d = start; d <= end; d += step / 5) {
        var pos = offset + d / perPx; if (pos < 0) continue;
        var major = Math.abs(d % step) < 1e-6;
        html += '<i class="tick' + (major ? ' major' : '') + '" style="' + (len === top.clientWidth ? 'left' : 'top') + ':' + pos.toFixed(1) + 'px"></i>';
        if (major) html += '<span class="num" style="' + (len === top.clientWidth ? 'left' : 'top') + ':' + pos.toFixed(1) + 'px">' + Math.round(d) + '</span>';
      }
      return html;
    }
    var sel = S.sel.length ? worldBounds(S.sel) : null, ht = build(top.clientWidth, t.x), hl = build(left.clientHeight, t.y);
    if (sel) {
      var x1 = t.x + sel.l * t.s, x2 = t.x + sel.r * t.s, y1 = t.y + sel.t * t.s, y2 = t.y + sel.b * t.s;
      ht += '<div class="sel-range" style="left:' + x1 + 'px;width:' + (x2 - x1) + 'px"><b class="a">' + Math.round(sel.l * 2) + '</b><b class="z">' + Math.round(sel.r * 2) + '</b></div>';
      hl += '<div class="sel-range" style="top:' + y1 + 'px;height:' + (y2 - y1) + 'px"></div>';
    }
    top.innerHTML = ht; left.innerHTML = hl;
  }

  /* ======================================================================
     Overlay: selection box, size badge, remote selections
     ====================================================================== */
  function vpRect(el) {
    var vr = viewport.getBoundingClientRect(), r = el.getBoundingClientRect();
    return { l: r.left - vr.left, t: r.top - vr.top, w: r.width, h: r.height, r: r.right - vr.left, b: r.bottom - vr.top };
  }
  function toDesign(px) { return Math.round(px / S.t.s * 2); }
  var transient = ''; // guides / measurement markup drawn on top of selection
  function drawOverlay() {
    var html = '';
    ED.people.forEach(function (p) {
      if (!p.selection) return;
      var el = nodeEl(p.selection); if (!el) return;
      var r = vpRect(el);
      html += '<div class="remote-sel" style="--c: var(' + p.color + ');left:' + r.l + 'px;top:' + r.t + 'px;width:' + r.w + 'px;height:' + r.h + 'px"><span>' + esc(p.name) + '</span></div>';
    });
    if (S.sel.length && S.mode !== 'comment') {
      var b = null;
      S.sel.forEach(function (id) {
        var el = nodeEl(id); if (!el) return; var r = vpRect(el);
        b = b ? { l: Math.min(b.l, r.l), t: Math.min(b.t, r.t), r: Math.max(b.r, r.r), b: Math.max(b.b, r.b) } : { l: r.l, t: r.t, r: r.r, b: r.b };
        if (S.sel.length > 1) html += '<div class="sel-box" style="left:' + r.l + 'px;top:' + r.t + 'px;width:' + r.w + 'px;height:' + r.h + 'px;opacity:.6"></div>';
      });
      if (b) {
        var n = nodeIndex[S.sel[0]], comp = S.sel.length === 1 && /component|variant|instance/.test(n.type);
        var cls = comp ? ' is-component' : '';
        var handles = S.mode === 'vector' ? '' : '<i class="h nw"></i><i class="h ne"></i><i class="h sw"></i><i class="h se"></i>';
        html += '<div class="sel-box' + cls + '" style="left:' + b.l + 'px;top:' + b.t + 'px;width:' + (b.r - b.l) + 'px;height:' + (b.b - b.t) + 'px">' + handles + '</div>';
        var sz = S.sel.length === 1 ? sizing[S.sel[0]] : null;
        var wTxt = sz && sz.w !== 'Fixed' ? sz.w : toDesign(b.r - b.l), hTxt = sz && sz.h !== 'Fixed' ? sz.h : toDesign(b.b - b.t);
        if (S.mode !== 'vector' && !transient) html += '<div class="size-badge' + cls + '" style="left:' + ((b.l + b.r) / 2) + 'px;top:' + (b.b + 6) + 'px">' + wTxt + ' × ' + hTxt + '</div>';
        if (S.mode === 'vector') html += vectorOverlay(b);
        if (S.tab === 'prototype' && S.sel.length === 1) html += '';
      }
    }
    overlay.innerHTML = html + transient;
    if (S.tab === 'prototype') drawProtoHandle();
    if (S.rulers) drawRulers();
  }
  function vectorOverlay(b) {
    // Anchor points of the logo path (path coordinates in a 64-unit box) with bezier handles
    var pts = [[8, 40], [34, 8], [56, 28], [24, 56], [8, 56]], hs = [[[8, 18], [22, 8]], [[48, 8], [56, 18]], [[56, 44], [40, 56]]];
    var sx = (b.r - b.l) / 64, sy = (b.b - b.t) / 64, o = '<svg style="position:absolute;left:' + b.l + 'px;top:' + b.t + 'px;overflow:visible" width="' + (b.r - b.l) + '" height="' + (b.b - b.t) + '">';
    o += '<path d="M8 40 C8 18 22 8 34 8 C48 8 56 18 56 28 C56 44 40 56 24 56 L8 56 Z" transform="scale(' + sx + ' ' + sy + ')" fill="none" stroke="var(--sel)" stroke-width="' + (1 / sx) + '"/>';
    hs.forEach(function (pair, i) {
      var a = pts[i + 1] || pts[0];
      pair.forEach(function (h) { o += '<line x1="' + a[0] * sx + '" y1="' + a[1] * sy + '" x2="' + h[0] * sx + '" y2="' + h[1] * sy + '" stroke="var(--sel)" stroke-width="1"/><circle cx="' + h[0] * sx + '" cy="' + h[1] * sy + '" r="3" fill="var(--bg-canvas)" stroke="var(--sel)"/>'; });
    });
    pts.forEach(function (p, i) {
      var on = i === 2;
      o += '<rect x="' + (p[0] * sx - 4) + '" y="' + (p[1] * sy - 4) + '" width="8" height="8" rx="' + (on ? 1 : 4) + '" fill="' + (on ? 'var(--sel)' : '#fff') + '" stroke="var(--sel)"/>';
    });
    return o + '</svg>';
  }

  /* ======================================================================
     Selection + panel state
     ====================================================================== */
  function panelState() {
    if (S.mode === 'vector') return 'vector';
    if (!S.sel.length) return 'none';
    if (S.sel.length > 1) return 'multi';
    return ED.panelFor[nodeIndex[S.sel[0]].type] || 'frame';
  }
  function select(ids, opts) {
    S.sel = ids.filter(function (id) { return nodeIndex[id]; });
    if (S.mode === 'vector' && (S.sel.length !== 1 || S.sel[0] !== 'logo')) S.mode = null;
    // expand ancestors in the tree
    S.sel.forEach(function (id) { var p = parentOf[id]; while (p) { S.expanded[p] = true; p = parentOf[p]; } });
    renderTree(); applyPanel(); drawOverlay(); drawRulers();
    if (!(opts && opts.keepPops)) DS.closePopovers();
    var row = $('.layer.is-selected'); if (row && !(opts && opts.noScroll)) row.scrollIntoView({ block: 'nearest' });
    emit();
  }
  function applyPanel() {
    var st = panelState();
    body.dataset.sel = st;
    var showDesign = S.tab === 'design' && S.mode !== 'comment' && S.mode !== 'history';
    $('#panel-design').hidden = !showDesign;
    $('#panel-prototype').hidden = !(S.tab === 'prototype' && S.mode !== 'comment' && S.mode !== 'history');
    $('#panel-comments').hidden = S.mode !== 'comment';
    $('#panel-history').hidden = S.mode !== 'history';
    $('#rp-tabs').style.display = S.mode === 'comment' || S.mode === 'history' ? 'none' : '';
    $$('#panel-design [data-for]').forEach(function (el) { el.hidden = el.dataset.for.split(' ').indexOf(st) < 0; });
    $$('#panel-design [data-not-for]').forEach(function (el) { el.hidden = el.dataset.notFor === st; });
    $$('#panel-design [data-only-for]').forEach(function (el) { el.hidden = el.dataset.onlyFor !== st; });
    var pst = !S.sel.length ? 'none' : S.sel.length > 1 ? 'multi' : (nodeIndex[S.sel[0]].type === 'frame' && !parentOf[S.sel[0]]) || (nodeIndex[S.sel[0]].type === 'frame' && nodeIndex[parentOf[S.sel[0]]].type === 'section') ? 'frame' : ED.panelFor[nodeIndex[S.sel[0]].type];
    $$('#panel-prototype [data-pfor]').forEach(function (el) { el.hidden = el.dataset.pfor.split(' ').indexOf(pst) < 0; });
    if (st === 'none') return;
    var n = nodeIndex[S.sel[0]];
    $('#sel-type').textContent = st === 'multi' ? 'Mixed · ' + S.sel.length + ' layers' : st === 'vector' ? 'Vector · editing' : ED.typeLabel[n.type];
    $('#sel-type-btn').classList.toggle('is-component', /component|variant|instance/.test(n.type) && st !== 'multi');
    $('#export-name').textContent = st === 'multi' ? S.sel.length + ' layers' : n.name;
    // geometry values
    var vals = {};
    if (st === 'multi') vals = { x: null, y: null, w: 390, h: 844, r: 0, opacity: null, radius: null };
    else {
      var el = nodeEl(n.id), r = el ? elWorldRect(el) : { l: 0, t: 0, r: 0, b: 0 };
      var p = parentOf[n.id] && nodeIndex[parentOf[n.id]].type !== 'section' && nodeEl(parentOf[n.id]) ? elWorldRect(nodeEl(parentOf[n.id])) : { l: 0, t: 0 };
      vals = { x: Math.round((r.l - p.l) * 2), y: Math.round((r.t - p.t) * 2), w: Math.round((r.r - r.l) * 2), h: Math.round((r.b - r.t) * 2), r: 0, opacity: 100, radius: n.type === 'instance' ? 12 : n.id === 'home-card' ? 20 : 0, gap: n.al === 'horizontal' ? 8 : 24, px: n.id === 'onb' ? 32 : 24, py: n.id === 'onb' ? 24 : 16 };
      var sz = sizing[n.id];
      if (sz) { if (sz.w !== 'Fixed') vals.w = sz.w; if (sz.h !== 'Fixed') vals.h = sz.h; }
    }
    $$('#panel-design [data-k]').forEach(function (inp) {
      var k = inp.dataset.k, v = vals[k], f = inp.closest('.field');
      if (v === undefined) return;
      if (v === null) { inp.value = ''; inp.placeholder = 'Mixed'; f.classList.add('is-mixed'); }
      else { inp.placeholder = ''; f.classList.remove('is-mixed'); inp.value = typeof v === 'number' ? v + (inp.dataset.suffix || '') : v; }
    });
    // auto layout
    var flow = n.al || 'free';
    $$('#flow-seg button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.flow === flow)); });
    $$('#layout-section .al-only').forEach(function (el) { el.hidden = flow === 'free' || st === 'multi'; });
    $('#align-grid').classList.toggle('is-h', flow === 'horizontal');
    $('#fill-hex').value = n.id === 'logo' ? '0B6FC4' : n.type === 'text' ? '17181B' : 'FFFFFF';
    $('#fill-swatch').style.setProperty('--swatch', '#' + $('#fill-hex').value);
    renderIx();
    syncStickyPanel();
  }

  /* Align grid (auto layout alignment) */
  (function () {
    var g = $('#align-grid'), names = ['Top left', 'Top center', 'Top right', 'Left', 'Center', 'Right', 'Bottom left', 'Bottom center', 'Bottom right'];
    g.innerHTML = names.map(function (n, i) { return '<button type="button" role="radio" aria-label="Align ' + n.toLowerCase() + '" aria-pressed="' + (i === 0) + '"></button>'; }).join('');
    g.addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; $$('button', g).forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); }); });
  })();
  $('#flow-seg').addEventListener('click', function (e) {
    var b = e.target.closest('[data-flow]'); if (!b || !S.sel.length) return;
    var n = nodeIndex[S.sel[0]];
    n.al = b.dataset.flow === 'free' ? null : b.dataset.flow;
    if (n.al && !sizing[n.id]) sizing[n.id] = { w: 'Fixed', h: 'Hug' };
    applyPanel(); drawOverlay();
  });

  /* ======================================================================
     Layers tree
     ====================================================================== */
  var tree = $('#tree');
  function renderTree() {
    var html = '';
    (function walk(list, depth, inSel) {
      list.forEach(function (n) {
        var has = n.children && n.children.length, open = !!S.expanded[n.id], sel = S.sel.indexOf(n.id) > -1;
        var remote = ED.people.filter(function (p) { return p.selection === n.id; })[0];
        var cls = 'layer' + (sel ? ' is-selected' : '') + (inSel && !sel ? ' is-in-selection' : '') + (n.hidden ? ' is-hidden' : '') + (n.locked ? ' is-locked' : '') + (remote ? ' is-remote-selected' : '');
        var ico = n.type === 'frame' && n.al ? (n.al === 'horizontal' ? 'columns-3' : 'rows-3') : ED.typeIcon[n.type];
        html += '<li role="none"><div class="' + cls + '" role="treeitem" tabindex="' + (sel || (!S.sel.length && depth === 0 && n === ED.layers[0]) ? 0 : -1) + '" draggable="true" data-id="' + n.id + '" data-type="' + n.type + '" data-depth="' + depth + '" style="--depth:' + depth + (remote ? ';--remote: var(' + remote.color + ')' : '') + '" aria-level="' + (depth + 1) + '" aria-selected="' + sel + '"' + (has ? ' aria-expanded="' + open + '"' : '') + '>' +
          '<button class="layer__twisty' + (has ? '' : ' is-empty') + '" type="button" tabindex="-1" aria-label="' + (open ? 'Collapse' : 'Expand') + '" data-twisty>' + icon('chevron-right') + '</button>' +
          '<span class="layer__icon">' + icon(ico) + '</span>' +
          '<span class="layer__name">' + esc(n.name) + '</span>' +
          '<span class="layer__actions"><button class="icon-btn act-lock" type="button" tabindex="-1" data-lock aria-label="' + (n.locked ? 'Unlock' : 'Lock') + '">' + icon(n.locked ? 'lock' : 'lock-open') + '</button><button class="icon-btn act-eye" type="button" tabindex="-1" data-eye aria-label="' + (n.hidden ? 'Show' : 'Hide') + '">' + icon(n.hidden ? 'eye-off' : 'eye') + '</button></span>' +
          '</div>';
        if (has && open) { html += '<ul role="group">'; walk(n.children, depth + 1, inSel || sel); html += '</ul>'; }
        html += '</li>';
      });
    })(ED.layers, 0, false);
    tree.innerHTML = html;
  }
  tree.addEventListener('click', function (e) {
    var row = e.target.closest('.layer'); if (!row) return;
    var id = row.dataset.id, n = nodeIndex[id];
    if (e.target.closest('[data-twisty]')) { S.expanded[id] = !S.expanded[id]; renderTree(); return; }
    if (e.target.closest('[data-lock]')) { n.locked = !n.locked; renderTree(); return; }
    if (e.target.closest('[data-eye]')) { n.hidden = !n.hidden; var el = nodeEl(id); if (el) el.style.visibility = n.hidden ? 'hidden' : ''; renderTree(); drawOverlay(); return; }
    if (e.target.closest('.layer__rename')) return;
    if (e.shiftKey || e.metaKey) { var i = S.sel.indexOf(id); var next = S.sel.slice(); if (i > -1) next.splice(i, 1); else next.push(id); select(next); }
    else if (!(S.sel.length === 1 && S.sel[0] === id)) select([id]); // unchanged selection: keep DOM so dblclick-to-rename reaches the row
    var r = $('.layer[data-id="' + id + '"]'); if (r) r.focus({ preventScroll: true });
  });
  tree.addEventListener('dblclick', function (e) {
    var name = e.target.closest('.layer__name'); if (!name) return;
    startRename(name.closest('.layer').dataset.id);
  });
  tree.addEventListener('mouseover', function (e) {
    var row = e.target.closest('.layer'); $$('.cv-hover-ring', viewport).forEach(function (x) { x.remove(); });
    if (!row) return;
    var el = nodeEl(row.dataset.id); if (!el) return;
    var r = vpRect(el), ring = document.createElement('div');
    ring.className = 'cv-hover-ring'; ring.style.cssText = 'position:absolute;pointer-events:none;z-index:9;border:1px solid var(--sel-hover);left:' + r.l + 'px;top:' + r.t + 'px;width:' + r.w + 'px;height:' + r.h + 'px';
    viewport.appendChild(ring);
  });
  tree.addEventListener('mouseleave', function () { $$('.cv-hover-ring', viewport).forEach(function (x) { x.remove(); }); });
  tree.addEventListener('keydown', function (e) {
    var row = e.target.closest('.layer'); if (!row || e.target.closest('.layer__rename')) return;
    var rows = $$('.layer', tree), i = rows.indexOf(row), id = row.dataset.id, n = nodeIndex[id];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); var nx = rows[i + (e.key === 'ArrowDown' ? 1 : -1)]; if (nx) { select([nx.dataset.id], { noScroll: false }); $('.layer[data-id="' + nx.dataset.id + '"]').focus(); } }
    else if (e.key === 'ArrowRight' && n.children) { e.preventDefault(); S.expanded[id] = true; renderTree(); $('.layer[data-id="' + id + '"]').focus(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); if (S.expanded[id] && n.children) { S.expanded[id] = false; renderTree(); $('.layer[data-id="' + id + '"]').focus(); } else if (parentOf[id]) { select([parentOf[id]]); $('.layer[data-id="' + parentOf[id] + '"]').focus(); } }
    else if (e.key === 'F2' || (e.key === 'Enter' && !n.children)) { e.preventDefault(); startRename(id); }
    else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); var rc = row.getBoundingClientRect(); contextMenu(rc.left + 40, rc.bottom); }
  });
  function startRename(id) {
    var row = $('.layer[data-id="' + id + '"]'); if (!row) { S.expanded[parentOf[id]] = true; renderTree(); row = $('.layer[data-id="' + id + '"]'); }
    var nameEl = row.querySelector('.layer__name'), n = nodeIndex[id];
    var input = document.createElement('input');
    input.className = 'layer__rename'; input.value = n.name; input.setAttribute('aria-label', 'Layer name');
    nameEl.replaceWith(input); input.focus(); input.select();
    var done = false;
    function finish(save) {
      if (done) return; done = true;
      if (save && input.value.trim()) { n.name = input.value.trim(); var lab = world.querySelector('[data-node-label="' + id + '"]'); if (lab) lab.lastChild.textContent = n.name; }
      renderTree(); applyPanel();
      var r2 = $('.layer[data-id="' + id + '"]'); if (r2) r2.focus();
    }
    input.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      else if (e.key === 'Tab') { e.preventDefault(); finish(true); var rows = $$('.layer', tree), idx = rows.findIndex(function (r) { return r.dataset.id === id; }); var nx = rows[idx + (e.shiftKey ? -1 : 1)]; if (nx) startRename(nx.dataset.id); }
    });
    input.addEventListener('blur', function () { finish(true); });
  }
  /* Drag and drop reorder in the tree */
  var dragId = null;
  tree.addEventListener('dragstart', function (e) {
    var row = e.target.closest('.layer'); if (!row) return;
    dragId = row.dataset.id; row.classList.add('is-dragging');
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId);
  });
  function dropZone(row, e) {
    var r = row.getBoundingClientRect(), y = e.clientY - r.top, n = nodeIndex[row.dataset.id];
    var canInside = /frame|group|section|component-set/.test(n.type);
    if (canInside && y > r.height * 0.3 && y < r.height * 0.7) return 'inside';
    return y < r.height / 2 ? 'before' : 'after';
  }
  function isAncestor(a, b) { var p = parentOf[b]; while (p) { if (p === a) return true; p = parentOf[p]; } return false; }
  tree.addEventListener('dragover', function (e) {
    var row = e.target.closest('.layer'); if (!row || !dragId || row.dataset.id === dragId || isAncestor(dragId, row.dataset.id)) return;
    e.preventDefault();
    $$('.drop-before, .drop-after, .drop-inside', tree).forEach(function (x) { x.classList.remove('drop-before', 'drop-after', 'drop-inside'); });
    row.classList.add('drop-' + dropZone(row, e));
  });
  tree.addEventListener('dragleave', function (e) { var row = e.target.closest('.layer'); if (row) row.classList.remove('drop-before', 'drop-after', 'drop-inside'); });
  tree.addEventListener('drop', function (e) {
    var row = e.target.closest('.layer'); if (!row || !dragId) return;
    e.preventDefault();
    var target = row.dataset.id, zone = dropZone(row, e), moving = nodeIndex[dragId];
    function listOf(id) { return parentOf[id] ? nodeIndex[parentOf[id]].children : ED.layers; }
    var from = listOf(dragId); from.splice(from.indexOf(moving), 1);
    if (zone === 'inside') { nodeIndex[target].children = nodeIndex[target].children || []; nodeIndex[target].children.unshift(moving); parentOf[dragId] = target; S.expanded[target] = true; }
    else { var to = listOf(target); to.splice(to.indexOf(nodeIndex[target]) + (zone === 'after' ? 1 : 0), 0, moving); parentOf[dragId] = parentOf[target]; }
    var moved = dragId; dragId = null;
    select([moved]);
    DS.toast('Moved “' + esc(moving.name) + '”' + (zone === 'inside' ? ' into “' + esc(nodeIndex[target].name) + '”' : ''));
  });
  tree.addEventListener('dragend', function () { dragId = null; $$('.is-dragging, .drop-before, .drop-after, .drop-inside', tree).forEach(function (x) { x.classList.remove('is-dragging', 'drop-before', 'drop-after', 'drop-inside'); }); });

  /* Pages */
  $('#page-list').addEventListener('click', function (e) {
    var b = e.target.closest('.page-row'); if (!b) return;
    $$('.page-row').forEach(function (x) { x.setAttribute('aria-current', String(x === b)); });
    if (b.textContent !== 'Design') DS.toast('“' + esc(b.textContent) + '” page is empty in this prototype');
  });
  $('#add-page').addEventListener('click', function () {
    var b = document.createElement('button'); b.className = 'page-row'; b.type = 'button'; b.setAttribute('role', 'option'); b.textContent = 'Page ' + ($$('.page-row').length + 1);
    $('#page-list').appendChild(b); b.click();
  });

  /* ======================================================================
     Canvas pointer interactions
     ====================================================================== */
  function nodeAt(target, deep) {
    var lab = target.closest('[data-node-label]'); if (lab) return lab.dataset.nodeLabel;
    var el = target.closest('[data-node]');
    if (!el || !world.contains(el)) return null;
    if (deep) return el.dataset.node;
    // Like the reference app: first click selects the top-level frame's direct child; click on frame background selects the frame
    var id = el.dataset.node;
    if (id === 'sec') return null;
    var chain = [id], p = parentOf[id];
    while (p && nodeIndex[p].type !== 'section') { chain.unshift(p); p = parentOf[p]; }
    // If the current selection is already inside the chain, go one level deeper
    var cur = S.sel[0], ci = chain.indexOf(cur);
    if (ci > -1 && ci < chain.length - 1) return chain[ci + 1];
    return chain.length > 1 ? chain[1] : chain[0];
  }
  var drag = null;
  viewport.addEventListener('pointerdown', function (e) {
    if (e.button !== 0) return;
    if (body.classList.contains('is-eyedropping')) return;
    DS.menu.close();
    if (S.observe) stopObserve();
    if (S.tool === 'hand' || S.spaceHand) { drag = { kind: 'pan', x: e.clientX, y: e.clientY, tx: S.t.x, ty: S.t.y }; viewport.style.cursor = 'grabbing'; viewport.setPointerCapture(e.pointerId); return; }
    if (e.target.closest('.pin') || e.target.closest('.proto-handle')) return;
    if (S.mode === 'comment' || S.tool === 'comment') { newComment(e); return; }
    if (S.tool === 'sticky') { createSticky(e); return; }
    if (S.tool !== 'move' && S.tool !== 'scale') { DS.toast('Drawing is not part of the static prototype. Press V to return to Move.'); return; }
    if (S.mode === 'vector') { if (!e.target.closest('[data-node="logo"]')) exitVector(); return; }
    var id = nodeAt(e.target, e.metaKey);
    DS.closePopovers();
    if (!id) { select([]); return; }
    if (nodeIndex[id].locked) return;
    if (e.shiftKey) { var next = S.sel.slice(), i = next.indexOf(id); if (i > -1) next.splice(i, 1); else next.push(id); select(next); return; }
    if (S.sel.indexOf(id) < 0) select([id]);
    var el = nodeEl(id);
    if (el && el.hasAttribute('data-top')) drag = { kind: 'move', id: id, el: el, x: e.clientX, y: e.clientY, l: parseFloat(el.style.left), t: parseFloat(el.style.top), moved: false };
  });
  viewport.addEventListener('pointermove', function (e) {
    if (body.classList.contains('is-eyedropping')) { moveLoupe(e); return; }
    if (drag && drag.kind === 'pan') { S.t.x = drag.tx + e.clientX - drag.x; S.t.y = drag.ty + e.clientY - drag.y; applyTransform(); return; }
    if (drag && drag.kind === 'move') {
      var dx = (e.clientX - drag.x) / S.t.s, dy = (e.clientY - drag.y) / S.t.s;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 2 / S.t.s) return;
      drag.moved = true;
      var snap = smartGuides(drag, drag.l + dx, drag.t + dy);
      drag.el.style.left = snap.l + 'px'; drag.el.style.top = snap.t + 'px';
      drawOverlay(); drawProto();
      return;
    }
    if (S.measuring) measure(e.target);
  });
  function endDrag() {
    if (drag && drag.kind === 'pan') viewport.style.cursor = '';
    if (drag && drag.kind === 'move' && drag.moved) { transient = ''; drawOverlay(); applyPanel(); }
    drag = null;
  }
  viewport.addEventListener('pointerup', endDrag);
  viewport.addEventListener('pointercancel', endDrag);
  viewport.addEventListener('dblclick', function (e) {
    var id = nodeAt(e.target, false);
    if (id === 'logo' || (S.sel[0] === 'logo')) { enterVector(); return; }
    if (id && nodeIndex[id].type === 'text') DS.toast('Text editing happens on the canvas engine; the prototype only shows the Typography panel.');
  });
  viewport.addEventListener('wheel', function (e) {
    e.preventDefault();
    if (S.observe) stopObserve();
    if (e.ctrlKey || e.metaKey) { var vr = viewport.getBoundingClientRect(); zoomAt(S.t.s * Math.pow(1.0035, -e.deltaY), e.clientX - vr.left, e.clientY - vr.top); }
    else { S.t.x -= e.deltaX; S.t.y -= e.deltaY; applyTransform(); }
  }, { passive: false });
  viewport.addEventListener('contextmenu', function (e) {
    e.preventDefault();
    var id = nodeAt(e.target, e.metaKey);
    if (id && S.sel.indexOf(id) < 0) select([id]);
    if (!id) select([]);
    contextMenu(e.clientX, e.clientY);
  });
  $('#tree').addEventListener('contextmenu', function (e) {
    var row = e.target.closest('.layer'); if (!row) return;
    e.preventDefault();
    if (S.sel.indexOf(row.dataset.id) < 0) select([row.dataset.id]);
    contextMenu(e.clientX, e.clientY);
  });

  /* Smart guides while dragging a top-level frame */
  function smartGuides(d, l, t) {
    var el = d.el, w = el.offsetWidth, h = el.offsetHeight, th = 6 / S.t.s, lines = '', best = { x: null, y: null };
    var others = $$('[data-top]', world).filter(function (o) { return o !== el; }).map(function (o) { var L = parseFloat(o.style.left), T = parseFloat(o.style.top); return { l: L, t: T, r: L + o.offsetWidth, b: T + o.offsetHeight, cx: L + o.offsetWidth / 2, cy: T + o.offsetHeight / 2 }; });
    others.forEach(function (o) {
      [[l, o.l], [l, o.r], [l + w, o.r], [l + w, o.l], [l + w / 2, o.cx]].forEach(function (pair) { var diff = pair[1] - pair[0]; if (Math.abs(diff) < th && (best.x === null || Math.abs(diff) < Math.abs(best.x.diff))) best.x = { diff: diff, at: pair[1], o: o }; });
      [[t, o.t], [t, o.b], [t + h, o.b], [t + h, o.t], [t + h / 2, o.cy]].forEach(function (pair) { var diff = pair[1] - pair[0]; if (Math.abs(diff) < th && (best.y === null || Math.abs(diff) < Math.abs(best.y.diff))) best.y = { diff: diff, at: pair[1], o: o }; });
    });
    if (best.x) l += best.x.diff;
    if (best.y) t += best.y.diff;
    var T = S.t;
    function sx(v) { return T.x + v * T.s; } function sy(v) { return T.y + v * T.s; }
    if (best.x) { var y1 = Math.min(t, best.x.o.t), y2 = Math.max(t + h, best.x.o.b); lines += '<div class="guide-line v" style="left:' + sx(best.x.at) + 'px;top:' + sy(y1) + 'px;height:' + (y2 - y1) * T.s + 'px"></div>'; }
    if (best.y) {
      var x1 = Math.min(l, best.y.o.l), x2 = Math.max(l + w, best.y.o.r);
      lines += '<div class="guide-line h" style="top:' + sy(best.y.at) + 'px;left:' + sx(x1) + 'px;width:' + (x2 - x1) * T.s + 'px"></div>';
      // spacing to the neighbour on the same row
      var o = best.y.o, gapL = l - o.r, gapR = o.l - (l + w);
      if (gapL > 0 || gapR > 0) {
        var a = gapL > 0 ? o.r : l + w, b = gapL > 0 ? l : o.l, my = t + h / 2;
        lines += '<div class="guide-line h" style="top:' + sy(my) + 'px;left:' + sx(a) + 'px;width:' + (b - a) * T.s + 'px"></div><div class="measure-label" style="left:' + sx((a + b) / 2) + 'px;top:' + sy(my) + 'px">' + Math.round((b - a) * 2) + '</div>';
      }
    }
    transient = lines;
    return { l: l, t: t };
  }
  function showGuidesDemo() {
    var el = nodeEl('signin');
    select(['signin']);
    var d = { el: el };
    smartGuides(d, 255, 3);
    el.style.left = '255px'; el.style.top = '0px';
    drawOverlay();
  }

  /* Alt / Option: measure distance between selection and hovered layer */
  function measure(target) {
    transient = '';
    if (!S.sel.length) { drawOverlay(); return; }
    var hovId = target ? nodeAt(target, true) : null;
    var selEl = nodeEl(S.sel[0]); if (!selEl) return;
    var a = vpRect(selEl), hovEl = hovId && hovId !== S.sel[0] ? nodeEl(hovId) : (selEl.parentElement && selEl.parentElement.closest('[data-node]'));
    if (!hovEl || hovEl === selEl) { drawOverlay(); return; }
    var b = vpRect(hovEl), out = '<div class="measure-hover" style="left:' + b.l + 'px;top:' + b.t + 'px;width:' + b.w + 'px;height:' + b.h + 'px"></div>';
    function hl(x1, x2, y) { return x2 - x1 > 0 ? '<div class="guide-line h" style="left:' + x1 + 'px;top:' + y + 'px;width:' + (x2 - x1) + 'px"></div><div class="measure-label" style="left:' + (x1 + x2) / 2 + 'px;top:' + y + 'px">' + toDesign(x2 - x1) + '</div>' : ''; }
    function vl(y1, y2, x) { return y2 - y1 > 0 ? '<div class="guide-line v" style="top:' + y1 + 'px;left:' + x + 'px;height:' + (y2 - y1) + 'px"></div><div class="measure-label" style="left:' + x + 'px;top:' + (y1 + y2) / 2 + 'px">' + toDesign(y2 - y1) + '</div>' : ''; }
    var cx = a.l + a.w / 2, cy = a.t + a.h / 2;
    if (b.l <= a.l && b.r >= a.r && b.t <= a.t && b.b >= a.b) { // container: distances to its edges
      out += hl(b.l, a.l, cy) + hl(a.r, b.r, cy) + vl(b.t, a.t, cx) + vl(a.b, b.b, cx);
    } else {
      if (b.l >= a.r) out += hl(a.r, b.l, cy); else if (b.r <= a.l) out += hl(b.r, a.l, cy);
      if (b.t >= a.b) out += vl(a.b, b.t, cx); else if (b.b <= a.t) out += vl(b.b, a.t, cx);
    }
    transient = out;
    drawOverlay();
  }
  function measureDemo() {
    select(['onb-title']);
    S.measuring = true;
    measure(nodeEl('onb-body'));
  }

  /* ======================================================================
     Vector edit mode
     ====================================================================== */
  function enterVector() {
    select(['logo']);
    S.mode = 'vector';
    $('#toolbar').hidden = true; $('#toolbar-vector').hidden = false;
    applyPanel(); drawOverlay(); emit();
  }
  function exitVector() {
    if (S.mode !== 'vector') return;
    S.mode = null;
    $('#toolbar').hidden = false; $('#toolbar-vector').hidden = true;
    applyPanel(); drawOverlay(); emit();
  }
  $('#vector-done').addEventListener('click', exitVector);
  $('#toolbar-vector').addEventListener('click', function (e) {
    var b = e.target.closest('[data-vtool]'); if (!b) return;
    $$('[data-vtool]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
  });

  /* ======================================================================
     Toolbar
     ====================================================================== */
  var TOOLS = {
    move: { group: 'move', label: 'Move', icon: 'mouse-pointer-2', kbd: 'V' },
    hand: { group: 'move', label: 'Hand tool', icon: 'hand', kbd: 'H' },
    scale: { group: 'move', label: 'Scale', icon: 'scaling', kbd: 'K' },
    frame: { group: 'region', label: 'Frame', icon: 'frame', kbd: 'F' },
    section: { group: 'region', label: 'Section', icon: 'square-dashed', kbd: '⇧S' },
    slice: { group: 'region', label: 'Slice', icon: 'slice', kbd: '⌃⇧S' },
    rect: { group: 'shape', label: 'Rectangle', icon: 'square', kbd: 'R' },
    line: { group: 'shape', label: 'Line', icon: 'minus', kbd: 'L' },
    arrow: { group: 'shape', label: 'Arrow', icon: 'move-up-right', kbd: '⇧L' },
    ellipse: { group: 'shape', label: 'Ellipse', icon: 'circle', kbd: 'O' },
    polygon: { group: 'shape', label: 'Polygon', icon: 'triangle', kbd: '' },
    star: { group: 'shape', label: 'Star', icon: 'star', kbd: '' },
    image: { group: 'shape', label: 'Image/video…', icon: 'image', kbd: '⇧⌘K' },
    pen: { group: 'creation', label: 'Pen', icon: 'pen-tool', kbd: 'P' },
    pencil: { group: 'creation', label: 'Pencil', icon: 'pencil', kbd: '⇧P' },
    text: { group: 'text', label: 'Text', icon: 'type', kbd: 'T' },
    textpath: { group: 'text', label: 'Text on path', icon: 'spline', kbd: '' },
    comment: { group: 'comment', label: 'Comment', icon: 'message-circle', kbd: 'C' },
    sticky: { group: 'comment', label: 'Sticky note', icon: 'sticky-note', kbd: 'S' }
  };
  var groupTool = { move: 'move', region: 'frame', shape: 'rect', creation: 'pen', text: 'text', comment: 'comment' };
  function setTool(name) {
    var t = TOOLS[name]; if (!t) return;
    if (name === 'image') { DS.toast('Place image/video opens the system file picker'); return; }
    if (S.mode === 'vector') exitVector();
    if (name !== 'comment' && S.mode === 'comment') exitComment();
    S.tool = name; body.dataset.tool = name;
    groupTool[t.group] = name;
    $$('.tool-group').forEach(function (g) {
      var gname = g.dataset.group, btn = g.querySelector('[data-tool-btn]'), cur = TOOLS[groupTool[gname]];
      btn.innerHTML = icon(cur.icon);
      btn.setAttribute('aria-label', cur.label);
      btn.dataset.tip = cur.label; btn.dataset.kbd = cur.kbd; btn.dataset.tipPlace = 'top-center';
      btn.setAttribute('aria-pressed', String(gname === t.group));
    });
    if (name === 'comment') enterComment();
    emit();
  }
  $('#toolbar').addEventListener('click', function (e) {
    var b = e.target.closest('[data-tool-btn]');
    if (b) { setTool(groupTool[b.closest('.tool-group').dataset.group]); return; }
    var c = e.target.closest('[data-caret]');
    if (c) toolMenu(c.dataset.caret, c);
  });
  function toolMenu(group, anchor) {
    anchor = anchor || $('[data-caret="' + group + '"]');
    var list = Object.keys(TOOLS).filter(function (k) { return TOOLS[k].group === group; }).map(function (k) {
      return { label: TOOLS[k].label, icon: TOOLS[k].icon, kbd: TOOLS[k].kbd, checked: S.tool === k, action: function () { setTool(k); } };
    });
    DS.menu.toggle(list, { anchor: anchor, placement: 'top-start' });
  }
  $('#actions-btn').addEventListener('click', openPalette);

  /* ======================================================================
     Right panel: tabs, generic selects, misc buttons
     ====================================================================== */
  function setTab(tab) {
    S.tab = tab; body.dataset.tab = tab;
    $$('[data-tab-btn]').forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.tabBtn === tab)); });
    applyPanel(); drawOverlay(); drawProto(); emit();
  }
  $('#rp-tabs').addEventListener('click', function (e) { var b = e.target.closest('[data-tab-btn]'); if (b) setTab(b.dataset.tabBtn); });
  $('#rp-tabs').addEventListener('keydown', function (e) {
    if (!e.target.closest('[data-tab-btn]') || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    setTab(S.tab === 'design' ? 'prototype' : 'design'); $('[data-tab-btn="' + S.tab + '"]').focus();
  });
  document.addEventListener('click', function (e) {
    var sel = e.target.closest('[data-options]');
    if (sel && !sel.closest('.menu')) {
      var span = sel.querySelector('span'), cur = span.textContent;
      DS.menu.toggle(sel.dataset.options.split('|').map(function (o) { return { label: o, checked: o === cur, action: function () { span.textContent = o; if (sel.id === 'ix-dest') renderIx(); } }; }), { anchor: sel, compact: true });
      return;
    }
    var ob = e.target.closest('[data-options-btn]');
    if (ob) { e.preventDefault(); var inp = ob.parentElement.querySelector('input'); DS.menu.toggle(ob.dataset.optionsBtn.split('|').map(function (o) { return { label: o, checked: inp.value === o, action: function () { inp.value = o; } }; }), { anchor: ob, compact: true, placement: 'bottom-end' }); return; }
    var sz = e.target.closest('[data-sizing]');
    if (sz) { e.preventDefault(); sizingMenu(sz); return; }
    var rm = e.target.closest('[data-remove-row]');
    if (rm) { var row = rm.closest('.paint-row, .export-row, .flow-row'); if (row) row.hidden = true; return; } // hide, never remove: rows are templates other code reads by id
    var cmd = e.target.closest('[data-cmd]');
    if (cmd) { runCmd(cmd.dataset.cmd); return; }
    var seg = e.target.closest('.seg > button');
    if (seg && seg.closest('[role="radiogroup"]') && !seg.closest('#flow-seg') && !seg.closest('[aria-label="Paint type"]')) { $$('button', seg.parentElement).forEach(function (x) { x.setAttribute('aria-pressed', String(x === seg)); }); }
    var ct = e.target.closest('[data-color-target]');
    if (ct && !e.target.matches('input')) { openColor(ct, ct.dataset.colorTarget === 'fill-lib' ? 'libraries' : 'solid'); return; }
    if (e.target.closest('[data-close-pop]')) { DS.closePopovers(); }
  });
  function sizingMenu(btn) {
    var k = btn.dataset.sizing, n = nodeIndex[S.sel[0]];
    if (k === 'gap') { DS.menu.open([{ label: 'Fixed gap', checked: true }, { label: 'Auto (space between)', checked: false }], { anchor: btn, compact: true, placement: 'bottom-end' }); return; }
    var dim = k === 'w' ? 'width' : 'height', cur = (sizing[n.id] || {})[k] || 'Fixed';
    var inParentAL = parentOf[n.id] && nodeIndex[parentOf[n.id]].al;
    function set(v) { sizing[n.id] = sizing[n.id] || { w: 'Fixed', h: 'Fixed' }; sizing[n.id][k] = v; applyPanel(); drawOverlay(); }
    DS.menu.open([
      { label: 'Fixed ' + dim, checked: cur === 'Fixed', action: function () { set('Fixed'); } },
      { label: 'Hug contents', checked: cur === 'Hug', disabled: !n.al && !/text|instance/.test(n.type), action: function () { set('Hug'); } },
      { label: 'Fill container', checked: cur === 'Fill', disabled: !inParentAL, action: function () { set('Fill'); } },
      { sep: true },
      { label: 'Add min ' + dim + '…' }, { label: 'Add max ' + dim + '…' }
    ], { anchor: btn, compact: true, placement: 'bottom-end' });
  }
  $('#lock-ratio').addEventListener('click', function () { var on = this.getAttribute('aria-pressed') !== 'true'; this.setAttribute('aria-pressed', String(on)); this.classList.toggle('is-on', on); this.querySelector('use').setAttribute('href', on ? '#i-link-2' : '#i-unlink'); });
  $('#clip-content').addEventListener('change', function () { var el = nodeEl(S.sel[0]); if (el && el.classList.contains('cv-frame')) el.classList.toggle('no-clip', !this.checked); });
  $('#toggle-guides-vis').addEventListener('click', function () { toggleFlag('layoutGuides'); });
  $('#add-fill').addEventListener('click', function () {
    var list = $('#fill-list'), tpl = list.querySelector('.paint-row[data-not-for]');
    if (tpl.hidden) { tpl.hidden = false; return; }
    var row = tpl.cloneNode(true); row.querySelector('input').value = 'D9D9D9'; row.querySelector('.swatch').style.setProperty('--swatch', '#D9D9D9'); row.querySelector('.swatch').removeAttribute('id'); row.querySelector('input').removeAttribute('id');
    list.insertBefore(row, list.firstChild); row.hidden = false;
  });
  $('#add-effect').addEventListener('click', function () { DS.toast('Effect added: Drop shadow (X 0, Y 4, Blur 16, 12%)'); });
  $('#add-export').addEventListener('click', function () { var r = $('.export-row'); if (r.hidden) { r.hidden = false; return; } var c = r.cloneNode(true); c.hidden = false; r.parentElement.insertBefore(c, r); });
  $('#add-stroke').addEventListener('click', function () { DS.toast('Stroke added'); });
  $('#add-interaction').addEventListener('click', function () {
    if (!S.sel.length) return;
    ED.connections.push({ from: S.sel[0], to: 'home', trigger: 'On click', action: 'Navigate to', anim: 'Instant' });
    renderIx(); drawProto();
    var rows = $$('.ix-row'); openInteraction(rows[rows.length - 1]);
  });
  $('#add-flow-start').addEventListener('click', function () { var r = $('#flow-start-row'); if (r.hidden) r.hidden = false; else DS.toast('Flow starting point added: “Flow 2”'); });
  [['#blend-btn', ['Pass through', 'Normal', 'Darken', 'Multiply', 'Color burn', 'Lighten', 'Screen', 'Color dodge', 'Overlay', 'Soft light', 'Hard light', 'Difference', 'Exclusion', 'Hue', 'Saturation', 'Color', 'Luminosity'], 'Pass through'],
   ['#font-family', ['Inter', 'Be Vietnam Pro', 'Roboto', 'Noto Sans', 'Montserrat', 'Lexend'], 'Inter']].forEach(function (cfg) {
    $(cfg[0]).addEventListener('click', function () {
      var btn = this, span = btn.querySelector('span'), cur = span ? span.textContent : cfg[2];
      DS.menu.toggle([{ heading: cfg[0] === '#font-family' ? 'Fonts with Vietnamese support' : 'Blend mode' }].concat(cfg[1].map(function (o) { return { label: o, checked: o === cur, action: function () { if (span) span.textContent = o; } }; })), { anchor: btn, compact: true, placement: 'bottom-end' });
    });
  });
  $('#distribute-btn').addEventListener('click', function () {
    DS.menu.toggle([{ label: 'Tidy up', kbd: '⌃⌥T' }, { sep: true }, { label: 'Distribute horizontal spacing', kbd: '⌃⌥H' }, { label: 'Distribute vertical spacing', kbd: '⌃⌥V' }, { sep: true }, { label: 'Distribute left edges' }, { label: 'Distribute horizontal centers' }, { label: 'Distribute top edges' }, { label: 'Distribute vertical centers' }], { anchor: this, placement: 'bottom-end' });
  });
  $('#layout-more').addEventListener('click', function () {
    DS.menu.toggle([{ label: 'Add layout guide' }, { label: 'Show layout guides', kbd: '⇧G', checked: S.layoutGuides, action: function () { toggleFlag('layoutGuides'); } }, { sep: true }, { label: 'Wrap (horizontal layout)', checked: function () { var n = nodeIndex[S.sel[0]]; return !!(n && n.wrap); }, disabled: !(S.sel.length && nodeIndex[S.sel[0]].al === 'horizontal'), action: function () { var n = nodeIndex[S.sel[0]]; n.wrap = !n.wrap; } }, { label: 'Suggest auto layout', kbd: '⌃⇧A' }, { label: 'Remove auto layout', kbd: '⌥⇧A', action: function () { var n = nodeIndex[S.sel[0]]; n.al = null; applyPanel(); } }], { anchor: this, placement: 'bottom-end' });
  });
  $('#sel-more').addEventListener('click', function () { var r = this.getBoundingClientRect(); contextMenu(r.left - 180, r.bottom + 4); });
  $('#sel-type-btn').addEventListener('click', function () {
    var st = panelState();
    if (st === 'frame') DS.menu.toggle([{ heading: 'Phone' }, { label: 'Phone 390 × 844', checked: true }, { label: 'Phone 360 × 800' }, { heading: 'Tablet' }, { label: 'Tablet 834 × 1194' }, { heading: 'Desktop' }, { label: 'Desktop 1440 × 1024' }, { label: 'Desktop 1920 × 1080' }, { sep: true }, { label: 'Convert to section' }, { label: 'Convert to group' }], { anchor: this });
    else if (st === 'shape') DS.menu.toggle([{ label: 'Convert to frame', kbd: '⌥⌘G' }, { label: 'Use as mask', kbd: '⌃⌘M' }], { anchor: this });
    else DS.menu.toggle([{ label: 'Select layer', checked: true }, { label: 'Select matching layers', kbd: '⌥⌘A' }], { anchor: this });
  });
  $('#instance-more').addEventListener('click', function () {
    DS.menu.toggle([{ label: 'Go to main component' }, { label: 'Reset all changes' }, { label: 'Push changes to main component' }, { sep: true }, { label: 'Detach instance', kbd: '⌥⌘B', action: function () { DS.toast('Instance detached (prototype)'); } }], { anchor: this, placement: 'bottom-end' });
  });
  $('#swap-btn').addEventListener('click', function () {
    DS.menu.toggle([{ heading: 'Local components' }, { label: 'Button', checked: true }, { label: 'Input' }, { label: 'Tab bar' }, { heading: 'Core UI kit' }, { label: 'Badge' }, { label: 'Toggle' }], { anchor: this, placement: 'bottom-end' });
  });
  $('#add-prop').addEventListener('click', function () {
    DS.menu.toggle([{ label: 'Variant', icon: 'component' }, { label: 'Boolean', icon: 'toggle-left' }, { label: 'Text', icon: 'type' }, { label: 'Instance swap', icon: 'diamond' }, { label: 'Slot', icon: 'square-dashed' }], { anchor: this, placement: 'bottom-end' });
  });
  $('#text-style-btn').addEventListener('click', function () {
    var chip = $('#text-style-chip .name');
    DS.menu.toggle([{ heading: 'Local text styles' }].concat(['Heading/H1', 'Heading/H2', 'Body/Regular', 'Body/Small', 'Label/Medium'].map(function (s) { return { label: s, checked: chip.textContent === s, action: function () { chip.textContent = s; } }; })).concat([{ sep: true }, { label: 'Create style…' }]), { anchor: this, placement: 'bottom-end' });
  });
  $('#stroke-sides').addEventListener('click', function () { DS.menu.toggle(['All', 'Top', 'Bottom', 'Left', 'Right', 'Custom'].map(function (s, i) { return { label: s, checked: i === 0 }; }), { anchor: this, placement: 'bottom-end', compact: true }); });

  /* ======================================================================
     Popovers
     ====================================================================== */
  DS.closePopovers = function () {
    $$('.popover').forEach(function (p) { p.hidden = true; });
    $$('.ix-row[aria-expanded="true"]').forEach(function (r) { r.setAttribute('aria-expanded', 'false'); });
    $$('.pin.is-active').forEach(function (p) { p.classList.remove('is-active'); });
    stopEyedropper();
  };
  function showPop(id, anchorRect, placement) {
    DS.menu.close();
    var p = $(id); $$('.popover').forEach(function (x) { if (x !== p) x.hidden = true; });
    p.hidden = false; DS.place(p, anchorRect, placement || 'left-start');
    emit();
    return p;
  }
  document.addEventListener('pointerdown', function (e) {
    if (e.target.closest('.popover, .menu, [data-color-target], .ix-row, .pin, .loupe, .scrim, .proto-dock')) return;
    if (body.classList.contains('is-eyedropping')) return;
    if (e.target.closest('#viewport') && S.mode === 'comment') return;
    $$('.popover').forEach(function (p) { p.hidden = true; });
  });

  /* Color picker */
  var colorTarget = null, hue = 205;
  function openColor(anchor, view) {
    colorTarget = anchor;
    var rp = $('.rp').getBoundingClientRect(), ar = anchor.getBoundingClientRect();
    showPop('#pop-color', { left: rp.left, right: rp.left, top: ar.top - 60, bottom: ar.top - 60, width: 0, height: 0 }, 'left-start');
    var cur = anchor.querySelector('input') ? anchor.querySelector('input').value : (anchor.querySelector('.swatch') ? getComputedStyle(anchor.querySelector('.swatch')).getPropertyValue('--swatch') : '');
    cur = String(cur).trim().replace('#', '').toUpperCase();
    if (/^[0-9A-F]{6}$/.test(cur)) { $('#cp-hex').value = cur; $('#cp-alpha').style.setProperty('--cp-color', '#' + cur); }
    setCpTab(view === 'libraries' ? 'libraries' : 'custom');
    setCpType(view === 'gradient' || view === 'image' ? view : 'solid');
  }
  function setCpTab(tab) {
    $$('[data-cp-tab]').forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.cpTab === tab)); });
    $$('[data-cp-view]').forEach(function (v) { v.hidden = v.dataset.cpView !== tab; });
  }
  function setCpType(type) {
    $$('[data-cp-type]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.cpType === type)); });
    $$('[data-cp-sub]').forEach(function (v) { v.hidden = v.dataset.cpSub.split(' ').indexOf(type) < 0; });
  }
  $('#pop-color').addEventListener('click', function (e) {
    var t = e.target.closest('[data-cp-tab]'); if (t) { setCpTab(t.dataset.cpTab); return; }
    var ty = e.target.closest('[data-cp-type]'); if (ty) { setCpType(ty.dataset.cpType); return; }
    var sw = e.target.closest('[data-pick]'); if (sw) { applyColor(sw.dataset.pick, sw.querySelector('.swatch') ? sw.textContent.trim() : null); return; }
    var st = e.target.closest('.stop'); if (st) { $$('.stop').forEach(function (x) { x.classList.toggle('is-active', x === st); }); }
  });
  $('#cp-swatches').innerHTML = ED.swatches.map(function (c) { return '<button class="swatch" type="button" data-pick="' + c + '" style="--swatch:' + c + '" aria-label="' + c + '"></button>'; }).join('');
  function hsvToHex(h, s, v) {
    var f = function (n) { var k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    return [f(5), f(3), f(1)].map(function (x) { return ('0' + Math.round(x * 255).toString(16)).slice(-2); }).join('').toUpperCase();
  }
  function applyColor(hex, styleName) {
    hex = hex.replace('#', '').toUpperCase();
    $('#cp-hex').value = hex;
    $('#cp-alpha').style.setProperty('--cp-color', '#' + hex);
    if (!colorTarget) return;
    var sw = colorTarget.querySelector('.swatch'); if (sw) sw.style.setProperty('--swatch', '#' + hex);
    var inp = colorTarget.querySelector('input'), nm = colorTarget.querySelector('.name');
    if (styleName && nm) { nm.textContent = styleName; colorTarget.classList.add('is-variable'); }
    else if (inp) inp.value = hex;
    else if (nm) { nm.textContent = hex; colorTarget.classList.remove('is-variable'); }
    if (colorTarget.dataset.colorTarget === 'fill' && S.sel.length === 1) { var el = nodeEl(S.sel[0]); if (el && el.classList.contains('cv-frame')) el.style.background = '#' + hex; }
  }
  function dragSlider(el, onMove) {
    el.addEventListener('pointerdown', function (e) {
      el.setPointerCapture(e.pointerId);
      function mv(ev) { var r = el.getBoundingClientRect(); onMove(Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height))); }
      mv(e);
      el.addEventListener('pointermove', mv);
      el.addEventListener('pointerup', function up() { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); });
    });
  }
  var sv = { s: 0.85, v: 0.65 };
  dragSlider($('#cp-sv'), function (x, y) { sv.s = x; sv.v = 1 - y; $('#cp-sv-knob').style.left = x * 100 + '%'; $('#cp-sv-knob').style.top = y * 100 + '%'; applyColor(hsvToHex(hue, sv.s, sv.v)); });
  dragSlider($('#cp-hue'), function (x) { hue = x * 360; $('#cp-hue-knob').style.left = x * 100 + '%'; $('#cp-sv').style.setProperty('--h', hue); $('#cp-hue').setAttribute('aria-valuenow', Math.round(hue)); applyColor(hsvToHex(hue, sv.s, sv.v)); });
  $('#cp-hue').addEventListener('keydown', function (e) { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); hue = (hue + (e.key === 'ArrowRight' ? 5 : -5) + 360) % 360; $('#cp-hue-knob').style.left = hue / 3.6 + '%'; $('#cp-sv').style.setProperty('--h', hue); applyColor(hsvToHex(hue, sv.s, sv.v)); } });
  $('#cp-hex').addEventListener('keydown', function (e) { if (e.key === 'Enter') { var v = this.value.replace('#', ''); if (/^[0-9a-f]{3}([0-9a-f]{3})?$/i.test(v)) applyColor(v.length === 3 ? v.replace(/./g, '$&$&') : v); this.blur(); } });
  $('#fill-hex').addEventListener('keydown', function (e) { if (e.key === 'Enter') { colorTarget = this.closest('.paint'); applyColor(this.value); this.blur(); } });

  /* Eyedropper: samples the computed background color under the pointer */
  function startEyedropper() { body.classList.add('is-eyedropping'); $('#loupe').hidden = false; emit(); }
  function stopEyedropper() { body.classList.remove('is-eyedropping'); var l = $('#loupe'); if (l) l.hidden = true; }
  function sampleAt(x, y) {
    var el = document.elementFromPoint(x, y), c = 'rgb(255,255,255)';
    while (el && el !== document.body) { var bg = getComputedStyle(el).backgroundColor; if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') { c = bg; break; } el = el.parentElement; }
    var m = c.match(/\d+/g) || [255, 255, 255];
    return m.slice(0, 3).map(function (n) { return ('0' + (+n).toString(16)).slice(-2); }).join('').toUpperCase();
  }
  function moveLoupe(e) {
    var l = $('#loupe'); l.style.left = e.clientX + 'px'; l.style.top = e.clientY + 'px';
    l.hidden = true; var hex = sampleAt(e.clientX, e.clientY); l.hidden = false;
    l.style.background = '#' + hex; $('#loupe-hex').textContent = '#' + hex;
  }
  $('#eyedropper').addEventListener('click', function (e) { e.stopPropagation(); startEyedropper(); });
  document.addEventListener('click', function (e) {
    if (!body.classList.contains('is-eyedropping') || !e.target.closest('#viewport')) return;
    e.stopPropagation(); $('#loupe').hidden = true;
    applyColor(sampleAt(e.clientX, e.clientY)); stopEyedropper();
  }, true);

  /* Interactions list + popover */
  function frameName(id) { return nodeIndex[id] ? nodeIndex[id].name : id; }
  function relevantConnections() {
    if (!S.sel.length) return [];
    var id = S.sel[0];
    return ED.connections.filter(function (c) { return c.from === id || parentOf[c.from] === id; });
  }
  function renderIx() {
    var list = relevantConnections();
    $('#ix-list').innerHTML = list.length ? list.map(function (c, i) {
      return '<button class="ix-row" type="button" data-ix="' + ED.connections.indexOf(c) + '" aria-expanded="false"><span class="ico">' + icon('mouse-pointer-click') + '</span><span class="txt"><b>' + esc(c.trigger) + '</b> → ' + esc(frameName(c.to)) + (c.from !== S.sel[0] ? ' <span class="ps__muted">(' + esc(frameName(c.from)) + ')</span>' : '') + '</span></button>';
    }).join('') : '<p class="ps__hint">No interactions. Click + or drag the handle on the canvas to a frame.</p>';
    $('#flow-start-row').hidden = S.sel[0] !== 'onb';
  }
  $('#ix-list').addEventListener('click', function (e) { var r = e.target.closest('.ix-row'); if (r) openInteraction(r); });
  function openInteraction(row) {
    var c = ED.connections[+row.dataset.ix];
    $$('.ix-row').forEach(function (x) { x.setAttribute('aria-expanded', String(x === row)); });
    $('#ix-dest span').textContent = frameName(c.to);
    var rp = $('.rp').getBoundingClientRect(), r = row.getBoundingClientRect();
    showPop('#pop-interaction', { left: rp.left, right: rp.left, top: r.top - 40, bottom: r.top, width: 0, height: 0 }, 'left-start');
    $$('.ix-row').forEach(function (x) { x.setAttribute('aria-expanded', String(x === row)); });
  }

  /* ======================================================================
     Prototype canvas: connections, handle, flow start
     ====================================================================== */
  function drawProto() {
    var svg = $('#proto-layer');
    if (S.tab !== 'prototype') { svg.innerHTML = ''; return; }
    var out = '';
    ED.connections.forEach(function (c, i) {
      var a = nodeEl(c.from), b = nodeEl(c.to); if (!a || !b) return;
      var ra = vpRect(a), rb = vpRect(b);
      var x1 = ra.r, y1 = ra.t + ra.h / 2, x2 = rb.l, y2 = rb.t + Math.min(rb.h / 2, 60);
      if (rb.l < ra.l) { x2 = rb.r; }
      var dx = Math.max(40, Math.abs(x2 - x1) / 2), c1 = x1 + dx, c2 = x2 > x1 ? x2 - dx : x2 + dx;
      var d = 'M' + x1 + ' ' + y1 + ' C ' + c1 + ' ' + y1 + ', ' + c2 + ' ' + y2 + ', ' + x2 + ' ' + y2;
      var dir = x2 > x1 ? -1 : 1;
      out += '<path class="conn-hit" d="' + d + '" data-conn="' + i + '"/><path d="' + d + '"/><circle class="dot" cx="' + x1 + '" cy="' + y1 + '" r="3.5"/>' +
        '<path d="M' + (x2 + dir * 8) + ' ' + (y2 - 5) + ' L' + x2 + ' ' + y2 + ' L' + (x2 + dir * 8) + ' ' + (y2 + 5) + '" stroke-linecap="round" stroke-linejoin="round"/>';
    });
    if (tempConn) out += '<path d="' + tempConn + '" stroke-dasharray="4 3"/>';
    svg.innerHTML = out;
    // Flow starting point flag on Onboarding
    var onb = nodeEl('onb'), r = vpRect(onb);
    $$('.flow-start', viewport).forEach(function (x) { x.remove(); });
    var flag = document.createElement('div');
    flag.className = 'flow-start proto-only'; flag.style.cssText = 'position:absolute;z-index:11;left:' + r.l + 'px;top:' + (r.t - 20) + 'px';
    flag.innerHTML = icon('play') + 'Onboarding flow';
    flag.addEventListener('click', function () { openPresent(); });
    viewport.appendChild(flag);
    var lab = world.querySelector('[data-node-label="onb"]'); if (lab) lab.style.visibility = 'hidden';
  }
  document.addEventListener('ds:state', function () { var lab = world.querySelector('[data-node-label="onb"]'); if (lab) lab.style.visibility = S.tab === 'prototype' ? 'hidden' : ''; });
  $('#proto-layer').addEventListener('click', function (e) {
    var p = e.target.closest('[data-conn]'); if (!p) return;
    var c = ED.connections[+p.dataset.conn]; select([c.from]);
    var row = $('.ix-row[data-ix="' + p.dataset.conn + '"]'); if (row) openInteraction(row);
  });
  var tempConn = null;
  function drawProtoHandle() {
    if (S.tab !== 'prototype' || S.sel.length !== 1) return;
    var el = nodeEl(S.sel[0]); if (!el) return;
    var r = vpRect(el), h = document.createElement('button');
    h.type = 'button'; h.className = 'proto-handle'; h.setAttribute('aria-label', 'Drag to connect to a frame');
    h.style.left = r.r + 'px'; h.style.top = (r.t + r.h / 2) + 'px'; h.innerHTML = icon('plus');
    overlay.appendChild(h);
    h.addEventListener('pointerdown', function (e) {
      e.stopPropagation(); e.preventDefault();
      var vr = viewport.getBoundingClientRect(), x1 = r.r, y1 = r.t + r.h / 2;
      function mv(ev) { var x = ev.clientX - vr.left, y = ev.clientY - vr.top; tempConn = 'M' + x1 + ' ' + y1 + ' C ' + (x1 + 60) + ' ' + y1 + ', ' + (x - 60) + ' ' + y + ', ' + x + ' ' + y; drawProto(); }
      function up(ev) {
        document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up);
        tempConn = null;
        var under = document.elementFromPoint(ev.clientX, ev.clientY), fr = under && under.closest('.cv-frame[data-node]');
        if (fr && fr.dataset.node !== S.sel[0]) {
          ED.connections.push({ from: S.sel[0], to: fr.dataset.node, trigger: 'On click', action: 'Navigate to', anim: 'Instant' });
          renderIx(); drawProto();
          var rows = $$('.ix-row'); if (rows.length) openInteraction(rows[rows.length - 1]);
        } else drawProto();
      }
      document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
    });
  }

  /* ======================================================================
     Comments
     ====================================================================== */
  function enterComment() {
    S.mode = 'comment'; body.classList.add('mode-comment');
    if (S.tool !== 'comment') { S.tool = 'comment'; body.dataset.tool = 'comment'; setToolButtons(); }
    renderComments(); applyPanel(); drawOverlay(); drawPins(); emit();
  }
  function exitComment() {
    if (S.mode !== 'comment') return;
    S.mode = null; body.classList.remove('mode-comment');
    $$('.pin.is-new').forEach(function (p) { p.remove(); });
    DS.closePopovers(); applyPanel(); drawOverlay(); emit();
  }
  function setToolButtons() {
    $$('.tool-group').forEach(function (g) { g.querySelector('[data-tool-btn]').setAttribute('aria-pressed', String(TOOLS[S.tool] && TOOLS[S.tool].group === g.dataset.group)); });
  }
  function renderComments() {
    $('#comment-list').innerHTML = ED.comments.filter(function (c) { return !c.resolved || showResolved; }).map(function (c) {
      var m = c.msgs[0], p = PNAMES[m.by];
      return '<button class="comment-item" type="button" data-thread="' + c.id + '">' + avatarHtml(m.by) + '<div><span class="who">' + esc(p[0]) + '<span class="when">' + c.when + ' ago</span></span><div class="body">' + m.text + '</div>' + (c.msgs.length > 1 ? '<div class="replies">' + (c.msgs.length - 1) + ' repl' + (c.msgs.length > 2 ? 'ies' : 'y') + '</div>' : '') + '</div></button>';
    }).join('');
  }
  var showResolved = false;
  $('#comment-filter').addEventListener('click', function () {
    DS.menu.toggle([{ heading: 'Sort' }, { label: 'Sort by date', checked: true }, { label: 'Sort by unread' }, { sep: true }, { label: 'Show resolved comments', checked: showResolved, action: function () { showResolved = !showResolved; renderComments(); drawPins(); } }, { label: 'Only your threads', checked: false }], { anchor: this, placement: 'bottom-end' });
  });
  $('#comment-list').addEventListener('click', function (e) { var b = e.target.closest('[data-thread]'); if (b) openThread(+b.dataset.thread); });
  function drawPins() {
    var layer = $('#pin-layer'), t = S.t;
    $$('.pin:not(.is-new)', layer).forEach(function (p) { p.remove(); });
    ED.comments.forEach(function (c) {
      if (c.resolved && !showResolved) return;
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'pin' + (c.resolved ? ' is-resolved' : ''); b.dataset.pin = c.id;
      b.setAttribute('aria-label', 'Comment by ' + PNAMES[c.by][0]);
      b.style.left = (t.x + c.at[0] * t.s) + 'px'; b.style.top = (t.y + c.at[1] * t.s) + 'px';
      b.innerHTML = avatarHtml(c.by) + (c.msgs.length > 1 ? '<span class="count">' + c.msgs.length + '</span>' : '');
      layer.appendChild(b);
    });
    $$('.pin.is-new', layer).forEach(function (p) { p.style.left = (t.x + p._at[0] * t.s) + 'px'; p.style.top = (t.y + p._at[1] * t.s) + 'px'; });
  }
  $('#pin-layer').addEventListener('click', function (e) { var p = e.target.closest('[data-pin]'); if (p) openThread(+p.dataset.pin); });
  var activeThread = null;
  function openThread(id) {
    if (S.mode !== 'comment') enterComment();
    var c = ED.comments.filter(function (x) { return x.id === id; })[0]; activeThread = c;
    $('#thread-title').textContent = c ? 'Comment' : 'New comment';
    $('#thread-body').innerHTML = c ? c.msgs.map(function (m) { return '<div class="thread__msg">' + avatarHtml(m.by) + '<div><span class="who">' + esc(PNAMES[m.by][0]) + '<span class="when">' + m.when + ' ago</span></span><div>' + m.text + '</div></div></div>'; }).join('') : '';
    $('#thread-resolve').hidden = !c;
    $('#thread-input').placeholder = c ? 'Reply, @mention someone' : 'Add a comment, @mention someone';
    var pin = c ? $('.pin[data-pin="' + id + '"]') : $('.pin.is-new');
    $$('.pin').forEach(function (p) { p.classList.toggle('is-active', p === pin); });
    $$('.comment-item').forEach(function (x) { x.classList.toggle('is-active', +x.dataset.thread === id); });
    showPop('#pop-thread', pin.getBoundingClientRect(), 'right-start');
    $$('.pin').forEach(function (p) { p.classList.toggle('is-active', p === pin); });
    setTimeout(function () { $('#thread-input').focus(); }, 30);
  }
  function newComment(e) {
    if (e.target.closest('.pin')) return;
    if (S.mode !== 'comment') enterComment();
    $$('.pin.is-new').forEach(function (p) { p.remove(); });
    var vr = viewport.getBoundingClientRect(), t = S.t;
    var at = [(e.clientX - vr.left - t.x) / t.s, (e.clientY - vr.top - t.y) / t.s];
    var b = document.createElement('button'); b.type = 'button'; b.className = 'pin is-new'; b._at = at;
    b.innerHTML = avatarHtml('lp'); $('#pin-layer').appendChild(b); drawPins();
    openThread(null);
  }
  function sendComment() {
    var v = $('#thread-input').value.trim(); if (!v) return;
    var txt = esc(v).replace(/@([\wÀ-ỹ]+(?: [\wÀ-ỹ]+)?)/g, '<span class="mention">@$1</span>');
    if (activeThread) activeThread.msgs.push({ by: 'lp', when: 'now', text: txt });
    else { var np = $('.pin.is-new'); var c = { id: Date.now(), at: np._at, by: 'lp', when: 'now', resolved: false, msgs: [{ by: 'lp', when: 'now', text: txt }] }; ED.comments.push(c); np.remove(); activeThread = c; }
    $('#thread-input').value = '';
    renderComments(); drawPins(); openThread(activeThread.id);
  }
  $('#thread-send').addEventListener('click', sendComment);
  $('#thread-input').addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendComment(); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); DS.closePopovers(); } });
  $('#thread-resolve').addEventListener('click', function () { if (activeThread) { activeThread.resolved = true; DS.closePopovers(); renderComments(); drawPins(); DS.toast('Thread resolved · <a href="#" id="undo-resolve">Undo</a>'); } });
  $('#thread-more').addEventListener('click', function () { DS.menu.toggle([{ label: 'Mark as unread' }, { label: 'Copy link' }, { sep: true }, { label: 'Delete thread', danger: true }], { anchor: this, placement: 'bottom-end' }); });
  document.addEventListener('click', function (e) { if (e.target.id === 'undo-resolve') { e.preventDefault(); ED.comments.forEach(function (c) { if (c === activeThread) c.resolved = false; }); renderComments(); drawPins(); e.target.closest('.toast').remove(); } });

  /* ======================================================================
     Version history
     ====================================================================== */
  function openHistory() {
    S.mode = 'history'; renderHistory(); applyPanel(); emit();
  }
  function closeHistory() { body.classList.remove('is-viewing-version'); S.mode = null; S.versionViewing = null; $('#version-banner').hidden = true; viewport.style.filter = ''; applyPanel(); emit(); }
  function renderHistory() {
    $('#history-list').innerHTML = ED.versions.map(function (g, gi) {
      return '<div class="vh-group">' + g.group + '</div>' + g.items.map(function (v, vi) {
        var key = gi + '-' + vi, active = S.versionViewing ? S.versionViewing === key : v.current;
        return '<button class="vh-item' + (v.named || v.current ? ' is-named' : '') + (active ? ' is-active' : '') + '" type="button" data-version="' + key + '"><span class="node"></span><div><div class="title">' + esc(v.title) + '</div>' + (v.desc ? '<div class="desc">' + esc(v.desc) + '</div>' : '') + '<div class="by">' + (v.by ? avatarHtml(v.by, 'avatar--sm') + esc(PNAMES[v.by][0]) + ' · ' : '') + v.when + '</div></div>' + (v.current ? '<span></span>' : '<span class="icon-btn" data-version-menu="' + key + '" aria-label="Version options">' + icon('ellipsis') + '</span>') + '</button>';
      }).join('');
    }).join('');
  }
  $('#history-list').addEventListener('click', function (e) {
    var m = e.target.closest('[data-version-menu]');
    var b = e.target.closest('[data-version]'); if (!b) return;
    var key = b.dataset.version, p = key.split('-'), v = ED.versions[+p[0]].items[+p[1]];
    if (m) { DS.menu.open([{ label: 'Restore this version' , action: restoreVersion }, { label: 'Duplicate' }, { label: 'Copy link' }, { sep: true }, { label: v.named ? 'Edit version info' : 'Name this version' }], { anchor: m, placement: 'bottom-end' }); return; }
    if (v.current) { body.classList.remove('is-viewing-version'); S.versionViewing = null; $('#version-banner').hidden = true; viewport.style.filter = ''; }
    else { body.classList.add('is-viewing-version'); S.versionViewing = key; $('#version-text').textContent = 'Viewing “' + v.title + '” · ' + v.when; $('#version-banner').hidden = false; viewport.style.filter = 'saturate(0.7)'; }
    renderHistory();
  });
  function restoreVersion() { body.classList.remove('is-viewing-version'); DS.toast('Version restored. The current state was saved to version history.'); S.versionViewing = null; $('#version-banner').hidden = true; viewport.style.filter = ''; renderHistory(); }
  $('#version-restore').addEventListener('click', restoreVersion);
  $('#version-done').addEventListener('click', function () { body.classList.remove('is-viewing-version'); S.versionViewing = null; $('#version-banner').hidden = true; viewport.style.filter = ''; renderHistory(); });
  $('#history-close').addEventListener('click', closeHistory);
  $('#history-save').addEventListener('click', function () { ED.versions[0].items.splice(1, 0, { title: 'Untitled version', by: 'lp', when: 'Now', named: true }); renderHistory(); DS.toast('Saved to version history'); });
  $('#history-filter').addEventListener('click', function () { DS.menu.toggle([{ label: 'Show autosave versions', checked: true }, { label: 'Only named versions', checked: false }], { anchor: this, placement: 'bottom-end' }); });

  /* ======================================================================
     Multiplayer: avatars, cursors, observation mode
     ====================================================================== */
  function renderAvatars() {
    $('#mp-avatars').innerHTML = ED.people.slice().reverse().map(function (p) {
      return '<button class="avatar' + (S.observe === p.id ? ' is-following' : '') + '" type="button" data-observe="' + p.id + '" style="--c: var(' + p.color + ')" aria-label="' + esc(p.name) + ' — click to follow" data-tip="' + esc(p.name) + ' · click to follow">' + p.ini + '</button>';
    }).join('');
  }
  $('#mp-avatars').addEventListener('click', function (e) { var b = e.target.closest('[data-observe]'); if (b) { if (S.observe === b.dataset.observe) stopObserve(); else startObserve(b.dataset.observe); } });
  var cursorEls = {};
  function buildCursors() {
    ED.people.forEach(function (p) {
      var c = document.createElement('div');
      c.className = 'mp-cursor'; c.style.setProperty('--c', 'var(' + p.color + ')');
      c.innerHTML = '<svg viewBox="0 0 18 18"><path d="M2 1.5 L15 8 L9 9.5 L6.5 15.5 Z" fill="var(--c)" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg><span>' + esc(p.name) + '</span>';
      $('#mp-layer').appendChild(c); cursorEls[p.id] = c;
    });
  }
  function placeCursors() {
    ED.people.forEach(function (p) { var c = cursorEls[p.id]; if (c) c.style.transform = 'translate(' + (S.t.x + p.cursor[0] * S.t.s) + 'px,' + (S.t.y + p.cursor[1] * S.t.s) + 'px)'; });
  }
  function wander() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    ED.people.forEach(function (p) {
      var target = p.selection ? nodeEl(p.selection) : null, b = target ? elWorldRect(target) : { l: 100, t: 480, r: 300, b: 600 };
      p.cursor = [b.l + Math.random() * (b.r - b.l), b.t + Math.random() * (b.b - b.t)];
    });
    placeCursors();
    if (S.observe) followView();
  }
  function startObserve(id) {
    S.observe = id; var p = people(id);
    $('#stage').classList.add('is-observing'); $('#stage').style.setProperty('--observe', 'var(' + p.color + ')');
    $('#observe-banner').hidden = false; $('#observe-text').textContent = 'Following ' + p.name;
    renderAvatars(); followView(); emit();
  }
  function followView() { var p = people(S.observe); var b = worldBounds([p.selection ? (parentOf[p.selection] && nodeIndex[parentOf[p.selection]].type === 'frame' ? parentOf[p.selection] : p.selection) : 'btnset']); fitTo(b, 90); }
  function stopObserve() {
    if (!S.observe) return;
    S.observe = null; $('#stage').classList.remove('is-observing'); $('#observe-banner').hidden = true; renderAvatars(); emit();
  }
  $('#observe-stop').addEventListener('click', stopObserve);

  /* ======================================================================
     Present view
     ====================================================================== */
  var presentOrder = ['onb', 'signin', 'home'], presentIdx = 0;
  function screenFor(id) {
    var src = nodeEl(id).querySelector('.mock').cloneNode(true);
    $$('[data-node]', src).forEach(function (el) {
      var conn = ED.connections.filter(function (c) { return c.from === el.dataset.node; })[0];
      if (conn) { el.classList.add('hotspot'); el.dataset.goto = conn.to; el.setAttribute('role', 'button'); el.tabIndex = 0; }
      el.removeAttribute('data-node');
    });
    var wrap = document.createElement('div'); wrap.className = 'p-screen';
    var inner = document.createElement('div'); inner.style.cssText = 'position:absolute;left:0;top:0;width:195px;height:422px;transform-origin:0 0;transform:scale(' + (336 / 195) + ')';
    inner.appendChild(src); wrap.appendChild(inner);
    return wrap;
  }
  function showScreen(id, dir) {
    var scr = $('#device-screen'), old = scr.querySelector('.p-screen:not(.is-leave)'), nw = screenFor(id);
    presentIdx = presentOrder.indexOf(id);
    if (old && dir) { nw.classList.add('is-enter'); scr.appendChild(nw); requestAnimationFrame(function () { requestAnimationFrame(function () { nw.classList.remove('is-enter'); old.classList.add('is-leave'); setTimeout(function () { old.remove(); }, 320); }); }); }
    else { scr.innerHTML = ''; scr.appendChild(nw); }
  }
  function openPresent() { $('#present').hidden = false; showScreen('onb'); setTimeout(function () { $('#present-close').focus(); }, 30); emit(); }
  function closePresent() { $('#present').hidden = true; emit(); }
  $('#present-btn').addEventListener('click', openPresent);
  $('#present-close').addEventListener('click', closePresent);
  $('#present-restart').addEventListener('click', function () { showScreen('onb'); });
  $('#present-stage').addEventListener('click', function (e) {
    var h = e.target.closest('.hotspot');
    if (h) { showScreen(h.dataset.goto, 1); return; }
    if (e.target.closest('.device')) { var st = $('#present-stage'); st.classList.add('flash'); setTimeout(function () { st.classList.remove('flash'); }, 500); }
  });
  $('#present-menu').addEventListener('click', function () {
    DS.menu.toggle([{ label: 'Present', kbd: '⌥⌘↵', action: openPresent }, { label: 'Present from selected frame', disabled: !S.sel.length }, { sep: true }, { label: 'Prototype settings…', action: function () { select([]); setTab('prototype'); } }], { anchor: this, placement: 'bottom-end' });
  });

  /* ======================================================================
     Command palette (Actions)
     ====================================================================== */
  var CMDS;
  function buildCmds() {
    CMDS = [
      { label: 'Show/Hide rulers', icon: 'ruler', kbd: '⇧R', run: function () { toggleFlag('rulers'); } },
      { label: 'Show/Hide pixel grid', icon: 'grid-3x3', kbd: '⇧\'', run: function () { toggleFlag('pixelGrid'); } },
      { label: 'Show/Hide layout guides', icon: 'columns-3', kbd: '⇧G', run: function () { toggleFlag('layoutGuides'); } },
      { label: 'Outline mode', icon: 'square-dashed', kbd: '⌘Y', run: function () { toggleFlag('outline'); } },
      { label: 'Show/Hide stickies', icon: 'sticky-note', run: function () { toggleFlag('stickies'); } },
      { label: 'Zoom to fit', icon: 'maximize-2', kbd: '⇧1', run: zoomFit },
      { label: 'Zoom to 100%', icon: 'search', kbd: '⌘0', run: function () { zoomTo(100); } },
      { label: 'Add auto layout', icon: 'rows-3', kbd: '⇧A', run: function () { runCmd('auto-layout'); } },
      { label: 'Create component', icon: 'component', kbd: '⌥⌘K', run: function () { runCmd('create-component'); } },
      { label: 'Show version history', icon: 'history', run: openHistory },
      { label: 'Save to version history', icon: 'save', kbd: '⌥⌘S', run: function () { DS.toast('Saved to version history'); } },
      { label: 'Open variables', icon: 'braces', run: function () { DS.dialog.open('dlg-variables'); } },
      { label: 'Share file', icon: 'user-plus', run: function () { DS.dialog.open('dlg-share'); } },
      { label: 'Present', icon: 'play', kbd: '⌥⌘↵', run: openPresent },
      { label: 'Switch theme (dark/light)', icon: 'sun-moon', run: DS.theme.toggle },
      { label: 'Keyboard shortcuts', icon: 'keyboard', kbd: '⌃⇧?', run: openShortcuts },
      { label: 'Export…', icon: 'download', kbd: '⇧⌘E', run: function () { DS.toast('Export 1 layer as PNG @2x'); } },
      { label: 'Back to files', icon: 'arrow-left', run: function () { location.href = 'files.html'; } }
    ].map(function (c) { c.kind = 'actions'; return c; }).concat(ED.assets.local.concat(ED.assets.library).map(function (a) { return { label: a, icon: 'component', kind: 'assets', hint: 'Component', run: function () { DS.toast('Inserted “' + esc(a) + '” instance'); } }; }));
  }
  var pTab = 'all', pActive = 0, pList = [];
  function renderPalette() {
    var q = $('#palette-input').value.trim().toLowerCase();
    pList = CMDS.filter(function (c) { return (pTab === 'all' || c.kind === pTab) && (!q || c.label.toLowerCase().indexOf(q) > -1); });
    pActive = Math.min(pActive, Math.max(0, pList.length - 1));
    var html = '', lastKind = null;
    pList.forEach(function (c, i) {
      if (c.kind !== lastKind) { html += '<div class="palette__group">' + (c.kind === 'actions' ? (q ? 'Actions' : 'Suggested') : 'Assets') + '</div>'; lastKind = c.kind; }
      html += '<button class="palette__item' + (i === pActive ? ' is-active' : '') + '" type="button" role="option" aria-selected="' + (i === pActive) + '" data-pi="' + i + '">' + icon(c.icon) + '<span>' + esc(c.label) + '</span><span class="kbd-hint">' + (c.kbd || c.hint || '') + '</span></button>';
    });
    $('#palette-list').innerHTML = html || '<div class="palette__empty">No results for “' + esc(q) + '”</div>';
    var a = $('.palette__item.is-active'); if (a) a.scrollIntoView({ block: 'nearest' });
  }
  function openPalette() { buildCmds(); $('#palette-input').value = ''; pActive = 0; DS.dialog.open('dlg-palette'); renderPalette(); }
  function runPalette(i) { var c = pList[i]; if (!c) return; DS.dialog.close('dlg-palette'); c.run(); }
  $('#palette-input').addEventListener('input', function () { pActive = 0; renderPalette(); });
  $('#palette-input').addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); pActive = Math.min(pList.length - 1, pActive + 1); renderPalette(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); pActive = Math.max(0, pActive - 1); renderPalette(); }
    else if (e.key === 'Enter') { e.preventDefault(); runPalette(pActive); }
  });
  $('#palette-list').addEventListener('click', function (e) { var b = e.target.closest('[data-pi]'); if (b) runPalette(+b.dataset.pi); });
  $('#dlg-palette').addEventListener('click', function (e) { var t = e.target.closest('[data-ptab]'); if (t) { pTab = t.dataset.ptab; $$('[data-ptab]').forEach(function (x) { x.setAttribute('aria-selected', String(x === t)); }); pActive = 0; renderPalette(); $('#palette-input').focus(); } });

  /* ======================================================================
     Variables modal
     ====================================================================== */
  var coll = 'tokens';
  function renderVars() {
    var c = ED.variables[coll], q = ($('#vars-search').value || '').toLowerCase();
    var head = '<thead><tr><th style="width:36%">Name</th>' + c.modes.map(function (m) { return '<th><span class="mode">' + esc(m) + '</span></th>'; }).join('') + '<th style="width:40px"><button class="icon-btn" type="button" id="add-mode" aria-label="Add mode" data-tip="Add mode">' + icon('plus') + '</button></th></tr></thead>';
    var rows = c.rows.filter(function (r) { return r.group || !q || r.name.indexOf(q) > -1; }).map(function (r) {
      if (r.group) return '<tr class="grp"><td colspan="' + (c.modes.length + 2) + '">' + esc(r.group) + '</td></tr>';
      return '<tr><td><span class="var-name">' + icon(r.type === 'color' ? 'droplet' : 'hash') + esc(r.name) + '</span></td>' + r.values.map(function (v) {
        if (r.type === 'color') return '<td><span class="var-val">' + (v[1] ? '<span class="alias"><span class="swatch" style="--swatch:' + v[0] + '"></span>' + esc(v[1]) + '</span>' : '<span class="swatch" style="--swatch:' + v[0] + '"></span>' + v[0].replace('#', '')) + '</span></td>';
        return '<td>' + esc(v[0]) + '</td>';
      }).join('') + '<td></td></tr>';
    }).join('');
    $('#vars-table').innerHTML = head + '<tbody>' + rows + '</tbody>';
    $('#vars-collection-name').textContent = coll[0].toUpperCase() + coll.slice(1);
    $$('[data-coll]').forEach(function (b) { b.setAttribute('aria-current', String(b.dataset.coll === coll)); });
  }
  $('#dlg-variables').addEventListener('ds:open', renderVars);
  $('#dlg-variables').addEventListener('click', function (e) {
    var b = e.target.closest('[data-coll]'); if (b) { coll = b.dataset.coll; renderVars(); return; }
    if (e.target.closest('#add-mode')) { ED.variables[coll].modes.push('Mode ' + (ED.variables[coll].modes.length + 1)); ED.variables[coll].rows.forEach(function (r) { if (r.values) r.values.push(r.values[0]); }); renderVars(); }
  });
  $('#vars-search').addEventListener('input', renderVars);
  $('#vars-collection-btn').addEventListener('click', function () { DS.menu.toggle(Object.keys(ED.variables).map(function (k) { return { label: k[0].toUpperCase() + k.slice(1), checked: k === coll, action: function () { coll = k; renderVars(); } }; }), { anchor: this, compact: true }); });
  $('#vars-create').addEventListener('click', function () { DS.menu.open([{ label: 'Color', icon: 'droplet' }, { label: 'Number', icon: 'hash' }, { label: 'String', icon: 'type' }, { label: 'Boolean', icon: 'toggle-left' }], { anchor: this, placement: 'top-start' }); });
  $('#vars-new-coll').addEventListener('click', function () { DS.toast('New collection created'); });

  /* ======================================================================
     Keyboard shortcuts sheet
     ====================================================================== */
  var scGroup = 'Tools';
  function renderShortcuts() {
    $('#sc-tabs').innerHTML = ED.shortcuts.map(function (g) { return '<button class="tab" role="tab" type="button" data-scg="' + g.group + '" aria-selected="' + (g.group === scGroup) + '">' + g.group + '</button>'; }).join('');
    var g = ED.shortcuts.filter(function (x) { return x.group === scGroup; })[0];
    $('#sc-body').innerHTML = g.items.map(function (it) { return '<div class="sc"><span>' + esc(it[0]) + '</span><span class="keys"><span class="kbd">' + esc(it[1]) + '</span></span></div>'; }).join('');
  }
  function openShortcuts() { renderShortcuts(); $('#shortcuts').hidden = false; emit(); }
  $('#sc-tabs').addEventListener('click', function (e) { var b = e.target.closest('[data-scg]'); if (b) { scGroup = b.dataset.scg; renderShortcuts(); } });
  $('#sc-close').addEventListener('click', function () { $('#shortcuts').hidden = true; emit(); });

  /* ======================================================================
     Left panel views + assets
     ====================================================================== */
  function setLeft(view) {
    S.leftView = view;
    $('#lp-file').style.display = view === 'file' ? 'flex' : 'none';
    $('#lp-assets').hidden = view !== 'assets';
    $$('[data-left]').forEach(function (b) { b.setAttribute('aria-current', String(b.dataset.left === view)); });
    emit();
  }
  $$('[data-left]').forEach(function (b) { b.addEventListener('click', function () { setLeft(b.dataset.left); }); });
  function assetThumb(name) {
    var m = { Button: '<div class="mock-btn" style="width:70px">Button</div>', Input: '<div class="mock-input" style="width:80px">Email</div>', 'Status bar': '<div style="width:80px;font-size:7px;display:flex;justify-content:space-between;color:var(--text-secondary)"><b>9:41</b><span>●●● ▮</span></div>', 'Tab bar': '<div class="mock-tabbar" style="width:84px;border:0"><i class="on"></i><i></i><i></i><i></i></div>', Avatar: '<span style="width:24px;height:24px;border-radius:50%;background:#C9C6FF"></span>', Badge: '<span style="font-size:8px;padding:2px 6px;border-radius:8px;background:#DCEBFB;color:#0B6FC4;font-weight:600">New</span>', Card: '<div style="width:60px;height:40px;border-radius:6px;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.2)"></div>', Checkbox: '<span style="width:14px;height:14px;border-radius:3px;background:#0B6FC4"></span>', 'List item': '<div style="width:80px;height:6px;border-radius:3px;background:#C9CCD2;box-shadow:0 10px 0 #E1E3E7"></div>', Toggle: '<span style="width:26px;height:14px;border-radius:7px;background:#0B6FC4;position:relative"><span style="position:absolute;right:2px;top:2px;width:10px;height:10px;border-radius:50%;background:#fff"></span></span>' };
    return '<button class="asset" type="button" draggable="true" data-asset="' + esc(name) + '"><span class="asset__thumb">' + (m[name] || '') + '</span><span class="asset__name">' + esc(name) + '</span></button>';
  }
  $('#local-assets').innerHTML = ED.assets.local.map(assetThumb).join('');
  $('#lib-assets').innerHTML = ED.assets.library.map(assetThumb).join('');
  $('#asset-search').addEventListener('input', function () { var q = this.value.toLowerCase(); $$('[data-asset]').forEach(function (a) { a.hidden = a.dataset.asset.toLowerCase().indexOf(q) < 0; }); });
  $('#lp-assets').addEventListener('click', function (e) { var a = e.target.closest('[data-asset]'); if (a) DS.toast('Drag “' + esc(a.dataset.asset) + '” onto the canvas to insert an instance'); });

  /* ======================================================================
     Flags (view toggles)
     ====================================================================== */
  function toggleFlag(f, val) {
    S[f] = val === undefined ? !S[f] : val;
    body.classList.toggle('has-rulers', S.rulers);
    body.classList.toggle('show-pixel-grid', S.pixelGrid);
    body.classList.toggle('show-layout-guides', S.layoutGuides);
    body.classList.toggle('mode-outline', S.outline);
    body.classList.toggle('hide-cursors', !S.cursors);
    body.classList.toggle('hide-stickies', !S.stickies);
    $('#toggle-guides-vis').classList.toggle('is-on', S.layoutGuides);
    requestAnimationFrame(applyTransform);
    emit();
  }
  function toggleUI() { body.classList.toggle('ui-hidden'); setTimeout(applyTransform, 20); }

  /* ======================================================================
     Commands used by menus, buttons and shortcuts
     ====================================================================== */
  /* N / ⇧N zoom to next/previous top-level frame; End / Home find (pan to) it without changing zoom */
  function stepFrame(dir, zoom) {
    var frames = ['onb', 'signin', 'home'], cur = S.sel[0], i = -1;
    while (cur && frames.indexOf(cur) < 0) cur = parentOf[cur];
    i = frames.indexOf(cur);
    var id = frames[(i + dir + frames.length) % frames.length];
    if (i < 0) id = dir > 0 ? frames[0] : frames[frames.length - 1];
    select([id]);
    if (zoom) zoomSelection();
    else { var b = worldBounds([id]); S.t.x = viewport.clientWidth / 2 - (b.l + b.r) / 2 * S.t.s; S.t.y = viewport.clientHeight / 2 - (b.t + b.b) / 2 * S.t.s; applyTransform(); }
  }

  /* Sticky notes */
  var STICKY_COLORS = [['Yellow', '#FFE38A'], ['Orange', '#FFC48A'], ['Green', '#B8EBA0'], ['Blue', '#A8D8FF'], ['Violet', '#D4C2FF'], ['Pink', '#FFB8D9'], ['Gray', '#E3E4E8']];
  $('#sticky-colors').innerHTML = STICKY_COLORS.map(function (c) { return '<button type="button" class="swatch sticky-swatch" role="radio" data-sticky-color="' + c[1] + '" style="--swatch:' + c[1] + '" aria-label="' + c[0] + '" data-tip="' + c[0] + '"></button>'; }).join('');
  function stickyEl() { return S.sel.length === 1 && nodeIndex[S.sel[0]].type === 'sticky' ? nodeEl(S.sel[0]) : null; }
  function syncStickyPanel() {
    var el = stickyEl(); if (!el) return;
    var n = nodeIndex[S.sel[0]];
    $('#sticky-text').value = el.querySelector('[data-sticky-text]').textContent;
    $$('[data-sticky-color]').forEach(function (b) { b.setAttribute('aria-checked', String(b.dataset.stickyColor === n.color)); });
    $('#sticky-author').checked = !el.querySelector('.cv-sticky__author').hidden;
  }
  $('#sticky-colors').addEventListener('click', function (e) {
    var b = e.target.closest('[data-sticky-color]'), el = stickyEl(); if (!b || !el) return;
    nodeIndex[S.sel[0]].color = b.dataset.stickyColor; el.style.setProperty('--sticky', b.dataset.stickyColor); syncStickyPanel();
  });
  $('#sticky-text').addEventListener('input', function () { var el = stickyEl(); if (el) el.querySelector('[data-sticky-text]').textContent = this.value; });
  $('#sticky-author').addEventListener('change', function () { var el = stickyEl(); if (el) el.querySelector('.cv-sticky__author').hidden = !this.checked; });
  function createSticky(e) {
    var vr = viewport.getBoundingClientRect(), t = S.t, id = 'sticky-' + Date.now();
    var x = Math.round((e.clientX - vr.left - t.x) / t.s), y = Math.round((e.clientY - vr.top - t.y) / t.s);
    var el = document.createElement('div');
    el.className = 'cv-node cv-sticky'; el.dataset.node = id; el.setAttribute('data-top', '');
    el.style.cssText = 'left:' + x + 'px;top:' + y + 'px;width:110px;height:110px;--sticky:#FFE38A';
    el.innerHTML = '<p data-sticky-text></p><span class="cv-sticky__author">Lan Phạm</span>';
    world.appendChild(el);
    var n = { id: id, name: 'Sticky', type: 'sticky', color: '#FFE38A' };
    ED.layers.unshift(n); nodeIndex[id] = n; parentOf[id] = null;
    setTool('move'); select([id]);
    setTimeout(function () { $('#sticky-text').focus(); }, 30);
  }

  function runCmd(c) {
    var n = S.sel.length ? nodeIndex[S.sel[0]] : null;
    switch (c) {
      case 'create-component': if (n) DS.toast('Created component “' + esc(n.name) + '”'); break;
      case 'goto-main': select(['v-pd']); zoomSelection(); break;
      case 'auto-layout': if (n && /frame|group/.test(n.type)) { n.al = n.al || 'vertical'; applyPanel(); drawOverlay(); DS.toast('Auto layout added'); } break;
      case 'resize-to-fit': DS.toast('Resized to fit content'); break;
      case 'export': DS.toast('Exported “' + esc(n ? n.name : 'page') + '” as PNG @2x'); break;
      case 'present': openPresent(); break;
    }
  }

  /* ======================================================================
     Menus: main, context, zoom, file, account, help
     ====================================================================== */
  function chk(f) { return function () { return S[f]; }; }
  function mainMenu(anchor) {
    var th = DS.theme.pref();
    DS.menu.toggle([
      { label: 'Back to files', icon: 'arrow-left', action: function () { location.href = 'files.html'; } },
      { label: 'Actions…', kbd: '⌘K', action: openPalette },
      { sep: true },
      { label: 'File', sub: [
        { label: 'New design file', kbd: '⌘N', action: function () { location.href = 'editor.html#file=Untitled'; } },
        { label: 'Place image…', kbd: '⇧⌘K' }, { sep: true },
        { label: 'Duplicate' }, { label: 'Rename', action: renameFile }, { label: 'Move to project…' }, { sep: true },
        { label: 'Save local copy…' }, { label: 'Save to version history', kbd: '⌥⌘S', action: function () { DS.toast('Saved to version history'); } }, { label: 'Show version history', action: openHistory }, { sep: true },
        { label: 'Export…', kbd: '⇧⌘E' }, { label: 'Export frames to PDF…' }, { sep: true }, { label: 'Create branch…' }
      ] },
      { label: 'Edit', sub: [
        { label: 'Undo', kbd: '⌘Z' }, { label: 'Redo', kbd: '⇧⌘Z' }, { sep: true },
        { label: 'Copy', kbd: '⌘C' }, { label: 'Cut', kbd: '⌘X' }, { label: 'Paste', kbd: '⌘V' }, { label: 'Paste over selection', kbd: '⇧⌘V' }, { label: 'Paste to replace', kbd: '⇧⌘R' }, { sep: true },
        { label: 'Copy as', sub: [{ label: 'Copy as text' }, { label: 'Copy as CSS' }, { label: 'Copy as CSS (all layers)' }, { label: 'Copy as SVG' }, { label: 'Copy as PNG', kbd: '⇧⌘C' }] },
        { label: 'Copy properties', kbd: '⌥⌘C' }, { label: 'Paste properties', kbd: '⌥⌘V' }, { sep: true },
        { label: 'Duplicate', kbd: '⌘D' }, { label: 'Delete', kbd: '⌫' }, { sep: true },
        { label: 'Select all', kbd: '⌘A', action: function () { select(['onb', 'signin', 'home']); } }, { label: 'Select matching layers', kbd: '⌥⌘A' }, { label: 'Select none', action: function () { select([]); } }
      ] },
      { label: 'View', sub: [
        { label: 'Pixel grid', kbd: '⇧\'', checked: chk('pixelGrid'), action: function () { toggleFlag('pixelGrid'); } },
        { label: 'Layout guides', kbd: '⇧G', checked: chk('layoutGuides'), action: function () { toggleFlag('layoutGuides'); } },
        { label: 'Rulers', kbd: '⇧R', checked: chk('rulers'), action: function () { toggleFlag('rulers'); } },
        { label: 'Comments', kbd: '⇧C', checked: function () { return body.classList.contains('show-comments'); }, action: function () { body.classList.toggle('show-comments'); drawPins(); } },
        { label: 'Show stickies', checked: chk('stickies'), action: function () { toggleFlag('stickies'); } },
        { label: 'Annotations', kbd: '⇧Y', checked: chk('annotations'), action: function () { toggleFlag('annotations'); } },
        { label: 'Outlines', kbd: '⌘Y', checked: chk('outline'), action: function () { toggleFlag('outline'); } },
        { label: 'Multiplayer cursors', kbd: '⌥⌘\\', checked: chk('cursors'), action: function () { toggleFlag('cursors'); } },
        { label: 'Slices', checked: false }, { label: 'Pixel preview', kbd: '⇧⌘P', sub: [{ label: 'Disabled', checked: true }, { label: '1x', checked: false }, { label: '2x', checked: false }] },
        { label: 'Mask outlines', checked: true }, { label: 'Frame outlines', checked: false }, { label: 'Memory usage', checked: false },
        { sep: true },
        { label: 'Show/Hide UI', kbd: '⌘\\', action: toggleUI },
        { label: 'Minimize UI', kbd: '⇧⌘\\', action: function () { body.classList.toggle('lp-collapsed'); setTimeout(applyTransform, 20); } },
        { sep: true },
        { label: 'Zoom in', kbd: '⌘+', action: function () { zoomStep(1); } }, { label: 'Zoom out', kbd: '⌘–', action: function () { zoomStep(-1); } },
        { label: 'Zoom to 100%', kbd: '⌘0', action: function () { zoomTo(100); } }, { label: 'Zoom to fit', kbd: '⇧1', action: zoomFit }, { label: 'Zoom to selection', kbd: '⇧2', action: zoomSelection },
        { sep: true },
        { label: 'Pages', sub: [{ label: 'Previous page', kbd: 'Page Up' }, { label: 'Next page', kbd: 'Page Down' }] },
        { label: 'Frames', sub: [{ label: 'Zoom to previous frame', kbd: '⇧N', action: function () { stepFrame(-1, true); } }, { label: 'Zoom to next frame', kbd: 'N', action: function () { stepFrame(1, true); } }, { sep: true }, { label: 'Find previous frame', kbd: 'Home', action: function () { stepFrame(-1, false); } }, { label: 'Find next frame', kbd: 'End', action: function () { stepFrame(1, false); } }] }
      ] },
      { label: 'Object', sub: [
        { label: 'Group selection', kbd: '⌘G' }, { label: 'Frame selection', kbd: '⌥⌘G' }, { label: 'Ungroup selection', kbd: '⌘⌫' }, { sep: true },
        { label: 'Add auto layout', kbd: '⇧A', action: function () { runCmd('auto-layout'); } }, { label: 'Suggest auto layout', kbd: '⌃⇧A' }, { label: 'Remove all auto layout' }, { sep: true },
        { label: 'Create component', kbd: '⌥⌘K', action: function () { runCmd('create-component'); } }, { label: 'Detach instance', kbd: '⌥⌘B' }, { sep: true },
        { label: 'Use as mask', kbd: '⌃⌘M' }, { label: 'Lock aspect ratio' }, { label: 'Resize to fit', kbd: '⌥⇧⌘R' }, { sep: true },
        { label: 'Hug width' }, { label: 'Hug height' }, { label: 'Fill width' }, { label: 'Fill height' }, { sep: true },
        { label: 'Show/Hide selection', kbd: '⇧⌘H' }, { label: 'Lock/Unlock selection', kbd: '⇧⌘L' }
      ] },
      { label: 'Text', sub: [
        { label: 'Bold', kbd: '⌘B' }, { label: 'Italic', kbd: '⌘I' }, { label: 'Underline', kbd: '⌘U' }, { label: 'Strikethrough', kbd: '⇧⌘X' }, { sep: true },
        { label: 'Text align left', kbd: '⌥⌘L' }, { label: 'Text align center', kbd: '⌥⌘T' }, { label: 'Text align right', kbd: '⌥⌘R' }, { label: 'Text align justified', kbd: '⌥⌘J' }, { sep: true },
        { label: 'Align top' }, { label: 'Align middle' }, { label: 'Align bottom' }
      ] },
      { label: 'Arrange', sub: [
        { label: 'Bring to front', kbd: ']' }, { label: 'Bring forward', kbd: '⌘]' }, { label: 'Send backward', kbd: '⌘[' }, { label: 'Send to back', kbd: '[' }, { sep: true },
        { label: 'Round to pixel' }, { sep: true },
        { label: 'Align left', kbd: '⌥A' }, { label: 'Align horizontal centers', kbd: '⌥H' }, { label: 'Align right', kbd: '⌥D' }, { label: 'Align top', kbd: '⌥W' }, { label: 'Align vertical centers', kbd: '⌥V' }, { label: 'Align bottom', kbd: '⌥S' }, { sep: true },
        { label: 'Tidy up', kbd: '⌃⌥T' }, { label: 'Pack horizontal' }, { label: 'Pack vertical' }, { sep: true },
        { label: 'Distribute horizontal spacing', kbd: '⌃⌥H' }, { label: 'Distribute vertical spacing', kbd: '⌃⌥V' }, { sep: true },
        { label: 'Distribute left edges' }, { label: 'Distribute horizontal centers' }, { label: 'Distribute right edges' },
        { label: 'Distribute top edges' }, { label: 'Distribute vertical centers' }, { label: 'Distribute bottom edges' }
      ] },
      { label: 'Vector', sub: [
        { label: 'Edit vector', kbd: '↵', action: enterVector }, { sep: true },
        { label: 'Join selection', kbd: '⌘J' }, { label: 'Smooth join selection', kbd: '⇧⌘J' }, { label: 'Delete and heal selection', kbd: '⇧⌫' }, { label: 'Split selection' }, { sep: true },
        { label: 'Flatten', kbd: '⌥⇧F' }, { label: 'Outline stroke', kbd: '⌥⌘O' }, { label: 'Simplify vector' }, { label: 'Offset path…' }, { sep: true },
        { label: 'Boolean groups', sub: [{ label: 'Union selection' }, { label: 'Subtract selection' }, { label: 'Intersect selection' }, { label: 'Exclude selection' }] }
      ] },
      { label: 'Libraries…', action: function () { DS.dialog.open('dlg-libraries'); } },
      { sep: true },
      { label: 'Preferences', sub: [
        { label: 'Snap to geometry', checked: true }, { label: 'Snap to objects', checked: true }, { label: 'Snap to pixel grid', kbd: '⇧⌘\'', checked: true }, { sep: true },
        { label: 'Nudge amount…' }, { label: 'Keyboard layout…' }, { label: 'Color profile', sub: [{ label: 'sRGB', checked: true }, { label: 'Display P3', checked: false }] }, { sep: true },
        { label: 'Theme', sub: [
          { label: 'Dark', checked: th === 'dark', action: function () { DS.theme.set('dark'); } },
          { label: 'Light', checked: th === 'light', action: function () { DS.theme.set('light'); } },
          { label: 'Use system setting', checked: th === 'system', action: function () { DS.theme.set('system'); } }
        ] }, { sep: true },
        { label: 'Zoom with scroll wheel', checked: false }, { label: 'Right-click and drag to pan', checked: true }, { label: 'Invert zoom direction', checked: false }
      ] },
      { label: 'Help and account', sub: [
        { label: 'Keyboard shortcuts', kbd: '⌃⇧?', action: openShortcuts }, { label: 'Help page' }, { label: 'Report a problem' }, { sep: true },
        { label: 'Account settings' }, { label: 'Log out', action: function () { location.href = 'index.html'; } }
      ] }
    ], { anchor: anchor || $('#main-menu-btn'), placement: 'bottom-start' });
  }
  function contextMenu(x, y) {
    if (!S.sel.length) {
      DS.menu.open([{ label: 'Paste here', kbd: '⌘V' }, { sep: true }, { label: 'Show/Hide UI', kbd: '⌘\\', action: toggleUI }, { label: 'Show/Hide comments', kbd: '⇧C', action: function () { body.classList.toggle('show-comments'); drawPins(); } }, { label: 'Multiplayer cursors', checked: chk('cursors'), action: function () { toggleFlag('cursors'); } }], { x: x, y: y });
      return;
    }
    var n = nodeIndex[S.sel[0]];
    DS.menu.open([
      { label: 'Copy', kbd: '⌘C' }, { label: 'Paste here', kbd: '⌘V' }, { label: 'Paste to replace', kbd: '⇧⌘R' },
      { label: 'Copy/Paste as', sub: [{ label: 'Copy as text' }, { label: 'Copy as CSS' }, { label: 'Copy as SVG' }, { label: 'Copy as PNG', kbd: '⇧⌘C' }, { label: 'Copy link to selection', kbd: '⌘L' }, { sep: true }, { label: 'Copy properties', kbd: '⌥⌘C' }, { label: 'Paste properties', kbd: '⌥⌘V' }] },
      { sep: true },
      { label: 'Bring to front', kbd: ']' }, { label: 'Bring forward', kbd: '⌘]' }, { label: 'Send backward', kbd: '⌘[' }, { label: 'Send to back', kbd: '[' },
      { sep: true },
      { label: 'Convert to section' }, { label: 'Group selection', kbd: '⌘G' }, { label: 'Frame selection', kbd: '⌥⌘G' }, { label: 'Ungroup', kbd: '⌘⌫', disabled: n.type !== 'group' },
      { label: 'Rename', kbd: '⌘R', action: function () { startRename(S.sel[0]); } },
      { sep: true },
      { label: 'Flatten', kbd: '⌥⇧F' }, { label: 'Outline stroke', kbd: '⌥⌘O' }, { label: 'Use as mask', kbd: '⌃⌘M' }, { label: 'Set as thumbnail', disabled: n.type !== 'frame' },
      { sep: true },
      { label: 'Add auto layout', kbd: '⇧A', action: function () { runCmd('auto-layout'); } },
      { label: 'More layout options', sub: [{ label: 'Suggest auto layout', kbd: '⌃⇧A' }, { label: 'Remove auto layout', kbd: '⌥⇧A' }, { label: 'Resize to fit', kbd: '⌥⇧⌘R' }] },
      { label: n.type === 'instance' ? 'Detach instance' : 'Create component', kbd: n.type === 'instance' ? '⌥⌘B' : '⌥⌘K', action: function () { runCmd('create-component'); } },
      { sep: true },
      { label: n.hidden ? 'Show' : 'Hide', kbd: '⇧⌘H', action: function () { toggleHide(); } },
      { label: n.locked ? 'Unlock' : 'Lock', kbd: '⇧⌘L', action: function () { n.locked = !n.locked; renderTree(); } },
      { sep: true },
      { label: 'Flip horizontal', kbd: '⇧H' }, { label: 'Flip vertical', kbd: '⇧V' }
    ], { x: x, y: y });
  }
  function toggleHide() { S.sel.forEach(function (id) { var n = nodeIndex[id]; n.hidden = !n.hidden; var el = nodeEl(id); if (el) el.style.visibility = n.hidden ? 'hidden' : ''; }); renderTree(); drawOverlay(); }
  function zoomMenu(anchor) {
    DS.menu.toggle([
      { label: 'Zoom in', kbd: '⌘+', action: function () { zoomStep(1); } },
      { label: 'Zoom out', kbd: '⌘–', action: function () { zoomStep(-1); } },
      { label: 'Zoom to fit', kbd: '⇧1', action: zoomFit },
      { label: 'Zoom to selection', kbd: '⇧2', action: zoomSelection, disabled: !S.sel.length },
      { label: 'Zoom to 50%', action: function () { zoomTo(50); } },
      { label: 'Zoom to 100%', kbd: '⌘0', action: function () { zoomTo(100); } },
      { label: 'Zoom to 200%', action: function () { zoomTo(200); } },
      { label: 'Zoom to 800%', action: function () { zoomTo(800); } },
      { sep: true },
      { label: 'Pixel grid', kbd: '⇧\'', checked: chk('pixelGrid'), action: function () { toggleFlag('pixelGrid'); } },
      { label: 'Snap to pixel grid', kbd: '⇧⌘\'', checked: true },
      { label: 'Layout guides', kbd: '⇧G', checked: chk('layoutGuides'), action: function () { toggleFlag('layoutGuides'); } },
      { label: 'Rulers', kbd: '⇧R', checked: chk('rulers'), action: function () { toggleFlag('rulers'); } },
      { label: 'Show stickies', checked: chk('stickies'), action: function () { toggleFlag('stickies'); } },
      { label: 'Outlines', kbd: '⌘Y', checked: chk('outline'), action: function () { toggleFlag('outline'); } },
      { label: 'Multiplayer cursors', kbd: '⌥⌘\\', checked: chk('cursors'), action: function () { toggleFlag('cursors'); } }
    ], { anchor: anchor || $('#zoom-btn'), placement: 'bottom-end' });
  }
  function renameFile() {
    var span = $('#file-name'), input = document.createElement('input');
    input.className = 'layer__rename'; input.style.fontSize = '13px'; input.value = span.textContent; input.setAttribute('aria-label', 'File name');
    span.parentElement.replaceWith(input); input.focus(); input.select();
    function done(save) {
      var btn = document.createElement('button'); btn.className = 'file-head__name'; btn.type = 'button'; btn.id = 'file-name-btn'; btn.setAttribute('aria-haspopup', 'menu');
      btn.innerHTML = '<span id="file-name">' + esc(save && input.value.trim() ? input.value.trim() : span.textContent) + '</span>' + icon('chevron-down', 'i--sm');
      input.replaceWith(btn); btn.addEventListener('click', fileMenu); document.title = $('#file-name').textContent + ' · Design Studio';
    }
    input.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') { input.value = span.textContent; input.blur(); } });
    input.addEventListener('blur', function () { done(true); });
  }
  function fileMenu() {
    DS.menu.toggle([{ label: 'Rename', action: renameFile }, { label: 'Duplicate' }, { label: 'Move to project…' }, { sep: true }, { label: 'Show version history', action: openHistory }, { label: 'Save to version history', kbd: '⌥⌘S' }, { sep: true }, { label: 'Export…', kbd: '⇧⌘E' }, { sep: true }, { label: 'Move to trash', danger: true }], { anchor: $('#file-name-btn') });
  }
  $('#main-menu-btn').addEventListener('click', function () { mainMenu(this); });
  $('#file-name-btn').addEventListener('click', fileMenu);
  $('#zoom-btn').addEventListener('click', function () { zoomMenu(this); });
  $('#collapse-lp').addEventListener('click', function () { body.classList.toggle('lp-collapsed'); setTimeout(applyTransform, 20); });
  $('#me-btn').addEventListener('click', function () {
    var th = DS.theme.pref();
    DS.menu.toggle([{ heading: 'Lan Phạm · lan.pham@example.com' }, { label: 'Theme', sub: [{ label: 'Dark', checked: th === 'dark', action: function () { DS.theme.set('dark'); } }, { label: 'Light', checked: th === 'light', action: function () { DS.theme.set('light'); } }, { label: 'Use system setting', checked: th === 'system', action: function () { DS.theme.set('system'); } }] }, { label: 'Spotlight me' }, { sep: true }, { label: 'Back to files', action: function () { location.href = 'files.html'; } }, { label: 'Log out', action: function () { location.href = 'index.html'; } }], { anchor: this, placement: 'bottom-end' });
  });
  $('#help-btn').addEventListener('click', function () { DS.menu.toggle([{ label: 'Keyboard shortcuts', kbd: '⌃⇧?', action: openShortcuts }, { label: 'Help page' }, { label: 'Report a problem' }], { anchor: this, placement: 'right-start' }); });

  /* ======================================================================
     Keyboard
     ====================================================================== */
  document.addEventListener('keydown', function (e) {
    var k = e.key, mod = e.metaKey || e.ctrlKey;
    if (k === 'Escape') {
      if (DS.menu.isOpen()) return;
      if (body.classList.contains('is-eyedropping')) { stopEyedropper(); return; }
      if (!$('#present').hidden) { closePresent(); return; }
      if (!$('#shortcuts').hidden) { $('#shortcuts').hidden = true; emit(); return; }
      if ($$('.popover:not([hidden])').length) { DS.closePopovers(); return; }
      if (S.mode === 'vector') { exitVector(); return; }
      if (S.observe) { stopObserve(); return; }
      if (S.mode === 'comment') { exitComment(); setTool('move'); return; }
      if (S.versionViewing) { $('#version-done').click(); return; }
      if (S.mode === 'history') { closeHistory(); return; }
      if (S.sel.length) { var p = parentOf[S.sel[0]]; select(p && nodeIndex[p].type !== 'section' && S.sel.length === 1 ? [p] : []); return; }
      if (S.tool !== 'move') setTool('move');
      return;
    }
    if (DS.isTyping(e) || DS.dialog.top()) return;
    if (!$('#present').hidden) {
      if (k === 'ArrowRight' && presentIdx < presentOrder.length - 1) showScreen(presentOrder[presentIdx + 1], 1);
      if (k === 'ArrowLeft' && presentIdx > 0) showScreen(presentOrder[presentIdx - 1]);
      if (k === 'r' || k === 'R') showScreen('onb');
      return;
    }
    if (k === 'Alt') { if (!S.measuring) { S.measuring = true; } e.preventDefault(); return; }
    if (k === ' ' && !S.spaceHand) { S.spaceHand = true; viewport.style.cursor = 'grab'; e.preventDefault(); return; }
    var lower = k.toLowerCase();
    // Modifier shortcuts
    if (mod && !e.altKey && lower === 'k' && !e.shiftKey) { e.preventDefault(); openPalette(); return; }
    if (mod && k === '/') { e.preventDefault(); openPalette(); return; }
    if (mod && e.shiftKey && lower === 'k') { e.preventDefault(); setTool('image'); return; }
    if (mod && e.altKey && (lower === 'k' || e.code === 'KeyK')) { e.preventDefault(); runCmd('create-component'); return; }
    if (mod && e.altKey && k === 'Enter') { e.preventDefault(); openPresent(); return; }
    if (mod && e.altKey && (k === '\\' || e.code === 'Backslash')) { e.preventDefault(); toggleFlag('cursors'); return; }
    if (mod && e.shiftKey && (k === '\\' || e.code === 'Backslash' || k === '|')) { e.preventDefault(); body.classList.toggle('lp-collapsed'); setTimeout(applyTransform, 20); return; }
    if (mod && k === '\\') { e.preventDefault(); toggleUI(); return; }
    if (mod && lower === 'y') { e.preventDefault(); toggleFlag('outline'); return; }
    if (mod && (k === '=' || k === '+')) { e.preventDefault(); zoomStep(1); return; }
    if (mod && k === '-') { e.preventDefault(); zoomStep(-1); return; }
    if (mod && !e.shiftKey && (k === '0' || e.code === 'Digit0')) { e.preventDefault(); zoomTo(100); return; }
    if (mod && e.shiftKey && lower === 'p') { e.preventDefault(); DS.toast('Pixel preview: 1x'); return; }
    if (mod && (k === 'Backspace' || k === 'Delete')) { e.preventDefault(); DS.toast('Ungrouped'); return; }
    if (mod && lower === 'a') { e.preventDefault(); select(['onb', 'signin', 'home']); return; }
    if (mod && lower === 'r' && !e.shiftKey && S.sel.length) { e.preventDefault(); startRename(S.sel[0]); return; }
    if (mod && e.shiftKey && lower === 'h') { e.preventDefault(); toggleHide(); return; }
    if (mod && e.shiftKey && lower === 'l') { e.preventDefault(); S.sel.forEach(function (id) { nodeIndex[id].locked = !nodeIndex[id].locked; }); renderTree(); return; }
    if (mod && e.altKey && lower === 's') { e.preventDefault(); DS.toast('Saved to version history'); return; }
    if (mod && lower === 'g') { e.preventDefault(); DS.toast(e.altKey ? 'Frame created from selection' : 'Grouped selection'); return; }
    if (mod && lower === 'd') { e.preventDefault(); if (S.sel.length) DS.toast('Duplicated ' + S.sel.length + ' layer(s)'); return; }
    if (mod && lower === 'z') { e.preventDefault(); DS.toast(e.shiftKey ? 'Redo' : 'Undo (only your own changes)'); return; }
    if (e.ctrlKey && e.shiftKey && (k === '?' || e.code === 'Slash')) { e.preventDefault(); openShortcuts(); return; }
    if (e.ctrlKey && e.shiftKey && lower === 's') { e.preventDefault(); setTool('slice'); return; }
    if (e.ctrlKey && e.shiftKey && !e.metaKey && lower === 'a') { e.preventDefault(); DS.toast('Suggested auto layout applied'); return; }
    if (mod) return;
    // Shift shortcuts
    if (e.shiftKey) {
      if (e.code === 'Quote' || k === '"') { toggleFlag('pixelGrid'); return; }
      if (lower === 'g') { toggleFlag('layoutGuides'); return; }
      if (lower === 'y') { toggleFlag('annotations'); return; }
      if (lower === 'n') { stepFrame(-1, true); return; }
      if (k === '!' || e.code === 'Digit1') { zoomFit(); return; }
      if (k === '@' || e.code === 'Digit2') { zoomSelection(); return; }
      if (lower === 'r') { toggleFlag('rulers'); return; }
      if (lower === 's') { setTool('section'); return; }
      if (lower === 'l') { setTool('arrow'); return; }
      if (lower === 'p') { setTool('pencil'); return; }
      if (lower === 'a' && e.altKey) { DS.toast('Auto layout removed'); return; }
      if (lower === 'f' && e.altKey) { DS.toast('Flattened selection'); return; }
      if (lower === 'a' && !e.altKey) { runCmd('auto-layout'); return; }
      if (lower === 'c') { body.classList.toggle('show-comments'); drawPins(); return; }
      if (k === 'Enter' && S.sel.length) { var pp = parentOf[S.sel[0]]; if (pp && nodeIndex[pp].type !== 'section') select([pp]); return; }
      if (lower === 'h' || lower === 'v') { DS.toast(lower === 'h' ? 'Flipped horizontally' : 'Flipped vertically'); return; }
    }
    if (e.shiftKey || e.altKey) return;
    if (k === 'Home' || k === 'End') { e.preventDefault(); stepFrame(k === 'Home' ? -1 : 1, false); return; }
    if (lower === 'n' && S.mode !== 'vector') { stepFrame(1, true); return; }
    // Single keys
    var map = { v: 'move', h: 'hand', k: 'scale', f: 'frame', a: 'frame', r: 'rect', l: 'line', o: 'ellipse', p: 'pen', t: 'text', c: 'comment', s: 'sticky' };
    if (S.mode === 'vector') {
      var vm = { v: 'move', q: 'lasso', p: 'pen', b: 'paint' }; if (vm[lower]) { $('[data-vtool="' + vm[lower] + '"]').click(); return; }
      if (k === 'Enter') { exitVector(); return; }
    }
    if (lower === 'i' && !$('#pop-color').hidden) { startEyedropper(); return; }
    if (map[lower]) { setTool(map[lower]); return; }
    if (k === 'Enter' && S.sel.length === 1) {
      var n = nodeIndex[S.sel[0]];
      if (n.type === 'vector') enterVector(); else if (n.children) select(n.children.map(function (c) { return c.id; }));
      return;
    }
    if (k === 'Tab' && S.sel.length === 1) {
      e.preventDefault();
      var par = parentOf[S.sel[0]], sibs = par ? nodeIndex[par].children : ED.layers, idx = sibs.indexOf(nodeIndex[S.sel[0]]);
      select([sibs[(idx + (e.shiftKey ? -1 : 1) + sibs.length) % sibs.length].id]); return;
    }
    if ((k === 'Delete' || k === 'Backspace') && S.sel.length) { DS.toast('Deleted ' + S.sel.length + ' layer(s) · ⌘Z to undo'); return; }
    if (/^[0-9]$/.test(k) && S.sel.length) { var op = k === '0' ? 100 : +k * 10; var f = $('#panel-design [data-k="opacity"]'); f.value = op + '%'; $$('#panel-design [data-k="opacity"]').forEach(function (x) { x.value = op + '%'; }); S.sel.forEach(function (id) { var el = nodeEl(id); if (el) el.style.opacity = op / 100; }); return; }
    if (/^Arrow/.test(k)) {
      e.preventDefault();
      var d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[k];
      var topSel = S.sel.length && nodeEl(S.sel[0]) && nodeEl(S.sel[0]).hasAttribute('data-top') ? nodeEl(S.sel[0]) : null;
      if (topSel) { topSel.style.left = parseFloat(topSel.style.left) + d[0] * 0.5 + 'px'; topSel.style.top = parseFloat(topSel.style.top) + d[1] * 0.5 + 'px'; drawOverlay(); drawProto(); applyPanel(); }
      else if (!S.sel.length) { S.t.x -= d[0] * 40; S.t.y -= d[1] * 40; applyTransform(); }
      return;
    }
    if (k === ']' || k === '[') { DS.toast(k === ']' ? 'Brought to front' : 'Sent to back'); }
  });
  document.addEventListener('keyup', function (e) {
    if (e.key === 'Alt') { S.measuring = false; transient = ''; drawOverlay(); }
    if (e.key === ' ') { S.spaceHand = false; viewport.style.cursor = ''; }
  });
  window.addEventListener('blur', function () { S.measuring = false; S.spaceHand = false; transient = ''; drawOverlay(); });
  window.addEventListener('resize', function () { applyTransform(); });

  /* ======================================================================
     Deep-link state + prototype dock
     ====================================================================== */
  var SEL = { none: [], frame: ['onb'], text: ['onb-title'], component: ['btnset'], instance: ['onb-cta'], variant: ['v-pd'], vector: ['logo'], multi: ['onb', 'signin'], shape: ['onb-illus'], sticky: ['sticky-1'] };
  function resetState() {
    DS.menu.close(); DS.closePopovers();
    $$('[data-dialog]').forEach(function (d) { d.hidden = true; });
    if (S.mode === 'vector') exitVector();
    if (S.mode === 'comment') exitComment();
    if (S.mode === 'history') closeHistory();
    stopObserve(); closePresent(); $('#shortcuts').hidden = true;
    transient = ''; S.measuring = false;
    if (S.tool !== 'move') setTool('move');
  }
  function setSel(key) {
    resetState();
    var b = $('#tree'); void b;
    select(SEL[key] || []);
    if (key === 'vector') enterVector();
  }
  function applyState() {
    var h = DS.hash.get();
    if (h.file) { $('#file-name').textContent = h.file; document.title = h.file + ' · Design Studio'; }
    resetState();
    toggleFlag('rulers', h.rulers === '1');
    toggleFlag('layoutGuides', h.layoutguides === '1');
    toggleFlag('outline', h.outline === '1');
    setTab(h.tab === 'prototype' ? 'prototype' : 'design');
    setLeft(h.mode === 'assets' ? 'assets' : 'file');
    S.t = { x: 70, y: 90, s: 1 }; applyTransform();
    setSel(h.sel || (h.pop === 'color' || h.pop === 'gradient' || h.pop === 'image' || h.pop === 'libraries' ? 'frame' : h.pop === 'interaction' ? 'frame' : 'none'));
    if (h.tab === 'prototype' && h.pop === 'interaction') { select(['onb']); var row = $('.ix-row'); if (row) openInteraction(row); }
    if (h.zoom) zoomTo(+h.zoom);
    if (h.measure === '1') measureDemo();
    if (h.guides === '1') showGuidesDemo();
    if (h.mode === 'comment') { enterComment(); if (h.thread) openThread(+h.thread); }
    if (h.mode === 'history' || h.panel === 'history') openHistory();
    if (h.mode === 'present') openPresent();
    if (h.mode === 'observe') startObserve('qh');
    if (h.pop === 'color' || h.pop === 'gradient' || h.pop === 'image' || h.pop === 'libraries') openColor($('#fill-list .paint'), h.pop === 'color' ? 'solid' : h.pop);
    if (h.pop === 'thread') { enterComment(); openThread(1); }
    if (h.dialog === 'palette') openPalette();
    else if (h.dialog === 'shortcuts') openShortcuts();
    else if (h.dialog) DS.dialog.open('dlg-' + h.dialog);
    if (h.menu) setTimeout(function () { openMenuByName(h.menu); }, 60);
    emit();
  }
  function openMenuByName(m) {
    if (m === 'main') mainMenu();
    else if (m === 'mainview') { mainMenu(); setTimeout(function () { var v = $$('.menu__item').filter(function (x) { return x.textContent.trim() === 'View'; })[0]; if (v) v.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); }, 30); }
    else if (m === 'context') { if (!S.sel.length) select(['onb']); var r = nodeEl(S.sel[0]).getBoundingClientRect(); contextMenu(r.left + 80, r.top + 60); }
    else if (m === 'zoom') zoomMenu();
    else if (m === 'file') fileMenu();
    else if (['move', 'region', 'shape', 'creation', 'text', 'comment'].indexOf(m) > -1) toolMenu(m);
  }

  function cur(key) { return function () { return panelState() === key && S.tab === 'design' && !S.mode || (key === 'vector' && S.mode === 'vector'); }; }
  function selItem(label, key) { return { label: label, run: function () { setTab('design'); setSel(key); }, active: cur(key) }; }
  DS.dock([
    { title: 'Design panel', items: [selItem('None', 'none'), selItem('Frame', 'frame'), selItem('Text', 'text'), selItem('Component set', 'component'), selItem('Variant', 'variant'), selItem('Instance', 'instance'), selItem('Shape', 'shape'), selItem('Vector edit', 'vector'), selItem('Multi (Mixed)', 'multi'), selItem('Sticky note', 'sticky')] },
    { title: 'Prototype', items: [
      { label: 'Prototype tab', run: function () { resetState(); select(['onb']); setTab('prototype'); }, active: function () { return S.tab === 'prototype'; } },
      { label: 'Interaction', run: function () { resetState(); setTab('prototype'); select(['onb']); var r = $('.ix-row'); if (r) openInteraction(r); } },
      { label: 'Present', run: function () { resetState(); openPresent(); }, active: function () { return !$('#present').hidden; } }
    ] },
    { title: 'Popovers', items: [
      { label: 'Color solid', run: function () { resetState(); setTab('design'); select(['onb']); openColor($('#fill-list .paint'), 'solid'); } },
      { label: 'Gradient', run: function () { resetState(); setTab('design'); select(['onb']); openColor($('#fill-list .paint'), 'gradient'); } },
      { label: 'Image', run: function () { resetState(); setTab('design'); select(['onb']); openColor($('#fill-list .paint'), 'image'); } },
      { label: 'Libraries', run: function () { resetState(); setTab('design'); select(['onb']); openColor($('#fill-list .paint'), 'libraries'); } },
      { label: 'Eyedropper', run: function () { resetState(); setTab('design'); select(['onb']); openColor($('#fill-list .paint'), 'solid'); startEyedropper(); } }
    ] },
    { title: 'Menus', items: [
      { label: 'Main menu', run: function () { resetState(); mainMenu(); } },
      { label: 'Context menu', run: function () { resetState(); openMenuByName('context'); } },
      { label: 'Zoom/view', run: function () { resetState(); zoomMenu(); } },
      { label: 'Shape tools', run: function () { resetState(); toolMenu('shape'); } },
      { label: 'Move tools', run: function () { resetState(); toolMenu('move'); } },
      { label: 'Region tools', run: function () { resetState(); toolMenu('region'); } },
      { label: 'Comment tools', run: function () { resetState(); toolMenu('comment'); } },
      { label: 'Actions ⌘K', run: function () { resetState(); openPalette(); } }
    ] },
    { title: 'Dialogs & panels', items: [
      { label: 'Share', run: function () { resetState(); DS.dialog.open('dlg-share'); } },
      { label: 'Variables', run: function () { resetState(); DS.dialog.open('dlg-variables'); } },
      { label: 'Libraries', run: function () { resetState(); DS.dialog.open('dlg-libraries'); } },
      { label: 'Shortcuts', run: function () { resetState(); openShortcuts(); } },
      { label: 'Version history', run: function () { resetState(); openHistory(); }, active: function () { return S.mode === 'history'; } },
      { label: 'Comments', run: function () { resetState(); enterComment(); openThread(1); }, active: function () { return S.mode === 'comment'; } },
      { label: 'Assets', run: function () { setLeft(S.leftView === 'assets' ? 'file' : 'assets'); }, active: function () { return S.leftView === 'assets'; } }
    ] },
    { title: 'Canvas & multiplayer', items: [
      { label: 'Rulers', run: function () { toggleFlag('rulers'); }, active: function () { return S.rulers; } },
      { label: 'Pixel grid 800%', run: function () { resetState(); select(['onb-cta']); zoomTo(800); }, active: function () { return S.t.s * 50 >= 400; } },
      { label: 'Fit', run: function () { zoomFit(); } },
      { label: 'Alt measure', run: function () { resetState(); measureDemo(); } },
      { label: 'Smart guides', run: function () { resetState(); showGuidesDemo(); } },
      { label: 'Layout guides', run: function () { toggleFlag('layoutGuides'); }, active: function () { return S.layoutGuides; } },
      { label: 'Follow Quốc Huy', run: function () { if (S.observe) stopObserve(); else startObserve('qh'); }, active: function () { return !!S.observe; } },
      { label: 'Cursors', run: function () { toggleFlag('cursors'); }, active: function () { return S.cursors; } }
    ] },
    { title: 'Theme', items: [
      { label: 'Dark', run: function () { DS.theme.set('dark'); }, active: function () { return document.documentElement.dataset.theme === 'dark'; } },
      { label: 'Light', run: function () { DS.theme.set('light'); }, active: function () { return document.documentElement.dataset.theme === 'light'; } }
    ] }
  ], 'Real shortcuts work too: V H K F R O L P T C, ⌘K, ⇧R, ⌘\', Enter on the logo, hold ⌥ over layers, hold Space to pan, ⌃⇧? for the sheet.');

  /* ======================================================================
     Boot
     ====================================================================== */
  renderTree(); renderAvatars(); buildCursors();
  applyState();
  window.addEventListener('hashchange', function () { applyState(); });
  setInterval(wander, 1600);
  setTimeout(wander, 300);
})();
