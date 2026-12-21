/*
 * Persist: where the app's data is kept, so nothing is lost on a refresh.
 *
 * Every change is written to three places:
 *   1. IndexedDB in this browser (the main copy; room for hundreds of MB),
 *   2. localStorage (a quick extra copy while it fits in its ~5 MB),
 *   3. a file on disk through serve.py (start.bat / start.command):
 *      HabitTrackerData/tracker-data.json in your home folder, with rolling
 *      hourly and daily backups next to it. Outside the app folder, so a new
 *      version of the app never touches it.
 * On start the newest of the three is used (each save is stamped savedAt).
 *
 * A pill next to the build number shows "Saved" / "Saving…" / "Not saved".
 * If saving fails, a red bar says so and offers Export backup.
 * Open tabs keep each other up to date. If the disk has a newer copy this tab
 * never saw (another tab or computer), it asks which one to keep instead of
 * overwriting it.
 */
(function () {
  'use strict';

  const LS_KEY = 'minimal-tracker-v1';
  const DB_NAME = 'minimal-tracker-data';
  const DB_STORE = 'kv';
  const DB_KEY = 'state';
  // Throw-away caches that share localStorage with the data; dropped first when it is full.
  const CACHE_KEYS = ['minimal-tracker-alerts-cache', 'minimal-tracker-country-cache', 'minimal-tracker-env-cache', 'minimal-tracker-sky-cache', 'minimal-tracker-world-cache'];
  // The phone version has no serve.py: it keeps its data in the browser and syncs through OneDrive.
  const served = /^https?:$/.test(location.protocol) && !window.HT_PHONE;
  const tabId = Math.random().toString(36).slice(2);
  const BUILD = String(window.HT_BUILD || '');

  const st = {
    browser: { ok: null, at: 0, err: '' }, // localStorage
    idb: { ok: null, at: 0, err: '' },
    disk: { mode: served ? 'checking' : 'off', ok: null, at: 0, err: '', dir: '', diskAt: 0 },
    lastChange: 0,
    bytes: 0,
    source: '',
  };
  const listeners = new Set();
  const emit = () => {
    listeners.forEach((fn) => {
      try {
        fn(st);
      } catch (e) {
        /* ignore */
      }
    });
    paintPill();
  };

  // ---------- IndexedDB ----------
  let dbp = null;
  function db() {
    if (!dbp)
      dbp = new Promise((res, rej) => {
        try {
          const rq = indexedDB.open(DB_NAME, 1);
          rq.onupgradeneeded = () => rq.result.createObjectStore(DB_STORE);
          rq.onsuccess = () => res(rq.result);
          rq.onerror = () => rej(rq.error || new Error('IndexedDB unavailable'));
          rq.onblocked = () => rej(new Error('IndexedDB blocked by another tab'));
        } catch (e) {
          rej(e);
        }
      });
    return dbp;
  }
  async function idbGet() {
    const d = await db();
    return new Promise((res, rej) => {
      const rq = d.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).get(DB_KEY);
      rq.onsuccess = () => res(rq.result || null);
      rq.onerror = () => rej(rq.error);
    });
  }
  async function idbPut(json) {
    const d = await db();
    return new Promise((res, rej) => {
      const tx = d.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).put(json, DB_KEY);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error || new Error('IndexedDB write failed'));
      tx.onabort = () => rej(tx.error || new Error('IndexedDB write aborted'));
    });
  }

  // ---------- reading on start ----------
  const parse = (raw) => {
    if (!raw || typeof raw !== 'string') return null;
    try {
      const o = JSON.parse(raw);
      return o && typeof o === 'object' && Array.isArray(o.tasks) ? o : null;
    } catch (e) {
      return null;
    }
  };
  const stamp = (o) => (o && +o.savedAt) || 0;
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timed out')), ms))]);

  async function diskFetch(url, opts, ms) {
    const r = await withTimeout(fetch(url, Object.assign({ cache: 'no-store' }, opts || {})), ms || 8000);
    return r;
  }

  /**
   * Read every copy and return the newest: { data, source } (data may be null
   * when there is nothing yet). Never rejects.
   */
  async function boot() {
    const cands = [];
    let lsRaw = null;
    try {
      lsRaw = localStorage.getItem(LS_KEY);
    } catch (e) {
      /* blocked */
    }
    const ls = parse(lsRaw);
    if (ls) cands.push({ data: ls, source: 'browser', at: stamp(ls), size: lsRaw.length });
    try {
      const raw = await withTimeout(idbGet(), 4000);
      const o = parse(raw);
      if (o) cands.push({ data: o, source: 'idb', at: stamp(o), size: raw.length });
      st.idb.ok = true;
    } catch (e) {
      st.idb.ok = false;
      st.idb.err = e.message || String(e);
    }
    if (served) {
      try {
        const r = await diskFetch('api/data', null, 6000);
        if (r.status === 404 || r.status === 403 || r.status === 501) throw Object.assign(new Error('no-api'), { noApi: true });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const raw = await withTimeout(r.text(), 15000);
        const o = parse(raw);
        if (o) {
          cands.push({ data: o, source: 'disk', at: stamp(o), size: raw.length });
          st.disk.diskAt = stamp(o);
        } else {
          try {
            st.disk.dir = JSON.parse(raw).dir || '';
          } catch (e) {
            /* ignore */
          }
          st.disk.diskAt = 0;
        }
        st.disk.mode = 'on';
        st.disk.ok = true;
        st.disk.at = st.disk.diskAt;
        if (!st.disk.dir) infoSoon();
      } catch (e) {
        if (e.noApi) st.disk.mode = 'no-server';
        else {
          // The server is there but did not answer: keep trying to save, and
          // ask before overwriting whatever it has (base = unknown).
          st.disk.mode = 'on';
          st.disk.ok = false;
          st.disk.err = 'Could not read the file on disk: ' + (e.message || e);
          st.disk.diskAt = -1;
        }
      }
    }
    // Newest wins. Older data (before savedAt existed) has at = 0: prefer the
    // bigger copy then, as a quota-failed copy can only be older and smaller.
    cands.sort((a, b) => b.at - a.at || b.size - a.size);
    const best = cands[0] || null;
    st.source = best ? best.source : '';
    st.bootAt = best ? best.at : 0;
    if (best) {
      // Bring the other copies up to the newest one.
      const json = JSON.stringify(best.data);
      st.bytes = json.length;
      const behind = (src) => !cands.some((c) => c.source === src && c.at === best.at && c.size === best.size);
      if (behind('idb')) writeIdb(json, best.at);
      if (behind('browser')) writeLocal(json, best.at);
      if (st.disk.mode === 'on' && st.disk.diskAt >= 0 && best.at > st.disk.diskAt) scheduleDisk(json, best.at, 10);
      st.idb.at = st.idb.at || best.at;
      st.browser.at = st.browser.at || (ls ? stamp(ls) : 0);
    }
    try {
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
    } catch (e) {
      /* ignore */
    }
    emit();
    return { data: best ? best.data : null, source: st.source };
  }
  function infoSoon() {
    diskFetch('api/data/info', null, 5000)
      .then((r) => r.json())
      .then((j) => {
        st.disk.dir = j.dir || '';
        emit();
      })
      .catch(() => {});
  }

  // ---------- writing ----------
  function writeLocal(json, at) {
    const put = () => localStorage.setItem(LS_KEY, json);
    try {
      put();
      st.browser = { ok: true, at, err: '' };
    } catch (e) {
      // Full: drop the throw-away caches and try once more.
      try {
        CACHE_KEYS.forEach((k) => localStorage.removeItem(k));
        put();
        st.browser = { ok: true, at, err: '' };
      } catch (e2) {
        // Too big for localStorage. The stale copy there is older, so the
        // newer IndexedDB/disk copy wins on the next start; nothing is lost.
        st.browser = { ok: false, at: st.browser.at, err: (e2 && e2.name === 'QuotaExceededError') || /quota/i.test(String(e2)) ? 'full' : String(e2.message || e2) };
      }
    }
  }

  let idbBusy = false;
  let idbNext = null;
  function writeIdb(json, at) {
    idbNext = { json, at };
    if (idbBusy) return;
    idbBusy = true;
    (async () => {
      while (idbNext) {
        const job = idbNext;
        idbNext = null;
        try {
          await idbPut(job.json);
          st.idb = { ok: true, at: job.at, err: '' };
        } catch (e) {
          st.idb = { ok: false, at: st.idb.at, err: e.message || String(e) };
        }
      }
      idbBusy = false;
      emit();
    })();
  }

  let diskTimer = null;
  let diskFirstPending = 0;
  let diskJob = null; // { json, at }
  let diskBusy = false;
  let diskRetry = 2000;
  function scheduleDisk(json, at, delay) {
    if (st.disk.mode !== 'on') return;
    diskJob = { json, at };
    if (!diskFirstPending) diskFirstPending = Date.now();
    clearTimeout(diskTimer);
    // Wait for typing to pause, but never longer than 5 s.
    const wait = Math.max(0, Math.min(delay == null ? 1200 : delay, 5000 - (Date.now() - diskFirstPending)));
    diskTimer = setTimeout(flushDisk, wait);
  }
  async function flushDisk(opts) {
    clearTimeout(diskTimer);
    diskTimer = null;
    if (!diskJob || st.disk.mode !== 'on') return;
    if (st.disk.conflict && !(opts && opts.force)) return;
    if (diskBusy) {
      diskTimer = setTimeout(flushDisk, 300);
      return;
    }
    const job = diskJob;
    diskBusy = true;
    try {
      const q = `base=${Math.max(0, st.disk.diskAt)}${opts && opts.force ? '&force=1' : ''}${opts && opts.reason ? '&reason=' + encodeURIComponent(opts.reason) : ''}`;
      const r = await diskFetch('api/data?' + q, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: job.json }, 20000);
      const j = await r.json().catch(() => ({}));
      if (r.status === 409) {
        st.disk.conflict = { diskAt: j.savedAt || 0 };
        st.disk.ok = false;
        st.disk.err = 'The copy on disk is newer than this tab.';
      } else if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
      else {
        if (diskJob === job) {
          diskJob = null;
          diskFirstPending = 0;
        }
        st.disk.ok = true;
        st.disk.err = '';
        st.disk.at = job.at;
        st.disk.diskAt = job.at;
        st.disk.conflict = null;
        if (j.dir) st.disk.dir = j.dir;
        diskRetry = 2000;
        post({ type: 'disk', at: job.at });
      }
    } catch (e) {
      st.disk.ok = false;
      st.disk.err = /Failed to fetch|NetworkError|timed out/i.test(String(e.message || e)) ? 'The start.bat window seems closed, so nothing reaches the file on disk.' : String(e.message || e);
      diskTimer = setTimeout(flushDisk, diskRetry);
      diskRetry = Math.min(diskRetry * 2, 30000);
    } finally {
      diskBusy = false;
      emit();
    }
  }

  /** Save a new version everywhere. Called by Store on every change. */
  function write(json, at) {
    // A newer build is open in another tab: this old tab stops writing, so it
    // can't undo the newer tab's changes or keep redrawing it.
    if (st.stale) {
      emit();
      return;
    }
    st.lastChange = at;
    st.bytes = json.length;
    writeLocal(json, at);
    writeIdb(json, at);
    scheduleDisk(json, at);
    post({ type: 'state', at, json });
    emit();
  }

  // ---------- other tabs ----------
  let bc = null;
  let onRemote = null; // set by Store: (data) => adopt
  try {
    bc = new BroadcastChannel('minimal-tracker-sync');
    bc.onmessage = (ev) => {
      const m = ev.data || {};
      if (m.from === tabId) return;
      // Tabs running a different build don't share data (an older tab left
      // open used to redraw newer ones every few seconds, stealing focus).
      const cmp = cmpBuild(m.build, BUILD);
      if (cmp !== 0) {
        if (cmp < 0) {
          if (st.olderTab !== (m.build || 'an older build')) {
            st.olderTab = m.build || 'an older build';
            emit();
          }
          post({ type: 'newer' }); // tells an older tab with this code to stop
        } else if (!st.stale) {
          st.stale = m.build;
          emit();
        }
        if (m.type === 'hello') post({ type: 'here' });
        return;
      }
      if (m.type === 'disk') {
        if (m.at > st.disk.diskAt) st.disk.diskAt = m.at;
        if (st.disk.at < m.at) st.disk.at = m.at;
        if (st.disk.conflict && m.at >= st.disk.conflict.diskAt && m.at >= st.lastChange) st.disk.conflict = null;
        st.disk.ok = st.disk.conflict ? false : true;
        emit();
      } else if (m.type === 'state' && m.at > st.lastChange && onRemote) {
        const o = parse(m.json);
        if (!o) return;
        st.lastChange = m.at;
        st.idb.at = Math.max(st.idb.at, m.at);
        st.browser.at = Math.max(st.browser.at, m.at);
        // That tab writes the disk; this one drops its own pending write.
        diskJob = null;
        diskFirstPending = 0;
        clearTimeout(diskTimer);
        onRemote(o);
        emit();
      }
    };
    post({ type: 'hello' });
  } catch (e) {
    /* old browser */
  }
  function cmpBuild(a, b) {
    const p = (x) => (/^(\d{4}-\d{2}-\d{2})\.(\d+)$/.exec(x || '') || [0, '', -1]);
    const [, da, na] = p(a), [, db, nb] = p(b);
    return da !== db ? (da < db ? -1 : 1) : Math.sign(+na - +nb);
  }
  function post(m) {
    try {
      if (bc) bc.postMessage(Object.assign({ from: tabId, build: BUILD }, m));
    } catch (e) {
      /* ignore */
    }
  }

  // ---------- leaving the page ----------
  window.addEventListener('pagehide', () => {
    if (diskJob && st.disk.mode === 'on' && !st.disk.conflict && navigator.sendBeacon) {
      try {
        navigator.sendBeacon('api/data?base=' + Math.max(0, st.disk.diskAt), new Blob([diskJob.json], { type: 'application/json' }));
      } catch (e) {
        /* too big for a beacon: IndexedDB already has it */
      }
    }
  });
  window.addEventListener('beforeunload', (ev) => {
    if (failing() === 'all' || idbBusy) {
      ev.preventDefault();
      ev.returnValue = '';
    }
  });

  // ---------- state for the UI ----------
  /** '' fine, 'disk' only the disk copy fails, 'all' nothing durable saved. */
  function failing() {
    const browserSafe = st.idb.ok !== false || st.browser.ok === true;
    if (!browserSafe && (st.disk.mode !== 'on' || !st.disk.ok)) return 'all';
    if (!browserSafe) return 'browser';
    if (st.disk.mode === 'on' && st.disk.ok === false) return 'disk';
    return '';
  }
  const pending = () => idbBusy || !!diskJob;

  function fmtTime(ms) {
    if (!ms) return 'never';
    const d = new Date(ms);
    const today = new Date().toDateString() === d.toDateString();
    return today ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  }
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const kb = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

  function paintPill() {
    const pill = document.getElementById('save-pill');
    if (pill) {
      const f = failing();
      let cls = 'ok';
      let text = 'Saved';
      if (st.stale) {
        cls = 'bad';
        text = 'Not saving';
      } else if (st.disk.conflict) {
        cls = 'warn';
        text = 'Choose a copy';
      } else if (f === 'all' || f === 'browser') {
        cls = 'bad';
        text = 'Not saved';
      } else if (f === 'disk') {
        cls = 'warn';
        text = 'Not on disk';
      } else if (pending()) {
        cls = 'busy';
        text = 'Saving…';
      }
      pill.className = 'save-pill ' + cls;
      pill.textContent = text;
      pill.title =
        (st.lastChange ? `Last change ${fmtTime(st.lastChange)}. ` : '') +
        (st.disk.mode === 'on' ? `File on disk: ${st.disk.ok ? 'saved ' + fmtTime(st.disk.at) : st.disk.err || 'not yet'}.` : st.disk.mode === 'no-server' ? 'Saved in this browser only (start with start.bat to also save to a file).' : 'Saved in this browser.') +
        ' Click for details.';
    }
    const bar = document.getElementById('save-bar');
    if (!bar) return;
    const f = failing();
    let html = '';
    if (st.stale) {
      html = `<b>A newer version of the app (build ${esc(st.stale)}) is open in another tab.</b> This tab has stopped saving so it can't undo changes made there. <button class="small-btn" data-persist="reload">Reload this tab</button>`;
    } else if (st.olderTab) {
      html = `<b>Another tab is still running an older version of the app (${esc(st.olderTab)}).</b> Close it or reload it, so it can't overwrite what you do here.`;
    } else if (st.disk.conflict) {
      html = `<b>The file on disk was saved by another tab or computer at ${esc(fmtTime(st.disk.conflict.diskAt))}, after this tab last loaded it.</b> This tab keeps saving in this browser, but not to disk until you choose.
        <button class="small-btn" data-persist="load-disk">Use the disk copy</button>
        <button class="small-btn" data-persist="keep-tab">Keep this tab's version</button>
        <span class="muted">Either way the other version stays in the backups.</span>`;
    } else if (f === 'all') {
      html = `<b>Your changes are not being saved.</b> ${esc(st.idb.err || st.browser.err || '')} ${st.disk.mode === 'on' ? esc(st.disk.err) : ''} Export a backup before closing this tab.
        <button class="small-btn" data-action="export">Export backup</button>`;
    } else if (f === 'browser') {
      html = `<b>This browser is refusing to store the data</b> (${esc(st.idb.err || 'storage full')}). It is still being saved to the file on disk. <button class="small-btn" data-action="export">Export backup</button>`;
    } else if (f === 'disk' && st.lastChange && Date.now() - (st.disk.at || 0) > 60000) {
      html = `<b>Not saved to the file on disk:</b> ${esc(st.disk.err)} It is still saved in this browser. <button class="small-btn" data-persist="retry">Try again</button>`;
    }
    bar.innerHTML = html;
    bar.hidden = !html;
    bar.className = 'save-bar' + (f === 'all' || f === 'browser' ? ' bad' : '');
  }
  setInterval(paintPill, 15000);

  // ---------- conflict, backups, media ----------
  let adopt = null; // set by Store: (data, opts) => replace state and save
  async function loadDisk() {
    const r = await diskFetch('api/data', null, 15000);
    const o = parse(await r.text());
    if (!o) throw new Error('Nothing on disk to load.');
    return o;
  }
  async function resolveConflict(choice) {
    if (choice === 'load-disk') {
      // Keep what this tab had as a backup first (backups/kept/…-tab-version.json).
      if (diskJob) {
        const r = await diskFetch('api/data?reason=tab-version', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: diskJob.json }, 20000);
        if (!r.ok) throw new Error('Could not keep this tab\'s version as a backup, so nothing was changed.');
      }
      const o = await loadDisk();
      st.disk.conflict = null;
      st.disk.diskAt = stamp(o);
      st.disk.at = stamp(o);
      st.disk.ok = true;
      diskJob = null;
      diskFirstPending = 0;
      if (adopt) adopt(o, { toDisk: false });
    } else if (choice === 'keep-tab') {
      st.disk.conflict = null;
      if (!diskJob && adopt) adopt(null, { touch: true });
      await flushDisk({ force: true, reason: 'conflict' });
    }
    emit();
  }
  async function listBackups() {
    const r = await diskFetch('api/backups', null, 10000);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  async function restoreBackup(name) {
    if (st.disk.conflict) throw new Error('First choose which copy to keep (the bar at the top).');
    const r = await diskFetch('api/backups/file?name=' + encodeURIComponent(name), null, 20000);
    const o = parse(await r.text());
    if (!o) throw new Error('That backup could not be read.');
    // The current file is kept as backups/kept/…-before-restore.json.
    restoreReason = 'restore';
    if (adopt) adopt(o, { fresh: true });
    await flushDisk({ force: true, reason: 'restore' });
    restoreReason = '';
  }
  let restoreReason = '';

  let mediaProvider = null;
  let mediaTimer = null;
  function mediaChanged() {
    if (st.disk.mode !== 'on' || !mediaProvider) return;
    clearTimeout(mediaTimer);
    mediaTimer = setTimeout(async () => {
      try {
        const m = await mediaProvider();
        const r = await diskFetch('api/media', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(m) }, 60000);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        st.disk.mediaAt = Date.now();
        st.disk.mediaErr = '';
      } catch (e) {
        st.disk.mediaErr = String(e.message || e);
      }
      emit();
    }, 4000);
  }
  /** On a browser with no pictures yet (new browser or address), bring them back from disk. */
  async function restoreMedia(haveAny, restore) {
    if (st.disk.mode !== 'on' || haveAny) return false;
    try {
      const r = await diskFetch('api/media', null, 30000);
      const m = await r.json();
      if (m && typeof m === 'object' && Object.keys(m).length) {
        await restore(m);
        return true;
      }
    } catch (e) {
      /* ignore */
    }
    return false;
  }
  function setMediaProvider(fn) {
    mediaProvider = fn;
    // First run with the disk on: make sure the pictures are there too.
    if (st.disk.mode === 'on') setTimeout(mediaChanged, 8000);
  }

  async function usage() {
    try {
      if (navigator.storage && navigator.storage.estimate) return await navigator.storage.estimate();
    } catch (e) {
      /* ignore */
    }
    return null;
  }

  // ---------- Settings card ----------
  let backups = null; // { dir, backups[] } once loaded
  let backupsErr = '';
  let showAll = false;
  let est = null;
  function settingsHtml() {
    const row = (name, okv, detail) => `<li><span class="save-dot ${okv === true ? 'ok' : okv === false ? 'bad' : 'idle'}"></span><b>${name}</b> <span class="muted">${detail}</span></li>`;
    const disk =
      st.disk.mode === 'on'
        ? row('File on disk', st.disk.conflict ? false : st.disk.ok, st.disk.conflict ? 'waiting for you to choose a copy (see the bar at the top)' : st.disk.ok === false ? esc(st.disk.err) : `saved ${esc(fmtTime(st.disk.at))}${st.disk.dir ? ` in <code>${esc(st.disk.dir)}</code>` : ''}`)
        : st.disk.mode === 'no-server'
          ? row('File on disk', null, 'off: this page was not opened with <b>start.bat</b> (or start.command on a Mac), so it cannot write files. Open it that way to also save to a file with automatic backups.')
          : st.disk.mode === 'off'
            ? row('File on disk', null, 'off: the app is opened as a file. Open it with <b>start.bat</b> to also save to a file with automatic backups.')
            : row('File on disk', null, 'checking…');
    const list = backups && backups.backups ? (showAll ? backups.backups : backups.backups.slice(0, 12)) : [];
    const kindName = { hourly: 'Hourly', daily: 'Daily', kept: 'Kept' };
    const bl = !backups
      ? backupsErr
        ? `<p class="hint overdue">${esc(backupsErr)}</p>`
        : '<p class="muted">Loading backups…</p>'
      : list.length
        ? `<ul class="backup-list">${list
            .map(
              (b) => `<li><span>${esc(fmtTime(b.modified))}</span><span class="muted">${kindName[b.kind] || b.kind}${b.kind === 'kept' ? ' · ' + esc(b.name.replace(/^kept\/[\d_-]+-?/, '').replace(/\.json$/, '').replace(/-/g, ' ')) : ''} · ${kb(b.size)}</span><button class="text-btn" data-persist="restore" data-name="${esc(b.name)}">Restore</button></li>`
            )
            .join('')}</ul>${backups.backups.length > 12 ? `<button class="text-btn" data-persist="all-backups">${showAll ? 'Show fewer' : `Show all ${backups.backups.length}`}</button>` : ''}`
        : '<p class="muted">No backups yet. The first ones appear after an hour of use.</p>';
    if (st.disk.mode === 'on' && !backups && !backupsErr) refreshBackups();
    if (!est) usage().then((e) => e && ((est = e), repaint()));
    return `<section class="card" id="saving-settings"><header class="card-head"><h3>Saving</h3><p class="card-sub">Every change is saved straight away, in this browser and (when opened with start.bat) to a file on your computer with automatic backups. Export backup is only needed to move to another computer.</p></header>
      <ul class="save-status">
        ${row('This browser (IndexedDB)', st.idb.ok, st.idb.ok === false ? esc(st.idb.err) : `saved ${esc(fmtTime(st.idb.at))}${est && est.usage != null ? ` · ${kb(est.usage)} used of ${kb(est.quota)}` : ''}`)}
        ${row('This browser (quick copy)', st.browser.ok === false && st.browser.err === 'full' ? null : st.browser.ok, st.browser.ok === false ? (st.browser.err === 'full' ? `too small for your ${kb(st.bytes)} of data (it holds about 5 MB). Fine: the copy above is used instead.` : esc(st.browser.err)) : `saved ${esc(fmtTime(st.browser.at))}`)}
        ${disk}
      </ul>
      ${
        st.disk.mode === 'on'
          ? `<h4 class="save-h">Automatic backups</h4><p class="muted">The last version of each hour (3 days) and each day (4 months), plus a copy before any restore or a save that suddenly got much smaller. Restoring keeps the current version as a backup too.</p>
        ${bl}
        <div class="button-row"><button class="secondary-btn" data-persist="open-folder">Open data folder</button><button class="secondary-btn" data-persist="refresh-backups">Refresh list</button></div>`
          : ''
      }
    </section>`;
  }
  let repaintFn = null;
  const repaint = () => {
    if (repaintFn) repaintFn();
  };
  async function refreshBackups() {
    try {
      backups = await listBackups();
      backupsErr = '';
    } catch (e) {
      backupsErr = 'Could not list the backups: ' + (e.message || e);
    }
    repaint();
  }

  document.addEventListener('click', async (ev) => {
    const el = ev.target.closest('[data-persist]');
    if (!el) return;
    ev.preventDefault();
    const a = el.dataset.persist;
    try {
      if (a === 'reload') location.reload();
      else if (a === 'load-disk' || a === 'keep-tab') await resolveConflict(a);
      else if (a === 'retry') {
        diskRetry = 2000;
        await flushDisk();
      } else if (a === 'refresh-backups') {
        backups = null;
        est = null;
        repaint();
        await refreshBackups();
      } else if (a === 'all-backups') {
        showAll = !showAll;
        repaint();
      } else if (a === 'open-folder') {
        await diskFetch('api/data/open', { method: 'POST' }, 10000);
      } else if (a === 'restore') {
        const b = backups && backups.backups.find((x) => x.name === el.dataset.name);
        if (!confirm(`Go back to the version from ${b ? fmtTime(b.modified) : el.dataset.name}? What you have now is kept as a backup first.`)) return;
        await restoreBackup(el.dataset.name);
        backups = null;
        refreshBackups();
        if (toastFn) toastFn('Restored the backup.');
      }
    } catch (e) {
      alert(e.message || String(e));
    }
  });
  let toastFn = null;

  window.Persist = {
    boot,
    write,
    status: () => st,
    failing,
    pending,
    onStatus: (fn) => listeners.add(fn),
    onRemote: (fn) => (onRemote = fn),
    onAdopt: (fn) => (adopt = fn),
    setUi: (o) => {
      repaintFn = o.repaint || null;
      toastFn = o.toast || null;
    },
    settingsHtml,
    mediaChanged,
    setMediaProvider,
    restoreMedia,
    flush: () => flushDisk(),
    busy: () => !!(idbBusy || diskBusy),
    paint: paintPill,
    get restoring() {
      return restoreReason;
    },
  };
})();
