/*
 * Sync: keeps Today (dailies, to-dos, rewards, ticks, mood, energy,
 * symptoms, plans, diary), Health and Money the same on every computer,
 * through a folder a cloud client already syncs (OneDrive, Google Drive,
 * Dropbox). The Reader, Library, Contacts, Food, Cards and settings stay
 * on each computer.
 *
 * serve.py writes this computer's part to <folder>/Equerry sync/<name>.json
 * and hands over the other computers' files. Each one is merged three ways
 * against the version of it merged last time (kept by serve.py), so edits
 * made on both computers are all kept: lists of items with an id merge item
 * by item, objects key by key, and only when the same value changed on both
 * does the newer side win. Deletions carry over too.
 */
(function () {
  'use strict';
  const S = window.Store;
  const KEYS = [
    // Today
    'tasks', 'entries', 'timers', 'plans', 'moods', 'moodParts', 'energy', 'energyParts', 'energyScale',
    'symptoms', 'symptomParts', 'symptomSince', 'areaTime', 'areaTimers', 'autoTicks', 'diary',
    // Health
    'health', 'gym', 'flares', 'standards',
    // Money
    'money',
    // Contacts (pictures go separately, as small copies: contactThumbs)
    'contacts',
  ];
  // Lifespan strip on Today.
  // and where you live (Outside, and the life expectancy it uses).
  const SETTING_KEYS = ['lifeWorkH', 'lifeSleepH', 'lifeRetire', 'envCountry', 'envLat', 'envLon', 'envPlace', 'envElev'];
  const PHONE = !!window.HT_PHONE;
  const served = /^https?:$/.test(location.protocol) && !PHONE;
  // The phone: a folder handed over by the Android app, else OneDrive itself.
  const OD = window.EquerryFolder || window.OneDrive;
  const FOLDER = !!window.EquerryFolder;
  const active = served || (PHONE && !!OD);
  const NOBASE = { nobase: true };

  const st = { info: null, err: '', lastSync: 0, busy: false, peers: [] };
  let lastPushed = null;
  let pushTimer = null;

  // ---------- merging ----------
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  // Lists of items with an id (tasks, log entries…) merge item by item.
  const isIdArr = (v) => Array.isArray(v) && v.every(isObj) && v.some((x) => x.id != null);
  const keyOf = (x) => (x.id != null ? 'i' + x.id : 's' + stable(x));
  function stable(v) {
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    if (isObj(v))
      return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
    return v === undefined ? 'null' : JSON.stringify(v);
  }
  const eq = (a, b) => a === b || (a !== undefined && b !== undefined && stable(a) === stable(b));

  /** Three-way merge. base = NOBASE when the two have never been merged. */
  function merge3(b, l, r, preferR) {
    if (eq(l, r)) return l;
    if (b !== NOBASE) {
      if (eq(b, l)) return r;
      if (eq(b, r)) return l;
    }
    const sub = (x, k) => (x === NOBASE ? NOBASE : isObj(x) ? x[k] : undefined);
    if (isObj(l) && isObj(r)) {
      const out = {};
      const keys = Object.keys(l).concat(Object.keys(r).filter((k) => !(k in l)));
      keys.forEach((k) => {
        const v = merge3(sub(b, k), l[k], r[k], preferR);
        if (v !== undefined) out[k] = v;
      });
      return out;
    }
    if ((isIdArr(l) && isIdArr(r)) || (isIdArr(l) && Array.isArray(r) && !r.length) || (isIdArr(r) && Array.isArray(l) && !l.length)) {
      const bm = new Map(Array.isArray(b) ? b.filter(isObj).map((x) => [keyOf(x), x]) : []);
      const rm = new Map(r.map((x) => [keyOf(x), x]));
      const bOf = (id) => (b === NOBASE ? NOBASE : bm.get(id));
      const out = [];
      const seen = new Set();
      l.forEach((x) => {
        const id = keyOf(x);
        seen.add(id);
        const v = merge3(bOf(id), x, rm.get(id), preferR);
        if (v !== undefined) out.push(v);
      });
      r.forEach((x) => {
        const id = keyOf(x);
        if (seen.has(id)) return;
        const v = merge3(bOf(id), undefined, x, preferR);
        if (v !== undefined) out.push(v);
      });
      return out;
    }
    // Changed on both sides: keep an edit over a deletion, else the newer side.
    if (l === undefined) return r;
    if (r === undefined) return l;
    return preferR ? r : l;
  }

  function part(state) {
    const o = {};
    KEYS.forEach((k) => {
      if (state[k] !== undefined) o[k] = state[k];
    });
    const s = {};
    SETTING_KEYS.forEach((k) => {
      // Unset (null / empty) is left out, so it never overwrites another computer's value.
      if (state.settings && state.settings[k] != null && state.settings[k] !== '') s[k] = state.settings[k];
    });
    o.settings = s;
    if (window.Contacts && Contacts.thumbsForSync) o.contactThumbs = Contacts.thumbsForSync();
    return JSON.parse(JSON.stringify(o));
  }

  // ---------- talking to serve.py ----------
  async function api(path, body) {
    const r = await fetch(path, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { status: r.status });
    return j;
  }
  // ---------- the phone: OneDrive through Microsoft Graph ----------
  // Same files and rules as serve.py's SyncStore, with the versions last
  // merged kept in this browser's IndexedDB instead of HabitTrackerData.
  const K_DEV = 'equerry-sync-device';
  const K_JOINED = 'equerry-sync-joined';
  const cleanName = (n) => String(n || '').replace(/[^A-Za-z0-9 _-]/g, '-').replace(/^[ -]+|[ -]+$/g, '').slice(0, 40) || 'Phone';
  const device = () => cleanName(localStorage.getItem(K_DEV) || 'Phone');
  let kvp = null;
  function kv(mode, fn) {
    if (!kvp)
      kvp = new Promise((res, rej) => {
        const rq = indexedDB.open('equerry-sync', 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore('kv');
        rq.onsuccess = () => res(rq.result);
        rq.onerror = () => rej(rq.error);
      });
    return kvp.then(
      (db) =>
        new Promise((res, rej) => {
          const tx = db.transaction('kv', mode);
          const out = fn(tx.objectStore('kv'));
          tx.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
          tx.onerror = () => rej(tx.error);
        })
    );
  }
  const kvGet = (k) => kv('readonly', (s) => s.get(k));
  const kvPut = (k, v) => kv('readwrite', (s) => s.put(v, k));
  const kvKeys = () => kv('readonly', (s) => s.getAllKeys());
  const kvDel = (k) => kv('readwrite', (s) => s.delete(k));

  const cloud = {
    async info() {
      const signed = OD.status() === 'signed-in';
      let peers = [];
      if (signed) {
        try {
          peers = (await OD.list()).filter((f) => /\.json$/.test(f.name) && !f.own && f.name !== device() + '.json').map((f) => ({ device: f.name.slice(0, -5), modified: f.modified }));
        } catch (e) {
          if (!e.signedOut) throw e;
        }
      }
      const s2 = OD.status();
      return { folder: s2 === 'signed-in' ? (FOLDER ? OD.user() || 'folder' : 'OneDrive') : '', device: device(), ok: s2 === 'signed-in', peers, phone: s2, user: OD.user() };
    },
    async pull() {
      const me = device();
      const out = [];
      for (const f of await OD.list()) {
        const dev = f.name.slice(0, -5);
        if (!/\.json$/.test(f.name) || f.own || dev === me) continue;
        const base = await kvGet('base:' + dev);
        if (base && base.etag && base.etag === f.etag) continue;
        let peer;
        try {
          peer = JSON.parse(await OD.read(f));
          if (!peer || typeof peer !== 'object' || !peer.data || typeof peer.data !== 'object') continue;
        } catch (e) {
          continue; // half-written: next round
        }
        if (base && base.savedAt === peer.savedAt) {
          await kvPut('base:' + dev, Object.assign({}, base, { etag: f.etag }));
          continue;
        }
        const at = (peer.merged || {})[me];
        const mine = at ? await kvGet('self:' + at) : null;
        out.push({ device: dev, savedAt: peer.savedAt || 0, build: peer.build || '', data: peer.data, base: base ? base.data : null, selfBase: mine ? mine.data : null, etag: f.etag });
      }
      return { device: me, peers: out };
    },
    async push(body) {
      for (const [dev, b] of Object.entries(body.bases || {})) if (b && b.data) await kvPut('base:' + cleanName(dev), b);
      if (!body.data) return { ok: true };
      const keys = await kvKeys();
      const merged = {};
      for (const k of keys) {
        if (!String(k).startsWith('base:')) continue;
        const b = await kvGet(k);
        if (b) merged[String(k).slice(5)] = +b.savedAt || 0;
      }
      const mine = { device: device(), savedAt: +body.savedAt || Date.now(), build: String(body.build || ''), merged, data: body.data };
      await OD.write(mine.device + '.json', JSON.stringify(mine));
      await kvPut('self:' + mine.savedAt, mine);
      const own = keys.filter((k) => String(k).startsWith('self:')).map((k) => +String(k).slice(5)).sort((a, b) => a - b);
      for (const n of own.slice(0, Math.max(0, own.length + 1 - 40))) await kvDel('self:' + n);
      return { ok: true, device: mine.device };
    },
  };
  const backend = {
    info: () => (PHONE ? cloud.info() : api('api/sync/info')),
    pull: () => (PHONE ? cloud.pull() : api('api/sync/pull')),
    push: (b) => (PHONE ? cloud.push(b) : api('api/sync/push', b)),
  };

  const on = () => st.info && st.info.folder && !stale();
  const stale = () => window.Persist && Persist.status().stale;

  async function loadInfo() {
    try {
      st.info = await backend.info();
      st.err = st.info.folder && !st.info.ok ? 'Folder not found' : '';
    } catch (e) {
      st.info = null;
      st.err = e.status === 404 ? 'old' : '';
    }
    paint();
  }

  /** Merge in what the other computers changed, then write this computer's file. */
  async function syncNow() {
    if (!on() || st.busy) return;
    st.busy = true;
    try {
      const j = await backend.pull();
      const state = S.getState();
      const local = part(state);
      let merged = local;
      const bases = {};
      // A phone joining for the first time starts from the newest computer's
      // data, so its own empty defaults never overwrite real values.
      const joining = PHONE && !localStorage.getItem(K_JOINED) && j.peers.length;
      if (joining) {
        j.peers.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
        merged = Object.assign({ settings: {} }, JSON.parse(JSON.stringify(j.peers[0].data)));
      }
      j.peers.forEach((p, i) => {
        if (joining && i === 0) {
          bases[p.device] = { savedAt: p.savedAt, data: p.data, etag: p.etag };
          return;
        }
        const remote = Object.assign({ settings: {} }, p.data);
        const wrap = (x) => (x ? Object.assign({ settings: {} }, x) : null);
        const pb = wrap(p.base);
        const sb = wrap(p.selfBase);
        const base = pb && sb ? merge3(NOBASE, pb, sb, true) : pb || sb || NOBASE;
        merged = merge3(base, merged, remote, (p.savedAt || 0) > (+state.savedAt || 0));
        bases[p.device] = { savedAt: p.savedAt, data: p.data, etag: p.etag };
      });
      // Contact pictures are not part of the saved data: they go to the picture store.
      const thumbs = merged.contactThumbs;
      delete merged.contactThumbs;
      delete local.contactThumbs;
      if (thumbs && window.Contacts && Contacts.applyThumbs) Contacts.applyThumbs(thumbs).catch(() => {});
      if (!eq(merged, local)) {
        const next = Object.assign({}, state, merged, { settings: Object.assign({}, state.settings, merged.settings || {}) });
        KEYS.forEach((k) => {
          if (!(k in merged)) delete next[k];
        });
        S.replaceState(JSON.parse(JSON.stringify(next)));
      }
      st.peers = Array.from(new Set(st.peers.concat(j.peers.map((p) => p.device))));
      await push(bases);
      if (PHONE && j.peers.length) localStorage.setItem(K_JOINED, '1');
      st.err = '';
      st.lastSync = Date.now();
    } catch (e) {
      st.err = e.signedOut ? '' : e.status === 409 ? 'Folder not found' : e.message || String(e);
      if (e.signedOut) loadInfo();
    } finally {
      st.busy = false;
      paint();
    }
  }

  async function push(bases) {
    const data = part(S.getState());
    const body = stable(data);
    const changed = body !== lastPushed;
    if (!changed && !(bases && Object.keys(bases).length)) return;
    await backend.push({ data: changed ? data : null, savedAt: Date.now(), build: window.HT_BUILD || '', bases: bases || {} });
    lastPushed = body;
    st.lastSync = Date.now();
  }
  function schedulePush() {
    if (!on()) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => {
      if (st.busy) return schedulePush();
      push()
        .then(() => ((st.err = ''), paint()))
        .catch((e) => ((st.err = e.message || String(e)), paint()));
    }, 3000);
  }

  // ---------- Settings card ----------
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  function ago(ms) {
    const s = Math.round((Date.now() - ms) / 1000);
    return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : new Date(ms).toLocaleString();
  }
  function phoneHtml() {
    const s2 = OD.status();
    const i = st.info || {};
    const peers = Array.from(new Set((i.peers || []).map((p) => p.device).concat(st.peers)));
    const ok = s2 === 'signed-in' && !st.err;
    const status =
      s2 === 'signed-in'
        ? `<p class="sync-status"><span class="save-dot ${ok ? 'ok' : 'bad'}"></span>${ok ? (st.lastSync ? 'Synced ' + esc(ago(st.lastSync)) : 'Syncing…') : esc(st.err)} · <b>${esc(device())}</b>${peers.length ? ' ↔ ' + peers.map(esc).join(', ') : ''}</p>`
        : OD.error()
          ? `<p class="sync-status"><span class="save-dot bad"></span>${esc(OD.error())}</p>`
          : '';
    return `<section class="card" id="sync-settings"><header class="card-head"><h3>Sync</h3></header>
      ${status}
      <form class="sync-form settings-form" data-sync-phone>
        <input name="device" value="${esc(device())}" placeholder="Name" spellcheck="false" aria-label="This device">
        ${s2 === 'no-client' || st.showClient ? `<input name="client" value="${esc(OD.clientId())}" placeholder="Client ID" spellcheck="false" aria-label="Client ID">` : ''}
        ${
          s2 === 'signed-in'
            ? '<button type="submit" class="secondary-btn">Save</button><button type="button" class="secondary-btn" data-sync="now">Sync now</button>' + (FOLDER ? '<button type="button" class="text-btn" data-sync="pick">' + esc(OD.user() || 'Folder') + '</button>' : '<button type="button" class="text-btn" data-sync="signout">Sign out</button>')
            : `<button type="submit" class="secondary-btn">${FOLDER ? 'Choose folder' : 'Sign in'}</button>${FOLDER ? '<button type="button" class="secondary-btn" data-sync="files">Choose files</button>' : ''}`
        }
      </form>
      ${s2 === 'no-client' || st.showClient ? `<p class="sync-status"><code>${esc(OD.redirectUri())}</code></p>` : ''}
    </section>`;
  }
  function settingsHtml() {
    if (PHONE) return active ? phoneHtml() : '';
    if (!served || (!st.info && st.err === 'old')) return '';
    const i = st.info;
    if (!i) return '<section class="card" id="sync-settings"><header class="card-head"><h3>Sync</h3></header></section>';
    const peers = Array.from(new Set((i.peers || []).map((p) => p.device).concat(st.peers)));
    const ok = i.folder && !st.err;
    const status = i.folder
      ? `<p class="sync-status"><span class="save-dot ${ok ? 'ok' : 'bad'}"></span>${ok ? (st.lastSync ? 'Synced ' + esc(ago(st.lastSync)) : 'Syncing…') : esc(st.err)} · <b>${esc(i.device)}</b>${peers.length ? ' ↔ ' + peers.map(esc).join(', ') : ''}</p>`
      : '';
    const list = (i.suggest || []).map((p) => `<option value="${esc(p)}"></option>`).join('');
    return `<section class="card" id="sync-settings"><header class="card-head"><h3>Sync</h3></header>
      ${status}
      <form class="sync-form settings-form" data-sync-form>
        <input name="folder" list="sync-suggest" placeholder="OneDrive / Google Drive folder" value="${esc(i.folder || (i.suggest || [])[0] || '')}" spellcheck="false">
        <datalist id="sync-suggest">${list}</datalist>
        <button type="submit" class="secondary-btn">${i.folder ? 'Change' : 'Sync'}</button>
        ${i.folder ? '<button type="button" class="secondary-btn" data-sync="now">Sync now</button><button type="button" class="text-btn" data-sync="off">Off</button>' : ''}
      </form>
    </section>`;
  }
  function paint() {
    const el = document.getElementById('sync-settings');
    if (!el || el.contains(document.activeElement)) return;
    const t = document.createElement('div');
    t.innerHTML = settingsHtml();
    if (t.firstElementChild) el.replaceWith(t.firstElementChild);
  }

  document.addEventListener('submit', async (ev) => {
    const ph = ev.target.closest('[data-sync-phone]');
    if (ph) {
      ev.preventDefault();
      const name = cleanName(ph.device.value);
      if (name !== device()) {
        localStorage.setItem(K_DEV, name);
        localStorage.removeItem(K_JOINED);
        lastPushed = null;
      }
      if (ph.client) OD.setClientId(ph.client.value);
      st.showClient = false;
      document.activeElement && document.activeElement.blur();
      if (OD.status() === 'signed-out') return OD.signIn(false).catch((e) => alert(e.message));
      paint();
      if (OD.status() === 'signed-in') syncNow();
      return;
    }
    const f = ev.target.closest('[data-sync-form]');
    if (!f) return;
    ev.preventDefault();
    try {
      st.info = await api('api/sync/folder', { folder: f.folder.value });
      st.err = '';
      lastPushed = null;
      document.activeElement && document.activeElement.blur();
      paint();
      await syncNow();
    } catch (e) {
      alert(e.message === 'No such folder' ? 'That folder does not exist on this computer.' : e.message || String(e));
    }
  });
  document.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-sync]');
    if (!b) return;
    ev.preventDefault();
    if (b.dataset.sync === 'now') {
      b.blur();
      await syncNow();
    } else if (b.dataset.sync === 'files') {
      b.blur();
      OD.signIn('files');
    } else if (b.dataset.sync === 'pick') {
      b.blur();
      OD.signIn(/ files$/.test(OD.user()) ? 'files' : '');
    } else if (b.dataset.sync === 'signout') {
      OD.signOut();
      st.peers = [];
      st.showClient = true;
      paint();
    } else if (b.dataset.sync === 'off') {
      st.info = await api('api/sync/folder', { folder: '' }).catch(() => st.info);
      st.peers = [];
      b.blur();
      paint();
    }
  });

  // ---------- running ----------
  async function start() {
    if (!active) return;
    if (PHONE) {
      await OD.finishSignIn();
      // Microsoft lets a page like this keep a sign-in for a day; after that
      // try once a session to sign back in without a click.
      if (OD.status() === 'signed-out' && OD.user() && !sessionStorage.getItem('equerry-silent')) {
        sessionStorage.setItem('equerry-silent', '1');
        return OD.signIn(true);
      }
    }
    await loadInfo();
    if (!on()) return;
    lastPushed = null;
    await syncNow();
  }
  // New small picture copies ready: send them.
  document.addEventListener('ht-thumbs', () => (active ? schedulePush() : null));
  document.addEventListener('ht-saved-quiet', () => (active ? schedulePush() : null));
  if (PHONE && active) {
    OD.onChange(() => {
      paint();
      if (OD.status() !== 'signed-in') return;
      lastPushed = null;
      loadInfo().then(() => on() && syncNow());
    });
    S.subscribe(schedulePush);
    setInterval(() => {
      if (document.visibilityState === 'visible') syncNow();
    }, 30000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') syncNow();
      // Leaving the app on a phone: send what changed now.
      else if (pushTimer && on()) {
        clearTimeout(pushTimer);
        pushTimer = null;
        push().catch(() => {});
      }
    });
    start();
  }
  if (served) {
    S.subscribe(schedulePush);
    setInterval(() => {
      if (document.visibilityState === 'visible') syncNow();
    }, 30000);
    window.addEventListener('focus', () => syncNow());
    window.addEventListener('pagehide', () => {
      if (!on() || !pushTimer) return;
      const data = part(S.getState());
      if (stable(data) === lastPushed) return;
      try {
        navigator.sendBeacon('api/sync/push', new Blob([JSON.stringify({ data, savedAt: Date.now(), build: window.HT_BUILD || '' })], { type: 'application/json' }));
      } catch (e) {
        /* too big for a beacon: pushed next start */
      }
    });
    start();
  }

  window.Sync = { settingsHtml, syncNow, status: () => st, _merge3: merge3, _NOBASE: NOBASE };
})();
