/*
 * File browser prototype. All content is neutral sample data, rendered client-side.
 * Views (deep link): files.html#view=recents | drafts | folders | folder&id=<folderId> | trash
 *   &layout=grid|list   &tab=viewed|shared|sharedFolders   &q=<search>   &menu=file (open the file context menu)
 * Interactions: click = select (accent border), double click / Enter = open editor,
 * right click / Shift+F10 / context-menu key = file menu, inline rename, star, move, trash with undo.
 */
(function () {
  'use strict';
  var $ = DS.$, $$ = DS.$$, icon = DS.icon, esc = DS.esc;

  /* ---------------- Sample data ---------------- */
  var PEOPLE = {
    lp: { name: 'Lan Phạm', ini: 'LP', c: '--mp-3' },
    ma: { name: 'Minh Anh', ini: 'MA', c: '--mp-1' },
    qh: { name: 'Quốc Huy', ini: 'QH', c: '--mp-4' },
    tv: { name: 'Thảo Vy', ini: 'TV', c: '--mp-5' },
    dl: { name: 'Đức Long', ini: 'ĐL', c: '--mp-2' }
  };
  var folders = [
    { id: 'mobile', name: 'Mobile banking app', updated: 2, starred: true },
    { id: 'ds', name: 'Design system', updated: 26, starred: true },
    { id: 'web', name: 'Marketing website', updated: 72, starred: false },
    { id: 'tools', name: 'Internal tools', updated: 240, starred: false }
  ];
  var files = [
    { id: 'f1', name: 'Onboarding flow', folder: 'mobile', edited: 0.2, viewed: 0.1, kind: 'phones', editors: ['ma', 'qh'], live: ['ma', 'qh', 'tv'], shared: true },
    { id: 'f2', name: 'Sign-in & security', folder: 'mobile', edited: 5, viewed: 3, kind: 'phones2', editors: ['lp'], shared: false },
    { id: 'f3', name: 'Core UI kit', folder: 'ds', edited: 26, viewed: 20, kind: 'kit', editors: ['tv', 'lp', 'dl'], shared: true, fav: true },
    { id: 'f4', name: 'Icon library', folder: 'ds', edited: 50, viewed: 48, kind: 'icons', editors: ['dl'], shared: true },
    { id: 'f5', name: 'Landing page v2', folder: 'web', edited: 72, viewed: 30, kind: 'web', editors: ['qh'], shared: true },
    { id: 'f6', name: 'Email templates', folder: 'web', edited: 300, viewed: 200, kind: 'web2', editors: ['ma'], shared: false },
    { id: 'f7', name: 'Admin dashboard', folder: 'tools', edited: 240, viewed: 100, kind: 'web', editors: ['lp', 'qh'], shared: false },
    { id: 'f8', name: 'Untitled', folder: null, edited: 1, viewed: 1, kind: 'empty', editors: ['lp'], shared: false },
    { id: 'f9', name: 'Wireframes – Settings', folder: null, edited: 30, viewed: 8, kind: 'phones2', editors: ['lp'], shared: false },
    { id: 'f10', name: 'Old moodboard', folder: 'web', edited: 900, viewed: 900, kind: 'kit', editors: ['lp'], trashed: 3 }
  ];

  var state = { view: 'recents', id: null, layout: 'grid', tab: 'viewed', q: '', sort: 'Last modified', type: 'All types', team: 'Product Design', filter: 'All files', selected: null, renaming: null };

  /* ---------------- Helpers ---------------- */
  function ago(h) {
    if (h < 1) return Math.max(1, Math.round(h * 60)) + ' minutes ago';
    if (h < 24) return Math.round(h) + (Math.round(h) === 1 ? ' hour ago' : ' hours ago');
    var d = Math.round(h / 24);
    if (d < 30) return d + (d === 1 ? ' day ago' : ' days ago');
    var m = Math.round(d / 30); return m + (m === 1 ? ' month ago' : ' months ago');
  }
  /* trashed holds days since deletion (0 = today); undefined means not in trash */
  function isTrashed(f) { return f.trashed != null; }
  function deletedText(f) { return f.trashed === 0 ? 'Deleted today' : 'Deleted ' + f.trashed + (f.trashed === 1 ? ' day ago' : ' days ago'); }
  function folderOf(f) { return folders.filter(function (x) { return x.id === f.folder; })[0]; }
  function fileById(id) { return files.filter(function (x) { return x.id === id; })[0]; }
  function avatar(k, size) { var p = PEOPLE[k]; return '<span class="avatar ' + (size || 'avatar--sm') + '" style="--c: var(' + p.c + ')" title="' + esc(p.name) + '">' + p.ini + '</span>'; }

  /* Neutral SVG thumbnail on the canvas color. Seeded by kind so cards look different. */
  function thumb(kind) {
    var W = 320, H = 180, s = '<svg class="thumb" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="' + W + '" height="' + H + '" fill="var(--bg-canvas)"/>';
    function phone(x, y, accent, variant) {
      var o = '<g transform="translate(' + x + ' ' + y + ')"><rect width="52" height="108" rx="4" fill="#fff"/>';
      if (variant === 0) o += '<rect x="6" y="10" width="40" height="34" rx="4" fill="#DCEBFB"/><rect x="6" y="52" width="30" height="5" rx="2" fill="#2A2C31"/><rect x="6" y="61" width="38" height="3" rx="1.5" fill="#C9CCD2"/><rect x="6" y="67" width="32" height="3" rx="1.5" fill="#C9CCD2"/><rect x="6" y="92" width="40" height="9" rx="3" fill="' + accent + '"/>';
      if (variant === 1) o += '<rect x="6" y="12" width="26" height="5" rx="2" fill="#2A2C31"/><rect x="6" y="26" width="40" height="9" rx="3" fill="#F0F1F3"/><rect x="6" y="39" width="40" height="9" rx="3" fill="#F0F1F3"/><rect x="6" y="54" width="40" height="9" rx="3" fill="' + accent + '"/><rect x="14" y="70" width="24" height="3" rx="1.5" fill="#C9CCD2"/>';
      if (variant === 2) o += '<rect x="6" y="10" width="40" height="22" rx="4" fill="' + accent + '"/><rect x="6" y="38" width="40" height="6" rx="2" fill="#F0F1F3"/><rect x="6" y="48" width="40" height="6" rx="2" fill="#F0F1F3"/><rect x="6" y="58" width="40" height="6" rx="2" fill="#F0F1F3"/><rect x="0" y="96" width="52" height="12" fill="#F7F7F8"/>';
      return o + '</g>';
    }
    if (kind === 'phones') s += phone(78, 36, '#0B6FC4', 0) + phone(134, 36, '#0B6FC4', 1) + phone(190, 36, '#0B6FC4', 2);
    else if (kind === 'phones2') s += phone(106, 36, '#4B47C9', 1) + phone(162, 36, '#4B47C9', 2);
    else if (kind === 'web' || kind === 'web2') {
      var a = kind === 'web' ? '#2E5A9A' : '#B5532F';
      s += '<g transform="translate(60 30)"><rect width="200" height="120" rx="3" fill="#fff"/><rect x="0" y="0" width="200" height="12" fill="#F3F4F6"/><rect x="14" y="26" width="90" height="10" rx="2" fill="#2A2C31"/><rect x="14" y="42" width="110" height="4" rx="2" fill="#C9CCD2"/><rect x="14" y="50" width="96" height="4" rx="2" fill="#C9CCD2"/><rect x="14" y="62" width="40" height="12" rx="3" fill="' + a + '"/><rect x="128" y="22" width="58" height="56" rx="4" fill="#EEF1F7"/><rect x="14" y="88" width="52" height="22" rx="3" fill="#F3F4F6"/><rect x="74" y="88" width="52" height="22" rx="3" fill="#F3F4F6"/><rect x="134" y="88" width="52" height="22" rx="3" fill="#F3F4F6"/></g>';
    } else if (kind === 'kit') {
      s += '<g transform="translate(56 34)"><rect width="208" height="112" rx="3" fill="#fff"/>';
      var cols = ['#0B6FC4', '#4B47C9', '#2A2C31', '#DCEBFB'];
      for (var i = 0; i < 4; i++) s += '<rect x="' + (12 + i * 48) + '" y="14" width="40" height="14" rx="4" fill="' + cols[i] + '"/>';
      for (var j = 0; j < 3; j++) s += '<rect x="' + (12 + j * 64) + '" y="40" width="56" height="16" rx="4" fill="#F0F1F3"/>';
      for (var k2 = 0; k2 < 6; k2++) s += '<circle cx="' + (22 + k2 * 32) + '" cy="80" r="8" fill="' + (k2 % 2 ? '#C9CCD2' : '#0B6FC4') + '"/>';
      s += '</g>';
    } else if (kind === 'icons') {
      s += '<g transform="translate(70 36)"><rect width="180" height="108" rx="3" fill="#fff"/>';
      for (var r = 0; r < 3; r++) for (var c = 0; c < 6; c++) s += '<rect x="' + (14 + c * 27) + '" y="' + (14 + r * 30) + '" width="16" height="16" rx="' + ((r + c) % 3 === 0 ? 8 : 3) + '" fill="none" stroke="#2A2C31" stroke-width="2"/>';
      s += '</g>';
    }
    return s + '</svg>';
  }

  /* ---------------- Rendering ---------------- */
  function visibleFiles() {
    var list;
    if (state.view === 'recents') list = files.filter(function (f) { return !isTrashed(f) && (state.tab !== 'shared' || f.shared); });
    else if (state.view === 'drafts') list = files.filter(function (f) { return !isTrashed(f) && !f.folder; });
    else if (state.view === 'folder') list = files.filter(function (f) { return !isTrashed(f) && f.folder === state.id; });
    else if (state.view === 'trash') list = files.filter(function (f) { return isTrashed(f); });
    else list = [];
    if (state.filter === 'Starred') list = list.filter(function (f) { return f.fav; });
    if (state.q) { var q = state.q.toLowerCase(); list = files.filter(function (f) { return !isTrashed(f) && f.name.toLowerCase().indexOf(q) > -1; }); }
    var key = state.view === 'recents' && !state.q ? 'viewed' : 'edited';
    if (state.sort === 'Alphabetical') list.sort(function (a, b) { return a.name.localeCompare(b.name); });
    else list.sort(function (a, b) { return a[key] - b[key]; });
    return list;
  }
  function fileCard(f) {
    var sel = state.selected === f.id, fo = folderOf(f);
    var meta = state.view === 'trash' ? deletedText(f) : 'Edited ' + ago(f.edited) + (state.view === 'recents' && fo && state.tab !== 'viewed' ? ' · ' + esc(fo.name) : '');
    var live = f.live ? '<span class="fcard__live"><span class="dot-live"></span>' + f.live.length + ' editing now</span>' : '';
    var people = (f.live || f.editors).slice(0, 3).map(function (k) { return avatar(k); }).join('');
    var name = state.renaming === f.id
      ? '<input class="fcard__rename" value="' + esc(f.name) + '" aria-label="File name" data-rename="' + f.id + '">'
      : '<span class="fcard__name">' + esc(f.name) + '</span>';
    return '<article class="fcard' + (sel ? ' is-selected' : '') + '" tabindex="0" data-file="' + f.id + '" aria-label="' + esc(f.name) + ', design file" aria-selected="' + sel + '">' +
      '<div class="fcard__thumb">' + thumb(f.kind) + live +
      (state.view === 'trash' ? '' : '<button class="fcard__star' + (f.fav ? ' is-on' : '') + '" type="button" data-star="' + f.id + '" aria-label="' + (f.fav ? 'Remove from favorites' : 'Add to favorites') + '" aria-pressed="' + !!f.fav + '">' + icon('star') + '</button>') +
      '</div><div class="fcard__info"><span class="ftype" aria-hidden="true">' + icon('pen-tool') + '</span>' +
      '<div class="fcard__text">' + name + '<span class="fcard__meta">' + meta + '</span></div>' +
      '<span class="avatar-stack">' + people + '</span></div></article>';
  }
  function fileRow(f) {
    var fo = folderOf(f), sel = state.selected === f.id;
    var name = state.renaming === f.id ? '<input class="fcard__rename" value="' + esc(f.name) + '" aria-label="File name" data-rename="' + f.id + '" style="max-width:280px">' : esc(f.name);
    return '<tr class="row' + (sel ? ' is-selected' : '') + '" tabindex="0" data-file="' + f.id + '" aria-selected="' + sel + '">' +
      '<td class="name"><div class="namecell"><span class="mini">' + thumb(f.kind) + '</span><span class="ftype" aria-hidden="true">' + icon('pen-tool') + '</span>' + name + (f.fav ? ' ' + icon('star', 'i--sm') : '') + '</div></td>' +
      '<td class="col-hide-sm">' + (fo ? esc(fo.name) : 'Drafts') + '</td>' +
      '<td>' + (state.view === 'trash' ? deletedText(f) : ago(f.edited)) + '</td>' +
      '<td class="col-hide-sm"><span class="avatar-stack">' + f.editors.map(function (k) { return avatar(k); }).join('') + '</span></td></tr>';
  }
  function filesBlock(list, emptyMsg) {
    if (!list.length) return '<div class="fb-empty">' + icon('file') + '<div>' + emptyMsg + '</div></div>';
    if (state.layout === 'list') return '<table class="flist" aria-label="Files"><thead><tr><th><button type="button" data-sort-col="Alphabetical">Name</button></th><th class="col-hide-sm">Location</th><th><button type="button" data-sort-col="Last modified">Last modified ' + icon('arrow-down', 'i--sm') + '</button></th><th class="col-hide-sm">Editors</th></tr></thead><tbody>' + list.map(fileRow).join('') + '</tbody></table>';
    return '<div class="card-grid" role="list">' + list.map(fileCard).join('') + '</div>';
  }
  function folderCard(fo) {
    var inside = files.filter(function (f) { return f.folder === fo.id && !isTrashed(f); });
    var th = [0, 1, 2].map(function (i) { return inside[i] ? '<div>' + thumb(inside[i].kind) + '</div>' : '<div class="empty"></div>'; }).join('');
    return '<article class="fcard fold" tabindex="0" data-folder="' + fo.id + '" aria-label="' + esc(fo.name) + ', folder">' +
      '<div class="fold__thumbs">' + th + '</div>' +
      '<div class="fold__info">' + icon('folder') + '<div class="fcard__text"><span class="fcard__name">' + esc(fo.name) + '</span><span class="fcard__meta">' + inside.length + (inside.length === 1 ? ' file' : ' files') + ' · Updated ' + ago(fo.updated) + '</span></div></div></article>';
  }
  function viewToggle() {
    return '<div class="view-toggle" role="group" aria-label="Layout"><button type="button" data-layout="grid" aria-pressed="' + (state.layout === 'grid') + '" aria-label="Grid view" data-tip="Grid view">' + icon('layout-grid') + '</button><button type="button" data-layout="list" aria-pressed="' + (state.layout === 'list') + '" aria-label="List view" data-tip="List view">' + icon('list') + '</button></div>';
  }
  function dd(id, label) { return '<button class="select select--outline" type="button" data-dd="' + id + '" aria-haspopup="menu"><span>' + esc(label) + '</span>' + icon('chevron-down') + '</button>'; }

  function render() {
    var c = $('#fb-content'), crumb = $('#crumb'), acts = $('#top-actions'), html = '';
    $$('.nav-item').forEach(function (n) { n.setAttribute('aria-current', n.dataset.nav === state.view && !state.q ? 'page' : 'false'); });
    var title = { recents: 'Recents', drafts: 'Drafts', folders: 'Product Design', trash: 'Trash' }[state.view];

    if (state.q) {
      crumb.innerHTML = '<span class="cur">Search results for “' + esc(state.q) + '”</span>';
      acts.innerHTML = '';
      html = '<div class="fb-tabbar"><div class="tabs tabs--lg"><span class="tab" aria-selected="true">Files</span></div>' + viewToggle() + '</div>' + filesBlock(visibleFiles(), 'No files match “' + esc(state.q) + '”.');
    } else if (state.view === 'recents' || state.view === 'drafts') {
      crumb.innerHTML = '<span class="cur">' + title + '</span>';
      acts.innerHTML = '<button class="btn btn--secondary btn--md" type="button" data-create="design"><span class="ftype" aria-hidden="true" style="width:18px;height:18px">' + icon('pen-tool') + '</span>Design</button>';
      var tabs = state.view === 'recents'
        ? '<div class="tabs tabs--lg" role="tablist">' + [['viewed', 'Recently viewed'], ['shared', 'Shared files'], ['sharedFolders', 'Shared folders']].map(function (t) { return '<button class="tab" role="tab" type="button" data-tab="' + t[0] + '" aria-selected="' + (state.tab === t[0]) + '">' + t[1] + '</button>'; }).join('') + '</div>'
        : '<div class="tabs tabs--lg"></div>';
      html = '<div class="fb-tabbar">' + tabs + '<div class="fb-filters">' + (state.view === 'recents' ? dd('team', state.team) : '') + dd('filter', state.filter) + viewToggle() + '</div></div>';
      if (state.view === 'recents' && state.tab === 'sharedFolders') html += '<div class="card-grid">' + folders.filter(function (f) { return f.id !== 'tools'; }).map(folderCard).join('') + '</div>';
      else html += filesBlock(visibleFiles(), state.view === 'drafts' ? 'No drafts yet. Create a design file to start.' : 'Files you open will show up here.');
    } else if (state.view === 'folders') {
      crumb.innerHTML = '';
      acts.innerHTML = '<button class="btn btn--primary btn--md" type="button" data-open-dialog="dlg-folder">' + icon('plus') + 'Folder</button><button class="btn btn--secondary btn--md" type="button" data-share-what="team">Share</button>';
      html = '<div class="fb-head"><h1 class="fb-title"><button type="button" data-dd="team-title" aria-haspopup="menu"><span class="team-avatar team-avatar--xl" style="--c: var(--mp-2)">P</span>Product Design' + icon('chevron-down', 'i--lg') + '</button></h1><span class="spacer"></span><div class="fb-filters">' + dd('sort', state.sort) + viewToggle() + '</div></div>';
      var list = folders.slice();
      if (state.sort === 'Alphabetical') list.sort(function (a, b) { return a.name.localeCompare(b.name); }); else list.sort(function (a, b) { return a.updated - b.updated; });
      if (state.layout === 'list') html += '<table class="flist" aria-label="Folders"><thead><tr><th>Name</th><th class="col-hide-sm">Files</th><th>Last modified</th><th class="col-hide-sm"></th></tr></thead><tbody>' + list.map(function (fo) { var n = files.filter(function (f) { return f.folder === fo.id && !isTrashed(f); }).length; return '<tr class="row" tabindex="0" data-folder="' + fo.id + '"><td class="name"><div class="namecell">' + icon('folder') + esc(fo.name) + (fo.starred ? ' ' + icon('star', 'i--sm') : '') + '</div></td><td class="col-hide-sm">' + n + '</td><td>' + ago(fo.updated) + '</td><td class="col-hide-sm"></td></tr>'; }).join('') + '</tbody></table>';
      else html += '<div class="card-grid">' + list.map(folderCard).join('') + '<button class="fcard fold is-new" type="button" data-open-dialog="dlg-folder">' + icon('plus', 'i--lg') + '<span>New folder</span></button></div>';
    } else if (state.view === 'folder') {
      var fo = folders.filter(function (x) { return x.id === state.id; })[0] || folders[0];
      crumb.innerHTML = '<a href="#view=folders" data-go="folders">Product Design</a>';
      acts.innerHTML = '<div class="btn-split"><button class="btn btn--primary btn--md" type="button" data-create="design">' + icon('plus') + 'Create</button><button class="btn btn--primary btn--md" type="button" data-dd="create" aria-label="More create options" aria-haspopup="menu">' + icon('chevron-down') + '</button></div>' +
        '<button class="btn btn--secondary btn--md" type="button" data-share-what="folder">Share</button>' +
        '<button class="icon-btn icon-btn--lg" type="button" data-dd="folder-settings" aria-label="Folder settings" data-tip="Folder settings">' + icon('sliders-horizontal') + '</button>' +
        '<button class="icon-btn icon-btn--lg btn-star' + (fo.starred ? ' is-on' : '') + '" type="button" data-star-folder="' + fo.id + '" aria-pressed="' + fo.starred + '" aria-label="' + (fo.starred ? 'Unstar folder' : 'Star folder') + '" data-tip="' + (fo.starred ? 'Unstar' : 'Star') + '">' + icon('star') + '</button>';
      html = '<div class="fb-head"><h1 class="fb-title"><button type="button" data-dd="folder-title" aria-haspopup="menu">' + icon('folder', 'folder-ico') + (state.renaming === 'folder:' + fo.id ? '<input class="fcard__rename" style="font-size:24px;height:36px;width:320px" data-rename-folder="' + fo.id + '" value="' + esc(fo.name) + '" aria-label="Folder name">' : esc(fo.name)) + icon('chevron-down', 'i--lg') + '</button></h1><span class="spacer"></span><div class="fb-filters">' + dd('type', state.type) + dd('sort', state.sort) + viewToggle() + '</div></div>';
      html += filesBlock(visibleFiles(), 'This folder is empty. Use Create to add a design file.');
    } else if (state.view === 'trash') {
      crumb.innerHTML = '<span class="cur">Trash</span>';
      acts.innerHTML = '';
      html = '<div class="trash-note">' + icon('info') + 'Files in trash are deleted forever after 30 days. Right-click a file to restore it.</div><div class="fb-tabbar"><div class="tabs tabs--lg"></div>' + viewToggle() + '</div>' + filesBlock(visibleFiles(), 'Trash is empty.');
    }
    c.innerHTML = html;
    document.title = (state.view === 'folder' ? (folders.filter(function (x) { return x.id === state.id; })[0] || {}).name : title || 'Search') + ' · Design Studio';
    renderStarred();
    var ri = $('[data-rename]') || $('[data-rename-folder]');
    if (ri) { ri.focus(); ri.select(); }
    document.dispatchEvent(new Event('ds:state'));
  }
  function renderStarred() {
    var html = folders.filter(function (f) { return f.starred; }).map(function (f) {
      return '<button class="nav-item" type="button" data-go-folder="' + f.id + '" aria-current="' + (state.view === 'folder' && state.id === f.id ? 'page' : 'false') + '">' + icon('folder') + '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(f.name) + '</span></button>';
    }).join('') + files.filter(function (f) { return f.fav && !isTrashed(f); }).map(function (f) {
      return '<button class="nav-item" type="button" data-open-file="' + f.id + '">' + icon('pen-tool') + '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(f.name) + '</span></button>';
    }).join('');
    $('#starred-list').innerHTML = html || '<div class="ps__hint" style="padding:4px 12px">Star folders and files to find them here.</div>';
  }

  /* ---------------- Navigation + state ---------------- */
  function go(patch) {
    Object.keys(patch).forEach(function (k) { state[k] = patch[k]; });
    state.selected = null; state.renaming = null;
    DS.hash.set({ view: state.view, id: state.view === 'folder' ? state.id : null, layout: state.layout === 'list' ? 'list' : null, tab: state.view === 'recents' && state.tab !== 'viewed' ? state.tab : null, q: state.q || null, menu: null });
    document.body.classList.remove('side-open');
    render();
  }
  function fromHash() {
    var h = DS.hash.get();
    state.view = h.view || 'recents'; state.id = h.id || null; state.layout = h.layout || 'grid'; state.tab = h.tab || 'viewed'; state.q = h.q || '';
    $('#search').value = state.q;
    render();
    if (h.menu === 'file') {
      var card = $('[data-file]');
      if (card) { select(card.dataset.file); var r = card.getBoundingClientRect(); fileMenu(card.dataset.file, r.left + 70, r.top + 130); }
    }
  }
  function openFile(id) { var f = fileById(id); location.href = 'editor.html#file=' + encodeURIComponent(f ? f.name : 'Untitled'); }
  function select(id) {
    state.selected = id;
    $$('[data-file]').forEach(function (el) { var on = el.dataset.file === id; el.classList.toggle('is-selected', on); el.setAttribute('aria-selected', on); });
  }
  function startRename(id) { state.renaming = id; render(); }

  /* ---------------- Menus ---------------- */
  function fileMenu(id, x, y) {
    var f = fileById(id);
    if (isTrashed(f)) {
      DS.menu.open([
        { label: 'Restore', action: function () { delete f.trashed; render(); DS.toast('“' + esc(f.name) + '” restored'); } },
        { sep: true },
        { label: 'Delete forever', danger: true, action: function () { files = files.filter(function (x) { return x !== f; }); render(); DS.toast('Deleted forever'); } }
      ], { x: x, y: y, compact: true });
      return;
    }
    DS.menu.open([
      { label: 'Open', action: function () { openFile(id); } },
      { label: 'Open in new tab', action: function () { window.open('editor.html#file=' + encodeURIComponent(f.name), '_blank'); } },
      { sep: true },
      { label: 'Create new branch', action: function () { DS.toast('Branch “' + esc(f.name) + ' / branch 1” created'); } },
      { sep: true },
      { label: f.fav ? 'Remove from your favorites' : 'Add to your favorites', action: function () { f.fav = !f.fav; render(); } },
      { label: 'Pin to folder', disabled: !f.folder, action: function () { DS.toast('Pinned to top of folder'); } },
      { sep: true },
      { label: 'Copy link', action: function () { DS.toast('Link copied to clipboard'); } },
      { label: 'Share', action: function () { openShare('file', f.name); } },
      { label: 'Duplicate', action: function () { var c = JSON.parse(JSON.stringify(f)); c.id = 'f' + Date.now(); c.name = f.name + ' (Copy)'; c.edited = 0; c.viewed = 0; delete c.live; files.push(c); render(); select(c.id); } },
      { sep: true },
      { label: 'Show version history', action: function () { location.href = 'editor.html#file=' + encodeURIComponent(f.name) + '&panel=history'; } },
      { label: 'Rename', action: function () { startRename(id); } },
      { label: 'Move file…', action: function () { openMove(f); } },
      { label: 'Move to trash', danger: true, action: function () { trash(f); } }
    ], { x: x, y: y, compact: true });
  }
  function trash(f) {
    f.trashed = 0; render();
    var t = DS.toast('“' + esc(f.name) + '” moved to trash · <a href="#" data-undo="' + f.id + '">Undo</a>', 5000);
  }
  function openShare(what, name) {
    $('#dlg-share-title').textContent = what === 'folder' ? 'Share folder “' + name + '”' : what === 'team' ? 'Share team “Product Design”' : 'Share “' + name + '”';
    DS.dialog.open('dlg-share');
  }
  var moveTarget = null, moveFile = null;
  function openMove(f) {
    moveFile = f; moveTarget = f.folder;
    $('#move-file-name').textContent = 'Choose a folder for “' + f.name + '”';
    $('#move-list').innerHTML = [{ id: null, name: 'Drafts' }].concat(folders).map(function (fo) {
      return '<button type="button" role="option" data-move="' + (fo.id || '') + '" aria-pressed="' + (fo.id === f.folder) + '">' + icon(fo.id ? 'folder' : 'file') + esc(fo.name) + '</button>';
    }).join('');
    DS.dialog.open('dlg-move');
  }
  $('#move-list').addEventListener('click', function (e) {
    var b = e.target.closest('[data-move]'); if (!b) return;
    moveTarget = b.dataset.move || null;
    $$('[data-move]').forEach(function (x) { x.setAttribute('aria-pressed', x === b); });
  });
  $('#move-confirm').addEventListener('click', function () {
    moveFile.folder = moveTarget; DS.dialog.close('dlg-move'); render();
    DS.toast('Moved to ' + esc(moveTarget ? folders.filter(function (x) { return x.id === moveTarget; })[0].name : 'Drafts'));
  });

  var DD = {
    team: function () { return ['All teams', 'Product Design', 'Game Art'].map(function (t) { return { label: t, checked: state.team === t, action: function () { state.team = t; render(); } }; }); },
    filter: function () { return ['All files', 'Starred'].map(function (t) { return { label: t, checked: state.filter === t, action: function () { state.filter = t; render(); } }; }); },
    type: function () { return ['All types', 'Design files', 'Branches'].map(function (t) { return { label: t, checked: state.type === t, action: function () { state.type = t; render(); } }; }); },
    sort: function () { return [{ heading: 'Sort by' }].concat(['Last modified', 'Last viewed', 'Date created', 'Alphabetical'].map(function (t) { return { label: t, checked: state.sort === t, action: function () { state.sort = t; render(); } }; })); },
    create: function () { return [{ label: 'Design file', icon: 'pen-tool', action: createFile }, { sep: true }, { label: 'Import file…', icon: 'upload', action: function () { DS.toast('Import accepts .png, .jpg, .svg and .pdf'); } }]; },
    'folder-title': function () { var fo = folders.filter(function (x) { return x.id === state.id; })[0]; return [
      { label: 'Rename', action: function () { state.renaming = 'folder:' + fo.id; render(); } },
      { label: 'Share', action: function () { openShare('folder', fo.name); } },
      { label: fo.starred ? 'Unstar' : 'Star', action: function () { fo.starred = !fo.starred; render(); } },
      { label: 'Copy link', action: function () { DS.toast('Link copied to clipboard'); } },
      { sep: true },
      { label: 'Delete folder', danger: true, action: function () { DS.toast('Folders must be empty before they can be deleted'); } }
    ]; },
    'folder-settings': function () { return [{ heading: 'Folder settings' }, { label: 'Members can create files', checked: true }, { label: 'Members can invite guests', checked: false }]; },
    'team-title': function () { return [{ label: 'Team settings' }, { label: 'Members (12)' }, { sep: true }, { label: 'Switch team', sub: [{ label: 'Product Design', checked: true }, { label: 'Game Art', checked: false }] }]; }
  };
  function createFile() {
    var f = { id: 'f' + Date.now(), name: 'Untitled', folder: state.view === 'folder' ? state.id : null, edited: 0, viewed: 0, kind: 'empty', editors: ['lp'] };
    files.push(f);
    openFile(f.id);
  }
  function teamMenu(anchor) {
    var th = DS.theme.pref();
    DS.menu.open([
      { heading: 'Teams' },
      { label: 'Product Design', checked: true },
      { label: 'Game Art', checked: false },
      { label: 'Create new team…' },
      { sep: true },
      { label: 'Theme', sub: [
        { label: 'Dark', checked: th === 'dark', action: function () { DS.theme.set('dark'); } },
        { label: 'Light', checked: th === 'light', action: function () { DS.theme.set('light'); } },
        { label: 'Use system setting', checked: th === 'system', action: function () { DS.theme.set('system'); } }
      ] },
      { label: 'Account settings' },
      { sep: true },
      { label: 'Log out', action: function () { location.href = 'index.html'; } }
    ], { anchor: anchor });
  }

  /* ---------------- Events ---------------- */
  document.addEventListener('click', function (e) {
    var t = e.target;
    var nav = t.closest('[data-nav]'); if (nav) { go({ view: nav.dataset.nav, q: '' }); $('#search').value = ''; return; }
    var gf = t.closest('[data-go-folder]'); if (gf) { go({ view: 'folder', id: gf.dataset.goFolder, q: '' }); return; }
    var of = t.closest('[data-open-file]'); if (of) { openFile(of.dataset.openFile); return; }
    var gl = t.closest('[data-go]'); if (gl) { e.preventDefault(); go({ view: gl.dataset.go }); return; }
    var lay = t.closest('[data-layout]'); if (lay) { state.layout = lay.dataset.layout; DS.hash.set({ layout: state.layout === 'list' ? 'list' : null }); render(); return; }
    var tab = t.closest('[data-tab]'); if (tab) { go({ tab: tab.dataset.tab }); return; }
    var sc = t.closest('[data-sort-col]'); if (sc) { state.sort = sc.dataset.sortCol; render(); return; }
    var ddb = t.closest('[data-dd]'); if (ddb) { DS.menu.toggle(DD[ddb.dataset.dd](), { anchor: ddb, placement: ddb.dataset.dd === 'create' ? 'bottom-end' : 'bottom-start', compact: !/title|create/.test(ddb.dataset.dd) }); return; }
    var cr = t.closest('[data-create]'); if (cr) { createFile(); return; }
    var sh = t.closest('[data-share-what]'); if (sh) { var fo = folders.filter(function (x) { return x.id === state.id; })[0]; openShare(sh.dataset.shareWhat, fo ? fo.name : ''); return; }
    var st = t.closest('[data-star]'); if (st) { e.stopPropagation(); var f = fileById(st.dataset.star); f.fav = !f.fav; render(); return; }
    var sf = t.closest('[data-star-folder]'); if (sf) { var fo2 = folders.filter(function (x) { return x.id === sf.dataset.starFolder; })[0]; fo2.starred = !fo2.starred; render(); return; }
    var un = t.closest('[data-undo]'); if (un) { e.preventDefault(); var uf = fileById(un.dataset.undo); delete uf.trashed; render(); un.closest('.toast').remove(); return; }
    if (t.closest('[data-rename]') || t.closest('[data-rename-folder]')) return;
    var card = t.closest('[data-file]'); if (card) { select(card.dataset.file); return; }
    var fold = t.closest('[data-folder]'); if (fold) { go({ view: 'folder', id: fold.dataset.folder }); return; }
    if (t.closest('#fb-content') && !t.closest('button, a, input')) select(null);
  });
  document.addEventListener('dblclick', function (e) {
    if (e.target.closest('[data-rename]')) return;
    var card = e.target.closest('[data-file]');
    if (card) {
      if (e.target.closest('.fcard__name') && state.selected === card.dataset.file) { startRename(card.dataset.file); return; }
      var f = fileById(card.dataset.file); if (!isTrashed(f)) openFile(card.dataset.file);
    }
  });
  document.addEventListener('contextmenu', function (e) {
    var card = e.target.closest('[data-file]');
    if (!card) return;
    e.preventDefault();
    select(card.dataset.file);
    fileMenu(card.dataset.file, e.clientX, e.clientY);
  });
  document.addEventListener('keydown', function (e) {
    var r = e.target.closest && (e.target.closest('[data-rename]') || e.target.closest('[data-rename-folder]'));
    if (r) {
      if (e.key === 'Enter') { e.preventDefault(); r.blur(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); r.dataset.cancel = '1'; state.renaming = null; render(); }
      return;
    }
    if (DS.isTyping(e)) return;
    var card = e.target.closest && e.target.closest('[data-file]');
    if (card) {
      if (e.key === 'Enter') { e.preventDefault(); openFile(card.dataset.file); }
      else if (e.key === ' ') { e.preventDefault(); select(card.dataset.file); }
      else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); select(card.dataset.file); var rc = card.getBoundingClientRect(); fileMenu(card.dataset.file, rc.left + 24, rc.top + 40); }
      else if (e.key === 'F2') { e.preventDefault(); startRename(card.dataset.file); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); trash(fileById(card.dataset.file)); }
      else if (/^Arrow/.test(e.key)) {
        var all = $$('[data-file]'), i = all.indexOf(card), cols = state.layout === 'list' ? 1 : Math.max(1, Math.round($('.card-grid').offsetWidth / card.offsetWidth));
        var n = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
        var next = all[Math.max(0, Math.min(all.length - 1, i + n))];
        if (next) { e.preventDefault(); next.focus(); select(next.dataset.file); }
      }
    }
    var fold = e.target.closest && e.target.closest('[data-folder]');
    if (fold && e.key === 'Enter') go({ view: 'folder', id: fold.dataset.folder });
    if (e.key === '/' && !e.metaKey) { e.preventDefault(); $('#search').focus(); }
  });
  document.addEventListener('focusout', function (e) {
    var r = e.target;
    if (r.dataset && r.dataset.cancel) return;
    if (r.matches && r.matches('[data-rename]')) { var f = fileById(r.dataset.rename); var v = r.value.trim(); if (v) f.name = v; state.renaming = null; render(); select(f.id); }
    if (r.matches && r.matches('[data-rename-folder]')) { var fo = folders.filter(function (x) { return x.id === r.dataset.renameFolder; })[0]; if (r.value.trim()) fo.name = r.value.trim(); state.renaming = null; render(); }
  });

  var searchTimer;
  $('#search').addEventListener('input', function () {
    var v = this.value.trim();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () { state.q = v; DS.hash.set({ q: v || null }); render(); }, 120);
  });
  $('#search').addEventListener('keydown', function (e) { if (e.key === 'Escape') { this.value = ''; state.q = ''; DS.hash.set({ q: null }); render(); this.blur(); } });

  $('#team-btn').addEventListener('click', function () { teamMenu(this); });
  $('#me-btn').addEventListener('click', function () { teamMenu(this); });
  $('#bell').addEventListener('click', function () {
    DS.menu.open([
      { heading: 'Notifications' },
      { label: 'Minh Anh commented on Onboarding flow', icon: 'message-circle', action: function () { location.href = 'editor.html#file=Onboarding%20flow&mode=comment&thread=1'; } },
      { label: 'Quốc Huy invited you to Core UI kit', icon: 'user-plus' },
      { sep: true },
      { label: 'Mark all as read', action: function () { $('#bell').classList.remove('has-unread'); } }
    ], { anchor: this, compact: true });
  });
  $('#starred-toggle').addEventListener('click', function () {
    var open = this.getAttribute('aria-expanded') === 'true';
    this.setAttribute('aria-expanded', String(!open));
    $('#starred-list').hidden = open;
  });
  $('#hamburger').addEventListener('click', function () { document.body.classList.add('side-open'); $('#fb-side').querySelector('button').focus(); });
  $('#side-scrim').addEventListener('click', function () { document.body.classList.remove('side-open'); });

  $('#folder-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var input = $('#folder-name'), v = input.value.trim(), err = $('#folder-error');
    var msg = !v ? 'Enter a folder name.' : folders.some(function (f) { return f.name.toLowerCase() === v.toLowerCase(); }) ? 'A folder with this name already exists.' : '';
    if (msg) { err.querySelector('span').textContent = msg; err.hidden = false; input.setAttribute('aria-invalid', 'true'); input.focus(); return; }
    var id = 'fo' + Date.now();
    folders.push({ id: id, name: v, updated: 0, starred: false });
    DS.dialog.close('dlg-folder');
    go({ view: 'folder', id: id });
    DS.toast('Folder “' + esc(v) + '” created');
  });
  $('#dlg-folder').addEventListener('ds:open', function () { $('#folder-name').value = ''; $('#folder-error').hidden = true; $('#folder-name').removeAttribute('aria-invalid'); });

  window.addEventListener('hashchange', fromHash);
  fromHash();
  if (DS.hash.get().dialog) setTimeout(function () { var d = DS.hash.get().dialog; if (d === 'share') openShare('folder', 'Mobile banking app'); else DS.dialog.open('dlg-' + d); }, 50);

  function is(v, extra) { return function () { return state.view === v && !state.q && (!extra || extra()); }; }
  DS.dock([
    { title: 'View', items: [
      { label: 'Recents', run: function () { go({ view: 'recents', tab: 'viewed', q: '' }); }, active: is('recents') },
      { label: 'All folders', run: function () { go({ view: 'folders', q: '' }); }, active: is('folders') },
      { label: 'In folder', run: function () { go({ view: 'folder', id: 'mobile', q: '' }); }, active: is('folder') },
      { label: 'Drafts', run: function () { go({ view: 'drafts', q: '' }); }, active: is('drafts') },
      { label: 'Trash', run: function () { go({ view: 'trash', q: '' }); }, active: is('trash') },
      { label: 'Search “kit”', run: function () { $('#search').value = 'kit'; go({ q: 'kit' }); }, active: function () { return !!state.q; } }
    ] },
    { title: 'Layout', items: [
      { label: 'Grid', run: function () { state.layout = 'grid'; DS.hash.set({ layout: null }); render(); }, active: function () { return state.layout === 'grid'; } },
      { label: 'List', run: function () { state.layout = 'list'; DS.hash.set({ layout: 'list' }); render(); }, active: function () { return state.layout === 'list'; } }
    ] },
    { title: 'Open', items: [
      { label: 'File menu', run: function () { var c = $('[data-file]'); if (c) { select(c.dataset.file); var r = c.getBoundingClientRect(); fileMenu(c.dataset.file, r.left + 70, r.top + 120); } } },
      { label: '+ Create menu', run: function () { if (state.view !== 'folder') go({ view: 'folder', id: 'mobile' }); var b = $('[data-dd="create"]'); DS.menu.open(DD.create(), { anchor: b, placement: 'bottom-end' }); } },
      { label: 'New folder', run: function () { DS.dialog.open('dlg-folder'); } },
      { label: 'Share folder', run: function () { openShare('folder', 'Mobile banking app'); } },
      { label: 'Rename inline', run: function () { var c = $('[data-file]'); if (c) startRename(c.dataset.file); } },
      { label: 'Mobile drawer', run: function () { document.body.classList.toggle('side-open'); } }
    ] },
    { title: 'Theme', items: [
      { label: 'Dark', run: function () { DS.theme.set('dark'); }, active: function () { return document.documentElement.dataset.theme === 'dark'; } },
      { label: 'Light', run: function () { DS.theme.set('light'); }, active: function () { return document.documentElement.dataset.theme === 'light'; } }
    ] }
  ], 'Click selects, double-click or Enter opens the editor. Right-click a file for its menu. F2 renames.');
})();
