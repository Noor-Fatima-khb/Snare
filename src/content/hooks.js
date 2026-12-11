/*
 * Snare — runtime hooks. Runs in the page's MAIN world at document_start so it
 * sees permission requests the moment the page makes them.
 *
 * It never blocks anything: it wraps each API, records whether a real user
 * gesture was active (navigator.userActivation), then calls the original.
 * Events are posted to the isolated content script via window.postMessage and
 * also buffered on window.__snareEvents (used by the standalone demo page).
 */
(function () {
  'use strict';
  if (window.__snareHooked) return;
  window.__snareHooked = true;

  const t0 = performance.now();
  const events = (window.__snareEvents = window.__snareEvents || []);

  function gesture() {
    try { return !!(navigator.userActivation && navigator.userActivation.isActive); } catch (_) { return false; }
  }

  function emit(kind, permission, api, extra) {
    const e = Object.assign({ kind: kind, permission: permission, api: api, userGesture: gesture(), at: Math.round(performance.now() - t0) }, extra || {});
    events.push(e);
    try { window.postMessage({ __snare: true, event: e }, '*'); } catch (_) { /* ignore */ }
  }

  function wrap(obj, name, permission, api) {
    if (!obj || typeof obj[name] !== 'function') return;
    const orig = obj[name];
    const wrapped = function () {
      const p = typeof permission === 'function' ? permission.apply(this, arguments) : permission;
      if (p) emit('permission', p, api);
      return orig.apply(this, arguments);
    };
    try {
      Object.defineProperty(wrapped, 'name', { value: orig.name });
      wrapped.toString = function () { return orig.toString(); };
      obj[name] = wrapped;
    } catch (_) { /* non-writable in some browsers */ }
  }

  // Notifications
  if (window.Notification) wrap(window.Notification, 'requestPermission', 'notifications', 'Notification.requestPermission()');
  if (window.PushManager) wrap(window.PushManager.prototype, 'subscribe', 'notifications', 'PushManager.subscribe()');

  // Geolocation
  if (navigator.geolocation) {
    const geoProto = Object.getPrototypeOf(navigator.geolocation);
    wrap(geoProto, 'getCurrentPosition', 'geolocation', 'navigator.geolocation.getCurrentPosition()');
    wrap(geoProto, 'watchPosition', 'geolocation', 'navigator.geolocation.watchPosition()');
  }

  // Camera / microphone
  if (navigator.mediaDevices) {
    const mdProto = Object.getPrototypeOf(navigator.mediaDevices);
    wrap(mdProto, 'getUserMedia', function (c) {
      return c && c.video ? 'camera' : 'microphone';
    }, 'navigator.mediaDevices.getUserMedia()');
    wrap(mdProto, 'getDisplayMedia', 'camera', 'navigator.mediaDevices.getDisplayMedia()');
  }

  // Clipboard
  if (navigator.clipboard) {
    const cbProto = Object.getPrototypeOf(navigator.clipboard);
    wrap(cbProto, 'readText', 'clipboard-read', 'navigator.clipboard.readText()');
    wrap(cbProto, 'read', 'clipboard-read', 'navigator.clipboard.read()');
    wrap(cbProto, 'writeText', function () { return gesture() ? null : 'clipboard-write'; }, 'navigator.clipboard.writeText()');
  }

  // Persistent storage
  if (navigator.storage && navigator.storage.persist) {
    wrap(Object.getPrototypeOf(navigator.storage), 'persist', 'persistent-storage', 'navigator.storage.persist()');
  }

  // Copy hijacking: a copy handler that writes different text than what was selected.
  if (window.DataTransfer) {
    let inCopy = false;
    document.addEventListener('copy', function () { inCopy = true; setTimeout(function () { inCopy = false; }, 0); }, true);
    const origSet = DataTransfer.prototype.setData;
    DataTransfer.prototype.setData = function (type, data) {
      if (inCopy && /text/.test(type)) {
        const sel = String(window.getSelection ? window.getSelection() : '').trim();
        if (sel && String(data).trim() !== sel) {
          emit('clipboard-hijack', 'clipboard-write', 'copy event rewrote clipboard (' + String(data).length + ' chars, selection was ' + sel.length + ')');
        }
      }
      return origSet.apply(this, arguments);
    };
  }
})();
