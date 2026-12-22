/*
 * Inside the Android app (android/ in the repo): sync goes through a folder
 * on the phone that a sync app (FolderSync) keeps matched with OneDrive's
 * "Equerry sync". The app hands that folder over with window.EquerryAndroid;
 * this wraps it in the same shape as js/onedrive.js so js/sync.js can use
 * either one.
 */
(function () {
  'use strict';
  const A = window.EquerryAndroid;
  if (!A) return;
  // Links and chats open in the phone's own apps (Instagram, Discord, WhatsApp…) or its browser.
  window.open = function (u) {
    try {
      A.openUrl(new URL(String(u), location.href).href);
    } catch (e) {
      /* nothing can open it */
    }
    return null;
  };
  const listeners = new Set();
  const emit = () => listeners.forEach((f) => f());
  let lastErr = '';
  // The app calls this once a folder is picked (or the picker is closed).
  window.EquerryFolderPicked = (ok) => {
    lastErr = ok ? '' : lastErr;
    emit();
  };
  const call = (fn) => {
    const r = fn();
    if (typeof r === 'string' && r.startsWith('ERR:')) throw new Error(r.slice(4));
    return r;
  };
  window.EquerryFolder = {
    kind: 'folder',
    status: () => (A.hasFolder() ? 'signed-in' : 'signed-out'),
    error: () => lastErr,
    user: () => A.folderName() || '',
    clientId: () => 'folder',
    setClientId() {},
    redirectUri: () => '',
    // 'files' when OneDrive won't hand over a whole folder: pick the other
    // computers' files, then the app makes this phone's own file next to them.
    async signIn(how) {
      if (how === 'files') A.pickFiles((localStorage.getItem('equerry-sync-device') || 'Phone').replace(/[^A-Za-z0-9 _-]/g, '-') + '.json');
      else A.pickFolder();
    },
    signOut() {
      A.forgetFolder();
      emit();
    },
    async finishSignIn() {
      return false;
    },
    async list() {
      return JSON.parse(call(() => A.list()) || '[]').map((f) => ({ name: f.name, size: f.size, modified: f.modified, own: !!f.own, etag: f.modified + ':' + f.size }));
    },
    async read(f) {
      return call(() => A.read(f.name));
    },
    async write(name, text) {
      call(() => A.write(name, text));
    },
    onChange: (f) => listeners.add(f),
  };
})();
