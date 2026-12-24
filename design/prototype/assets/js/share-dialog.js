/*
 * Share dialog behaviour, shared by files.html (share folder/file) and editor.html (share file).
 * Markup contract (see either page): [data-share] root containing
 *   .share-invite > input            — type emails, Enter/comma/space turns them into chips
 *   [data-share-role]                — "can view" / "can edit" select button
 *   [data-share-send]                — Invite button
 *   [data-share-error]               — inline validation message
 *   .people                          — list of people with access
 *   [data-share-link]                — link access select
 *   [data-share-copy]                — Copy link button
 * Only @example.com addresses are accepted (internal tool).
 */
(function () {
  'use strict';
  var COLORS = ['--mp-1', '--mp-2', '--mp-3', '--mp-4', '--mp-5', '--mp-6', '--mp-7'];
  function initials(s) { var n = s.split('@')[0].replace(/[._-]+/g, ' ').trim().split(' '); return ((n[0] || '?')[0] + (n[1] ? n[1][0] : '')).toUpperCase(); }

  DS.initShare = function (root) {
    var input = root.querySelector('.share-invite input');
    var box = root.querySelector('.share-invite');
    var err = root.querySelector('[data-share-error]');
    var roleBtn = root.querySelector('[data-share-role]');
    var people = root.querySelector('.people');
    var role = 'can view';

    function chips() { return DS.$$('.chip', box); }
    function validate() {
      var bad = chips().filter(function (c) { return c.classList.contains('is-invalid'); });
      if (bad.length) { err.hidden = false; err.querySelector('span').textContent = 'Only @example.com addresses can be invited. Remove ' + bad.length + (bad.length > 1 ? ' addresses.' : ' address.'); }
      else err.hidden = true;
      return !bad.length;
    }
    function addChip(raw) {
      var parts = String(raw).split(/[\s,;]+/).filter(Boolean);
      if (parts.length > 1) { parts.forEach(addChip); return; }
      var v = (parts[0] || '').trim();
      if (!v) return;
      var ok = /^[^@\s]+@example\.com$/i.test(v);
      var c = document.createElement('span');
      c.className = 'chip' + (ok ? '' : ' is-invalid');
      c.dataset.email = v.toLowerCase();
      c.innerHTML = DS.esc(v) + '<button type="button" aria-label="Remove ' + DS.esc(v) + '">' + DS.icon('x', 'i--sm') + '</button>';
      box.insertBefore(c, input);
      validate();
    }
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ',' || e.key === ' ' || e.key === 'Tab' && input.value) {
        if (input.value.trim()) { e.preventDefault(); addChip(input.value); input.value = ''; }
        else if (e.key === 'Enter') { e.preventDefault(); send(); }
      } else if (e.key === 'Backspace' && !input.value) {
        var list = chips(); if (list.length) { list[list.length - 1].remove(); validate(); }
      }
    });
    input.addEventListener('blur', function () { if (input.value.trim()) { addChip(input.value); input.value = ''; } });
    box.addEventListener('click', function (e) {
      var b = e.target.closest('.chip button');
      if (b) { b.parentElement.remove(); validate(); input.focus(); return; }
      if (e.target === box) input.focus();
    });
    function roleMenu(btn, current, onPick, withRemove) {
      var list = [
        { label: 'can view', checked: current === 'can view', action: function () { onPick('can view'); } },
        { label: 'can edit', checked: current === 'can edit', action: function () { onPick('can edit'); } }
      ];
      if (withRemove) list.push({ sep: true }, { label: 'Remove', danger: true, action: withRemove });
      DS.menu.open(list, { anchor: btn, placement: 'bottom-end', compact: true });
    }
    roleBtn.addEventListener('click', function () {
      roleMenu(roleBtn, role, function (r) { role = r; roleBtn.querySelector('span').textContent = r; });
    });
    people.addEventListener('click', function (e) {
      var b = e.target.closest('[data-person-role]');
      if (!b) return;
      var row = b.closest('.person');
      roleMenu(b, b.querySelector('span').textContent, function (r) { b.querySelector('span').textContent = r; }, function () { row.remove(); DS.toast('Access removed'); });
    });
    function send() {
      if (input.value.trim()) { addChip(input.value); input.value = ''; }
      var list = chips();
      if (!list.length) { err.hidden = false; err.querySelector('span').textContent = 'Add at least one @example.com email address.'; input.focus(); return; }
      if (!validate()) return;
      list.forEach(function (c, i) {
        var email = c.dataset.email;
        var row = document.createElement('div');
        row.className = 'person';
        row.innerHTML = '<span class="avatar avatar--lg" style="--c: var(' + COLORS[(people.children.length + i) % COLORS.length] + ')">' + initials(email) + '</span>' +
          '<div class="who">' + DS.esc(email) + '<small>Invited · pending</small></div>' +
          '<button class="select select--ghost" type="button" data-person-role><span>' + role + '</span>' + DS.icon('chevron-down') + '</button>';
        people.appendChild(row);
        c.remove();
      });
      DS.toast('Invited ' + list.length + (list.length > 1 ? ' people' : ' person') + ' (' + role + ')');
    }
    root.querySelector('[data-share-send]').addEventListener('click', send);
    var linkBtn = root.querySelector('[data-share-link]');
    if (linkBtn) linkBtn.addEventListener('click', function () {
      var cur = linkBtn.querySelector('span').textContent;
      var opts = ['Anyone at the company with the link can view', 'Anyone at the company with the link can edit', 'Only people invited'];
      DS.menu.open(opts.map(function (o) { return { label: o, checked: o === cur, action: function () { linkBtn.querySelector('span').textContent = o; } }; }), { anchor: linkBtn, compact: true });
    });
    var copy = root.querySelector('[data-share-copy]');
    if (copy) copy.addEventListener('click', function () { DS.toast('Link copied to clipboard'); });
    root.addEventListener('ds:open', function () { err.hidden = true; });
  };
  document.addEventListener('DOMContentLoaded', function () { DS.$$('[data-share]').forEach(DS.initShare); });
})();
