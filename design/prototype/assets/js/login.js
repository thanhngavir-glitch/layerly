/*
 * Login prototype logic (fake auth, no network).
 * - Email must end with @example.com.
 * - Password "design" signs in; anything else counts as a failed attempt.
 * - 5 failed attempts lock the account for 15 minutes (countdown shown).
 * Deep links: index.html#state=error | #state=locked | #state=domain
 */
(function () {
  'use strict';
  var $ = DS.$;
  var MAX = 5, LOCK_SECONDS = 15 * 60;
  var form = $('#login-form'), email = $('#email'), pw = $('#password'), submit = $('#submit');
  var failures = 0, timer = null;

  function showError(input, box, msg) {
    input.setAttribute('aria-invalid', 'true');
    box.querySelector('span').textContent = msg;
    box.hidden = false;
  }
  function clearError(input, box) { input.removeAttribute('aria-invalid'); box.hidden = true; }
  function setDisabled(d) { [email, pw, submit, $('#toggle-pw')].forEach(function (el) { el.disabled = d; }); }

  function lock(seconds) {
    clearError(pw, $('#password-error'));
    $('#lockout').hidden = false;
    setDisabled(true);
    var left = seconds;
    function tick() {
      var m = Math.floor(left / 60), s = left % 60;
      $('#countdown').textContent = m + ':' + (s < 10 ? '0' : '') + s;
      if (left-- <= 0) { clearInterval(timer); $('#lockout').hidden = true; setDisabled(false); failures = 0; }
    }
    tick();
    clearInterval(timer);
    timer = setInterval(tick, 1000);
  }
  function wrongPassword() {
    var left = MAX - failures;
    showError(pw, $('#password-error'), 'Incorrect email or password. ' + left + (left === 1 ? ' attempt' : ' attempts') + ' left before sign-in is locked.');
    pw.select();
  }

  function reset() {
    clearInterval(timer); failures = 0; setDisabled(false);
    $('#lockout').hidden = true;
    clearError(email, $('#email-error')); clearError(pw, $('#password-error'));
    submit.classList.remove('is-loading');
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    clearError(email, $('#email-error')); clearError(pw, $('#password-error'));
    var v = email.value.trim().toLowerCase();
    if (!v) { showError(email, $('#email-error'), 'Enter your work email.'); email.focus(); return; }
    if (!/^[^@\s]+@example\.com$/.test(v)) { showError(email, $('#email-error'), 'Use your @example.com email address.'); email.focus(); return; }
    if (!pw.value) { showError(pw, $('#password-error'), 'Enter your mail password.'); pw.focus(); return; }
    submit.classList.add('is-loading'); submit.setAttribute('aria-busy', 'true');
    setTimeout(function () {
      submit.classList.remove('is-loading'); submit.removeAttribute('aria-busy');
      if (pw.value === 'design') { location.href = 'files.html'; return; }
      failures++;
      if (failures >= MAX) lock(LOCK_SECONDS); else wrongPassword();
    }, 500);
  });
  [email, pw].forEach(function (el) {
    el.addEventListener('input', function () { clearError(el, $('#' + el.id + '-error')); });
  });

  $('#toggle-pw').addEventListener('click', function () {
    var show = pw.type === 'password';
    pw.type = show ? 'text' : 'password';
    this.setAttribute('aria-pressed', String(show));
    this.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    this.dataset.tip = show ? 'Hide password' : 'Show password';
    this.querySelector('use').setAttribute('href', show ? '#i-eye-off' : '#i-eye');
  });

  function applyState() {
    reset();
    var st = DS.hash.get().state;
    if (st === 'error') { email.value = 'designer@example.com'; pw.value = 'wrong-pass'; failures = 2; wrongPassword(); }
    else if (st === 'locked') { email.value = 'designer@example.com'; lock(LOCK_SECONDS - 1); }
    else if (st === 'domain') { email.value = 'designer@gmail.com'; showError(email, $('#email-error'), 'Use your @example.com email address.'); }
    document.dispatchEvent(new Event('ds:state'));
  }
  window.addEventListener('hashchange', applyState);
  applyState();

  DS.dock([
    { title: 'Login state', items: [
      { label: 'Default', run: function () { DS.hash.set({ state: null }); applyState(); }, active: function () { return !DS.hash.get().state; } },
      { label: 'Wrong password', run: function () { DS.hash.set({ state: 'error' }); applyState(); }, active: function () { return DS.hash.get().state === 'error'; } },
      { label: 'Locked out', run: function () { DS.hash.set({ state: 'locked' }); applyState(); }, active: function () { return DS.hash.get().state === 'locked'; } },
      { label: 'Wrong domain', run: function () { DS.hash.set({ state: 'domain' }); applyState(); }, active: function () { return DS.hash.get().state === 'domain'; } }
    ] },
    { title: 'Theme', items: [
      { label: 'Dark', run: function () { DS.theme.set('dark'); }, active: function () { return document.documentElement.dataset.theme === 'dark'; } },
      { label: 'Light', run: function () { DS.theme.set('light'); }, active: function () { return document.documentElement.dataset.theme === 'light'; } }
    ] }
  ], 'Password <b>design</b> signs in. Any other password is a failed attempt; 5 failures lock the account.');
})();
