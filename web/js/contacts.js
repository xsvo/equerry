/*
 * Contacts page: the people in your life as picture tiles.
 *
 * Each contact has a picture, name, relation (friend, family, employer,
 * colleague, employee, antagonist, or your own), job, gender, age and
 * birthday; 14 stats you score 1-10 (kindness, usefulness ... reliability), split into
 * nice to be around and gets things done; skills and licences;
 * dated canon events and achievements; and related contacts, linked both
 * ways (e.g. Anna <-> Ben, "siblings").
 *
 * Contacts can be imported from Google Contacts (People API, read-only)
 * with the same Google Client ID used for Google Calendar.
 *
 * Data: state.contacts = { people: [...], relations: [custom names] } (in backups).
 * Pictures you upload or import are kept in IndexedDB ('minimal-tracker-contacts')
 * because localStorage is too small; Export backup adds them (contactPhotos).
 *
 * The page wires its own clicks (data-ct), forms (data-ct-form) and changes
 * (data-ct-change), so app.js only needs to call renderPage().
 */
(function () {
  'use strict';
  const S = window.Store;
  const esc = window.Charts.esc;

  const RELATIONS = [
    { k: 'friend', n: 'Friend', many: 'Friends' },
    { k: 'family', n: 'Family', many: 'Family' },
    { k: 'employer', n: 'Employer', many: 'Employers' },
    { k: 'colleague', n: 'Colleague', many: 'Colleagues' },
    { k: 'employee', n: 'Employee', many: 'Employees' },
    { k: 'antagonist', n: 'Antagonist', many: 'Antagonists' },
    { k: 'estranged', n: 'Estranged', many: 'Estranged' }, // used to be close, haven't talked in years
  ];
  const STATS = [
    { k: 'kindness', g: 'nice', n: 'Kindness' },
    { k: 'usefulness', g: 'useful', n: 'Usefulness' },
    { k: 'attraction', g: 'nice', n: 'Attraction' },
    { k: 'sociability', g: 'nice', n: 'Sociability' },
    { k: 'intelligence', g: 'useful', n: 'Intelligence' },
    { k: 'eq', g: 'nice', n: 'Emotional intelligence', short: 'Emotional int.' },
    { k: 'initiative', g: 'useful', n: 'Initiative' },
    { k: 'wealth', g: 'useful', n: 'Wealth' },
    { k: 'whimsy', g: 'nice', n: 'Whimsy' },
    { k: 'integrity', g: 'nice', n: 'Integrity' },
    { k: 'curiosity', g: 'useful', n: 'Curiosity' },
    { k: 'resilience', g: 'useful', n: 'Resilience' },
    { k: 'openness', g: 'nice', n: 'Open-mindedness', short: 'Open-minded' },
    { k: 'reliability', g: 'useful', n: 'Reliability' },
  ];
  const STAT_KEYS = STATS.map((s) => s.k);
  const LISTS = [
    { k: 'events', n: 'Canon events', one: 'canon event', eg: 'Moved to Berlin' },
    { k: 'achievements', n: 'Achievements', one: 'achievement', eg: 'Finished a marathon' },
  ];
  const GENDERS = ['Male', 'Female', 'Non-binary'];
  // How far they live from you.
  const DISTANCES = [
    { k: 'neighbour', n: 'Neighbour' },
    { k: 'town', n: 'Same town' },
    { k: 'city', n: 'Same city' },
    { k: 'state', n: 'Same state' },
    { k: 'country', n: 'Same country' },
    { k: 'abroad', n: 'Another country' },
  ];
  const distName = (k) => (DISTANCES.find((d) => d.k === k) || { n: '' }).n;
  // How much each stat counts towards "how good our relationship is" (-3..3; minus = the lower the better).
  const OLD_WEIGHTS = { kindness: 3, usefulness: 1, attraction: 1, sociability: 1, intelligence: 1, eq: 2, initiative: 1, wealth: 0, whimsy: 1, integrity: 3, curiosity: 1, resilience: 1, openness: 1, reliability: 3 };
  const DEFAULT_WEIGHTS = { kindness: 3, usefulness: 3, attraction: 1, sociability: 1, intelligence: 2, eq: 2, initiative: 3, wealth: 0, whimsy: 1, integrity: 3, curiosity: 1, resilience: 1, openness: 1, reliability: 3 };
  // Skills and licences (pilot, research papers, cosplay making...) lift the useful side: +0.75 each, at most +3.
  const SKILL_LIFT = 0.75, SKILL_MAX = 3;
  // Relations between two contacts: employer <-> employee flip, the rest are the same both ways.
  const inverseRel = (r) => (r === 'employer' ? 'employee' : r === 'employee' ? 'employer' : r);
  const EDGE_KINDS = [
    { k: 'friend', n: 'Friends' },
    { k: 'family', n: 'Family' },
    { k: 'work', n: 'Work' },
    { k: 'antagonist', n: 'Antagonists' },
    { k: 'estranged', n: 'Estranged' },
    { k: 'other', n: 'Other links' },
    { k: 'shared', n: 'Shared interests' },
    { k: 'clash', n: 'Clashing interests' },
  ];
  const SORTS = [
    { k: 'score', n: 'Our relationship (score)' },
    { k: 'useful', n: 'Gets things done' },
    { k: 'nice', n: 'Nice to be around' },
    { k: 'touch', n: 'Who to contact first' },
    { k: 'name', n: 'Name' },
    { k: 'distance', n: 'Distance' },
    { k: 'birthday', n: 'Next birthday' },
    { k: 'age', n: 'Age' },
    { k: 'relation', n: 'Relation' },
    { k: 'added', n: 'Recently added' },
    { k: 'avg', n: 'Average of stats' },
  ].concat(STATS.map((s) => ({ k: 's:' + s.k, n: s.n, stat: true })));
  const DB_NAME = 'minimal-tracker-contacts';
  const DB_STORE = 'photos';
  const UI_KEY = 'minimal-tracker-ui-contacts2';
  const POS_KEY = 'minimal-tracker-contacts-graph';
  const G_SCOPE = 'https://www.googleapis.com/auth/contacts.readonly';
  const G_BASE = 'https://people.googleapis.com/v1';

  let ctx = { render: () => {}, toast: () => {} };
  const photos = new Map(); // contact id -> data URL
  let photosLoaded = false;

  const ui = Object.assign({ q: '', rels: [], genders: [], dists: [], locs: [], skills: [], likes: [], igs: [], xrels: [], xgenders: [], xdists: [], xlocs: [], xskills: [], xlikes: [], xigs: [], sort: 'score', dir: 'desc', size: 'm', view: 'tiles', edges: EDGE_KINDS.map((e) => e.k) }, readUi());
  let modal = null; // { kind: 'detail'|'edit'|'import'|'relations', id, back: [], draft }
  let gTok = null; // { v, exp } People API token (kept in memory only)
  let gImport = null; // { loading, error, people: [...], groups: {}, picked: Set, q, rel }

  function readUi() {
    try {
      const v = JSON.parse(localStorage.getItem(UI_KEY) || '{}');
      const out = {};
      if (SORTS.some((s) => s.k === v.sort)) out.sort = v.sort;
      if (v.dir === 'asc' || v.dir === 'desc') out.dir = v.dir;
      if (['s', 'm', 'l'].includes(v.size)) out.size = v.size;
      if (['tiles', 'cards', 'table', 'graph', 'charts', 'post'].includes(v.view)) out.view = v.view;
      if (Array.isArray(v.edges)) out.edges = v.edges.filter((k) => EDGE_KINDS.some((e) => e.k === k));
      if (out.edges && v.edgesV !== 2 && !out.edges.includes('estranged')) out.edges.push('estranged'); // new line kind: on
      return out;
    } catch (e) {
      return {};
    }
  }
  function keepUi() {
    try {
      localStorage.setItem(UI_KEY, JSON.stringify({ sort: ui.sort, dir: ui.dir, size: ui.size, view: ui.view, edges: ui.edges, edgesV: 2 }));
    } catch (e) {
      /* ignore */
    }
  }

  // ---------- data ----------
  function C() {
    const st = S.getState();
    if (!st.contacts || typeof st.contacts !== 'object') st.contacts = {};
    const c = st.contacts;
    if (!Array.isArray(c.people)) c.people = [];
    if (!Array.isArray(c.relations)) c.relations = [];
    if (!Array.isArray(c.interests)) c.interests = [];
    if (!Array.isArray(c.locations)) c.locations = [];
    if (!Array.isArray(c.skills)) c.skills = [];
    if (!c.weights || typeof c.weights !== 'object') c.weights = Object.assign({}, DEFAULT_WEIGHTS);
    if (c.weightsV !== 2) {
      // rebalance toward useful friends: weights still on the old defaults move to the new ones
      STAT_KEYS.forEach((k) => (c.weights[k] == null || +c.weights[k] === OLD_WEIGHTS[k]) && (c.weights[k] = DEFAULT_WEIGHTS[k]));
      c.weightsV = 2;
    }
    STAT_KEYS.forEach((k) => {
      const w = +c.weights[k];
      c.weights[k] = isFinite(w) ? Math.max(-3, Math.min(3, Math.round(w))) : DEFAULT_WEIGHTS[k];
    });
    c.people.forEach(clean);
    // every interest used on a contact is in the list
    c.people.forEach((p) => p.likes.concat(p.dislikes).forEach((t) => !hasRel(c.interests, t) && c.interests.push(t)));
    c.people.forEach((p) => p.locations.forEach((t) => !hasRel(c.locations, t) && c.locations.push(t)));
    c.people.forEach((p) => p.skills.forEach((t) => !hasRel(c.skills, t) && c.skills.push(t)));
    // every custom relation used on a contact is in the list
    c.people.forEach((p) => p.relations.forEach((r) => !isBuiltIn(r) && !hasRel(c.relations, r) && c.relations.push(r)));
    return c;
  }
  function clean(p) {
    p.name = String(p.name || '').trim() || 'Unnamed';
    if (!Array.isArray(p.relations) || p.me) p.relations = [];
    if (!p.stats || typeof p.stats !== 'object') p.stats = {};
    Object.keys(p.stats).forEach((k) => {
      const r = +p.stats[k];
      if (!STAT_KEYS.includes(k) || !(r >= 1 && r <= 10)) delete p.stats[k];
      else p.stats[k] = Math.round(r);
    });
    LISTS.forEach((x) => {
      if (!Array.isArray(p[x.k])) p[x.k] = [];
    });
    if (!Array.isArray(p.links)) p.links = [];
    // Links used to carry a free-text note; now they carry a relation (friend, employer...).
    p.links.forEach((k) => {
      if (k.rel === undefined) {
        const r = normRelQuiet(k.note);
        k.rel = isBuiltIn(r) ? r : 'friend';
        if (k.note && sameRel(relName(k.rel), k.note)) k.note = '';
      }
    });
    if (!Array.isArray(p.likes)) p.likes = [];
    if (!Array.isArray(p.dislikes)) p.dislikes = [];
    if (!DISTANCES.some((d) => d.k === p.distance)) p.distance = '';
    if (!Array.isArray(p.locations)) p.locations = [];
    if (!Array.isArray(p.skills)) p.skills = [];
    if (p.every !== undefined && !(p.every === 0 || p.every > 0)) delete p.every;
    if (p.lastContact && !/^\d{4}-\d{2}-\d{2}$/.test(p.lastContact)) p.lastContact = '';
    noteTalk(p);
    if (!Array.isArray(p.emails)) p.emails = [];
    if (!Array.isArray(p.phones)) p.phones = [];
    return p;
  }
  // Days you were in touch (every "Talked" date is kept, for Graphs).
  function noteTalk(p) {
    if (!Array.isArray(p.talks)) p.talks = [];
    if (p.lastContact && !p.talks.includes(p.lastContact)) p.talks.push(p.lastContact);
  }
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const today = () => S.todayKey();
  const byId = (id) => C().people.find((x) => x.id === id);
  const sameRel = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  const hasRel = (list, r) => list.some((x) => sameRel(x, r));
  const isBuiltIn = (r) => RELATIONS.some((x) => x.k === String(r).toLowerCase());
  const relName = (r) => {
    const b = RELATIONS.find((x) => x.k === String(r).toLowerCase());
    return b ? b.n : String(r);
  };
  /** Turn "Friends", "work", "boss" etc. into a relation key (or a custom name). */
  function normRel(v) {
    const k = normRelQuiet(v);
    if (!k || isBuiltIn(k)) return k;
    const custom = C().relations.find((x) => sameRel(x, k));
    return custom || k;
  }
  function normRelQuiet(v) {
    const s = String(v || '').trim();
    if (!s) return '';
    const l = s.toLowerCase();
    const b = RELATIONS.find((x) => x.k === l || x.n.toLowerCase() === l || x.many.toLowerCase() === l);
    if (b) return b.k;
    if (/^(mum|mom|dad|mother|father|sister|brother|sibling|aunt|uncle|cousin|gran|grand|niece|nephew|son|daughter|parent|relative)/.test(l)) return 'family';
    if (/^(boss|manager|employer|client)/.test(l)) return 'employer';
    if (/^(co-?worker|colleague|work|team)/.test(l)) return 'colleague';
    if (/^(employee|staff|report|intern)/.test(l)) return 'employee';
    if (/^(enemy|rival|nemesis|antagonist)/.test(l)) return 'antagonist';
    if (/^(estranged|ex-?friend|lost touch|drifted|former friend|old friend)/.test(l)) return 'estranged';
    if (/^(friend|mate|buddy|pal|bestie)/.test(l)) return 'friend';
    return s;
  }
  const allRelations = () => RELATIONS.map((r) => r.k).concat(C().relations);
  const num = (v) => {
    const n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, ''));
    return isFinite(n) ? n : null;
  };
  const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
  const isBday = (d) => /^(\d{4}-|--)\d{2}-\d{2}$/.test(d || '');
  function hash(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return h >>> 0;
  }
  function save(quiet) {
    if (quiet) S.saveQuiet();
    else S.saveNow();
  }
  const safeUrl = (u) => (/^(https?:\/\/|data:image\/)/i.test(String(u || '').trim()) ? String(u).trim() : '');
  const photoOf = (p) => photos.get(p.id) || safeUrl(p.photoUrl);
  const lines = (v) => (Array.isArray(v) ? v : String(v || '').split('\n')).map((x) => String(x).trim()).filter(Boolean);

  // ---------- age and birthdays ----------
  /** Birthday is 'YYYY-MM-DD', or '--MM-DD' when the year is unknown. */
  function ageOf(p, on) {
    const t = on || today();
    if (p.birthday && /^\d{4}/.test(p.birthday)) {
      const [y, m, d] = p.birthday.split('-').map(Number);
      const [ty, tm, td] = t.split('-').map(Number);
      let a = ty - y;
      if (tm < m || (tm === m && td < d)) a--;
      return a >= 0 && a < 150 ? a : null;
    }
    if (p.age != null && isFinite(p.age)) {
      // an age typed in grows by a year every year since it was set
      const since = p.ageOn && isDate(p.ageOn) ? Math.floor((S.parseKey(t) - S.parseKey(p.ageOn)) / (365.25 * 86400000)) : 0;
      return Math.round(p.age) + Math.max(0, since);
    }
    return null;
  }
  /** Days until the next birthday (0 = today), or null. */
  function daysToBirthday(p) {
    if (!isBday(p.birthday)) return null;
    const [, m, d] = p.birthday.replace(/^--/, '0000-').split('-').map(Number);
    const now = S.parseKey(today());
    let next = new Date(now.getFullYear(), m - 1, d);
    if (next < now) next = new Date(now.getFullYear() + 1, m - 1, d);
    return Math.round((next - now) / 86400000);
  }
  function fmtBirthday(b) {
    if (!isBday(b)) return '';
    const known = /^\d{4}/.test(b);
    const d = new Date(known ? +b.slice(0, 4) : 2000, +b.slice(-5, -3) - 1, +b.slice(-2));
    return d.toLocaleDateString(undefined, known ? { day: 'numeric', month: 'long', year: 'numeric' } : { day: 'numeric', month: 'long' });
  }
  const fmtDate = (d) => (isDate(d) ? S.parseKey(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
  const inDays = (n) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);
  /**
   * How good your relationship is, 1-10, from the stats you scored.
   * Each stat has a weight from -3 to 3 (Settings: "How the score works").
   * A plus weight counts the stat as it is; a minus weight counts 11 minus it
   * (the lower the better). Score = sum(|weight| x value) / sum(|weight|),
   * over the stats that are scored and weighted. Null if none are.
   */
  function sideOf(p, g) {
    const w = C().weights;
    let top = 0, bottom = 0;
    STATS.forEach((st) => {
      const v = p.stats[st.k];
      const wt = w[st.k] || 0;
      if (st.g !== g || !v || !wt) return;
      top += Math.abs(wt) * (wt > 0 ? v : 11 - v);
      bottom += Math.abs(wt);
    });
    return bottom ? top / bottom : null;
  }
  /** Nice to be around, 1-10 (kindness, EQ, integrity...). */
  const niceOf = (p) => sideOf(p, 'nice');
  /** Gets things done, 1-10 (usefulness, initiative, reliability...), lifted by skills and licences. */
  function usefulOf(p) {
    const v = sideOf(p, 'useful');
    const lift = Math.min(SKILL_MAX, SKILL_LIFT * p.skills.length);
    if (v == null) return lift ? Math.min(10, 5.5 + lift) : null;
    return Math.min(10, v + lift);
  }
  /**
   * Both sides count: the score is the geometric mean of nice and useful,
   * so someone very nice who gets nothing done (9 and 3 = 5.2) ranks below
   * someone less nice who is useful (6 and 8 = 6.9), and both high wins.
   */
  function scoreOf(p) {
    const n = niceOf(p), u = usefulOf(p);
    if (n == null || u == null) return n == null ? u : n;
    return Math.sqrt(n * u);
  }
  const scoreText = (v) => (v == null ? '' : v.toFixed(1));
  /** Red (bad) .. amber .. green (good) for a 1-10 score. */
  const scoreHue = (v) => Math.round(Math.max(0, Math.min(1, (v - 1) / 9)) * 130);
  function avgStat(p) {
    const v = STAT_KEYS.map((k) => p.stats[k]).filter((x) => x);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  }

  // ---------- photos (IndexedDB) ----------
  let dbp = null;
  function db() {
    if (!dbp)
      dbp = new Promise((res, rej) => {
        try {
          const rq = indexedDB.open(DB_NAME, 1);
          rq.onupgradeneeded = () => rq.result.createObjectStore(DB_STORE);
          rq.onsuccess = () => res(rq.result);
          rq.onerror = () => rej(rq.error);
        } catch (e) {
          rej(e);
        }
      });
    return dbp;
  }
  async function loadPhotos() {
    try {
      const d = await db();
      await new Promise((res) => {
        const rq = d.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).openCursor();
        rq.onsuccess = () => {
          const c = rq.result;
          if (!c) return res();
          if (typeof c.value === 'string') photos.set(c.key, c.value);
          c.continue();
        };
        rq.onerror = () => res();
      });
    } catch (e) {
      console.warn('Contact pictures unavailable', e);
    }
    photosLoaded = true;
  }
  async function putPhoto(id, data) {
    if (data) photos.set(id, data);
    else photos.delete(id);
    try {
      const d = await db();
      await new Promise((res, rej) => {
        const tx = d.transaction(DB_STORE, 'readwrite');
        if (data) tx.objectStore(DB_STORE).put(data, id);
        else tx.objectStore(DB_STORE).delete(id);
        tx.oncomplete = res;
        tx.onerror = () => rej(tx.error);
      });
      if (window.Persist) Persist.mediaChanged();
    } catch (e) {
      ctx.toast('Could not save the picture in this browser: ' + e.message, 6000);
    }
  }
  /** All uploaded pictures, for the app's Export backup. */
  async function photosForBackup() {
    if (!photosLoaded) await loadPhotos();
    const out = {};
    const ids = new Set(C().people.map((x) => x.id));
    photos.forEach((v, k) => ids.has(k) && (out[k] = v));
    return out;
  }
  // ---------- small copies of the pictures for sync (js/sync.js) ----------
  // Sync files stay small: each picture goes as a 120x160 copy, made once
  // per picture. A device that already has a picture keeps its own.
  const thumbCache = new Map(); // id -> { src, thumb }
  let thumbBusy = false;
  function makeThumb(src) {
    return new Promise((res) => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, 120 / img.naturalWidth, 160 / img.naturalHeight);
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * k));
        c.height = Math.max(1, Math.round(img.naturalHeight * k));
        const g = c.getContext('2d');
        g.fillStyle = '#fff';
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        res(c.toDataURL('image/jpeg', 0.72));
      };
      img.onerror = () => res(null);
      img.src = src;
    });
  }
  async function refreshThumbs() {
    if (thumbBusy) return;
    thumbBusy = true;
    try {
      if (!photosLoaded) await loadPhotos();
      let changed = false;
      for (const [id, src] of photos) {
        const c = thumbCache.get(id);
        if (c && c.src === src) continue;
        // A picture that came over from sync is already small: send it on as it is.
        const thumb = src.length < 16000 ? src : await makeThumb(src);
        if (thumb) thumbCache.set(id, { src, thumb });
        changed = true;
      }
      for (const id of Array.from(thumbCache.keys())) if (!photos.has(id)) (thumbCache.delete(id), (changed = true));
      if (changed) document.dispatchEvent(new Event('ht-thumbs'));
    } finally {
      thumbBusy = false;
    }
  }
  /** id -> small picture, for the sync file (what is ready now). */
  function thumbsForSync() {
    refreshThumbs();
    const out = {};
    const ids = new Set(C().people.map((x) => x.id));
    thumbCache.forEach((v, k) => ids.has(k) && (out[k] = v.thumb));
    return out;
  }
  /** Pictures from another device: kept only where this one has none. */
  async function applyThumbs(map) {
    if (!map || typeof map !== 'object') return;
    if (!photosLoaded) await loadPhotos();
    let n = 0;
    for (const [k, v] of Object.entries(map)) {
      if (typeof v === 'string' && /^data:image\//.test(v) && !photos.has(k)) {
        await putPhoto(k, v);
        n++;
      }
    }
    if (n && ctx && ctx.render) ctx.render();
  }
  /** Put pictures back from a backup file. */
  async function restorePhotos(map) {
    if (!map || typeof map !== 'object') return 0;
    let n = 0;
    for (const [k, v] of Object.entries(map)) {
      if (typeof v === 'string' && /^data:image\//.test(v)) {
        await putPhoto(k, v);
        n++;
      }
    }
    return n;
  }
  /** Shrink an image file to a portrait-sized JPEG (about 30-50 KB). */
  function fileToPhoto(file) {
    return new Promise((res, rej) => {
      if (!file || !/^image\//.test(file.type)) return rej(new Error('That is not an image file.'));
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const maxW = 360, maxH = 480;
        const k = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
        const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const g = c.getContext('2d');
        g.fillStyle = '#fff';
        g.fillRect(0, 0, w, h);
        g.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        res(c.toDataURL('image/jpeg', 0.86));
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        rej(new Error('Could not read that image.'));
      };
      img.src = url;
    });
  }

  // ---------- changing contacts ----------
  /** Add or change a contact. Used by the edit form, Google import and the AI tool. */
  function upsert(input, opts) {
    const c = C();
    const o = input || {};
    let p = o.id ? byId(o.id) : null;
    const isNew = !p;
    if (isNew) {
      const name = String(o.name || '').trim();
      if (!name) throw new Error('A contact needs a name.');
      p = clean({ id: uid(), name, added: today() });
      c.people.push(p);
    }
    if (o.name != null && String(o.name).trim()) p.name = String(o.name).trim();
    ['job', 'gender', 'notes'].forEach((k) => {
      if (o[k] != null) p[k] = String(o[k]).trim();
    });
    if (o.relations !== undefined) {
      p.relations = [];
      (Array.isArray(o.relations) ? o.relations : [o.relations]).forEach((r) => addRelation(p, r));
    }
    if (o.add_relations) (Array.isArray(o.add_relations) ? o.add_relations : [o.add_relations]).forEach((r) => addRelation(p, r));
    if (o.birthday !== undefined) p.birthday = isBday(o.birthday) ? o.birthday : '';
    if (o.age !== undefined) {
      const a = num(o.age);
      p.age = a != null && a >= 0 && a < 150 ? Math.round(a) : null;
      p.ageOn = p.age != null ? today() : '';
    }
    if (o.photoUrl !== undefined) p.photoUrl = safeUrl(o.photoUrl);
    if (o.distance !== undefined) p.distance = normDist(o.distance);
    if (o.last_contact !== undefined) {
      p.lastContact = /^\d{4}-\d{2}-\d{2}$/.test(o.last_contact || '') ? o.last_contact : '';
      noteTalk(p);
    }
    if (o.keep_in_touch_days !== undefined) {
      const v = num(o.keep_in_touch_days);
      if (o.keep_in_touch_days === null || v == null || v < 0) delete p.every;
      else p.every = Math.round(v);
    }
    {
      const set = (v) => (Array.isArray(v) ? v : String(v || '').split(/[,\n]/)).map(locName).filter(Boolean);
      if (o.locations !== undefined) p.locations = [];
      [o.locations, o.add_locations].forEach((v) => v != null && set(v).forEach((t) => !hasRel(p.locations, t) && p.locations.push(t)));
    }
    {
      const set = (v) => (Array.isArray(v) ? v : String(v || '').split(/[,\n]/)).map(skillName).filter(Boolean);
      if (o.skills !== undefined) p.skills = [];
      [o.skills, o.add_skills].forEach((v) => v != null && set(v).forEach((t) => !hasRel(p.skills, t) && p.skills.push(t)));
    }
    [['likes', 'dislikes'], ['dislikes', 'likes']].forEach(([key, other]) => {
      const set = (v) => (Array.isArray(v) ? v : String(v || '').split(/[,\n]/)).map((t) => interestName(t)).filter(Boolean);
      if (o[key] !== undefined) p[key] = [];
      [o[key], o['add_' + key]].forEach((v) => {
        if (v == null) return;
        set(v).forEach((t) => {
          if (!hasRel(p[key], t)) p[key].push(t);
          p[other] = p[other].filter((x) => !sameRel(x, t)); // can't both like and dislike it
        });
      });
    });
    if (o.emails !== undefined) p.emails = lines(o.emails);
    if (o.phones !== undefined) p.phones = lines(o.phones);
    if (o.stats && typeof o.stats === 'object') {
      Object.entries(o.stats).forEach(([k, v]) => {
        const key = statKey(k);
        if (!key) return;
        const r = num(v);
        if (r >= 1 && r <= 10) p.stats[key] = Math.round(r);
        else if (v === null || r === 0) delete p.stats[key];
      });
    }
    LISTS.forEach((x) => {
      if (Array.isArray(o[x.k])) p[x.k] = toList(o[x.k]);
      const add = o['add_' + x.k];
      if (add) toList(add).forEach((v) => !p[x.k].some((y) => y.text.toLowerCase() === v.text.toLowerCase() && (y.date || '') === (v.date || '')) && p[x.k].push(v));
      sortList(p[x.k]);
    });
    if (o.google) p.google = o.google;
    if (o.add_socials) (Array.isArray(o.add_socials) ? o.add_socials : [o.add_socials]).forEach((t) => {
      const m = String(t).trim().match(/^([a-z]+):\s*(?!\/\/)(.*)$/i);
      if (m && NETS.some((x) => x.k === m[1].toLowerCase())) addSocial(p, m[2], m[1].toLowerCase());
      else addSocial(p, t);
    });
    if (o.discord) p.discord = o.discord;
    if (o.instagram) p.instagram = o.instagram;
    if (o.me !== undefined) setMe(p, !!o.me);
    if (Array.isArray(o.links)) setLinks(p, o.links);
    p.updated = Date.now();
    if (!(opts && opts.noSave)) save();
    return p;
  }
  function addRelation(p, r) {
    const k = normRel(r);
    if (!k) return;
    if (!isBuiltIn(k) && !hasRel(C().relations, k)) C().relations.push(k);
    if (!hasRel(p.relations, k)) p.relations.push(k);
  }
  /** Only one card can be you. */
  function setMe(p, on) {
    if (on) C().people.forEach((x) => (x.me = x.id === p.id));
    else p.me = false;
    if (on) p.relations = []; // you are not your own friend or family
  }
  const meCard = () => C().people.find((x) => x.me) || null;
  /**
   * Stored links plus automatic ones to your own card: each contact's main
   * relation (friend, family...) also links them to you. A stored link wins.
   */
  function linksOf(p) {
    const me = meCard();
    const out = p.links.slice();
    if (!me) return out;
    if (p.me) C().people.forEach((o) => o.id !== p.id && o.relations.length && !out.some((k) => k.id === o.id) && out.push({ id: o.id, rel: o.relations[0], note: '', auto: true }));
    else if (p.relations.length && !out.some((k) => k.id === me.id)) out.push({ id: me.id, rel: inverseRel(p.relations[0]), note: '', auto: true });
    return out;
  }
  /** A location tag (Berlin, Bavaria, Uni campus...), reusing the spelling already in the list. */
  function locName(t) {
    const n = String(t || '').trim();
    if (!n) return '';
    const c = C();
    const ex = c.locations.find((x) => sameRel(x, n));
    if (ex) return ex;
    c.locations.push(n);
    return n;
  }
  /** A skill or licence tag (Pilot licence, Research papers...), reusing the spelling already in the list. */
  function skillName(t) {
    const n = String(t || '').trim();
    if (!n) return '';
    const c = C();
    const ex = c.skills.find((x) => sameRel(x, n));
    if (ex) return ex;
    c.skills.push(n);
    return n;
  }
  /** An interest tag name, reusing the spelling already in the list (and adding new ones). */
  function interestName(t) {
    const n = String(t || '').trim();
    if (!n) return '';
    const c = C();
    const ex = c.interests.find((x) => sameRel(x, n));
    if (ex) return ex;
    c.interests.push(n);
    return n;
  }
  function normDist(v) {
    const s = String(v || '').trim().toLowerCase();
    if (!s) return '';
    const d = DISTANCES.find((x) => x.k === s || x.n.toLowerCase() === s);
    if (d) return d.k;
    if (/neigh|next door|street/.test(s)) return 'neighbour';
    if (/town|village|suburb/.test(s)) return 'town';
    if (/city/.test(s)) return 'city';
    if (/state|region|province|county/.test(s)) return 'state';
    if (/abroad|another country|overseas|other country/.test(s)) return 'abroad';
    if (/country|nation/.test(s)) return 'country';
    return '';
  }
  /** "eq", "Emotional Intelligence", "open-mindedness" -> stat key */
  function statKey(k) {
    const s = String(k || '').toLowerCase().replace(/[^a-z]/g, '');
    if (STAT_KEYS.includes(s)) return s;
    const hit = STATS.find((x) => x.n.toLowerCase().replace(/[^a-z]/g, '') === s);
    if (hit) return hit.k;
    if (/^emotional/.test(s)) return 'eq';
    if (/^open/.test(s)) return 'openness';
    return null;
  }
  /** [{date, text}] from objects or "YYYY-MM-DD text" lines */
  function toList(v) {
    return (Array.isArray(v) ? v : String(v || '').split('\n'))
      .map((x) => {
        if (typeof x === 'string') {
          const m = x.trim().match(/^(\d{4}-\d{2}-\d{2}|\d{4}-\d{2}|\d{4})\s*[:—–-]?\s*(.*)$/);
          return m ? { date: m[1], text: m[2].trim() } : { date: '', text: x.trim() };
        }
        return x && x.text ? { date: cleanWhen(x.date), text: String(x.text).trim() } : null;
      })
      .filter((x) => x && x.text);
  }
  /** Dates on events can be a day, a month or just a year. */
  const cleanWhen = (d) => (/^\d{4}(-\d{2}(-\d{2})?)?$/.test(String(d || '').trim()) ? String(d).trim() : '');
  const sortList = (arr) => arr.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  function fmtWhen(d) {
    if (isDate(d)) return fmtDate(d);
    if (/^\d{4}-\d{2}$/.test(d || '')) return new Date(+d.slice(0, 4), +d.slice(5) - 1, 1).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
    return d || '';
  }

  /**
   * Links are two-way and say how the two relate to each other (not to you).
   * On A: { id: B, rel } means "B is A's <rel>". B gets the inverse
   * (employer <-> employee; friend, family, colleague, antagonist stay the same).
   */
  function linkPair(a, b, rel, note) {
    if (!a || !b || a.id === b.id) return;
    const r = normRel(rel) || 'friend';
    [[a, b, r], [b, a, inverseRel(r)]].forEach(([x, y, rr]) => {
      const ex = x.links.find((k) => k.id === y.id);
      if (ex) {
        ex.rel = rr;
        if (note != null) ex.note = String(note).trim();
      } else x.links.push({ id: y.id, rel: rr, note: String(note || '').trim() });
    });
  }
  function unlinkPair(a, b) {
    if (a) a.links = a.links.filter((k) => k.id !== b.id);
    if (b) b.links = b.links.filter((k) => k.id !== a.id);
  }
  function setLinks(p, list) {
    const want = new Map();
    list.forEach((k) => k && k.id && k.id !== p.id && byId(k.id) && want.set(k.id, k));
    p.links.slice().forEach((k) => !want.has(k.id) && unlinkPair(p, byId(k.id) || { id: k.id, links: [] }));
    want.forEach((k, id) => linkPair(p, byId(id), k.rel, k.note));
  }
  function remove(id) {
    const c = C();
    const p = byId(id);
    if (!p) return;
    p.links.forEach((k) => unlinkPair(p, byId(k.id)));
    c.people = c.people.filter((x) => x.id !== id);
    putPhoto(id, null);
    save();
  }
  function findByName(t) {
    const s = String(t || '').trim().toLowerCase();
    if (!s) return null;
    const ps = C().people;
    return ps.find((x) => x.id === t) || ps.find((x) => x.name.toLowerCase() === s) || ps.find((x) => x.name.toLowerCase().split(/\s+/)[0] === s) || ps.find((x) => x.name.toLowerCase().includes(s));
  }

  // ---------- filtering ----------
  function searchText(p) {
    return [p.name, p.job, p.gender, p.notes, distName(p.distance)]
      .concat(p.relations.map(relName), p.likes, p.dislikes, p.locations, p.skills)
      .concat(p.emails, p.phones)
      .concat(...LISTS.map((x) => p[x.k].map((v) => v.text)))
      .concat(p.links.map((k) => (byId(k.id) || {}).name || ''))
      .join(' ')
      .toLowerCase();
  }
  const genderOf = (p) => (p.gender ? p.gender.charAt(0).toUpperCase() + p.gender.slice(1) : '');
  function filtered(skip) {
    const words = ui.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return C().people.filter((p) => {
      if (words.length) {
        const t = searchText(p);
        if (!words.every((w) => t.includes(w))) return false;
      }
      const relHit = (r) => (r === '' ? !p.relations.length : hasRel(p.relations, r));
      const gen = genderOf(p) || '—';
      const dist = p.distance || '';
      const tests = {
        rels: relHit,
        genders: (g) => g === gen,
        dists: (d) => d === dist,
        locs: (t) => hasRel(p.locations, t),
        skills: (t) => hasRel(p.skills, t),
        likes: (t) => hasRel(p.likes, t),
        igs: (v) => igIs(p, v),
      };
      for (const key in tests) {
        if (skip === key) continue;
        if (ui[key].length && !ui[key].some(tests[key])) return false;
        if (ui['x' + key].length && ui['x' + key].some(tests[key])) return false;
      }
      return true;
    });
  }
  function sorted(list) {
    const dir = ui.dir === 'asc' ? 1 : -1;
    const k = ui.sort;
    const key = k.startsWith('s:')
      ? (p) => (p.stats[k.slice(2)] == null ? '' : p.stats[k.slice(2)])
      : {
          name: (p) => p.name.toLowerCase(),
          score: (p) => (scoreOf(p) == null ? '' : scoreOf(p)),
          useful: (p) => (usefulOf(p) == null ? '' : usefulOf(p)),
          nice: (p) => (niceOf(p) == null ? '' : niceOf(p)),
          touch: (p) => (touchOf(p) ? touchOf(p).r : ''),
          distance: (p) => (p.distance ? DISTANCES.findIndex((d) => d.k === p.distance) : ''),
          birthday: (p) => (daysToBirthday(p) == null ? '' : daysToBirthday(p)),
          age: (p) => (ageOf(p) == null ? '' : ageOf(p)),
          relation: (p) => (p.relations[0] ? relName(p.relations[0]).toLowerCase() : ''),
          added: (p) => p.added || '',
          avg: (p) => (avgStat(p) == null ? '' : avgStat(p)),
        }[k];
    return list.slice().sort((a, b) => {
      if (!!a.me !== !!b.me) return a.me ? -1 : 1; // your own card first
      const ka = key(a), kb = key(b);
      const ea = ka === '', eb = kb === '';
      if (ea !== eb) return ea ? 1 : -1; // empty values always last
      if (ka < kb) return -dir;
      if (ka > kb) return dir;
      return a.name.localeCompare(b.name);
    });
  }
  const FILTER_KEYS = ['rels', 'genders', 'dists', 'locs', 'skills', 'likes', 'igs'];
  const filtersOn = () => !!(ui.q.trim() || FILTER_KEYS.some((k) => ui[k].length || ui['x' + k].length));
  const defaultDir = (k) => (['name', 'relation', 'birthday', 'distance'].includes(k) ? 'asc' : 'desc');

  // ---------- page ----------
  function renderPage() {
    C();
    return `<div class="contacts-page ct-size-${ui.size}">
      <aside class="lb-side ct-side">${sideHtml()}</aside>
      <section class="lb-main ct-main">${mainHtml()}</section>
    </div>`;
  }

  function sideHtml() {
    const c = C();
    const chip = (act, k, label, on, n) => `<button class="lb-chip${on === 'out' ? ' out' : on ? ' on' : ''}" data-ct="${act}" data-k="${esc(k)}">${on === 'out' ? '<span class="lb-x" aria-hidden="true">−</span>' : ''}${label}${n != null ? ` <span class="lb-n">${n}</span>` : ''}</button>`;
    const st3 = (key, v) => (ui['x' + key].some((x) => sameRel(x, v)) ? 'out' : ui[key].some((x) => sameRel(x, v)));
    const pool = filtered('rels');
    const relCount = (r) => pool.filter((p) => hasRel(p.relations, r)).length;
    const none = pool.filter((p) => !p.relations.length).length;
    const gpool = filtered('genders');
    const genders = Array.from(new Set(c.people.map((p) => genderOf(p) || '—')));
    const soon = c.people
      .map((p) => ({ p, d: daysToBirthday(p) }))
      .filter((x) => x.d != null && x.d <= 60)
      .sort((a, b) => a.d - b.d)
      .slice(0, 6);
    const sortOpt = (s) => `<option value="${s.k}" ${ui.sort === s.k ? 'selected' : ''}>${esc(s.n)}</option>`;
    return `
      <div class="lb-side-top ct-side-top">
        <button class="primary-btn lb-add-btn" data-ct="add">+ Add contact</button>
        <button class="secondary-btn lb-add-btn" data-ct="import">Import contacts</button>
      </div>
      <label class="lb-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Filter" value="${esc(ui.q)}" data-ct-change="q" aria-label="Filter by name, job, relation, event or achievement"></label>
      ${reachOutHtml()}
      <div class="lb-side-label lb-label-row"><span>Relation</span><button class="lb-mini" data-ct="relations" title="Make, rename or delete your own relations">Edit</button></div>
      <div class="lb-chips">${allRelations().map((r) => chip('rel', r, esc(relName(r)), st3('rels', r), relCount(r))).join('')}${none ? chip('rel', '', 'None set', st3('rels', ''), none) : ''}</div>
      ${genders.length > 1 ? `<div class="lb-side-label">Gender</div><div class="lb-chips">${genders.map((g) => chip('gender', g, esc(g === '—' ? 'Not set' : g), st3('genders', g), gpool.filter((p) => (genderOf(p) || '—') === g).length)).join('')}</div>` : ''}
      ${c.people.some((p) => p.distance) ? `<div class="lb-side-label">Distance</div><div class="lb-chips">${DISTANCES.filter((d) => c.people.some((p) => p.distance === d.k)).map((d) => chip('dist', d.k, esc(d.n), st3('dists', d.k), filtered('dists').filter((p) => p.distance === d.k).length)).join('')}</div>` : ''}
      ${c.locations.length ? `<div class="lb-side-label lb-label-row"><span>Location</span><button class="lb-mini" data-ct="locations" title="Rename or delete location tags">Edit</button></div><div class="lb-chips">${c.locations.map((t) => chip('loc', t, esc(t), st3('locs', t), filtered('locs').filter((p) => hasRel(p.locations, t)).length)).join('')}</div>` : ''}
      ${c.skills.length ? `<div class="lb-side-label lb-label-row"><span>Skills</span><button class="lb-mini" data-ct="skills" title="Rename or delete skills">Edit</button></div><div class="lb-chips">${c.skills.map((t) => chip('skill', t, esc(t), st3('skills', t), filtered('skills').filter((p) => hasRel(p.skills, t)).length)).join('')}</div>` : ''}
      ${igSideHtml(chip, st3)}
      <div class="lb-side-label lb-label-row"><span>Interests</span><button class="lb-mini" data-ct="interests" title="Make, rename or delete interest tags">Edit</button></div>
      <div class="lb-chips">${c.interests.length ? c.interests.map((t) => chip('like', t, esc(t), st3('likes', t), filtered('likes').filter((p) => hasRel(p.likes, t)).length)).join('') : `<button class="lb-chip lb-chip-new" data-ct="interests">+ Make an interest tag</button>`}</div>
      <div class="lb-side-label lb-label-row"><span>Sort</span><button class="lb-mini" data-ct="weights" title="How the relationship score is worked out from the stats">Score</button></div>
      <div class="lb-sort">
        <select data-ct-change="sort" aria-label="Sort by">${SORTS.filter((s) => !s.stat).map(sortOpt).join('')}<optgroup label="Stat">${SORTS.filter((s) => s.stat).map(sortOpt).join('')}</optgroup></select>
        <button class="lb-mini lb-dir" data-ct="dir" title="${ui.dir === 'desc' ? 'High to low' : 'Low to high / A to Z'}" aria-label="Flip sort order">${ui.dir === 'desc' ? '↓' : '↑'}</button>
      </div>
      ${filtersOn() ? `<button class="text-btn lb-clear" data-ct="clear">Clear filters</button>` : ''}
      ${soon.length ? `<div class="lb-side-label">Birthdays soon</div><ul class="ct-bdays">${soon.map(({ p, d }) => `<li><button class="ct-bday" data-ct="open" data-id="${esc(p.id)}">${photoHtml(p, 'ct-mini')}<span><b>${esc(p.name)}</b><span class="muted">${esc(inDays(d))}${/^\d{4}/.test(p.birthday) ? ` · turns ${ageOf(p, S.addDays(today(), d))}` : ''}</span></span></button></li>`).join('')}</ul>` : ''}
      <div class="lb-side-label">Backup</div>
      <p class="lb-side-hint muted">Pictures are saved in this browser and go into Settings → Export backup with everything else.</p>`;
  }

  function mainHtml() {
    const c = C();
    const head = `<div class="lb-head">
      <div class="lb-views" role="group" aria-label="View">${[
        ['tiles', 'Tiles', 'Contacts as picture tiles'],
        ['cards', 'Cards', 'Full card for each contact: details, stats, events, achievements, related'],
        ['table', 'Stats table', 'Compare stats side by side'],
        ['graph', 'Graph', 'How your contacts relate to each other: links, shared and clashing interests'],
        ['charts', 'Charts', 'Friends vs enemies, gender, interests, most alike, uplifting vs downer'],
        ['post', 'Post', 'One post to X, Bluesky, Threads and Mastodon'],
      ]
        // The phone has no browser tabs to post through.
        .filter(([k]) => !(window.HT_PHONE && k === 'post'))
        .map(([k, n, t]) => `<button class="lb-view${ui.view === k ? ' on' : ''}" data-ct="view" data-k="${k}" title="${t}">${n}</button>`)
        .join('')}</div>
      ${ui.view === 'tiles' ? `<div class="lb-views" role="group" aria-label="Tile size">${['s', 'm', 'l'].map((k) => `<button class="lb-view${ui.size === k ? ' on' : ''}" data-ct="size" data-k="${k}" title="${{ s: 'Small', m: 'Medium', l: 'Large' }[k]} tiles">${k.toUpperCase()}</button>`).join('')}</div>` : ''}
    </div>`;
    if (ui.view === 'post') return head + (window.MassPost ? MassPost.html() : '');
    if (!c.people.length) {
      return `${head}<div class="empty-state lb-empty"><h2>Your contacts</h2><p>Keep the people in your life here: friends, family, employers, colleagues, employees and antagonists. Give each a picture, job, birthday, stats from 1 to 10, their canon events and achievements, and link people who are related.</p>
        <div class="button-row center"><button class="primary-btn" data-ct="add">+ Add contact</button><button class="secondary-btn" data-ct="import">Import contacts</button><button class="secondary-btn" data-ct="examples">Show examples</button></div></div>`;
    }
    const list = sorted(filtered());
    if (!list.length) return head + `<div class="lb-none muted">Nobody matches these filters. <button class="link-btn" data-ct="clear">Clear filters</button></div>`;
    const title = `<h2 class="lb-section">${ui.rels.length === 1 ? esc(relName(ui.rels[0]) || 'No relation') : 'Contacts'} <span class="lb-n">${list.length}</span></h2>`;
    if (ui.view === 'cards') return head + title + `<div class="ct-cards">${list.map(cardHtml).join('')}</div>`;
    if (ui.view === 'table') return head + title + tableHtml(list);
    if (ui.view === 'graph') return head + graphHtml(list);
    if (ui.view === 'charts') return head + chartsHtml(list);
    return head + title + `<div class="lb-grid ct-grid">${list.map(tileHtml).join('')}</div>`;
  }

  function photoHtml(p, cls) {
    const src = photoOf(p);
    const h = hash(p.name) % 360;
    const ini = p.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
    const ph = `<div class="${cls || 'ct-photo'} lb-ph lb-ph-char ct-ph" style="--h:${h}"><span class="lb-ph-ini">${esc(ini)}</span></div>`;
    // a picture address that stops working (changed avatar, offline) falls back to the initials
    if (src) return `<img class="${cls || 'ct-photo'}" src="${esc(src)}" alt="" loading="lazy" draggable="false" referrerpolicy="no-referrer" onerror="this.outerHTML=this.dataset.ph" data-ph="${esc(ph)}">`;
    return ph;
  }
  const relText = (p) => p.relations.map(relName).join(', ');
  function factsLine(p) {
    const a = ageOf(p);
    return [genderOf(p), a != null ? `${a}` : ''].filter(Boolean).join(' · ');
  }

  function tileHtml(p) {
    const a = ageOf(p);
    const d = daysToBirthday(p);
    return `<button class="lb-tile ct-tile" data-ct="open" data-id="${esc(p.id)}" title="${esc(p.name)}${p.job ? ' — ' + esc(p.job) : ''}">
      ${photoHtml(p)}
      ${p.me ? `<span class="ct-rel-badge ct-rel-me">You</span>` : p.relations.length ? `<span class="ct-rel-badge ct-rel-${esc(isBuiltIn(p.relations[0]) ? p.relations[0] : 'custom')}">${esc(relName(p.relations[0]))}${p.relations.length > 1 ? ' +' + (p.relations.length - 1) : ''}</span>` : ''}
      ${d != null && d <= 14 ? `<span class="ct-cake" title="Birthday ${esc(inDays(d))}">🎂 ${esc(d === 0 ? 'today' : d + 'd')}</span>` : ''}
      <span class="lb-info"><span class="lb-title">${esc(p.name)}</span><span class="lb-meta"><span class="lb-sub">${esc([p.job || relText(p), a != null ? a : ''].filter((x) => x !== '').join(' · '))}</span>${igBadge(p)}${touchBadge(p)}${scoreBadge(p)}</span></span>
    </button>`;
  }
  function scoreBadge(p, big) {
    if (p.me) return `<span class="ct-me-badge${big ? ' big' : ''}" title="This card is you">You</span>`;
    const v = scoreOf(p);
    if (v == null) return '';
    return `<span class="ct-score${big ? ' big' : ''}" style="--sh:${scoreHue(v)}" title="${esc(scoreWhy(p))}">${scoreText(v)}</span>`;
  }

  function scoreWhy(p) {
    const n = niceOf(p), u = usefulOf(p);
    return `${scoreText(scoreOf(p))} of 10 · nice ${n == null ? '—' : scoreText(n)} · useful ${u == null ? '—' : scoreText(u)}${p.skills.length ? ' · ' + p.skills.join(', ') : ''}`;
  }
  /** Card format: picture, name, relation, job, gender, age, birthday, stats, events, achievements, related. */
  function cardHtml(p) {
    const a = ageOf(p);
    const rel = linksOf(p).map((k) => ({ k, o: byId(k.id) })).filter((x) => x.o);
    const facts = [
      ['Relation', relText(p)],
      ['Job', p.job],
      ['Gender', genderOf(p)],
      ['Age', a != null ? String(a) : ''],
      ['Birthday', fmtBirthday(p.birthday)],
      ['Distance', distName(p.distance)],
      ['Location', p.locations.join(', ')],
      ['Skills', p.skills.join(', ')],
    ].concat(igOf(p) ? [['Instagram', igText(igOf(p))]] : []);
    const listPart = (x) => `<div class="ct-c-list"><h4>${x.n} <span class="lb-n">${p[x.k].length || ''}</span></h4>${p[x.k].length ? `<ul>${p[x.k].slice(0, 4).map((v) => `<li>${v.date ? `<span class="ct-when">${esc(fmtWhen(v.date))}</span>` : ''}<span>${esc(v.text)}</span></li>`).join('')}${p[x.k].length > 4 ? `<li class="muted">+${p[x.k].length - 4} more</li>` : ''}</ul>` : '<p class="muted">None yet</p>'}</div>`;
    return `<article class="ct-card">
      <button class="ct-card-photo" data-ct="open" data-id="${esc(p.id)}" title="Open ${esc(p.name)}">${photoHtml(p)}</button>
      <div class="ct-card-body">
        <div class="ct-card-head"><button class="ct-card-name" data-ct="open" data-id="${esc(p.id)}">${esc(p.name)}</button>${scoreBadge(p, true)}</div>
        <dl class="ct-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v ? esc(v) : '<span class="muted">—</span>'}</dd></div>`).join('')}</dl>
      </div>
      <div class="ct-card-stats"><h4>Stats</h4>${statBarsHtml(p, false)}</div>
      ${p.likes.length || p.dislikes.length ? `<div class="ct-c-list">${interestChips(p)}</div>` : ''}
      ${LISTS.map(listPart).join('')}
      <div class="ct-c-list ct-c-rel"><h4>Related contacts <span class="lb-n">${rel.length || ''}</span></h4>${rel.length ? `<div class="ct-chips">${rel.map(({ k, o }) => `<button class="ct-person-chip" data-ct="jump" data-id="${esc(o.id)}" title="${esc(o.name)} is ${esc(p.name)}'s ${esc(relName(k.rel).toLowerCase())}${k.note ? ' — ' + esc(k.note) : ''}">${photoHtml(o, 'ct-mini')}<span>${esc(o.name)} <span class="muted">· ${esc(linkLabel(k))}</span></span></button>`).join('')}</div>` : '<p class="muted">None yet</p>'}</div>
    </article>`;
  }

  const linkLabel = (k) => relName(k.rel) + (k.note ? ', ' + k.note : '');
  function interestChips(p, editable) {
    const chip = (t, cls, list) => `<span class="ct-int ${cls}">${esc(t)}${editable ? `<button class="ct-int-x" data-ct="del-int" data-list="${list}" data-k="${esc(t)}" aria-label="Remove ${esc(t)}">✕</button>` : ''}</span>`;
    return `<div class="ct-ints"><span class="ct-int-label">Into</span>${p.likes.map((t) => chip(t, 'like', 'likes')).join('') || '<span class="muted">—</span>'}</div>
      <div class="ct-ints"><span class="ct-int-label">Not into</span>${p.dislikes.map((t) => chip(t, 'dislike', 'dislikes')).join('') || '<span class="muted">—</span>'}</div>`;
  }
  /** Who shares interests with p, and whose interests collide with p's. */
  function interestMatches(p) {
    const out = [];
    C().people.forEach((o) => {
      if (o.id === p.id) return;
      const m = matchOf(p, o);
      if (m.shared.length || m.clash.length) out.push({ o, m });
    });
    return out.sort((a, b) => b.m.shared.length + b.m.clash.length - (a.m.shared.length + a.m.clash.length));
  }
  /** Shared: both into it, or both not into it. Clash: one is into what the other is not. */
  function matchOf(a, b) {
    const shared = a.likes.filter((t) => hasRel(b.likes, t)).map((t) => ({ t, how: 'both into' }))
      .concat(a.dislikes.filter((t) => hasRel(b.dislikes, t)).map((t) => ({ t, how: 'both not into' })));
    const clash = a.likes.filter((t) => hasRel(b.dislikes, t)).map((t) => ({ t, how: `${a.name} is into it, ${b.name} isn't` }))
      .concat(a.dislikes.filter((t) => hasRel(b.likes, t)).map((t) => ({ t, how: `${b.name} is into it, ${a.name} isn't` })));
    return { shared, clash };
  }

  /** Stat rows. Editable = 10 clickable cells per stat (click the same one again to clear). */
  function statBarsHtml(p, editable) {
    return `<div class="ct-stats${editable ? ' ct-stats-edit' : ''}">${STATS.map((s) => {
      const v = p.stats[s.k] || 0;
      const cells = [...Array(10)].map((_, i) => i + 1).map((n) =>
        editable
          ? `<button class="ct-cell${v >= n ? ' on' : ''}" data-ct="stat" data-k="${s.k}" data-n="${n}" aria-label="${esc(s.n)} ${n} of 10" title="${n} of 10${v === n ? ' (click again to clear)' : ''}"></button>`
          : `<span class="ct-cell${v >= n ? ' on' : ''}"></span>`
      );
      const hue = Math.round(((v - 1) / 9) * 130), amt = Math.round(45 + (Math.abs(v - 5.5) / 4.5) * 55);
      return `<div class="ct-stat${v ? '' : ' unset'}" style="--lvl:${v};--stat-c:color-mix(in srgb, hsl(${hue} 70% 48%) ${amt}%, var(--grid))"><span class="ct-stat-n" title="${esc(s.n)}">${esc(editable ? s.n : s.short || s.n)}</span><span class="ct-cells">${cells.join('')}</span><span class="ct-stat-v">${v || '–'}</span></div>`;
    }).join('')}</div>`;
  }

  /** Spider chart of the stats (only when 3 or more are scored). */
  function radarHtml(p) {
    const set = STATS.filter((s) => p.stats[s.k]);
    if (set.length < 3) return '';
    const R = 86, cx = 165, cy = 122, n = STATS.length;
    const pt = (i, r) => {
      const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
      return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
    };
    const ring = (f) => STATS.map((_, i) => pt(i, R * f).map((x) => x.toFixed(1)).join(',')).join(' ');
    const shape = STATS.map((s, i) => pt(i, (R * (p.stats[s.k] || 0)) / 10).map((x) => x.toFixed(1)).join(',')).join(' ');
    const labels = STATS.map((s, i) => {
      const [x, y] = pt(i, R + 9);
      const anchor = Math.abs(x - cx) < 4 ? 'middle' : x > cx ? 'start' : 'end';
      return `<text x="${x.toFixed(1)}" y="${(y + 3).toFixed(1)}" text-anchor="${anchor}" class="${p.stats[s.k] ? '' : 'off'}">${esc(s.short || s.n)}</text>`;
    }).join('');
    return `<svg class="ct-radar" viewBox="0 0 330 244" role="img" aria-label="Stats chart">
      ${[0.2, 0.4, 0.6, 0.8, 1].map((f) => `<polygon points="${ring(f)}" class="ring"/>`).join('')}
      ${STATS.map((_, i) => {
        const [x, y] = pt(i, R);
        return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="spoke"/>`;
      }).join('')}
      <polygon points="${shape}" class="shape"/>
      ${labels}
    </svg>`;
  }

  function tableHtml(list) {
    const th = (k, n, title) => `<th><button class="ct-th${ui.sort === k ? ' on' : ''}" data-ct="sort-col" data-k="${k}" title="Sort by ${esc(title || n)}">${esc(n)}${ui.sort === k ? (ui.dir === 'desc' ? ' ↓' : ' ↑') : ''}</button></th>`;
    return `<div class="ct-table-wrap"><table class="ct-table">
      <thead><tr><th></th>${th('name', 'Name')}${th('score', 'Score', 'our relationship score')}${th('relation', 'Relation')}${th('age', 'Age')}${STATS.map((s) => th('s:' + s.k, (s.short || s.n).replace('Emotional int.', 'EQ').replace('Open-minded', 'Open'), s.n)).join('')}${th('avg', 'Avg', 'average of stats')}</tr></thead>
      <tbody>${list
        .map((p) => {
          const avg = avgStat(p);
          return `<tr data-ct="open" data-id="${esc(p.id)}">
          <td>${photoHtml(p, 'ct-mini')}</td><td class="ct-t-name">${esc(p.name)}</td><td class="num">${scoreBadge(p)}</td><td class="muted">${esc(relText(p))}</td><td class="num">${ageOf(p) != null ? ageOf(p) : ''}</td>
          ${STATS.map((s) => {
            const v = p.stats[s.k];
            return `<td class="num ct-heat" style="--lvl:${v || 0}">${v || ''}</td>`;
          }).join('')}
          <td class="num"><b>${avg != null ? avg.toFixed(1) : ''}</b></td></tr>`;
        })
        .join('')}</tbody></table></div>`;
  }

  function paint() {
    const page = document.querySelector('.contacts-page');
    if (!page) return;
    const a = document.activeElement;
    const focusKey = a && a.dataset && a.dataset.ctChange;
    const caret = focusKey && a.selectionStart != null ? a.selectionStart : null;
    page.className = `contacts-page ct-size-${ui.size}`;
    page.querySelector('.ct-side').innerHTML = sideHtml();
    // The post box keeps itself up to date: redrawing it would drop the cursor while typing.
    if (!(ui.view === 'post' && page.querySelector('.ct-main .mp'))) page.querySelector('.ct-main').innerHTML = mainHtml();
    if (focusKey) {
      const el = page.querySelector(`[data-ct-change="${focusKey}"]`);
      if (el) {
        el.focus();
        try {
          if (caret != null) el.setSelectionRange(caret, caret);
        } catch (e) {
          /* not a text input */
        }
      }
    }
  }

  // ---------- relations graph ----------
  let GW = 1000, GH = 640;
  /** A bigger drawing for more people (it is scaled to fit, so a crowd zooms out instead of piling up at the edges). */
  function graphSize(n) {
    const s = Math.max(1, Math.min(2.2, Math.sqrt(n / 24)));
    GW = Math.round(1000 * s);
    GH = Math.round(640 * s);
  }
  const gPos = new Map(); // id -> {x, y} in graph units; dragged ones are kept
  let gList = []; // people on the graph now
  (function loadPos() {
    try {
      const v = JSON.parse(localStorage.getItem(POS_KEY) || '{}');
      Object.entries(v).forEach(([id, p]) => p && isFinite(p.x) && isFinite(p.y) && gPos.set(id, { x: p.x, y: p.y, pinned: true }));
    } catch (e) {
      /* ignore */
    }
  })();
  function savePos() {
    try {
      const out = {};
      gPos.forEach((p, id) => p.pinned && (out[id] = { x: Math.round(p.x), y: Math.round(p.y) }));
      localStorage.setItem(POS_KEY, JSON.stringify(out));
    } catch (e) {
      /* ignore */
    }
  }
  const edgeKind = (rel) => (rel === 'friend' || rel === 'family' || rel === 'antagonist' || rel === 'estranged' ? rel : ['employer', 'employee', 'colleague'].includes(rel) ? 'work' : 'other');
  /** Every line between two people on the graph. */
  function graphEdges(list) {
    const ids = new Set(list.map((p) => p.id));
    const out = [];
    list.forEach((a, i) => {
      linksOf(a).forEach((k) => {
        if (!ids.has(k.id) || a.id > k.id) return; // once per pair
        const b = byId(k.id);
        if (!b) return;
        // arrow from boss to employee
        let from = a, to = b;
        if (k.rel === 'employer') (from = b), (to = a);
        out.push({ a: from, b: to, kind: edgeKind(k.rel), rel: k.rel, arrow: k.rel === 'employer' || k.rel === 'employee', label: k.rel === 'employer' || k.rel === 'employee' ? `${from.name} employs ${to.name}` : `${a.name} and ${b.name}: ${relName(k.rel).toLowerCase()}${k.note ? ' — ' + k.note : ''}` });
      });
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        const m = matchOf(a, b);
        if (m.shared.length) out.push({ a, b, kind: 'shared', n: m.shared.length, label: `${a.name} and ${b.name} share: ${m.shared.map((x) => x.t + ' (' + x.how + ')').join(', ')}` });
        if (m.clash.length) out.push({ a, b, kind: 'clash', n: m.clash.length, label: `${a.name} and ${b.name} clash on: ${m.clash.map((x) => x.t + ' (' + x.how + ')').join(', ')}` });
      }
    });
    return out;
  }
  /** Spring layout (Fruchterman-Reingold). People you dragged stay where you put them. */
  let laidOut = '';
  // how far from you each kind of relation sits (share of the way to the edge)
  const RING = { family: 0.3, friend: 0.48, work: 0.64, other: 0.64, estranged: 0.8, antagonist: 0.9, none: 1 };
  function layout(list, edges) {
    const n = list.length;
    if (!n) return;
    graphSize(n);
    // only lay out again when people or links change, so nobody jumps around on a redraw
    const sig = list.map((p) => p.id).join(',') + '|' + edges.map((e) => e.kind + e.a.id + e.b.id).join(',');
    if (sig === laidOut && list.every((p) => gPos.has(p.id))) return;
    laidOut = sig;
    const free = list.filter((p) => !gPos.has(p.id) || !gPos.get(p.id).pinned);
    if (!free.length) return;
    const cx = GW / 2, cy = GH / 2 - 10, Rx = GW / 2 - 70, Ry = GH / 2 - 60;
    // with your own card on the graph: you sit in the middle and everyone rings around you,
    // closer the closer the relation (family, friends, work, estranged, antagonists, then people not linked to you)
    const me = list.find((p) => p.me);
    const ring = new Map();
    if (me) {
      list.forEach((p) => p.id !== me.id && ring.set(p.id, 'none'));
      edges.forEach((e) => {
        if (e.kind === 'shared' || e.kind === 'clash') return;
        const o = e.a.id === me.id ? e.b : e.b.id === me.id ? e.a : null;
        if (o && ring.has(o.id)) ring.set(o.id, e.kind);
      });
      const mp = gPos.get(me.id);
      if (!mp || !mp.pinned) gPos.set(me.id, { x: cx, y: cy });
    }
    const want = new Map(); // ring radius per person (0..1 of the way to the edge)
    if (me) {
      // people linked to each other sit next to each other on their ring
      const nb = new Map(list.map((p) => [p.id, []]));
      edges.forEach((e) => e.a.id !== me.id && e.b.id !== me.id && e.kind !== 'shared' && e.kind !== 'clash' && nb.get(e.a.id).push(e.b.id) && nb.get(e.b.id).push(e.a.id));
      Object.keys(RING).forEach((key, ri) => {
        const grp = list.filter((p) => ring.get(p.id) === key).sort((a, b) => a.name.localeCompare(b.name));
        const seen = new Set(), ord = [];
        grp.forEach((p) => {
          if (seen.has(p.id)) return;
          const q = [p];
          seen.add(p.id);
          while (q.length) {
            const x = q.shift();
            ord.push(x);
            nb.get(x.id).forEach((id) => {
              const y = grp.find((g) => g.id === id);
              if (y && !seen.has(y.id)) seen.add(y.id) || q.push(y);
            });
          }
        });
        const t0 = RING[key];
        const circ = Math.PI * (Rx + Ry) * t0;
        const bands = Math.max(1, Math.ceil((ord.length * 64) / circ)); // too many for one circle: stagger in and out
        ord.forEach((p, i) => {
          const t = Math.min(1, t0 + (bands > 1 ? ((i % bands) - (bands - 1) / 2) * 0.07 : 0));
          want.set(p.id, t);
          if (gPos.has(p.id)) return;
          const ang = (i / ord.length) * Math.PI * 2 + ri * 0.7 - Math.PI / 2;
          gPos.set(p.id, { x: cx + Math.cos(ang) * Rx * t, y: cy + Math.sin(ang) * Ry * t });
        });
      });
    }
    list.forEach((p, i) => {
      if (gPos.has(p.id)) return;
      const ang = (i / n) * Math.PI * 2 + (hash(p.id) % 100) / 300;
      const t = 0.35 + (hash(p.name) % 40) / 100;
      gPos.set(p.id, { x: cx + Math.cos(ang) * Rx * t, y: cy + Math.sin(ang) * Ry * t });
    });
    const k = Math.sqrt((GW * GH) / Math.max(n, 2)) * 0.6;
    const pull = { friend: 1, family: 1.2, work: 0.8, antagonist: 0.35, estranged: 0.3, other: 0.7, shared: 0.25, clash: 0.05 };
    let temp = me ? 25 : 90;
    for (let it = 0; it < 320; it++) {
      const disp = new Map(list.map((p) => [p.id, { x: 0, y: 0 }]));
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++) {
          const pa = gPos.get(list[i].id), pb = gPos.get(list[j].id);
          let dx = pa.x - pb.x, dy = pa.y - pb.y;
          let d = Math.hypot(dx, dy) || 0.01;
          // around you only near neighbours push apart, so the rings keep their shape
          const f = me ? (d < 1.5 * k ? ((k * k) / d) * 0.5 + (d < 70 ? (70 - d) * 3 : 0) : 0) : (k * k) / d;
          const da = disp.get(list[i].id), db = disp.get(list[j].id);
          da.x += (dx / d) * f; da.y += (dy / d) * f;
          db.x -= (dx / d) * f; db.y -= (dy / d) * f;
        }
      edges.forEach((e) => {
        if (me && (e.a.id === me.id || e.b.id === me.id)) return; // the rings place people around you
        const pa = gPos.get(e.a.id), pb = gPos.get(e.b.id);
        const dx = pa.x - pb.x, dy = pa.y - pb.y;
        const d = Math.hypot(dx, dy) || 0.01;
        const f = ((d * d) / k) * (pull[e.kind] || 0.5) * (e.n ? Math.min(2, 0.6 + e.n * 0.4) : 1) * (me ? 0.12 : 1);
        const da = disp.get(e.a.id), db = disp.get(e.b.id);
        da.x -= (dx / d) * f; da.y -= (dy / d) * f;
        db.x += (dx / d) * f; db.y += (dy / d) * f;
      });
      free.forEach((p) => {
        const pos = gPos.get(p.id), dv = disp.get(p.id);
        if (me && p.id === me.id) {
          if (!(gPos.get(me.id) || {}).pinned) (pos.x = cx), (pos.y = cy);
          return;
        }
        if (me) {
          // spring towards their ring
          const ex = (pos.x - cx) / Rx, ey = (pos.y - cy) / Ry;
          const e = Math.hypot(ex, ey) || 0.01;
          const f = ((want.get(p.id) || 1) - e) * Ry * 0.6;
          dv.x += (ex / e) * f * (Rx / Ry);
          dv.y += (ey / e) * f;
        } else {
          dv.x += (cx - pos.x) * 0.02; // pull to the middle so loose people don't pile up at the edges
          dv.y += (cy - pos.y) * 0.05;
        }
        const d = Math.hypot(dv.x, dv.y) || 0.01;
        pos.x = Math.max(50, Math.min(GW - 50, pos.x + (dv.x / d) * Math.min(d, temp)));
        pos.y = Math.max(40, Math.min(GH - 50, pos.y + (dv.y / d) * Math.min(d, temp)));
      });
      temp = Math.max(2, temp * 0.985);
    }
    // nobody dragged yet: stretch the picture to use the whole box
    if (free.length === n && n > 2 && !me) {
      const xs = list.map((p) => gPos.get(p.id).x), ys = list.map((p) => gPos.get(p.id).y);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const sx = Math.min(3, (GW - 140) / Math.max(1, x1 - x0)), sy = Math.min(3, (GH - 110) / Math.max(1, y1 - y0));
      list.forEach((p) => {
        const pos = gPos.get(p.id);
        pos.x = GW / 2 + (pos.x - (x0 + x1) / 2) * sx;
        pos.y = GH / 2 - 10 + (pos.y - (y0 + y1) / 2) * sy;
      });
    }
  }
  const EDGE_COLOR = { friend: 'var(--series-3)', family: 'var(--series-2)', work: 'var(--series-7)', antagonist: 'var(--series-8)', estranged: 'var(--series-4)', other: 'var(--muted)', shared: 'var(--series-3)', clash: 'var(--series-8)' };
  function graphSvg() {
    const list = gList;
    const all = graphEdges(list);
    const edges = all.filter((e) => ui.edges.includes(e.kind));
    // several lines between the same two people bend apart
    const pairCount = new Map();
    const R = 22;
    const lines = edges
      .map((e) => {
        const key = [e.a.id, e.b.id].sort().join('|');
        const idx = pairCount.get(key) || 0;
        pairCount.set(key, idx + 1);
        const pa = gPos.get(e.a.id), pb = gPos.get(e.b.id);
        const dx = pb.x - pa.x, dy = pb.y - pa.y;
        const d = Math.hypot(dx, dy) || 1;
        const bend = idx === 0 && !['shared', 'clash'].includes(e.kind) ? 0 : (idx % 2 ? -1 : 1) * (18 + 14 * Math.floor(idx / 2) + (['shared', 'clash'].includes(e.kind) ? 10 : 0));
        const mx = (pa.x + pb.x) / 2 - (dy / d) * bend, my = (pa.y + pb.y) / 2 + (dx / d) * bend;
        // stop arrows at the picture's edge
        const ex = pb.x - ((pb.x - mx) / (Math.hypot(pb.x - mx, pb.y - my) || 1)) * (R + 3), ey = pb.y - ((pb.y - my) / (Math.hypot(pb.x - mx, pb.y - my) || 1)) * (R + 3);
        const w = e.n ? Math.min(5, 1.2 + e.n * 0.9) : e.kind === 'family' ? 3 : 2.2;
        return `<path d="M${pa.x.toFixed(1)},${pa.y.toFixed(1)} Q${mx.toFixed(1)},${my.toFixed(1)} ${(e.arrow ? ex : pb.x).toFixed(1)},${(e.arrow ? ey : pb.y).toFixed(1)}" class="ct-edge ct-e-${e.kind}" style="stroke:${EDGE_COLOR[e.kind]};stroke-width:${w}" ${e.arrow ? 'marker-end="url(#ct-arrow)"' : ''} data-a="${esc(e.a.id)}" data-b="${esc(e.b.id)}"><title>${esc(e.label)}</title></path>`;
      })
      .join('');
    const nodes = list
      .map((p) => {
        const pos = gPos.get(p.id);
        const src = photoOf(p);
        const sc = scoreOf(p);
        const ini = p.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
        return `<g class="ct-node" data-node="${esc(p.id)}" transform="translate(${pos.x.toFixed(1)},${pos.y.toFixed(1)})" tabindex="0" role="button" aria-label="${esc(p.name)}">
          <title>${esc(p.name)}${p.relations.length ? ' · ' + esc(relText(p)) : ''}${sc != null ? ' · score ' + scoreText(sc) : ''}</title>
          <circle r="${R + 3}" class="ct-node-ring${p.me ? ' me' : ''}" style="stroke:${p.me ? 'var(--accent)' : sc != null ? `hsl(${scoreHue(sc)} 60% 45%)` : 'var(--border-strong)'}"/>
          ${src ? `<image href="${esc(src)}" x="${-R}" y="${-R}" width="${R * 2}" height="${R * 2}" clip-path="url(#ct-clip)" preserveAspectRatio="xMidYMid slice"/>` : `<circle r="${R}" style="fill:hsl(${hash(p.name) % 360} 38% 40%)"/><text class="ct-node-ini" y="5">${esc(ini)}</text>`}
          <text class="ct-node-name" y="${R + 16}">${esc(p.me ? 'You' : p.name.split(' ')[0])}</text>
        </g>`;
      })
      .join('');
    return `<defs><clipPath id="ct-clip"><circle r="${R}"/></clipPath><marker id="ct-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" style="fill:${EDGE_COLOR.work}"/></marker></defs>${lines}${nodes}`;
  }
  function graphHtml(list) {
    // your own card always stays on the graph, whatever the filters
    const me = meCard();
    if (me && !list.includes(me)) list = [me].concat(list);
    gList = list;
    const edges = graphEdges(list);
    layout(list, edges);
    const count = (k) => edges.filter((e) => e.kind === k).length;
    return `<div class="ct-graph-wrap">
      <div class="ct-legend">${EDGE_KINDS.map((e) => `<button class="ct-leg${ui.edges.includes(e.k) ? ' on' : ''}" data-ct="edge" data-k="${e.k}" title="Show or hide these lines"><span class="ct-leg-line ct-e-${e.k}" style="border-color:${EDGE_COLOR[e.k]}"></span>${e.n} <span class="lb-n">${count(e.k)}</span></button>`).join('')}
        <span class="lb-flex"></span><button class="lb-mini" data-ct="graph-reset" title="Forget where you dragged people and lay the graph out again">Re-arrange</button></div>
      <div class="ct-graph-box"><div class="ct-zoom" role="group" aria-label="Zoom"><button class="lb-mini" data-ct="zoom" data-k="in" title="Zoom in (or scroll on the graph)" aria-label="Zoom in">+</button><button class="lb-mini" data-ct="zoom" data-k="out" title="Zoom out" aria-label="Zoom out">−</button><button class="lb-mini" data-ct="zoom" data-k="fit" title="Show everyone">Fit</button></div>
      <svg class="ct-graph" viewBox="${viewBoxStr()}" role="img" aria-label="Relations graph${list.some((p) => p.me) ? ', you in the middle' : ''}">${graphSvg()}</svg>
</div>
    </div>`;
  }
  function drawGraph() {
    const svg = document.querySelector('.ct-graph');
    if (!svg) return;
    svg.innerHTML = graphSvg();
    svg.setAttribute('viewBox', viewBoxStr());
    document.querySelectorAll('.ct-leg').forEach((b) => b.classList.toggle('on', ui.edges.includes(b.dataset.k)));
  }
  // zoom and pan: gView is the part of the drawing on screen (null = all of it)
  let gView = null;
  const viewOf = () => gView || { x: 0, y: 0, w: GW, h: GH };
  const viewBoxStr = () => {
    const v = viewOf();
    return `${v.x.toFixed(1)} ${v.y.toFixed(1)} ${v.w.toFixed(1)} ${v.h.toFixed(1)}`;
  };
  function zoomAt(factor, fx, fy) {
    const v = viewOf();
    const w = Math.max(GW / 8, Math.min(GW * 3, v.w * factor));
    const f = w / v.w;
    const cx = fx == null ? v.x + v.w / 2 : fx, cy = fy == null ? v.y + v.h / 2 : fy;
    gView = { x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f, w, h: v.h * f };
    const svg = document.querySelector('.ct-graph');
    if (svg) svg.setAttribute('viewBox', viewBoxStr());
  }
  const svgPoint = (svg, ev) => {
    const m = svg.getScreenCTM();
    if (!m) return null;
    const pt = svg.createSVGPoint();
    pt.x = ev.clientX;
    pt.y = ev.clientY;
    return pt.matrixTransform(m.inverse());
  };
  document.addEventListener(
    'wheel',
    (ev) => {
      const svg = ev.target.closest && ev.target.closest('.ct-graph');
      if (!svg) return;
      ev.preventDefault();
      const p = svgPoint(svg, ev);
      zoomAt(Math.exp(Math.max(-1, Math.min(1, ev.deltaY / 300))), p && p.x, p && p.y);
    },
    { passive: false }
  );
  let pan = null;
  document.addEventListener('pointerdown', (ev) => {
    const svg = ev.target.closest && ev.target.closest('.ct-graph');
    if (!svg || ev.target.closest('.ct-node') || ev.button > 0) return;
    const v = viewOf();
    pan = { svg, x0: ev.clientX, y0: ev.clientY, v: { ...v }, k: Math.max(v.w / (svg.clientWidth || 1), v.h / (svg.clientHeight || 1)) };
    svg.classList.add('panning');
    try {
      svg.setPointerCapture(ev.pointerId);
    } catch (e) {
      /* ignore */
    }
    ev.preventDefault();
  });
  document.addEventListener('pointermove', (ev) => {
    if (!pan) return;
    gView = { x: pan.v.x - (ev.clientX - pan.x0) * pan.k, y: pan.v.y - (ev.clientY - pan.y0) * pan.k, w: pan.v.w, h: pan.v.h };
    pan.svg.setAttribute('viewBox', viewBoxStr());
  });
  document.addEventListener('pointerup', () => {
    if (!pan) return;
    pan.svg.classList.remove('panning');
    pan = null;
  });
  // drag people around; a click without moving opens them
  let drag = null;
  document.addEventListener('pointerdown', (ev) => {
    const g = ev.target.closest && ev.target.closest('.ct-node');
    if (!g) return;
    const svg = g.ownerSVGElement;
    drag = { id: g.dataset.node, svg, x0: ev.clientX, y0: ev.clientY, moved: false };
    try {
      svg.setPointerCapture(ev.pointerId);
    } catch (e) {
      /* ignore */
    }
    ev.preventDefault();
  });
  document.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(ev.clientX - drag.x0, ev.clientY - drag.y0) < 4) return;
    drag.moved = true;
    const pt = drag.svg.createSVGPoint();
    pt.x = ev.clientX;
    pt.y = ev.clientY;
    const m = drag.svg.getScreenCTM();
    if (!m) return;
    const p = pt.matrixTransform(m.inverse());
    gPos.set(drag.id, { x: p.x, y: p.y, pinned: true });
    drawGraph();
  });
  document.addEventListener('pointerup', () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.moved) savePos();
    else openDetail(d.id, false);
  });
  document.addEventListener('keydown', (ev) => {
    const g = ev.target.closest && ev.target.closest('.ct-node');
    if (g && (ev.key === 'Enter' || ev.key === ' ')) {
      ev.preventDefault();
      openDetail(g.dataset.node, false);
    }
  });

  // ---------- uplifting vs downer ----------
  // What this person does for you, from things you have actually recorded. Nothing recorded = neutral.
  /**
   * Uplift, the owner's tally:
   *   each rated stat: 6 +1, 7 +2, 8 +3, 9 +4, 10 +5; 5 −1, 4 −2, 3 −3, 2 −4, 1 −5
   *   each interest that lines up with yours (both into or both not into) +1, each that clashes −1
   *   each skill +1
   * signal = something to count; otherwise not rated.
   */
  function upliftOf(p) {
    const parts = [];
    if (p.me) return { net: 0, parts, signal: false };
    const v = STATS.map((st) => p.stats[st.k]).filter((x) => x);
    const hi = v.filter((x) => x >= 6), lo = v.filter((x) => x <= 5);
    if (hi.length) parts.push({ label: `${hi.length} stat${hi.length === 1 ? '' : 's'} 6-10`, v: hi.reduce((a, x) => a + x - 5, 0) });
    if (lo.length) parts.push({ label: `${lo.length} stat${lo.length === 1 ? '' : 's'} 1-5`, v: lo.reduce((a, x) => a + x - 6, 0) });
    const me = meCard();
    if (me) {
      const m = matchOf(me, p);
      if (m.shared.length) parts.push({ label: `Shared interests (${m.shared.map((x) => x.t).join(', ')})`, v: m.shared.length });
      if (m.clash.length) parts.push({ label: `Clashing interests (${m.clash.map((x) => x.t).join(', ')})`, v: -m.clash.length });
    }
    const sk = (p.skills || []).length;
    if (sk) parts.push({ label: `${sk} skill${sk === 1 ? '' : 's'}`, v: sk });
    const net = parts.reduce((a, x) => a + x.v, 0);
    return { net, parts, signal: parts.length > 0 };
  }
  const upliftWord = (n) => (n > 0 ? 'Uplifting' : n < 0 ? 'Downer' : 'Neutral');
  function upliftWhy(p, u) {
    const f = (v) => (v >= 0 ? '+' : '−') + Math.abs(v);
    return u.parts.map((x) => `${x.label}: ${f(x.v)}`).join('\n');
  }
  function upliftBadge(p) {
    if (p.me) return '';
    const u = upliftOf(p);
    if (!u.signal) return '';
    const w = upliftWord(u.net);
    const n = `${u.net >= 0 ? '+' : '−'}${Math.abs(u.net)}`;
    return `<span class="ct-uplift ${w.toLowerCase()}" title="${esc(upliftWhy(p, u))}">${w} ${n}</span>`;
  }

  // ---------- social links + DM split ----------
  // Each person can have any number of social links (p.socials). Clicking one opens that chat in a
  // window on the right half of the app's window (the sites refuse to load inside the app), puts the
  // contact on the left half and logs that you were in touch today. Logins stay in the browser.
  const NETS = [
    { k: 'discord', n: 'Discord', host: /(^|\.)discord(app)?\.com$/, dm: (s) => (s.url ? s.url : s.dm ? `https://discord.com/channels/@me/${s.dm}` : s.uid ? `https://discord.com/users/${s.uid}` : 'https://discord.com/channels/@me') },
    { k: 'instagram', n: 'Instagram', host: /(^|\.)(instagram\.com|ig\.me)$/, dm: (s) => `https://ig.me/m/${encodeURIComponent(s.h)}` },
    { k: 'whatsapp', n: 'WhatsApp', host: /(^|\.)(whatsapp\.com|wa\.me)$/, dm: (s) => `https://web.whatsapp.com/send?phone=${digitsOf(s.h)}` },
    { k: 'telegram', n: 'Telegram', host: /(^|\.)(t\.me|telegram\.(org|me))$/, dm: (s) => `https://web.telegram.org/k/#@${encodeURIComponent(s.h)}` },
    { k: 'messenger', n: 'Messenger', host: /(^|\.)(m\.me|messenger\.com|facebook\.com|fb\.com)$/, dm: (s) => `https://www.facebook.com/messages/t/${encodeURIComponent(s.h)}` },
    { k: 'x', n: 'X', host: /(^|\.)(x\.com|twitter\.com)$/, dm: (s) => `https://x.com/${encodeURIComponent(s.h)}` },
    { k: 'snapchat', n: 'Snapchat', host: /(^|\.)snapchat\.com$/, dm: (s) => `https://www.snapchat.com/add/${encodeURIComponent(s.h)}` },
    { k: 'reddit', n: 'Reddit', host: /(^|\.)reddit\.com$/, dm: (s) => `https://www.reddit.com/message/compose/?to=${encodeURIComponent(s.h)}` },
    { k: 'bluesky', n: 'Bluesky', host: /(^|\.)bsky\.app$/, dm: (s) => `https://bsky.app/profile/${encodeURIComponent(s.h)}` },
    { k: 'linkedin', n: 'LinkedIn', host: /(^|\.)linkedin\.com$/, dm: (s) => `https://www.linkedin.com/in/${encodeURIComponent(s.h)}/` },
    { k: 'signal', n: 'Signal', host: /(^|\.)signal\.(me|org)$/, dm: (s) => `https://signal.me/#p/+${digitsOf(s.h)}` },
    { k: 'steam', n: 'Steam', host: /(^|\.)steamcommunity\.com$/, dm: (s) => `https://steamcommunity.com/id/${encodeURIComponent(s.h)}` },
    { k: 'email', n: 'Email', host: /^$/, dm: (s) => `mailto:${s.h}` },
    { k: 'other', n: 'Link', host: /^$/, dm: (s) => s.url || '' },
  ];
  const netOf = (k) => NETS.find((x) => x.k === k) || NETS[NETS.length - 1];
  const digitsOf = (v) => String(v || '').replace(/[^0-9]/g, '');
  // chat addresses (not just profiles) are kept as typed
  const DM_PATH = /discord(app)?\.com\/channels\/@me\/\d|instagram\.com\/direct\/t\/|(x|twitter)\.com\/(i\/)?messages?\/|facebook\.com\/messages\/t\/|messenger\.com\/t\/|web\.whatsapp\.com|web\.telegram\.org|chat\.reddit\.com|bsky\.app\/messages\/|linkedin\.com\/messaging\/thread\//i;
  /** Turn what was typed (a handle, a profile or chat address, a phone, an email) into a social link. */
  function parseSocial(text, kind) {
    const v = String(text || '').trim();
    if (!v) return null;
    let u = null;
    try {
      if (/^(https?:\/\/|www\.)/i.test(v) || /^[a-z0-9-]+(\.[a-z0-9-]+)+\/\S/i.test(v)) u = new URL(/^https?:/i.test(v) ? v : 'https://' + v);
    } catch (e) {
      u = null;
    }
    if (u) {
      const host = u.hostname.replace(/^(www|m|mobile|web|old)\./, '');
      const net = NETS.find((x) => x.host.test(host)) || netOf('other');
      const seg = u.pathname.split('/').filter(Boolean);
      const skip = ['add', 'in', 'id', 'profile', 'user', 'u', 'users', '_u', 'm', 'messages', 't', 'channels', 'direct', 'message', 'compose'];
      let h = '';
      if (net.k === 'whatsapp' || net.k === 'signal') h = digitsOf(u.searchParams.get('phone') || seg[0] || u.hash);
      else if (net.k === 'reddit') h = u.searchParams.get('to') || seg[seg.indexOf('user') + 1] || (seg[0] === 'u' ? seg[1] : '') || '';
      else if (net.k !== 'other' && !DM_PATH.test(u.href)) h = (seg.find((x) => !skip.includes(x.toLowerCase()) && !/^\d{15,}$/.test(x) && !/^@me$/.test(x)) || '').replace(/^@/, '');
      const s = { k: net.k, h: decodeURIComponent(h || '') };
      if (net.k === 'discord' && seg[0] === 'users' && /^\d+$/.test(seg[1] || '')) s.uid = seg[1];
      else if (net.k === 'discord' && seg[0] === 'channels' && seg[1] === '@me' && /^\d+$/.test(seg[2] || '')) s.dm = seg[2];
      else if (DM_PATH.test(u.href) || net.k === 'other' || !s.h) s.url = u.href;
      if (net.k === 'other') s.h = host;
      return s;
    }
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && (!kind || kind === 'email')) return { k: 'email', h: v };
    const k = kind && netOf(kind).k === kind ? kind : /^\+?[\d\s().-]{7,}$/.test(v) ? 'whatsapp' : 'instagram';
    return { k, h: k === 'whatsapp' || k === 'signal' ? v.replace(/[^\d+]/g, '') : v.replace(/^@/, '') };
  }
  /** Social links, with Discord / Instagram imports folded in. */
  function socialsOf(p) {
    if (!Array.isArray(p.socials)) p.socials = [];
    ['discord', 'instagram'].forEach((k) => {
      const o = p[k];
      if (!o || !o.rn) return;
      let s = p.socials.find((x) => x.rn === o.rn);
      if (!s) {
        s = { id: uid(), k, h: o.username || '', rn: o.rn };
        p.socials.unshift(s);
      }
      if (o.uid && !s.uid) s.uid = o.uid;
      if (o.dm && !s.dm) s.dm = o.dm;
    });
    p.socials.forEach((s) => s.id || (s.id = uid()));
    return p.socials;
  }
  const socialName = (s) => (s.k === 'other' ? s.h || 'Link' : s.k === 'email' ? s.h : `${netOf(s.k).n}${s.h ? ': ' + (['instagram', 'x', 'telegram', 'bluesky'].includes(s.k) ? '@' : '') + s.h : ''}`);
  const dmUrl = (s) => (s.url && s.k !== 'discord' ? s.url : netOf(s.k).dm(s));
  function addSocial(p, text, kind) {
    const s = parseSocial(text, kind);
    if (!s) return null;
    const list = socialsOf(p);
    const same = list.find((x) => x.k === s.k && x.h && s.h && x.h.toLowerCase() === s.h.toLowerCase());
    // a chat address for a platform already listed fills in that one
    const lone = !s.h || s.url || s.dm ? list.filter((x) => x.k === s.k && !x.url && !x.dm) : [];
    const kin = list.filter((x) => x.k === s.k);
    const into = same || (!s.h && (s.url || s.dm) && kin.length === 1 ? kin[0] : null) || (lone.length === 1 && (!s.h || !lone[0].h || s.h.toLowerCase() === lone[0].h.toLowerCase()) ? lone[0] : null);
    if (into) {
      ['url', 'dm', 'uid'].forEach((f) => s[f] && (into[f] = s[f]));
      if (!into.h && s.h) into.h = s.h;
      return into;
    }
    s.id = uid();
    list.push(s);
    return s;
  }
  function delSocial(p, id) {
    const s = socialsOf(p).find((x) => x.id === id);
    if (!s) return;
    p.socials = p.socials.filter((x) => x !== s);
    ['discord', 'instagram'].forEach((k) => p[k] && s.rn && p[k].rn === s.rn && delete p[k]);
  }
  function socialsRow(p) {
    const list = socialsOf(p);
    const on = modal && modal.chat;
    return `<div><dt>Socials</dt><dd class="ct-d-locs ct-socials">${list.map((s) => `<span class="ct-int ct-soc${on === s.id ? ' on' : ''}"><button class="ct-soc-go" data-ct="dm" data-id="${esc(p.id)}" data-s="${esc(s.id)}" title="${esc(dmUrl(s))}">${esc(socialName(s))}</button><button class="ct-int-x" data-ct="del-soc" data-s="${esc(s.id)}" aria-label="Remove ${esc(socialName(s))}">✕</button></span>`).join('')}<form class="ct-add-loc ct-add-soc" data-ct-form="soc" autocomplete="off"><select name="k" aria-label="Platform">${NETS.filter((x) => x.k !== 'other').map((x) => `<option value="${x.k}" ${(ui.socKind || 'instagram') === x.k ? 'selected' : ''}>${x.n}</option>`).join('')}</select><input name="t" placeholder="${list.length ? 'Add' : 'Handle or link'}" aria-label="Handle, phone or link" required><button class="small-btn" aria-label="Add social link">+</button></form></dd></div>`;
  }
  let dmWin = null;
  /** Open the chat on the right half of this window, the contact on the left, and log the contact. */
  function openDm(p, sid) {
    const s = socialsOf(p).find((x) => x.id === sid);
    if (!s) return;
    const url = dmUrl(s);
    if (!url) return ctx.toast('No address for that link.');
    const W = window.outerWidth || screen.availWidth, H = window.outerHeight || screen.availHeight;
    const split = W >= 900 && !matchMedia('(pointer: coarse)').matches && !/^mailto:/.test(url);
    const pane = split && hasPane() && /^https:/.test(url);
    if (pane) {
      // in a normal tab the extension reloads it as app + chat side by side, so let the save land first
      const alt = s.k === 'instagram' && s.h ? `https://www.instagram.com/${encodeURIComponent(s.h)}/` : '';
      const send = () => window.postMessage({ htDm: 'open', url, alt, id: p.id, sid: s.id }, location.origin);
      if (window === window.top) {
        // the tab is about to reload as app + chat: let saving finish so the browser doesn't ask to leave
        const t0 = Date.now();
        const go = () => (window.Persist && Persist.busy && Persist.busy() && Date.now() - t0 < 4000 ? setTimeout(go, 150) : send());
        if (window.Persist && Persist.flush) Promise.resolve(Persist.flush()).catch(() => {}).then(() => setTimeout(go, 300));
        else setTimeout(go, 300);
      } else send();
      clearTimeout(paneWait);
      paneWait = setTimeout(() => paneFailed(), 3000);
    } else if (split) {
      if (!hasPane() && !warnedPane) {
        warnedPane = true;
        setTimeout(() => ctx.toast('DM pane extension not found, so the chat opened in its own window.', 6000), 600);
      }
      try {
        if (dmWin && !dmWin.closed) dmWin.close(); // a fresh window lands where asked
      } catch (e) {}
      const half = Math.round(W / 2);
      dmWin = window.open(url, 'ht-dm', `popup=yes,width=${W - half},height=${H},left=${(window.screenX || 0) + half},top=${window.screenY || 0}`);
      if (!dmWin) window.open(url, '_blank');
    } else window.open(url, /^mailto:/.test(url) ? '_self' : '_blank');
    const was = p.lastContact;
    p.lastContact = today();
    noteTalk(p);
    p.updated = Date.now();
    save(true);
    if (was !== p.lastContact) ctx.toast(`In touch with ${p.name} today.`);
    if (split) {
      const back = modal && modal.kind === 'detail' && modal.id === p.id ? modal.back : [];
      modal = { kind: 'detail', id: p.id, back, chat: s.id, pane, url };
    } else if (!modal || modal.id !== p.id) modal = { kind: 'detail', id: p.id, back: [] };
    showModal();
    if (onPage()) paint();
  }
  // The Equerry DM pane extension (habit-tracker/extension) shows chats in the browser's side panel.
  const hasPane = () => document.documentElement.dataset.htDmPane === '1';
  let paneWait = 0, warnedPane = false;
  // the split page passes on the chat's own address (Instagram) so it opens straight away next time
  window.addEventListener('message', (ev) => {
    if (!/^chrome-extension:/.test(ev.origin) || !ev.data || !(ev.data.htDmThread || ev.data.htDmForget) || !modal || !modal.chat) return;
    const p = byId(modal.id);
    const s = p && socialsOf(p).find((x) => x.id === modal.chat);
    if (ev.data.htDmForget) {
      if (s && s.k === 'instagram' && s.url && s.h && s.url === ev.data.htDmForget) {
        delete s.url;
        p.updated = Date.now();
        save(true);
      }
      return;
    }
    if (!s || s.url || s.k !== 'instagram' || !/^https:\/\/www\.instagram\.com\/direct\/t\/\d+\/$/.test(ev.data.htDmThread)) return;
    s.url = ev.data.htDmThread;
    modal.url = s.url;
    p.updated = Date.now();
    save(true);
  });
  window.addEventListener('message', (ev) => {
    if (ev.source !== window || !ev.data || !ev.data.htDmResult) return;
    if (ev.data.htDmResult.ok && window !== window.top) clearTimeout(paneWait);
    if (!ev.data.htDmResult.ok) paneFailed();
  });
  function paneFailed() {
    clearTimeout(paneWait);
    if (!modal || !modal.pane || !modal.url) return;
    // the extension did not answer: fall back to a window on the right
    ctx.toast('The DM pane extension did not respond, so the chat opened in its own window.', 6000);
    modal.pane = false;
    const W = window.outerWidth, H = window.outerHeight, half = Math.round(W / 2);
    dmWin = window.open(modal.url, 'ht-dm', `popup=yes,width=${W - half},height=${H},left=${(window.screenX || 0) + half},top=${window.screenY || 0}`);
    showModal();
  }
  /** Opened by the extension as the left half of app + chat: reopen that contact with the chat marked. */
  function dmFromLink() {
    let v = '';
    try {
      v = new URLSearchParams(location.search).get('htdm') || '';
    } catch (e) {
      return;
    }
    if (!v) return;
    const u = new URL(location.href);
    u.searchParams.delete('htdm');
    history.replaceState(null, '', u.pathname + u.search + u.hash);
    const [id, sid] = v.split('.');
    let tries = 0;
    const show = () => {
      const p = byId(id);
      const nav = document.querySelector('.nav-btn[data-view="contacts"]');
      if ((!p || !nav) && tries++ < 20) return setTimeout(show, 250);
      if (!p) return;
      const s = socialsOf(p).find((x) => x.id === sid);
      if (nav && !onPage()) nav.click();
      modal = { kind: 'detail', id: p.id, back: [], chat: s ? s.id : '', pane: true, url: s ? dmUrl(s) : '' };
      showModal();
      // the app may still redraw while starting: make sure the contact stays open
      if (tries++ < 6) setTimeout(() => !document.querySelector('.ct-modal') && show(), 400);
    };
    show();
  }
  function endDm() {
    if (modal && modal.pane) window.postMessage({ htDm: 'close' }, location.origin);
    try {
      if (dmWin && !dmWin.closed) dmWin.close();
    } catch (e) {}
    dmWin = null;
    if (modal) delete modal.chat;
    showModal();
  }

  // ---------- keeping in touch ----------
  const EVERY = [
    { d: 7, n: 'Weekly' },
    { d: 14, n: 'Every 2 weeks' },
    { d: 30, n: 'Monthly' },
    { d: 60, n: 'Every 2 months' },
    { d: 90, n: 'Every 3 months' },
    { d: 180, n: 'Twice a year' },
    { d: 365, n: 'Yearly' },
  ];
  const everyName = (d) => (d ? (EVERY.find((x) => x.d === d) || { n: `Every ${d} days` }).n : 'No need');
  /** Suggested days between contacts, from the relationship score, the relation and whether they lift people up. 0 = no need. */
  function autoEvery(p) {
    if (p.me) return 0;
    const v = scoreOf(p);
    if (v == null) return 0;
    const rel = p.relations[0] || '';
    if (rel === 'antagonist') return 0;
    let days = v >= 8.5 ? 7 : v >= 7.5 ? 14 : v >= 6.5 ? 30 : v >= 5.5 ? 60 : v >= 4.5 ? 90 : v >= 3 ? 180 : 0;
    if (!days) return 0;
    if (rel === 'family') days *= 0.75;
    else if (['employer', 'employee', 'colleague'].includes(rel)) days *= 1.5;
    const u = upliftOf(p);
    if (u.signal) days *= u.net > 0 ? 0.85 : u.net < 0 ? 1.5 : 1;
    return EVERY.reduce((a, x) => (Math.abs(Math.log(x.d / days)) < Math.abs(Math.log(a.d / days)) ? x : a)).d;
  }
  const everyOf = (p) => (p.every === 0 || p.every > 0 ? p.every : autoEvery(p));
  /** How pressing it is to get in touch: days since you last talked over the interval (never logged counts as 1.5 intervals). */
  function touchOf(p) {
    const every = everyOf(p);
    if (!every) return null;
    const since = p.lastContact ? S.daysBetween(p.lastContact, today()) : null;
    const r = since == null ? 1.5 : since / every;
    const level = r >= 1.5 ? 'high' : r >= 1 ? 'due' : r >= 0.8 ? 'soon' : '';
    return { every, since, r, level, auto: !(p.every === 0 || p.every > 0) };
  }
  const sinceText = (n) => (n == null ? 'never logged' : n <= 0 ? 'talked today' : n === 1 ? 'talked yesterday' : `talked ${n} days ago`);
  // ---------- Instagram follow state (re-imported "Followers and following" exports, diffed) ----------
  const IG_STATES = [
    { k: 'mutual', n: 'Mutual', g: '⇄' },
    { k: 'theynot', n: 'Not following back', g: '→' },
    { k: 'younot', n: "You don't follow back", g: '←' },
    { k: 'gone', n: 'Not following', g: '·' },
    { k: 'unfollowed', n: 'Unfollowed you', g: '✕' },
  ];
  const IG_EV = { f1: 'Followed you', f0: 'Unfollowed you', i1: 'You followed', i0: 'You unfollowed' };
  const igName = (k) => (IG_STATES.find((x) => x.k === k) || {}).n || '';
  const igData = () => {
    const ig = C().ig;
    return ig && ig.users && typeof ig.users === 'object' ? ig : null;
  };
  const igState = (x) => (x.f && x.i ? 'mutual' : x.i ? 'theynot' : x.f ? 'younot' : 'gone');
  const igUnfollowed = (x) => !x.f && (x.h || []).some((e) => e.e === 'f0');
  const tsDay = (ts) => {
    if (!(ts > 0)) return '';
    const d = new Date(ts * 1000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  /** Keep a fresh snapshot (Maps username -> follow time). Returns what changed since the last one. */
  function igRecord(followers, following) {
    const c = C();
    const d = today();
    const first = !igData();
    if (first) c.ig = { users: {}, snaps: [] };
    const ig = c.ig;
    if (!Array.isArray(ig.snaps)) ig.snaps = [];
    const prev = ig.snaps.length ? ig.snaps[ig.snaps.length - 1].d : '';
    const U = ig.users;
    const ch = { f1: [], f0: [], i1: [], i0: [] };
    new Set([...Object.keys(U), ...followers.keys(), ...following.keys()]).forEach((u) => {
      const f = followers.has(u) ? 1 : 0;
      const i = following.has(u) ? 1 : 0;
      const x = U[u] || (U[u] = { f: 0, i: 0, h: [] });
      if (!Array.isArray(x.h)) x.h = [];
      const step = (k, now, when) => {
        if (!!x[k] === !!now) return;
        x[k] = now;
        if (k === 'f') x.fd = now ? when || d : '';
        else x.id = now ? when || d : '';
        if (first) return;
        const e = k + now;
        x.h.push({ d: now ? when || d : d, e });
        ch[e].push(u);
      };
      step('f', f, tsDay(followers.get(u)));
      step('i', i, tsDay(following.get(u)));
      if (f && !x.fd) x.fd = tsDay(followers.get(u));
      if (i && !x.id) x.id = tsDay(following.get(u));
      if (!x.f && !x.i && !x.h.length) delete U[u];
    });
    const snap = { d, fol: followers.size, ing: following.size };
    if (ig.snaps.length && ig.snaps[ig.snaps.length - 1].d === d) ig.snaps[ig.snaps.length - 1] = snap;
    else ig.snaps.push(snap);
    ig.at = d;
    return { first, prev, ch };
  }
  /** Follow state for a contact's Instagram handle(s), once an export has been imported. */
  function igOf(p) {
    const D = igData();
    if (!D || p.me) return null;
    const hs = socialsOf(p).filter((s) => s.k === 'instagram' && s.h).map((s) => s.h.toLowerCase().replace(/^@/, ''));
    if (!hs.length) return null;
    const u = hs.find((h) => D.users[h]) || hs[0];
    const x = D.users[u] || { f: 0, i: 0, h: [] };
    return { u, x, s: igState(x), off: igUnfollowed(x) };
  }
  const igIs = (p, v) => {
    const o = igOf(p);
    return !!o && (v === 'unfollowed' ? o.off : o.s === v);
  };
  const igSince = (o) => (o.s === 'mutual' ? [o.x.fd, o.x.id].sort().pop() : o.s === 'theynot' ? o.x.id : o.s === 'younot' ? o.x.fd : (o.x.h[o.x.h.length - 1] || {}).d) || '';
  const igText = (o) => {
    const d = o.off ? (o.x.h.filter((e) => e.e === 'f0').pop() || {}).d : igSince(o);
    return (o.off ? igName('unfollowed') : igName(o.s)) + (d ? ' · ' + fmtWhen(d) : '');
  };
  function igBadge(p) {
    const o = igOf(p);
    if (!o) return '';
    const k = o.off ? 'unfollowed' : o.s;
    return `<span class="ct-ig ct-ig-${k}" title="Instagram: ${esc(igText(o))}">${IG_STATES.find((x) => x.k === k).g}</span>`;
  }
  function igRow(p) {
    const o = igOf(p);
    if (!o) return '';
    const k = o.off ? 'unfollowed' : o.s;
    const r = p.relations;
    const hint =
      o.off && !hasRel(r, 'estranged') && !hasRel(r, 'antagonist') ? 'estranged'
      : o.s === 'mutual' && !r.length ? 'friend'
      : o.s === 'gone' && !o.off && hasRel(r, 'friend') && o.x.h.some((e) => e.e === 'i0') ? 'estranged'
      : '';
    const hist = o.x.h.slice(-4, -1).reverse();
    return `<div><dt>Instagram</dt><dd class="ct-ig-row"><span class="ct-ig ct-ig-${k}">${IG_STATES.find((x) => x.k === k).g}</span> ${esc(igText(o))}${hint ? ` <button class="lb-chip ct-ig-hint" data-ct="ig-rel" data-k="${hint}">${esc(relName(hint))}?</button>` : ''}${hist.length ? `<span class="ct-ig-hist muted">${hist.map((e) => `${esc(IG_EV[e.e] || '')} ${esc(fmtWhen(e.d))}`).join(' · ')}</span>` : ''}</dd></div>`;
  }
  function igSideHtml(chip, st3) {
    const D = igData();
    if (!D && !hasPane()) return '';
    const pool = filtered('igs');
    const have = D ? C().people.filter((p) => igOf(p)) : [];
    const ks = IG_STATES.filter((x) => have.some((p) => igIs(p, x.k)));
    return `<div class="lb-side-label lb-label-row"><span>Instagram</span><span>${D ? `<button class="lb-mini" data-ct="ig-list">All</button> ` : ''}${hasPane() ? `<button class="lb-mini" data-ct="ig-scan">Scan</button>` : ''}</span></div>${ks.length ? `<div class="lb-chips">${ks.map((x) => chip('igf', x.k, esc(x.n), st3('igs', x.k), pool.filter((p) => igIs(p, x.k)).length)).join('')}</div>` : ''}`;
  }
  function touchBadge(p) {
    const t = touchOf(p);
    if (!t || !t.level) return '';
    const word = { high: 'Overdue', due: 'Due', soon: 'Soon' }[t.level];
    return `<span class="ct-touch ${t.level}" title="${esc(`${word}: ${everyName(t.every).toLowerCase()}, ${sinceText(t.since)}`)}">${t.level === 'high' ? '!!' : t.level === 'due' ? '!' : '•'}</span>`;
  }
  function touchRow(p) {
    if (p.me) return '';
    const t = touchOf(p);
    const auto = autoEvery(p);
    const set = p.every === 0 || p.every > 0;
    return `<div><dt>Keep in touch</dt><dd class="ct-d-touch">
      <select data-ct-change="every" aria-label="How often to get in touch"><option value="">Auto${auto ? ': ' + esc(everyName(auto)) : ': no need'}</option>${EVERY.map((x) => `<option value="${x.d}" ${set && p.every === x.d ? 'selected' : ''}>${x.n}</option>`).join('')}<option value="0" ${set && p.every === 0 ? 'selected' : ''}>No need</option></select>
      ${t ? touchBadge(p) : ''}<input type="date" value="${esc(p.lastContact || '')}" max="${today()}" data-ct-change="last-contact" aria-label="Last talked" title="Last talked"><button class="small-btn" data-ct="talked" data-id="${esc(p.id)}" title="Log that you talked today">Talked today</button>
      ${t ? `<span class="muted ct-small">${esc(sinceText(t.since))}</span>` : ''}</dd></div>`;
  }
  function reachOutHtml() {
    const due = C()
      .people.map((p) => ({ p, t: touchOf(p) }))
      .filter((x) => x.t && (x.t.level === 'high' || x.t.level === 'due'))
      .sort((a, b) => b.t.r - a.t.r || (scoreOf(b.p) || 0) - (scoreOf(a.p) || 0))
      .slice(0, 6);
    if (!due.length) return '';
    return `<div class="lb-side-label lb-label-row"><span>Reach out</span><button class="lb-mini" data-ct="sort-touch" title="Sort everyone by who to get in touch with first">All</button></div><ul class="ct-bdays">${due.map(({ p, t }) => `<li class="ct-reach"><button class="ct-bday" data-ct="open" data-id="${esc(p.id)}">${photoHtml(p, 'ct-mini')}<span><b>${esc(p.name)}</b><span class="muted">${esc(everyName(t.every))} · ${esc(sinceText(t.since))}</span></span></button>${socialsOf(p).length ? `<button class="ct-talked ct-msg" data-ct="dm" data-id="${esc(p.id)}" data-s="${esc(socialsOf(p)[0].id)}" title="${esc(socialName(socialsOf(p)[0]))}" aria-label="Message ${esc(p.name)}">💬</button>` : ''}<button class="ct-talked" data-ct="talked" data-id="${esc(p.id)}" title="Talked today" aria-label="Talked to ${esc(p.name)} today">✓</button></li>`).join('')}</ul>`;
  }

  // ---------- charts ----------
  const pct = (n, t) => (t ? Math.round((n / t) * 100) : 0);
  /** 100% bar split into parts, with a legend (label, count, %). */
  function stackHtml(parts, total, unit) {
    const shown = parts.filter((x) => x.n > 0);
    if (!total) return '<p class="muted">Nothing to show yet.</p>';
    return `<div class="ct-stack" role="img" aria-label="${esc(shown.map((x) => `${x.n} ${x.label} (${pct(x.n, total)}%)`).join(', '))}">${shown.map((x) => `<span style="flex:${x.n};background:${x.color}" title="${esc(`${x.label}: ${x.n} ${unit} (${pct(x.n, total)}%)${x.who ? '\n' + x.who : ''}`)}"></span>`).join('')}</div>
      <ul class="ct-legend2">${shown.map((x) => `<li title="${esc(x.who || '')}"><span class="ct-sw" style="background:${x.color}"></span>${esc(x.label)}<b>${pct(x.n, total)}%</b><span class="muted">${x.n}</span></li>`).join('')}</ul>`;
  }
  /** One group per person, strongest first, so each counts once. */
  const GROUPS = [
    { k: 'antagonist', n: 'Enemies (antagonists)', c: 'var(--series-8)', has: (p) => hasRel(p.relations, 'antagonist') },
    { k: 'estranged', n: 'Estranged', c: 'var(--series-4)', has: (p) => hasRel(p.relations, 'estranged') },
    { k: 'friend', n: 'Friends', c: 'var(--series-3)', has: (p) => hasRel(p.relations, 'friend') },
    { k: 'family', n: 'Family', c: 'var(--series-2)', has: (p) => hasRel(p.relations, 'family') },
    { k: 'work', n: 'Work', c: 'var(--series-7)', has: (p) => ['employer', 'colleague', 'employee'].some((r) => hasRel(p.relations, r)) },
    { k: 'other', n: 'Own relations', c: 'var(--series-1)', has: (p) => p.relations.length > 0 },
    { k: 'none', n: 'No relation set', c: 'var(--grid)', has: () => true },
  ];
  function bestPairs(list, key) {
    const out = [];
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        const both = a[key].filter((t) => hasRel(b[key], t));
        if (both.length) out.push({ a, b, both, sim: both.length / new Set(a[key].concat(b[key]).map((t) => t.toLowerCase())).size });
      }
    return out.sort((x, y) => y.both.length - x.both.length || y.sim - x.sim).slice(0, 8);
  }
  function pairsHtml(rows, color, empty) {
    if (!rows.length) return `<p class="muted">${empty}</p>`;
    const max = Math.max(...rows.map((r) => r.both.length));
    const nm = (p) => (p.me ? 'You' : p.name);
    return `<ul class="ct-bars">${rows.map((r) => `<li title="${esc(`${nm(r.a)} & ${nm(r.b)}: ${r.both.join(', ')} (${Math.round(r.sim * 100)}% of their tags in common)`)}"><span class="ct-bar-name">${esc(nm(r.a))} &amp; ${esc(nm(r.b))}</span><span class="ct-bar-track"><span class="ct-bar" style="width:${(r.both.length / max) * 100}%;background:${color}"></span></span><span class="ct-bar-val">${r.both.length}</span><span class="ct-bar-tags muted">${esc(r.both.join(', '))}</span></li>`).join('')}</ul>`;
  }
  /** Bars going left (negative) or right (positive) from a grey middle line. */
  function divergingHtml(rows, posColor, negColor, fmt) {
    if (!rows.length) return '';
    const max = Math.max(0.01, ...rows.map((r) => Math.abs(r.v)));
    return `<ul class="ct-div">${rows.map((r) => {
      const w = (Math.abs(r.v) / max) * 50;
      return `<li title="${esc(r.why || '')}"><button class="ct-bar-name link-like" data-ct="open" data-id="${esc(r.p.id)}">${esc(r.p.name)}</button><span class="ct-div-track"><span class="ct-div-mid"></span><span class="ct-bar" style="${r.v >= 0 ? `left:50%` : `right:50%`};width:${w}%;background:${r.v >= 0 ? posColor : negColor}"></span></span><span class="ct-bar-val">${esc(fmt(r.v))}</span></li>`;
    }).join('')}</ul>`;
  }
  function chartsHtml(list) {
    const me = meCard();
    const people = list.filter((p) => !p.me);
    const total = people.length;
    // 1. friends vs enemies
    const groups = GROUPS.map((g) => ({ ...g, who: [] }));
    people.forEach((p) => {
      const g = groups.find((x) => x.has(p));
      g.who.push(p.name);
    });
    const relParts = groups.map((g) => ({ label: g.n, n: g.who.length, color: g.c, who: g.who.join(', ') }));
    const fr = groups.find((g) => g.k === 'friend').who.length + groups.find((g) => g.k === 'family').who.length;
    const en = groups.find((g) => g.k === 'antagonist').who.length;
    // 2. gender
    const gmap = new Map();
    people.forEach((p) => {
      const g = genderOf(p) || 'Not set';
      if (!gmap.has(g)) gmap.set(g, []);
      gmap.get(g).push(p.name);
    });
    const gColor = { Male: 'var(--series-1)', Female: 'var(--series-5)', 'Non-binary': 'var(--series-7)', 'Not set': 'var(--grid)' };
    const gOrder = ['Male', 'Female', 'Non-binary'].concat([...gmap.keys()].filter((g) => !['Male', 'Female', 'Non-binary', 'Not set'].includes(g)).sort(), ['Not set']);
    const gParts = gOrder.filter((g) => gmap.has(g)).map((g) => ({ label: g, n: gmap.get(g).length, color: gColor[g] || 'var(--series-4)', who: gmap.get(g).join(', ') }));
    const male = (gmap.get('Male') || []).length, female = (gmap.get('Female') || []).length;
    // 3. interests aligned with you
    let intCard;
    if (!me) intCard = `<p class="muted">Open your own card, press Edit and tick <b>This is me</b>. Then this shows how many of everyone's interests line up with yours or clash with them.</p>`;
    else {
      let sh = 0, cl = 0;
      const rows = [];
      people.forEach((p) => {
        const m = matchOf(me, p);
        sh += m.shared.length;
        cl += m.clash.length;
        if (m.shared.length || m.clash.length) rows.push({ p, v: m.shared.length - m.clash.length, why: [m.shared.length ? 'In common: ' + m.shared.map((x) => x.t).join(', ') : '', m.clash.length ? 'Clashing: ' + m.clash.map((x) => x.t).join(', ') : ''].filter(Boolean).join('\n') });
      });
      const none = people.filter((p) => !rows.some((r) => r.p === p)).length;
      rows.sort((a, b) => b.v - a.v);
      intCard = `<div class="ct-hero"><b>${pct(sh, sh + cl)}%</b><span class="muted">of overlapping interests line up with yours</span></div>
        ${stackHtml([{ label: 'Aligned (both into / both not into)', n: sh, color: 'var(--series-3)' }, { label: 'Clashing', n: cl, color: 'var(--series-8)' }], sh + cl, 'interests')}
        ${rows.length ? `<h4 class="ct-sub">Per person: aligned minus clashing</h4>${divergingHtml(rows, 'var(--series-3)', 'var(--series-8)', (v) => (v > 0 ? '+' + v : String(v)))}` : ''}
        ${none ? `<p class="muted ct-small">${none} ${none === 1 ? 'person has' : 'people have'} no interests in common or clashing with yours (or none set).</p>` : ''}`;
    }
    // 5. uplifting vs downer
    const up = people.map((p) => ({ p, u: upliftOf(p) })).filter((x) => x.u.signal).map((x) => ({ p: x.p, v: x.u.net, why: upliftWhy(x.p, x.u) })).sort((a, b) => b.v - a.v);
    const nUp = up.filter((r) => upliftWord(r.v) === 'Uplifting').length, nDown = up.filter((r) => upliftWord(r.v) === 'Downer').length, nNone = people.length - up.length;
    const card = (title, body, wide) => `<section class="card ct-chart${wide ? ' wide' : ''}"><header class="card-head"><h3>${title}</h3></header>${body}</section>`;
    return `<div class="ct-charts">
      ${card('Friends vs enemies', `<div class="ct-hero"><b>${pct(fr, total)}%</b><span class="muted">friends and family</span><b class="ct-hero2">${pct(en, total)}%</b><span class="muted">enemies</span></div>${stackHtml(relParts, total, 'people')}<p class="muted ct-small">Each person counts once, in the first group they fit (an antagonist who is also a colleague counts as an enemy).</p>`)}
      ${card('Male vs female', `<div class="ct-hero"><b>${pct(male, total)}%</b><span class="muted">male</span><b class="ct-hero2">${pct(female, total)}%</b><span class="muted">female</span></div>${stackHtml(gParts, total, 'people')}`)}
      ${card('Interests aligned vs clashing with yours', intCard, true)}
      ${card('Most similar interests', pairsHtml(bestPairs(list, 'likes'), 'var(--series-3)', 'No two people share an interest yet. Add interests in each contact.'))}
      ${card('Most similar dislikes', pairsHtml(bestPairs(list, 'dislikes'), 'var(--series-8)', 'No two people share a dislike yet. Add disinterests in each contact.'))}
      ${card('Uplifting vs downer', `${up.length ? `<div class="ct-hero"><b>${nUp}</b><span class="muted">uplifting</span><b class="ct-hero2">${up.length - nUp - nDown}</b><span class="muted">neutral</span><b class="ct-hero2">${nDown}</b><span class="muted">downers</span>${nNone ? `<b class="ct-hero2">${nNone}</b><span class="muted">not rated</span>` : ''}</div>${divergingHtml(up, 'var(--series-3)', 'var(--series-8)', (v) => (v >= 0 ? '+' : '−') + Math.abs(v))}` : `<div class="ct-hero"><b>${nNone}</b><span class="muted">not rated</span></div>`}`, true)}
    </div>`;
  }

  // ---------- detail window ----------
  function openDetail(id, push) {
    let back = [];
    if (push && modal && modal.kind === 'detail' && modal.id !== id) back = modal.back.concat(modal.id);
    modal = { kind: 'detail', id, back };
    showModal();
  }
  function backHtml() {
    const k = modal.back.length ? modal.back[modal.back.length - 1] : null;
    return k && byId(k) ? `<button class="text-btn lb-back" data-ct="back">‹ Back to ${esc(byId(k).name)}</button>` : '';
  }
  function detailHtml(p) {
    const a = ageOf(p);
    const d = daysToBirthday(p);
    const rel = linksOf(p).map((k) => ({ k, o: byId(k.id) })).filter((x) => x.o);
    const others = C().people.filter((x) => x.id !== p.id && !p.links.some((k) => k.id === x.id)).sort((x, y) => x.name.localeCompare(y.name));
    const listHtml = (x) => `<section class="ct-d-list"><h4>${x.n} <span class="lb-n">${p[x.k].length || ''}</span></h4>
      ${p[x.k].length ? `<ul>${p[x.k].map((v, i) => `<li><span class="ct-when">${esc(fmtWhen(v.date)) || '<span class="muted">no date</span>'}</span><span class="ct-what">${esc(v.text)}</span><button class="text-btn ct-x" data-ct="del-item" data-list="${x.k}" data-n="${i}" aria-label="Remove">✕</button></li>`).join('')}</ul>` : ''}
      <form class="ct-add-item" data-ct-form="item" data-list="${x.k}" autocomplete="off"><input type="date" name="date" aria-label="Date"><input name="text" placeholder="${esc(x.eg)}" aria-label="New ${x.one}" required><button class="small-btn">Add</button></form>
    </section>`;
    return `<div class="lb-detail ct-detail">
      ${backHtml()}
      <div class="ct-d-top">
        <div class="ct-d-photo">${photoHtml(p)}</div>
        <div class="ct-d-info">
          <div class="ct-d-namerow"><h3 class="lb-d-title">${esc(p.name)}</h3>${scoreBadge(p, true)}${upliftBadge(p)}</div>
          ${p.me ? '' : `<div class="lb-d-status ct-d-rels">${allRelations().map((r) => `<button class="lb-chip${hasRel(p.relations, r) ? ' on' : ''}" data-ct="toggle-rel" data-k="${esc(r)}">${esc(relName(r))}</button>`).join('')}</div>`}
          <dl class="ct-facts">
            <div><dt>Job</dt><dd>${p.job ? esc(p.job) : '<span class="muted">—</span>'}</dd></div>
            <div><dt>Gender</dt><dd>${genderOf(p) ? esc(genderOf(p)) : '<span class="muted">—</span>'}</dd></div>
            <div><dt>Age</dt><dd>${a != null ? a : '<span class="muted">—</span>'}</dd></div>
            <div><dt>Birthday</dt><dd>${p.birthday ? `${esc(fmtBirthday(p.birthday))} <span class="muted">(${esc(inDays(d))})</span>` : '<span class="muted">—</span>'}</dd></div>
            ${touchRow(p)}
            ${socialsRow(p)}
            ${igRow(p)}
            <div><dt>Distance</dt><dd><select class="ct-d-dist" data-ct-change="distance" aria-label="How far they live from you"><option value="">—</option>${DISTANCES.map((x) => `<option value="${x.k}" ${p.distance === x.k ? 'selected' : ''}>${x.n}</option>`).join('')}</select></dd></div>
            <div><dt>Location</dt><dd class="ct-d-locs">${p.locations.map((t) => `<span class="ct-int ct-loc">${esc(t)}<button class="ct-int-x" data-ct="del-loc" data-k="${esc(t)}" aria-label="Remove ${esc(t)}">✕</button></span>`).join('')}<form class="ct-add-loc" data-ct-form="loc" autocomplete="off"><input name="t" list="ct-loc-list" placeholder="${p.locations.length ? 'Add' : 'e.g. Berlin'}" aria-label="Add a location tag" required><datalist id="ct-loc-list">${C().locations.filter((t) => !hasRel(p.locations, t)).map((t) => `<option value="${esc(t)}">`).join('')}</datalist><button class="small-btn" aria-label="Add location">+</button></form></dd></div>
            ${p.me ? '' : `<div><dt>Skills</dt><dd class="ct-d-locs">${p.skills.map((t) => `<span class="ct-int ct-skill">${esc(t)}<button class="ct-int-x" data-ct="del-skill" data-k="${esc(t)}" aria-label="Remove ${esc(t)}">✕</button></span>`).join('')}<form class="ct-add-loc" data-ct-form="skill" autocomplete="off"><input name="t" list="ct-skill-list" placeholder="${p.skills.length ? 'Add' : 'e.g. Pilot licence'}" aria-label="Add a skill or licence" required><datalist id="ct-skill-list">${C().skills.filter((t) => !hasRel(p.skills, t)).map((t) => `<option value="${esc(t)}">`).join('')}</datalist><button class="small-btn" aria-label="Add skill">+</button></form></dd></div>`}
            ${p.emails.length ? `<div><dt>Email</dt><dd>${p.emails.map((e) => `<a href="mailto:${esc(e)}">${esc(e)}</a>`).join('<br>')}</dd></div>` : ''}
            ${p.phones.length ? `<div><dt>Phone</dt><dd>${p.phones.map((e) => `<a href="tel:${esc(e.replace(/[^0-9+]/g, ''))}">${esc(e)}</a>`).join('<br>')}</dd></div>` : ''}
          </dl>
          ${p.google ? `<div class="muted ct-small">From Google Contacts</div>` : ''}
        </div>
      </div>
      <section class="ct-d-interests"><h4>Interests</h4>
        ${interestChips(p, true)}
        <form class="ct-add-int" data-ct-form="int" autocomplete="off"><input name="t" list="ct-int-list" placeholder="Interest, e.g. Hiking" aria-label="Interest" required><datalist id="ct-int-list">${C().interests.filter((t) => !hasRel(p.likes, t) && !hasRel(p.dislikes, t)).map((t) => `<option value="${esc(t)}">`).join('')}</datalist><button class="small-btn" name="to" value="likes">Into</button><button class="small-btn" name="to" value="dislikes">Not into</button></form>
        ${matchesHtml(p)}
      </section>
      <section class="ct-d-stats"><h4>Stats <span class="muted ct-small">${scoreOf(p) == null ? '' : `<b>${scoreText(scoreOf(p))}</b> · nice ${niceOf(p) == null ? '—' : scoreText(niceOf(p))} · useful ${usefulOf(p) == null ? '—' : scoreText(usefulOf(p))} · `}<button class="link-btn" data-ct="weights">weights</button></span></h4>
        <div class="ct-d-stats-row">${statBarsHtml(p, true)}${radarHtml(p)}</div>
      </section>
      <div class="ct-d-lists">${LISTS.map(listHtml).join('')}</div>
      <section class="ct-d-related"><h4>Related contacts <span class="lb-n">${rel.length || ''}</span></h4>
        ${rel.length ? `<div class="ct-rel-row">${rel.map(({ k, o }) => `<div class="ct-rel-tile"><button class="lb-tile ct-tile" data-ct="jump" data-id="${esc(o.id)}" title="Open ${esc(o.name)}">${photoHtml(o)}<span class="lb-info"><span class="lb-title">${esc(o.name)}</span><span class="lb-meta"><span class="lb-sub">${esc(linkLabel(k))}${k.auto ? ' · auto' : ''}</span></span></span></button>${k.auto ? `<span class="ct-unlink ct-auto" title="Set automatically from ${esc(o.me ? p.name : o.name)}'s relation to you. Change the relation, or link them here to override it.">↺</span>` : `<button class="ct-unlink" data-ct="unlink" data-id="${esc(o.id)}" title="Unlink ${esc(o.name)}" aria-label="Unlink">✕</button>`}</div>`).join('')}</div>` : ''}
        ${others.length ? `<form class="ct-add-link" data-ct-form="link" autocomplete="off"><select name="to" aria-label="Contact" required><option value="">Link to…</option>${others.map((o) => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('')}</select><span class="muted ct-is">is ${esc(p.name.split(' ')[0])}'s</span><select name="rel" aria-label="How they relate to ${esc(p.name)}">${relOptions('friend')}</select><button class="small-btn">Link</button></form><p class="muted ct-small">This is how they relate to each other, not to you. Links show on both people (an employer here shows as an employee there).</p>` : `<p class="muted ct-small">Add more contacts to link related people (family, friends, who works for whom, who can't stand whom).</p>`}
      </section>
      ${p.notes ? `<p class="lb-d-notes">${esc(p.notes).replace(/\n/g, '<br>')}</p>` : ''}
      <div class="button-row lb-d-actions">
        <button class="text-btn danger" data-ct="delete">Delete</button>
        <span class="lb-flex"></span>
        <button class="secondary-btn" data-ct="edit">Edit</button>
        <button class="primary-btn" data-ct="close">Close</button>
      </div>
    </div>`;
  }

  const relOptions = (sel) => allRelations().map((r) => `<option value="${esc(r)}" ${sameRel(r, sel || '') ? 'selected' : ''}>${esc(relName(r))}</option>`).join('');
  function matchesHtml(p) {
    const ms = interestMatches(p);
    if (!ms.length) return '';
    return `<div class="ct-matches">${ms.slice(0, 12).map(({ o, m }) => `<button class="ct-match" data-ct="jump" data-id="${esc(o.id)}" title="${esc(m.shared.map((x) => x.t + ' (' + x.how + ')').concat(m.clash.map((x) => x.t + ' (' + x.how + ')')).join('\n'))}">${photoHtml(o, 'ct-mini')}<span><b>${esc(o.name)}</b>${m.shared.length ? `<span class="ct-m-sh">shares ${esc(m.shared.map((x) => x.t).join(', '))}</span>` : ''}${m.clash.length ? `<span class="ct-m-cl">clashes on ${esc(m.clash.map((x) => x.t).join(', '))}</span>` : ''}</span></button>`).join('')}</div>`;
  }

  // ---------- edit form ----------
  function openEdit(id) {
    const p = id ? byId(id) : null;
    const d = p ? JSON.parse(JSON.stringify(p)) : clean({ id: '', name: '', relations: ui.rels.filter(Boolean).slice(0, 1), links: [] });
    d._photo = p ? photoOf(p) : '';
    d._photoData = undefined; // new upload (data URL), '' = removed
    d._noYear = /^--/.test(d.birthday || '');
    d._age = p && !/^\d{4}/.test(p.birthday || '') ? ageOf(p) : null;
    const ret = modal && modal.kind === 'detail' ? modal.id : '';
    modal = { kind: 'edit', id: p ? p.id : '', ret, back: modal && modal.back ? modal.back : [], draft: d };
    showModal();
    setTimeout(() => {
      const t = document.querySelector('.ct-edit [name=name]');
      if (t && !p) t.focus();
    }, 0);
  }
  function editHtml(d) {
    const ph = d._photoData !== undefined ? d._photoData : d._photo;
    const others = C().people.filter((x) => x.id !== d.id && !d.links.some((k) => k.id === x.id)).sort((a, b) => a.name.localeCompare(b.name));
    const bdayVal = d.birthday ? (/^--/.test(d.birthday) ? '2000' + d.birthday.slice(1) : d.birthday) : '';
    return `<form class="lb-edit ct-edit" data-ct-form="edit" autocomplete="off">
      <h3>${d.id ? 'Edit contact' : 'Add contact'}</h3>
      <div class="lb-e-top">
        <div class="lb-e-cover">
          <div class="lb-drop" data-ct-drop tabindex="0" title="Drop a picture here, or click and paste one (Ctrl+V)">
            ${ph ? `<img class="ct-photo" src="${esc(ph)}" alt="Picture" referrerpolicy="no-referrer">` : `<div class="ct-photo lb-ph lb-ph-char ct-ph" style="--h:${hash(d.name || 'x') % 360}"><span class="lb-ph-ini">${esc((d.name || '?').slice(0, 1).toUpperCase())}</span></div>`}
            <span class="lb-drop-hint">Drop or paste a picture</span>
          </div>
          <label class="secondary-btn lb-upload">Upload picture<input type="file" accept="image/*" data-ct-file hidden></label>
          <input name="photoUrl" placeholder="or picture web address" value="${esc(d.photoUrl || '')}" aria-label="Picture web address">
          ${ph ? `<button type="button" class="text-btn" data-ct="photo-remove">Remove picture</button>` : ''}
        </div>
        <div class="lb-e-fields">
          <label class="field"><span>Name</span><input name="name" value="${esc(d.name)}" required placeholder="Alex Morgan"></label>
          <label class="ct-check ct-me-check"><input type="checkbox" name="me" ${d.me ? 'checked' : ''}> This is me <span class="muted">(your own card: in the middle of the graph, linked to everyone by their relation to you)</span></label>
          <fieldset class="field ct-f-rels"><legend>Relation <span class="muted">(pick one or more)</span></legend>
            <div class="lb-chips lb-e-tags">${allRelations().concat(d.relations.filter((r) => !hasRel(allRelations(), r))).map((r) => `<label class="lb-chip-check"><input type="checkbox" name="rel" value="${esc(r)}" ${hasRel(d.relations, r) ? 'checked' : ''}><span>${esc(relName(r))}</span></label>`).join('')}
            <span class="lb-newtag"><input name="newrel" placeholder="Other, e.g. Neighbour" aria-label="New relation" data-ct-enter="add-rel"><button type="button" class="small-btn" data-ct="add-rel">Add</button></span></div>
          </fieldset>
          <div class="row">
            <label class="field"><span>Job</span><input name="job" value="${esc(d.job || '')}" placeholder="Nurse at St Mary's"></label>
            <label class="field ct-f-gender"><span>Gender</span><input name="gender" value="${esc(d.gender || '')}" list="ct-genders" placeholder="—"><datalist id="ct-genders">${GENDERS.map((g) => `<option value="${g}">`).join('')}</datalist></label>
          </div>
          <div class="row">
            <label class="field"><span>Birthday</span><input type="date" name="birthday" value="${esc(bdayVal)}"></label>
            <label class="field ct-f-noyear"><span>&nbsp;</span><span class="ct-check"><input type="checkbox" name="noyear" ${d._noYear ? 'checked' : ''}> Year unknown</span></label>
            <label class="field ct-f-age"><span>Age <span class="muted">(if no birth year)</span></span><input name="age" inputmode="numeric" value="${d._age != null ? esc(d._age) : ''}" placeholder="—"></label>
          </div>
          <label class="field"><span>Distance apart <span class="muted">(where they live, from you)</span></span><select name="distance"><option value="">—</option>${DISTANCES.map((x) => `<option value="${x.k}" ${d.distance === x.k ? 'selected' : ''}>${x.n}</option>`).join('')}</select></label>
          <fieldset class="field"><legend>Location <span class="muted">(your own tags, like a city, area or place)</span></legend>
            <div class="lb-chips lb-e-tags">${C().locations.concat(d.locations.filter((t) => !hasRel(C().locations, t))).map((t) => `<label class="lb-chip-check"><input type="checkbox" name="locations" value="${esc(t)}" ${hasRel(d.locations, t) ? 'checked' : ''}><span>${esc(t)}</span></label>`).join('')}
            <span class="lb-newtag"><input name="new_locations" placeholder="New, e.g. Berlin" aria-label="New location" data-ct-enter="add-loc-e"><button type="button" class="small-btn" data-ct="add-loc-e">Add</button></span></div>
          </fieldset>
          <div class="row">
            <label class="field"><span>Email <span class="muted">(one per line)</span></span><textarea name="emails" rows="2">${esc(d.emails.join('\n'))}</textarea></label>
            <label class="field"><span>Phone <span class="muted">(one per line)</span></span><textarea name="phones" rows="2">${esc(d.phones.join('\n'))}</textarea></label>
          </div>
        </div>
      </div>
      ${['likes', 'dislikes'].map((key) => `<fieldset class="field"><legend>${key === 'likes' ? 'Interests (into)' : 'Disinterests (not into)'}</legend>
        <div class="lb-chips lb-e-tags">${C().interests.concat(d[key].filter((t) => !hasRel(C().interests, t))).map((t) => `<label class="lb-chip-check ct-chk-${key}"><input type="checkbox" name="${key}" value="${esc(t)}" ${hasRel(d[key], t) ? 'checked' : ''}><span>${esc(t)}</span></label>`).join('')}
        <span class="lb-newtag"><input name="new_${key}" placeholder="${key === 'likes' ? 'New, e.g. Hiking' : 'New, e.g. Loud music'}" aria-label="New tag" data-ct-enter="add-int-${key}"><button type="button" class="small-btn" data-ct="add-int-${key}">Add</button></span></div>
      </fieldset>`).join('')}
      <p class="muted lb-small">Stats, canon events and achievements are filled in on the contact's card after saving.</p>
      <fieldset class="field"><legend>Related contacts <span class="muted">(how they relate to each other; shows on both)</span></legend>
        ${d.links.length ? `<ul class="lb-e-links">${d.links.map((lk, i) => {
          const o = byId(lk.id);
          return o ? `<li>${photoHtml(o, 'ct-mini')}<b>${esc(o.name)}</b><span class="muted">is their</span><select name="linkrel_${i}">${relOptions(lk.rel)}</select><button type="button" class="text-btn" data-ct="e-unlink" data-n="${i}" aria-label="Remove link">✕</button></li>` : '';
        }).join('')}</ul>` : ''}
        ${others.length ? `<div class="lb-e-addlink"><select name="linkto" aria-label="Contact to link"><option value="">Link to…</option>${others.map((o) => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('')}</select><span class="muted">is their</span><select name="linkrel">${relOptions('friend')}</select><button type="button" class="small-btn" data-ct="e-link">Link</button></div>` : `<p class="muted lb-small">Add more contacts to link them to this one.</p>`}
      </fieldset>
      <label class="field"><span>Notes</span><textarea name="notes" rows="3" placeholder="How you met, what they like, things to remember">${esc(d.notes || '')}</textarea></label>
      <div class="button-row end">
        <button type="button" class="text-btn" data-ct="cancel">Cancel</button>
        <button type="submit" class="primary-btn">${d.id ? 'Save' : 'Add'}</button>
      </div>
    </form>`;
  }
  function syncDraft(form) {
    const d = modal.draft;
    const f = form.elements;
    ['name', 'job', 'gender', 'notes', 'photoUrl'].forEach((k) => f[k] && (d[k] = f[k].value));
    d.relations = Array.from(form.querySelectorAll('[name=rel]:checked')).map((x) => x.value);
    d._noYear = f.noyear.checked;
    const b = f.birthday.value;
    d.birthday = isDate(b) ? (d._noYear ? '--' + b.slice(5) : b) : '';
    d._age = num(f.age.value);
    d.emails = lines(f.emails.value);
    d.phones = lines(f.phones.value);
    d.links.forEach((lk, i) => f['linkrel_' + i] && (lk.rel = f['linkrel_' + i].value));
    d._newrel = f.newrel ? f.newrel.value : '';
    d._linkto = f.linkto ? f.linkto.value : '';
    d._linkrel = f.linkrel ? f.linkrel.value : 'friend';
    d.distance = f.distance.value;
    d.locations = Array.from(form.querySelectorAll('[name=locations]:checked')).map((x) => x.value);
    d._new_locations = f.new_locations ? f.new_locations.value : '';
    d.me = f.me.checked;
    ['likes', 'dislikes'].forEach((key) => {
      d[key] = Array.from(form.querySelectorAll(`[name=${key}]:checked`)).map((x) => x.value);
      d['_new_' + key] = f['new_' + key] ? f['new_' + key].value : '';
    });
  }
  function redrawEdit(focusName) {
    const box = document.querySelector('.ct-modal .modal');
    if (!box) return;
    const top = box.scrollTop;
    box.innerHTML = editHtml(modal.draft);
    box.scrollTop = top;
    wireEdit(box);
    if (focusName) {
      const el = box.querySelector(`[name="${focusName}"]`);
      if (el) el.focus();
    }
  }
  function wireEdit(box) {
    const drop = box.querySelector('[data-ct-drop]');
    if (!drop) return;
    const take = (file) =>
      fileToPhoto(file)
        .then((data) => {
          syncDraft(box.querySelector('form'));
          modal.draft._photoData = data;
          modal.draft.photoUrl = '';
          redrawEdit();
        })
        .catch((e) => ctx.toast(e.message, 5000));
    drop.addEventListener('dragover', (e) => {
      e.preventDefault();
      drop.classList.add('over');
    });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('over');
      const f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) take(f);
      else {
        const u = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
        if (safeUrl(u)) {
          syncDraft(box.querySelector('form'));
          modal.draft.photoUrl = safeUrl(u);
          modal.draft._photoData = '';
          modal.draft._photo = '';
          redrawEdit();
        }
      }
    });
    box.querySelector('[data-ct-file]').addEventListener('change', (e) => e.target.files[0] && take(e.target.files[0]));
    box.querySelector('form').addEventListener('paste', (e) => {
      const f = Array.from((e.clipboardData && e.clipboardData.files) || []).find((x) => /^image\//.test(x.type));
      if (f) {
        e.preventDefault();
        take(f);
      }
    });
  }
  function submitEdit(form) {
    syncDraft(form);
    const d = modal.draft;
    if (!d.name.trim()) {
      form.name.focus();
      return;
    }
    if (d._newrel && d._newrel.trim()) d.relations.push(d._newrel.trim());
    if (d._linkto) d.links.push({ id: d._linkto, rel: d._linkrel || 'friend' });
    ['likes', 'dislikes'].forEach((key) => d['_new_' + key] && d['_new_' + key].trim() && d[key].push(d['_new_' + key].trim()));
    if (d._new_locations && d._new_locations.trim()) d.locations.push(d._new_locations.trim());
    const prev = d.id ? byId(d.id) : null;
    const input = {
      id: d.id || undefined,
      name: d.name,
      relations: d.relations,
      job: d.job,
      gender: d.gender,
      birthday: d.birthday,
      emails: d.emails,
      phones: d.phones,
      notes: d.notes,
      links: d.links,
      distance: d.distance,
      locations: d.locations,
      me: !!d.me,
      likes: d.likes.filter((t) => !hasRel(d.dislikes, t)),
      dislikes: d.dislikes,
      photoUrl: d._photoData ? '' : d.photoUrl,
    };
    // keep the "age typed in" date unless the age itself changed
    if (/^\d{4}/.test(d.birthday)) input.age = null;
    else if (!prev || d._age !== ageOf(prev)) input.age = d._age;
    const p = upsert(input);
    const done = () => {
      ctx.toast(d.id ? 'Saved.' : `Added ${p.name}.`);
      const { ret, back } = modal;
      modal = { kind: 'detail', id: p.id, back: ret && ret !== p.id ? back.concat(ret) : back };
      showModal();
      if (onPage()) paint();
    };
    if (d._photoData !== undefined) putPhoto(p.id, d._photoData || null).then(done);
    else done();
  }

  // ---------- own relations ----------
  function relationsHtml() {
    const c = C();
    return `<div class="lb-tags-dlg"><h3>Relations</h3><p class="muted">Friend, family, employer, colleague, employee and antagonist are built in. Add your own, like Neighbour, Mentor or Ex.</p>
      <form class="lb-newtag-row" data-ct-form="newrel"><input name="t" placeholder="New relation" aria-label="New relation" required><button class="primary-btn">Add</button></form>
      ${c.relations.length ? `<ul class="lb-tag-list">${c.relations.map((t, i) => `<li><input value="${esc(t)}" data-ct-rename="${i}" aria-label="Relation name"><span class="muted">${c.people.filter((p) => hasRel(p.relations, t)).length}</span><button class="text-btn danger" data-ct="del-rel" data-n="${i}" aria-label="Delete ${esc(t)}">Delete</button></li>`).join('')}</ul>` : '<p class="muted">No own relations yet.</p>'}
      <div class="button-row end"><button class="primary-btn" data-ct="close">Done</button></div></div>`;
  }
  function renameRel(i, name) {
    const c = C();
    const old = c.relations[i];
    const n = String(name || '').trim();
    if (old == null || !n || n === old) return;
    if (isBuiltIn(n) || c.relations.some((x, j) => j !== i && sameRel(x, n))) c.relations.splice(i, 1);
    else c.relations[i] = n;
    const final = isBuiltIn(n) ? n.toLowerCase() : c.relations.find((x) => sameRel(x, n)) || n;
    c.people.forEach((p) => {
      if (hasRel(p.relations, old)) p.relations = p.relations.filter((r) => !sameRel(r, old) && !sameRel(r, final)).concat(final);
    });
    ui.rels = ui.rels.map((r) => (sameRel(r, old) ? final : r));
    ui.xrels = ui.xrels.map((r) => (sameRel(r, old) ? final : r));
    save(true);
  }
  function deleteRel(i) {
    const c = C();
    const t = c.relations[i];
    if (t == null) return;
    const n = c.people.filter((p) => hasRel(p.relations, t)).length;
    if (n && !confirm(`Delete the relation “${t}”? It comes off ${n} contact${n === 1 ? '' : 's'}; the contacts stay.`)) return;
    c.relations.splice(i, 1);
    c.people.forEach((p) => (p.relations = p.relations.filter((r) => !sameRel(r, t))));
    ui.rels = ui.rels.filter((r) => !sameRel(r, t));
    ui.xrels = ui.xrels.filter((r) => !sameRel(r, t));
    save(true);
  }

  // ---------- interest tags ----------
  function interestsHtml() {
    const c = C();
    const n = (t) => c.people.filter((p) => hasRel(p.likes, t) || hasRel(p.dislikes, t)).length;
    return `<div class="lb-tags-dlg"><h3>Interests</h3><p class="muted">Tags for what people are into or not into, like Hiking, Jazz, Politics or Loud music. The same tags are used for both, so the graph can show who shares an interest and whose interests collide.</p>
      <form class="lb-newtag-row" data-ct-form="newint"><input name="t" placeholder="New interest" aria-label="New interest" required><button class="primary-btn">Add</button></form>
      ${c.interests.length ? `<ul class="lb-tag-list">${c.interests.map((t, i) => `<li><input value="${esc(t)}" data-ct-rename-int="${i}" aria-label="Interest name"><span class="muted">${n(t)}</span><button class="text-btn danger" data-ct="del-int-tag" data-n="${i}" aria-label="Delete ${esc(t)}">Delete</button></li>`).join('')}</ul>` : '<p class="muted">No interest tags yet.</p>'}
      <div class="button-row end"><button class="primary-btn" data-ct="close">Done</button></div></div>`;
  }
  function renameInterest(i, name) {
    const c = C();
    const old = c.interests[i];
    const n = String(name || '').trim();
    if (old == null || !n || n === old) return;
    if (c.interests.some((x, j) => j !== i && sameRel(x, n))) c.interests.splice(i, 1);
    else c.interests[i] = n;
    const final = c.interests.find((x) => sameRel(x, n)) || n;
    c.people.forEach((p) =>
      ['likes', 'dislikes'].forEach((key) => {
        if (hasRel(p[key], old)) p[key] = p[key].filter((t) => !sameRel(t, old) && !sameRel(t, final)).concat(final);
      })
    );
    ui.likes = ui.likes.map((t) => (sameRel(t, old) ? final : t));
    ui.xlikes = ui.xlikes.map((t) => (sameRel(t, old) ? final : t));
    save(true);
  }
  function deleteInterest(i) {
    const c = C();
    const t = c.interests[i];
    if (t == null) return;
    const n = c.people.filter((p) => hasRel(p.likes, t) || hasRel(p.dislikes, t)).length;
    if (n && !confirm(`Delete the interest “${t}”? It comes off ${n} contact${n === 1 ? '' : 's'}.`)) return;
    c.interests.splice(i, 1);
    c.people.forEach((p) => ['likes', 'dislikes'].forEach((key) => (p[key] = p[key].filter((x) => !sameRel(x, t)))));
    ui.likes = ui.likes.filter((x) => !sameRel(x, t));
    ui.xlikes = ui.xlikes.filter((x) => !sameRel(x, t));
    save(true);
  }

  // ---------- location tags ----------
  function locationsHtml() {
    const c = C();
    const n = (t) => c.people.filter((p) => hasRel(p.locations, t)).length;
    return `<div class="lb-tags-dlg"><h3>Locations</h3><p class="muted">Your own place tags, like a city, region, campus or club. They sit under Distance on each contact and you can filter by them.</p>
      <form class="lb-newtag-row" data-ct-form="newloc"><input name="t" placeholder="New location" aria-label="New location" required><button class="primary-btn">Add</button></form>
      ${c.locations.length ? `<ul class="lb-tag-list">${c.locations.map((t, i) => `<li><input value="${esc(t)}" data-ct-rename-loc="${i}" aria-label="Location name"><span class="muted">${n(t)}</span><button class="text-btn danger" data-ct="del-loc-tag" data-n="${i}" aria-label="Delete ${esc(t)}">Delete</button></li>`).join('')}</ul>` : '<p class="muted">No location tags yet.</p>'}
      <div class="button-row end"><button class="primary-btn" data-ct="close">Done</button></div></div>`;
  }
  function renameLocation(i, name) {
    const c = C();
    const old = c.locations[i];
    const n = String(name || '').trim();
    if (old == null || !n || n === old) return;
    if (c.locations.some((x, j) => j !== i && sameRel(x, n))) c.locations.splice(i, 1);
    else c.locations[i] = n;
    const final = c.locations.find((x) => sameRel(x, n)) || n;
    c.people.forEach((p) => hasRel(p.locations, old) && (p.locations = p.locations.filter((t) => !sameRel(t, old) && !sameRel(t, final)).concat(final)));
    ui.locs = ui.locs.map((t) => (sameRel(t, old) ? final : t));
    ui.xlocs = ui.xlocs.map((t) => (sameRel(t, old) ? final : t));
    save(true);
  }
  function deleteLocation(i) {
    const c = C();
    const t = c.locations[i];
    if (t == null) return;
    const n = c.people.filter((p) => hasRel(p.locations, t)).length;
    if (n && !confirm(`Delete the location “${t}”? It comes off ${n} contact${n === 1 ? '' : 's'}.`)) return;
    c.locations.splice(i, 1);
    c.people.forEach((p) => (p.locations = p.locations.filter((x) => !sameRel(x, t))));
    ui.locs = ui.locs.filter((x) => !sameRel(x, t));
    ui.xlocs = ui.xlocs.filter((x) => !sameRel(x, t));
    save(true);
  }

  // ---------- skill tags ----------
  function skillsHtml() {
    const c = C();
    const n = (t) => c.people.filter((p) => hasRel(p.skills, t)).length;
    return `<div class="lb-tags-dlg"><h3>Skills</h3>
      <form class="lb-newtag-row" data-ct-form="newskill"><input name="t" placeholder="New skill" aria-label="New skill" required><button class="primary-btn">Add</button></form>
      ${c.skills.length ? `<ul class="lb-tag-list">${c.skills.map((t, i) => `<li><input value="${esc(t)}" data-ct-rename-skill="${i}" aria-label="Skill name"><span class="muted">${n(t)}</span><button class="text-btn danger" data-ct="del-skill-tag" data-n="${i}" aria-label="Delete ${esc(t)}">Delete</button></li>`).join('')}</ul>` : ''}
      <div class="button-row end"><button class="primary-btn" data-ct="close">Done</button></div></div>`;
  }
  function renameSkill(i, name) {
    const c = C();
    const old = c.skills[i];
    const n = String(name || '').trim();
    if (old == null || !n || n === old) return;
    if (c.skills.some((x, j) => j !== i && sameRel(x, n))) c.skills.splice(i, 1);
    else c.skills[i] = n;
    const final = c.skills.find((x) => sameRel(x, n)) || n;
    c.people.forEach((p) => hasRel(p.skills, old) && (p.skills = p.skills.filter((t) => !sameRel(t, old) && !sameRel(t, final)).concat(final)));
    ui.skills = ui.skills.map((t) => (sameRel(t, old) ? final : t));
    ui.xskills = ui.xskills.map((t) => (sameRel(t, old) ? final : t));
    save(true);
  }
  function deleteSkill(i) {
    const c = C();
    const t = c.skills[i];
    if (t == null) return;
    const n = c.people.filter((p) => hasRel(p.skills, t)).length;
    if (n && !confirm(`Delete the skill “${t}”? It comes off ${n} contact${n === 1 ? '' : 's'}.`)) return;
    c.skills.splice(i, 1);
    c.people.forEach((p) => (p.skills = p.skills.filter((x) => !sameRel(x, t))));
    ui.skills = ui.skills.filter((x) => !sameRel(x, t));
    ui.xskills = ui.xskills.filter((x) => !sameRel(x, t));
    save(true);
  }

  // ---------- relationship score weights ----------
  function weightsHtml() {
    const w = C().weights;
    const lbl = { '-3': '−3 lower is much better', '-2': '−2', '-1': '−1 lower is better', 0: '0 ignore', 1: '+1', 2: '+2', 3: '+3 counts most' };
    const row = (st) => `<label class="ct-w-row"><span>${esc(st.n)}</span><select data-ct-change="weight" data-k="${st.k}">${[3, 2, 1, 0, -1, -2, -3].map((v) => `<option value="${v}" ${w[st.k] === v ? 'selected' : ''}>${lbl[v]}</option>`).join('')}</select></label>`;
    return `<div class="ct-weights"><h3>Score weights</h3>
      <p class="ct-formula">score = √( nice × useful )<br><span class="muted">useful + ${SKILL_LIFT} per skill or licence, up to +${SKILL_MAX}</span></p>
      <h4>Nice to be around</h4><div class="ct-w-list">${STATS.filter((st) => st.g === 'nice').map(row).join('')}</div>
      <h4>Gets things done</h4><div class="ct-w-list">${STATS.filter((st) => st.g === 'useful').map(row).join('')}</div>
      <div class="button-row"><button class="text-btn" data-ct="weights-reset">Back to the defaults</button><span class="lb-flex"></span><button class="primary-btn" data-ct="close">Done</button></div></div>`;
  }

  // ---------- Google Contacts import ----------
  async function googleToken() {
    if (gTok && gTok.exp > Date.now() + 60000) return gTok.v;
    const G = window.GCal;
    const id = G && G.clientId ? G.clientId() : '';
    if (!id) throw new Error('Add your Google Client ID first: Settings → Google Calendar (the same Client ID is used for contacts).');
    if (location.protocol === 'file:') throw new Error('Google sign-in needs the app opened through start.bat / start.command (http://localhost:8765), not as a file.');
    await G.loadGis();
    return new Promise((resolve, reject) => {
      const tc = window.google.accounts.oauth2.initTokenClient({
        client_id: id,
        scope: G_SCOPE,
        callback: (resp) => {
          if (resp.error) return reject(new Error('Google sign-in: ' + (resp.error_description || resp.error)));
          const oa = window.google.accounts.oauth2;
          if (oa.hasGrantedAllScopes && !oa.hasGrantedAllScopes(resp, G_SCOPE)) return reject(new Error('Google sign-in: please tick “See and download your contacts” so the app can read them.'));
          gTok = { v: resp.access_token, exp: Date.now() + (Number(resp.expires_in) || 3600) * 1000 };
          resolve(gTok.v);
        },
        error_callback: (err) => reject(new Error('Google sign-in was closed or blocked' + (err && err.type ? ` (${err.type})` : '') + `. If Google showed "origin_mismatch", add ${location.origin} to your Client ID's Authorized JavaScript origins.`)),
      });
      tc.requestAccessToken({ prompt: '' });
    });
  }
  async function gapi(path) {
    let t = await googleToken();
    let res = await fetch(G_BASE + path, { headers: { Authorization: 'Bearer ' + t } });
    if (res.status === 401) {
      gTok = null;
      t = await googleToken();
      res = await fetch(G_BASE + path, { headers: { Authorization: 'Bearer ' + t } });
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (data.error && data.error.message) || String(res.status);
      if (res.status === 403 && /has not been used|is disabled|SERVICE_DISABLED/i.test(msg + JSON.stringify(data))) {
        const e = new Error('The Google People API is not turned on for your Client ID’s project yet.');
        e.enableApi = true;
        throw e;
      }
      throw new Error('Google Contacts: ' + msg);
    }
    return data;
  }
  async function loadGoogle() {
    gImport = { src: 'google', stage: 'pick', loading: true, error: '', people: [], groups: {}, picked: new Set(), q: '', rel: 'auto', update: true };
    showModal();
    try {
      try {
        const g = await gapi('/contactGroups?pageSize=1000');
        (g.contactGroups || []).forEach((x) => x.groupType === 'USER_CONTACT_GROUP' && (gImport.groups[x.resourceName] = x.formattedName || x.name));
      } catch (e) {
        if (e.enableApi) throw e; // labels are optional otherwise
      }
      const out = [];
      let page = '';
      do {
        const q = new URLSearchParams({ pageSize: '1000', personFields: 'names,photos,birthdays,genders,organizations,occupations,emailAddresses,phoneNumbers,biographies,memberships,ageRanges', sortOrder: 'FIRST_NAME_ASCENDING' });
        if (page) q.set('pageToken', page);
        const data = await gapi('/people/me/connections?' + q);
        (data.connections || []).forEach((x) => {
          const g = mapGoogle(x);
          if (g) out.push(g);
        });
        page = data.nextPageToken || '';
      } while (page);
      gImport.people = out;
      // tick the new ones by default
      out.forEach((g) => !existingFor(g) && gImport.picked.add(g.rn));
    } catch (e) {
      gImport.error = e.message;
      gImport.enableApi = !!e.enableApi;
    }
    gImport.loading = false;
    if (modal && modal.kind === 'import') showModal();
  }
  const pick = (arr) => (arr || []).find((x) => x.metadata && x.metadata.primary) || (arr || [])[0];
  function mapGoogle(x) {
    const n = pick(x.names);
    const name = n ? n.displayName || [n.givenName, n.familyName].filter(Boolean).join(' ') : '';
    const email = (x.emailAddresses || []).map((e) => e.value).filter(Boolean);
    const display = name || email[0] || '';
    if (!display) return null;
    const org = pick(x.organizations);
    const occ = pick(x.occupations);
    const job = [org && org.title, org && org.name ? (org.title ? 'at ' : '') + org.name : '', !org && occ ? occ.value : ''].filter(Boolean).join(' ');
    const bd = (x.birthdays || []).map((b) => b.date).find((d) => d && d.month && d.day);
    const pad = (v) => String(v).padStart(2, '0');
    const birthday = bd ? (bd.year ? `${bd.year}-${pad(bd.month)}-${pad(bd.day)}` : `--${pad(bd.month)}-${pad(bd.day)}`) : '';
    const gen = pick(x.genders);
    const gender = gen ? (gen.value === 'male' ? 'Male' : gen.value === 'female' ? 'Female' : gen.value === 'unspecified' ? '' : gen.formattedValue || gen.value || '') : '';
    const ph = (x.photos || []).find((p) => !p.default && p.url);
    const labels = (x.memberships || []).map((m) => m.contactGroupMembership && m.contactGroupMembership.contactGroupResourceName).filter(Boolean);
    const bio = pick(x.biographies);
    return {
      rn: x.resourceName,
      name: display,
      job,
      birthday,
      gender,
      photo: ph ? ph.url.replace(/=s\d+(-[a-z])?$/i, '=s480') : '',
      emails: email,
      phones: (x.phoneNumbers || []).map((p) => p.value).filter(Boolean),
      notes: bio ? bio.value : '',
      labels,
    };
  }
  const labelNames = (g) => g.labels.map((r) => gImport.groups[r]).filter(Boolean);
  function guessRel(g) {
    for (const l of labelNames(g)) {
      const k = normRel(l);
      if (isBuiltIn(k)) return k;
    }
    return 'friend';
  }
  function existingFor(g) {
    const ps = C().people;
    const src = String(g.rn).startsWith('discord:') ? 'discord' : String(g.rn).startsWith('instagram:') ? 'instagram' : 'google';
    const h = String(g.handle || '').toLowerCase();
    return (
      ps.find((p) => p[src] && p[src].rn === g.rn) ||
      (h && src !== 'google' && ps.find((p) => (p[src] && String(p[src].username || '').toLowerCase() === h) || socialsOf(p).some((s) => s.k === src && String(s.h || '').toLowerCase().replace(/^@/, '') === h))) ||
      ps.find((p) => p.name.toLowerCase() === g.name.toLowerCase())
    );
  }
  function importShown() {
    const words = gImport.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const igf = gImport.src === 'instagram' && gImport.igf;
    return gImport.people.filter((g) => (!igf || !g.ig || g.ig === igf) && (!words.length || words.every((w) => (g.name + ' ' + (g.handle || '') + ' ' + g.job + ' ' + g.emails.join(' ') + ' ' + labelNames(g).join(' ')).toLowerCase().includes(w))));
  }
  function importHtml() {
    const gi = gImport;
    if (!gi || gi.stage === 'choose') return sourceChooserHtml();
    if (gi.stage === 'file') return socialFileHtml();
    if (gi.stage === 'scan')
      return `<div class="ct-import"><h3>Instagram</h3>${gi.error ? `<p class="hint overdue">${esc(gi.error)}</p>` : `<p class="ct-loading">${gi.scan.wait ? `Instagram asked to slow down, waiting ${gi.scan.wait} s…` : `Reading ${gi.scan.kind === 'following' ? 'following' : 'followers'}… ${gi.scan.n || ''}`}</p>`}<div class="button-row end"><button class="text-btn" data-ct="close">${gi.error ? 'Close' : 'Hide'}</button>${gi.error ? `<button class="primary-btn" data-ct="ig-scan">Try again</button>` : ''}</div></div>`;
    const social = gi.src !== 'google';
    const head = gi.scanned ? `<h3>Instagram <button class="lb-mini" data-ct="ig-scan">Scan again</button></h3>` : social ? `<h3>Import ${esc(SOCIAL[gi.src].what)}</h3>` : `<h3>Import from Google Contacts</h3>`;
    if (!gi || gi.loading) return `<div class="ct-import">${head}<p class="ct-loading">Reading your Google contacts…</p><div class="button-row end"><button class="text-btn" data-ct="close">Cancel</button></div></div>`;
    if (gi.error)
      return `<div class="ct-import">${head}<p class="hint overdue">${esc(gi.error)}</p>
        ${gi.enableApi ? `<ol class="ct-steps"><li>Open <a href="https://console.cloud.google.com/apis/library/people.googleapis.com" target="_blank" rel="noopener">Google People API</a> in the same Google Cloud project as your Client ID and press <b>Enable</b>.</li><li>Wait a minute, then press Try again.</li></ol>` : `<p class="muted">Contacts use the same Google Client ID as Google Calendar (Settings → Google Calendar). The first time, Google asks to let the app see your contacts (read only). If the People API is off in your Google Cloud project, turn it on: <a href="https://console.cloud.google.com/apis/library/people.googleapis.com" target="_blank" rel="noopener">Google People API</a> → Enable.</p>`}
        <div class="button-row end"><button class="text-btn" data-ct="close">Close</button><button class="primary-btn" data-ct="import-retry">Try again</button></div></div>`;
    const shown = importShown();
    const nPicked = gi.people.filter((g) => gi.picked.has(g.rn)).length;
    const relOpts = `<option value="auto" ${gi.rel === 'auto' ? 'selected' : ''}>${social ? 'Friend' : 'From Google labels (else Friend)'}</option>${allRelations().map((r) => `<option value="${esc(r)}" ${gi.rel === r ? 'selected' : ''}>${esc(relName(r))}</option>`).join('')}`;
    return `<div class="ct-import">${head}
      ${igGroups(gi)}<p class="muted">${social ? `${gi.note ? esc(gi.note) + ' ' : ''}${gi.src === 'instagram' && gi.people.some((g) => g.ig) ? '' : `${gi.people.length} ${gi.src === 'discord' ? 'friends' : 'mutuals'} found. Tick who to bring in. Pick <b>Add to</b> for people already here (they get the ${SOCIAL[gi.src].n} handle, plus the picture if they have none); the rest come in as new contacts.`}` : `${gi.people.length} contacts in Google. Tick who to bring in. People already here are matched by name and only get empty fields filled in.`}</p>
      <div class="ct-imp-bar">
        <label class="lb-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Filter" value="${esc(gi.q)}" data-ct-change="imp-q" aria-label="Filter Google contacts"></label>
        <button class="lb-mini" data-ct="imp-all">Tick shown</button><button class="lb-mini" data-ct="imp-none">Untick shown</button>
      </div>
      <div class="ct-imp-list">${shown
        .slice(0, 400)
        .map((g) => {
          const ex = social ? byId(gi.match[g.rn]) : existingFor(g);
          return `<label class="ct-imp-row"><input type="checkbox" data-ct-change="imp-pick" value="${esc(g.rn)}" ${gi.picked.has(g.rn) ? 'checked' : ''}>
          ${g.photo ? `<img class="ct-mini" src="${esc(g.photo)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="ct-mini lb-ph lb-ph-char ct-ph" style="--h:${hash(g.name) % 360}"><span class="lb-ph-ini">${esc(g.name.slice(0, 1).toUpperCase())}</span></span>`}
          <span class="ct-imp-text"><b>${esc(g.name)}</b><span class="muted">${esc([g.handle && g.handle !== g.name ? '@' + g.handle : '', g.job, g.birthday ? '🎂 ' + fmtBirthday(g.birthday) : '', labelNames(g).join(', ')].filter(Boolean).join(' · '))}</span></span>${g.ig ? `<a class="lb-mini ct-imp-open" href="https://www.instagram.com/${esc(encodeURIComponent(g.handle))}/" target="_blank" rel="noopener" title="Open on Instagram">↗</a>` : ''}
          ${social ? `<select class="ct-imp-match" data-ct-change="imp-match" data-rn="${esc(g.rn)}" aria-label="New contact, or add to someone already here"><option value="">New contact</option>${C().people.slice().sort((x, y) => x.name.localeCompare(y.name)).map((o) => `<option value="${esc(o.id)}" ${ex && ex.id === o.id ? 'selected' : ''}>Add to ${esc(o.name)}</option>`).join('')}</select>` : ex ? `<span class="ct-imp-have">already here</span>` : ''}</label>`;
        })
        .join('') || '<p class="muted">Nobody matches.</p>'}${shown.length > 400 ? `<p class="muted">+${shown.length - 400} more</p>` : ''}</div>
      <div class="ct-imp-foot">
        <label class="field"><span>Relation for the ones you import</span><select data-ct-change="imp-rel">${relOpts}</select></label>
      </div>
      <div class="button-row end">${social && !gi.scanned ? `<button class="text-btn" data-ct="imp-src" data-k="${gi.src}">Back</button>` : ''}<button class="text-btn" data-ct="close">${gi.scanned ? 'Close' : 'Cancel'}</button><button class="primary-btn" data-ct="imp-go" ${nPicked ? '' : 'disabled'}>${gi.scanned ? 'Add' : 'Import'} ${nPicked}</button></div>
    </div>`;
  }
  function igGroups(gi) {
    if (gi.src !== 'instagram' || !gi.people.some((g) => g.ig)) return '';
    const ks = IG_STATES.map((x) => [x, gi.people.filter((g) => g.ig === x.k).length]).filter(([, n]) => n);
    return `<div class="lb-chips ct-imp-igf">${ks.map(([x, n]) => `<button class="lb-chip${gi.igf === x.k ? ' on' : ''}" data-ct="imp-igf" data-k="${x.k}"><span class="ct-ig ct-ig-${x.k}">${x.g}</span> ${esc(x.n)} <span class="lb-n">${n}</span></button>`).join('')}</div>`;
  }
  /** Google photo addresses work in <img>; also try to keep a copy in this browser. */
  async function fetchPhoto(url) {
    try {
      const r = await fetch(url, { referrerPolicy: 'no-referrer' });
      if (!r.ok) return null;
      const blob = await r.blob();
      return await fileToPhoto(blob);
    } catch (e) {
      return null;
    }
  }
  async function runImport() {
    const gi = gImport;
    const list = gi.people.filter((g) => gi.picked.has(g.rn));
    let added = 0, updated = 0;
    const photoJobs = [];
    const src = gi.src || 'google';
    const tag = (g) => (src === 'google' ? { rn: g.rn } : { rn: g.rn, username: g.handle, uid: g.uid || undefined, dm: g.dm || undefined });
    list.forEach((g) => {
      const ex = src === 'google' ? existingFor(g) : byId(gi.match[g.rn]);
      const rel = gi.rel === 'auto' ? guessRel(g) : gi.rel;
      if (ex) {
        // fill in what is empty; never overwrite what you typed
        const o = { id: ex.id, [src]: tag(g) };
        if (!ex.job && g.job) o.job = g.job;
        if (!ex.birthday && g.birthday) o.birthday = g.birthday;
        if (!ex.gender && g.gender) o.gender = g.gender;
        if (!ex.emails.length && g.emails.length) o.emails = g.emails;
        if (!ex.phones.length && g.phones.length) o.phones = g.phones;
        if (!ex.notes && g.notes) o.notes = g.notes;
        if (!ex.relations.length) o.relations = [rel];
        if (!photoOf(ex) && g.photo) {
          o.photoUrl = g.photo;
          photoJobs.push([ex.id, g.photo]);
        }
        upsert(o, { noSave: true });
        updated++;
      } else {
        const p = upsert({ name: g.name, relations: [rel], job: g.job, birthday: g.birthday, gender: g.gender, emails: g.emails, phones: g.phones, notes: g.notes, photoUrl: g.photo, [src]: tag(g) }, { noSave: true });
        if (g.photo) photoJobs.push([p.id, g.photo]);
        added++;
      }
    });
    save();
    modal = null;
    showModal();
    ctx.toast(`Imported from ${src === 'google' ? 'Google' : SOCIAL[src].n}: ${added} added${updated ? `, ${updated} filled in` : ''}.`);
    // copy pictures into this browser in the background (falls back to the Google address)
    for (const [id, url] of photoJobs) {
      const data = await fetchPhoto(url);
      if (data) await putPhoto(id, data);
    }
    if (photoJobs.length && onPage()) paint();
  }

  // ---------- Discord and Instagram (from their data exports, or a pasted list) ----------
  const SOCIAL = {
    discord: {
      n: 'Discord',
      what: 'Discord friends',
      steps: `<li>In Discord open <b>User Settings → Data &amp; Privacy → Request all of my data</b>. You only need <b>Account</b> ticked.</li><li>Discord emails a download link, usually within a day or two (it can take up to 30 days).</li><li>Pick the downloaded <b>package.zip</b> here, or just the <b>Account/user.json</b> file from inside it.</li>`,
      paste: 'Or paste usernames, one per line (from your friends list)',
      accept: '.zip,.json',
    },
    instagram: {
      n: 'Instagram',
      what: 'Instagram followers and following',
      steps: `<li>In Instagram open <b>Accounts Center → Your information and permissions → Download your information</b>.</li><li>Choose <b>Some of your information → Followers and following</b>, format <b>JSON</b> (HTML works too), date range <b>All time</b>.</li><li>Instagram emails a link, usually within minutes to a few hours. Pick the downloaded <b>.zip</b> here, or the <b>followers_1</b> and <b>following</b> files from inside it.</li>`,
      paste: 'Or paste usernames, one per line',
      accept: '.zip,.json,.html,.htm',
    },
  };
  function openImport(src) {
    if (src === 'google') return loadGoogle();
    if (src === 'instagram' && hasPane()) return igScan();
    gImport = { src, stage: 'file', loading: false, error: '', people: [], groups: {}, picked: new Set(), q: '', rel: 'auto', update: true, paste: '' };
    showModal();
  }
  function sourceChooserHtml() {
    const b = (k, n, d) => `<button data-ct="imp-src" data-k="${k}"><b>${n}</b><span>${d}</span></button>`;
    return `<div class="ct-import"><h3>Import contacts</h3>
      <div class="ct-imp-src">
        ${window.HT_PHONE ? '' : b('google', 'Google Contacts', 'Names, photos, birthdays, jobs, emails and phones. Signs in with Google.')}
        ${b('discord', 'Discord friends', 'From your Discord data package: names and avatars. Or paste usernames.')}
        ${b('instagram', 'Instagram', 'Who follows back, who doesn\'t, and who unfollowed since your last import.')}
      </div>
      <p class="muted ct-small">Discord and Instagram have no way for an app like this to read your friends directly, so they come from the data export each one lets you download. Nothing is sent anywhere: the file is read in this browser.</p>
      <div class="button-row end"><button class="text-btn" data-ct="close">Cancel</button></div></div>`;
  }
  function socialFileHtml() {
    const gi = gImport;
    const s = SOCIAL[gi.src];
    return `<div class="ct-import"><h3>Import ${esc(s.what)}</h3>
      <ol class="ct-imp-steps">${s.steps}</ol>
      <div class="ct-imp-file"><input type="file" multiple accept="${s.accept}" data-ct-change="imp-file" aria-label="${esc(s.n)} export file"></div>
      ${gi.loading ? `<p class="ct-loading">Reading the file…</p>` : ''}
      ${gi.error ? `<p class="hint overdue">${esc(gi.error)}</p>` : ''}
      <label class="field"><span>${esc(s.paste)}</span><textarea class="ct-imp-paste" data-ct-change="imp-paste" placeholder="${gi.src === 'instagram' ? 'maya.ortiz\njonas_k' : 'mayaortiz\njonas.k'}">${esc(gi.paste || '')}</textarea></label>
      <div class="button-row end"><button class="text-btn" data-ct="imp-back">Back</button><button class="secondary-btn" data-ct="imp-paste-go">Use pasted list</button></div></div>`;
  }

  // A small zip reader (stored and deflated entries, zip64 too) so big exports never have to be unpacked by hand.
  async function zipEntries(file) {
    const tail = Math.min(file.size, 66000 + 22);
    const end = new DataView(await file.slice(file.size - tail).arrayBuffer());
    let e = -1;
    for (let i = end.byteLength - 22; i >= 0; i--) if (end.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('That file is not a zip.');
    let count = end.getUint16(e + 10, true), size = end.getUint32(e + 12, true), off = end.getUint32(e + 16, true);
    if (off === 0xffffffff || count === 0xffff) {
      const loc = e - 20;
      if (loc >= 0 && end.getUint32(loc, true) === 0x07064b50) {
        const z64 = Number(end.getBigUint64(loc + 8, true));
        const r = new DataView(await file.slice(z64, z64 + 56).arrayBuffer());
        count = Number(r.getBigUint64(32, true));
        size = Number(r.getBigUint64(40, true));
        off = Number(r.getBigUint64(48, true));
      }
    }
    const cd = new DataView(await file.slice(off, off + size).arrayBuffer());
    const dec = new TextDecoder();
    const out = [];
    let p = 0;
    for (let n = 0; n < count && p + 46 <= cd.byteLength; n++) {
      if (cd.getUint32(p, true) !== 0x02014b50) break;
      const method = cd.getUint16(p + 10, true);
      let csize = cd.getUint32(p + 20, true), usize = cd.getUint32(p + 24, true);
      const nl = cd.getUint16(p + 28, true), xl = cd.getUint16(p + 30, true), cl = cd.getUint16(p + 32, true);
      let lho = cd.getUint32(p + 42, true);
      const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nl));
      // zip64 sizes and offset live in extra field 0x0001
      let x = p + 46 + nl;
      const xe = x + xl;
      while (x + 4 <= xe) {
        const id = cd.getUint16(x, true), len = cd.getUint16(x + 2, true);
        if (id === 1) {
          let q = x + 4;
          if (usize === 0xffffffff) (usize = Number(cd.getBigUint64(q, true))), (q += 8);
          if (csize === 0xffffffff) (csize = Number(cd.getBigUint64(q, true))), (q += 8);
          if (lho === 0xffffffff) lho = Number(cd.getBigUint64(q, true));
        }
        x += 4 + len;
      }
      out.push({ name, method, csize, lho });
      p = xe + cl;
    }
    const read = async (en) => {
      const h = new DataView(await file.slice(en.lho, en.lho + 30).arrayBuffer());
      const start = en.lho + 30 + h.getUint16(26, true) + h.getUint16(28, true);
      const blob = file.slice(start, start + en.csize);
      if (en.method === 0) return blob.text();
      if (en.method !== 8) throw new Error('This zip uses a packing method the app cannot read. Unzip it and pick the file inside instead.');
      if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot unzip files. Unzip it and pick the file inside instead.');
      return new Response(blob.stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    };
    return out.filter((x) => !x.name.endsWith('/')).map((x) => ({ name: x.name, text: () => read(x) }));
  }
  /** Files picked (zips opened up) as [{name, text()}]. */
  async function exportFiles(files) {
    const out = [];
    for (const f of files) {
      if (/\.zip$/i.test(f.name) || f.type === 'application/zip') out.push(...(await zipEntries(f)));
      else out.push({ name: f.name, text: () => f.text() });
    }
    return out;
  }
  const baseName = (n) => n.split('/').pop().toLowerCase();
  function parseDiscord(json) {
    const rel = (json && json.relationships) || [];
    return rel
      .filter((r) => r && (r.type === 1 || r.type === 'FRIEND') && r.user)
      .map((r) => {
        const u = r.user;
        const handle = u.username + (u.discriminator && u.discriminator !== '0' ? '#' + u.discriminator : '');
        return {
          rn: 'discord:' + (u.id || u.username),
          name: String(r.nickname || u.global_name || u.username || '').trim(),
          handle,
          photo: u.avatar && u.id ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.${String(u.avatar).startsWith('a_') ? 'gif' : 'png'}?size=256` : '',
          uid: u.id || '',
        };
      })
      .filter((x) => x.name);
  }
  /** Instagram usernames (-> follow time, seconds) from a followers/following file, JSON or HTML. */
  function igNames(text) {
    const out = [];
    const when = {};
    const fromHref = (h) => ((String(h || '').match(/instagram\.com\/(?:_u\/)?([A-Za-z0-9._]+)/) || [])[1] || '');
    try {
      const j = JSON.parse(text);
      const walk = (v) => {
        if (Array.isArray(v)) return v.forEach(walk);
        if (!v || typeof v !== 'object') return;
        if (Array.isArray(v.string_list_data)) {
          const s = v.string_list_data[0] || {};
          const u = s.value || fromHref(s.href) || v.title;
          if (u) {
            out.push(u);
            if (s.timestamp) when[String(u).toLowerCase()] = +s.timestamp;
          }
          return;
        }
        Object.values(v).forEach(walk);
      };
      walk(j);
    } catch (e) {
      const re = /href="(https?:\/\/(?:www\.)?instagram\.com\/[^"]+)"/g;
      let m;
      while ((m = re.exec(text))) {
        const u = fromHref(m[1]);
        if (u) out.push(u);
      }
    }
    return new Map(out.map((u) => u.toLowerCase()).filter((u) => !['accounts', 'explore', 'p', 'reel', 'stories', 'direct'].includes(u)).map((u) => [u, when[u] || 0]));
  }
  async function readSocial(files) {
    const gi = gImport;
    gi.loading = true;
    gi.error = '';
    showModal();
    try {
      const all = await exportFiles(files);
      let people = [];
      if (gi.src === 'discord') {
        const f = all.find((x) => /(^|\/)account\/user\.json$/i.test(x.name)) || all.find((x) => baseName(x.name) === 'user.json') || (all.length === 1 && /\.json$/i.test(all[0].name) ? all[0] : null);
        if (!f) throw new Error('No Account/user.json in that file. Pick the package.zip Discord sent, or the user.json inside its Account folder.');
        let json;
        try {
          json = JSON.parse(await f.text());
        } catch (e) {
          throw new Error(`${f.name} is not readable JSON.`);
        }
        if (!Array.isArray(json.relationships)) throw new Error('That user.json has no friends list in it. Make sure Account was ticked when you asked Discord for your data.');
        people = parseDiscord(json);
        if (!people.length) throw new Error('No friends found in that Discord package.');
        // direct-message channels: messages/c<id>/channel.json lists both people
        const myId = json.id;
        for (const f of all.filter((x) => /(^|\/)messages\/c?\d+\/channel\.json$/i.test(x.name))) {
          try {
            const ch = JSON.parse(await f.text());
            if (!ch || !(ch.type === 1 || ch.type === 'DM') || !Array.isArray(ch.recipients)) continue;
            const other = ch.recipients.map((r) => (r && r.id) || r).find((r) => r && r !== myId);
            const g = people.find((x) => x.uid && x.uid === other);
            if (g && ch.id) g.dm = String(ch.id);
          } catch (e) {}
        }
      } else {
        const fol = all.filter((x) => /^followers(_\d+)?\.(json|html?)$/.test(baseName(x.name)));
        const ing = all.filter((x) => /^following\.(json|html?)$/.test(baseName(x.name)));
        if (!fol.length || !ing.length) throw new Error(`Need both your followers and following lists (followers_1 and following in connections → followers_and_following). Found ${fol.length ? 'followers' : 'no followers file'} and ${ing.length ? 'following' : 'no following file'}.`);
        const followers = new Map();
        for (const f of fol) igNames(await f.text()).forEach((t, u) => followers.set(u, t));
        const following = new Map();
        for (const f of ing) igNames(await f.text()).forEach((t, u) => following.set(u, t));
        if (!followers.size && !following.size) throw new Error('Those files have no usernames in them.');
        people = igPeople(followers, following);
      }
      setSocialPeople(people);
    } catch (e) {
      gi.error = e.message || String(e);
    }
    gi.loading = false;
    if (modal && modal.kind === 'import') showModal();
  }
  /** Snapshot + the account list (grouped by follow state) for the pick list. */
  function igPeople(followers, following, names) {
    const gi = gImport;
    const rec = igRecord(followers, following);
    const U = igData().users;
    if (names) names.forEach((n, u) => U[u] && n && (U[u].n = n));
    save(true);
    const people = Object.keys(U)
      .sort()
      .map((u) => ({ rn: 'instagram:' + u, name: U[u].n || u, handle: u, photo: '', ig: igUnfollowed(U[u]) ? 'unfollowed' : igState(U[u]) }));
    const n = (k) => people.filter((g) => g.ig === k).length;
    const c = rec.ch;
    const since = rec.first || !rec.prev ? '' : [c.f0.length && `${c.f0.length} unfollowed you`, c.f1.length && `${c.f1.length} new follower${c.f1.length > 1 ? 's' : ''}`, c.i0.length && `${c.i0.length} you unfollowed`, c.i1.length && `${c.i1.length} you followed`].filter(Boolean).join(', ') || 'no changes';
    gi.note = `${followers.size} followers, ${following.size} following, ${n('mutual')} mutual.${since ? ` Since ${fmtWhen(rec.prev)}: ${since}.` : ''}`;
    gi.igf = c.f0.length ? 'unfollowed' : n('theynot') ? 'theynot' : 'mutual';
    return people;
  }
  // ---------- Instagram scan through the Equerry extension (reads your lists while signed in) ----------
  function igScan() {
    modal = { kind: 'import', back: [] };
    gImport = { src: 'instagram', stage: 'scan', scan: { kind: 'followers', n: 0 }, error: '', people: [], groups: {}, picked: new Set(), q: '', rel: 'auto', paste: '' };
    showModal();
    window.postMessage({ htIg: 'scan' }, location.origin);
  }
  window.addEventListener('message', (ev) => {
    if (ev.source !== window || !ev.data || !ev.data.htIg || typeof ev.data.htIg !== 'object') return;
    const m = ev.data.htIg;
    const gi = gImport && gImport.stage === 'scan' ? gImport : null;
    if (m.type === 'ig-progress' && gi) {
      gi.scan = { kind: m.kind, n: m.n == null ? gi.scan.n : m.n, wait: m.wait || 0 };
      if (modal && modal.kind === 'import') showModal();
    } else if (m.type === 'ig-error') {
      if (gi) {
        gi.error = m.error || 'The scan stopped.';
        if (modal && modal.kind === 'import') showModal();
      } else ctx.toast(m.error || 'Instagram scan stopped.');
    } else if (m.type === 'ig-result' && Array.isArray(m.followers) && Array.isArray(m.following)) {
      if (!gImport || gImport.src !== 'instagram') gImport = { src: 'instagram', people: [], groups: {}, picked: new Set(), q: '', rel: 'auto', paste: '' };
      const clean = (a) => a.filter((x) => Array.isArray(x) && /^[A-Za-z0-9._]+$/.test(String(x[0] || ''))).map((x) => [String(x[0]).toLowerCase(), String(x[1] || '').slice(0, 80)]);
      const fol = clean(m.followers), ing = clean(m.following);
      const names = new Map(fol.concat(ing));
      gImport.scanned = true;
      setSocialPeople(igPeople(new Map(fol.map((x) => [x[0], 0])), new Map(ing.map((x) => [x[0], 0])), names));
      if (modal && modal.kind === 'import') showModal();
      if (onPage()) paint();
    }
  });
  function setSocialPeople(list) {
    const gi = gImport;
    const seen = new Set();
    gi.people = list
      .filter((x) => !seen.has(x.rn) && seen.add(x.rn))
      .map((x) => Object.assign({ job: '', birthday: '', gender: '', emails: [], phones: [], notes: '', labels: [] }, x));
    gi.stage = 'pick';
    gi.picked = new Set();
    gi.match = {};
    // everyone is ticked: new people are added, people already here just get the handle
    gi.people.forEach((g) => {
      const ex = existingFor(g) || (g.ig && g.ig !== 'mutual' ? null : guessPerson(g.handle));
      gi.match[g.rn] = ex ? ex.id : '';
      const has = ex && socialsOf(ex).some((s) => s.k === 'instagram' && String(s.h || '').toLowerCase() === g.handle);
      if (!g.ig || (g.ig === 'mutual' && !has && !gi.scanned)) gi.picked.add(g.rn);
    });
  }
  /** A contact whose name is clearly in a username (mayaortiz, maya.ortiz95 -> Maya Ortiz). */
  function guessPerson(handle) {
    const u = String(handle || '').toLowerCase().replace(/[^a-z]/g, '');
    if (u.length < 4) return null;
    const hits = C().people.filter((p) => {
      const parts = p.name.toLowerCase().split(/\s+/).map((x) => x.replace(/[^a-z]/g, '')).filter((x) => x.length >= 3);
      return parts.length >= 2 ? parts.every((x) => u.includes(x)) : parts.length === 1 && u === parts[0];
    });
    return hits.length === 1 ? hits[0] : null;
  }
  function usePaste() {
    const gi = gImport;
    const names = String(gi.paste || '')
      .split(/[\n,;]+/)
      .map((x) => x.trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/\/.*$/, ''))
      .filter(Boolean);
    if (!names.length) {
      gi.error = 'Paste at least one username.';
      return showModal();
    }
    gi.error = '';
    setSocialPeople(names.map((u) => ({ rn: gi.src + ':' + u.toLowerCase(), name: u, handle: u, photo: '' })));
    showModal();
  }

  // ---------- modal plumbing ----------
  function showModal() {
    let wrap = document.querySelector('.ct-modal');
    if (!modal) {
      if (wrap) wrap.remove();
      return;
    }
    let html = '';
    if (modal.kind === 'detail') {
      const p = byId(modal.id);
      if (!p) {
        modal = null;
        return showModal();
      }
      html = (modal.chat ? `<div class="ct-chatbar"><button class="text-btn" data-ct="dm" data-id="${esc(p.id)}" data-s="${esc(modal.chat)}" title="Open the chat again">↻</button><button class="text-btn" data-ct="dm-end" title="Close the chat" aria-label="Close the chat">✕</button></div>` : '') + detailHtml(p);
    } else if (modal.kind === 'edit') html = editHtml(modal.draft);
    else if (modal.kind === 'import') html = importHtml();
    else if (modal.kind === 'relations') html = relationsHtml();
    else if (modal.kind === 'interests') html = interestsHtml();
    else if (modal.kind === 'locations') html = locationsHtml();
    else if (modal.kind === 'skills') html = skillsHtml();
    else if (modal.kind === 'weights') html = weightsHtml();
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'modal-backdrop ct-modal';
      wrap.innerHTML = '<div class="modal" role="dialog" aria-modal="true"></div>';
      wrap.addEventListener('mousedown', (e) => {
        if (e.target === wrap) closeModal();
      });
      document.body.appendChild(wrap);
    }
    wrap.classList.toggle('ct-split', !!(modal.kind === 'detail' && modal.chat));
    wrap.classList.toggle('ct-pane', !!(modal.kind === 'detail' && modal.chat && modal.pane));
    const box = wrap.querySelector('.modal');
    const same = box.dataset.key === modal.kind + ':' + (modal.id || '');
    const top = box.scrollTop;
    box.className = `modal ct-modal-${modal.kind}`;
    box.dataset.key = modal.kind + ':' + (modal.id || '');
    box.innerHTML = html;
    box.scrollTop = same ? top : 0; // keep the scroll while scoring stats
    if (modal.kind === 'edit') wireEdit(box);
  }
  function closeModal() {
    if (modal && modal.kind === 'edit') {
      modal = modal.ret && byId(modal.ret) ? { kind: 'detail', id: modal.ret, back: modal.back } : null;
      showModal();
      if (!modal && onPage()) paint();
      return;
    }
    modal = null;
    showModal();
    if (onPage()) paint();
  }
  const onPage = () => !!document.querySelector('.contacts-page');
  function refreshAll() {
    if (onPage()) paint();
    if (modal && modal.kind !== 'edit') showModal();
  }
  function touch(p) {
    p.updated = Date.now();
    save(true);
    refreshAll();
  }

  // ---------- handlers ----------
  // off -> only these (blue) -> hide these (red) -> off
  function cycleFilter(key, v) {
    const inc = ui[key].some((x) => sameRel(x, v));
    const exc = ui['x' + key].some((x) => sameRel(x, v));
    ui[key] = ui[key].filter((x) => !sameRel(x, v));
    ui['x' + key] = ui['x' + key].filter((x) => !sameRel(x, v));
    if (!inc && !exc) ui[key].push(v);
    else if (inc) ui['x' + key].push(v);
  }
  function handleClick(el) {
    const a = el.dataset.ct;
    const k = el.dataset.k;
    const cur = modal && modal.kind === 'detail' ? byId(modal.id) : null;
    const toggle = (arr, v) => (arr.includes(v) ? arr.filter((x) => x !== v) : arr.concat(v));
    switch (a) {
      case 'add':
        modal = null;
        openEdit(null);
        break;
      case 'examples':
        addExamples();
        save();
        break;
      case 'import':
        modal = { kind: 'import', back: [] };
        gImport = { stage: 'choose' };
        showModal();
        break;
      case 'imp-src':
        modal = { kind: 'import', back: [] };
        openImport(k);
        break;
      case 'imp-back':
        gImport = { stage: 'choose' };
        showModal();
        break;
      case 'imp-paste-go':
        if (gImport) {
          const t = document.querySelector('[data-ct-change="imp-paste"]');
          if (t) gImport.paste = t.value;
          usePaste();
        }
        break;
      case 'import-retry':
        gTok = null;
        loadGoogle();
        break;
      case 'imp-all':
      case 'imp-none':
        importShown().forEach((g) => (a === 'imp-all' ? gImport.picked.add(g.rn) : gImport.picked.delete(g.rn)));
        showModal();
        break;
      case 'imp-go':
        runImport();
        break;
      case 'rel':
      case 'gender':
      case 'dist':
      case 'like':
      case 'skill':
      case 'loc':
      case 'igf':
        cycleFilter({ rel: 'rels', gender: 'genders', dist: 'dists', like: 'likes', skill: 'skills', loc: 'locs', igf: 'igs' }[a], k);
        paint();
        break;
      case 'interests':
        modal = { kind: 'interests', back: [] };
        showModal();
        break;
      case 'locations':
        modal = { kind: 'locations', back: [] };
        showModal();
        break;
      case 'skills':
        modal = { kind: 'skills', back: [] };
        showModal();
        break;
      case 'del-skill-tag':
        deleteSkill(+el.dataset.n);
        showModal();
        paint();
        break;
      case 'del-loc-tag':
        deleteLocation(+el.dataset.n);
        showModal();
        paint();
        break;
      case 'del-loc':
        if (cur) {
          cur.locations = cur.locations.filter((t) => !sameRel(t, k));
          touch(cur);
        }
        break;
      case 'del-skill':
        if (cur) {
          cur.skills = cur.skills.filter((t) => !sameRel(t, k));
          touch(cur);
        }
        break;
      case 'add-loc-e': {
        syncDraft(el.closest('form'));
        const n = (modal.draft._new_locations || '').trim();
        if (n) {
          const t = locName(n);
          if (!hasRel(modal.draft.locations, t)) modal.draft.locations.push(t);
          modal.draft._new_locations = '';
          save(true);
        }
        redrawEdit('new_locations');
        break;
      }
      case 'weights': {
        const back = modal && modal.kind === 'detail' ? modal.back.concat(modal.id) : [];
        modal = { kind: 'weights', back };
        showModal();
        break;
      }
      case 'weights-reset':
        C().weights = Object.assign({}, DEFAULT_WEIGHTS);
        save(true);
        showModal();
        paint();
        break;
      case 'del-int-tag':
        deleteInterest(+el.dataset.n);
        showModal();
        paint();
        break;
      case 'del-int':
        if (cur) {
          cur[el.dataset.list] = cur[el.dataset.list].filter((t) => !sameRel(t, k));
          touch(cur);
        }
        break;
      case 'add-int-likes':
      case 'add-int-dislikes': {
        const key = a.slice(8);
        syncDraft(el.closest('form'));
        const n = (modal.draft['_new_' + key] || '').trim();
        if (n) {
          const t = interestName(n);
          if (!hasRel(modal.draft[key], t)) modal.draft[key].push(t);
          const other = key === 'likes' ? 'dislikes' : 'likes';
          modal.draft[other] = modal.draft[other].filter((x) => !sameRel(x, t));
          modal.draft['_new_' + key] = '';
          save(true);
        }
        redrawEdit('new_' + key);
        break;
      }
      case 'edge':
        ui.edges = toggle(ui.edges, k);
        keepUi();
        drawGraph();
        break;
      case 'zoom':
        if (k === 'fit') {
          gView = null;
          const svg = document.querySelector('.ct-graph');
          if (svg) svg.setAttribute('viewBox', viewBoxStr());
        } else zoomAt(k === 'in' ? 1 / 1.3 : 1.3);
        break;
      case 'graph-reset':
        gView = null;
        gPos.clear();
        laidOut = '';
        savePos();
        paint();
        break;
      case 'dir':
        ui.dir = ui.dir === 'desc' ? 'asc' : 'desc';
        keepUi();
        paint();
        break;
      case 'sort-col':
        if (ui.sort === k) ui.dir = ui.dir === 'desc' ? 'asc' : 'desc';
        else {
          ui.sort = k;
          ui.dir = defaultDir(k);
        }
        keepUi();
        paint();
        break;
      case 'clear':
        Object.assign(ui, { q: '', rels: [], genders: [], dists: [], locs: [], skills: [], likes: [], igs: [], xrels: [], xgenders: [], xdists: [], xlocs: [], xskills: [], xlikes: [], xigs: [] });
        paint();
        break;
      case 'view':
        ui.view = k;
        keepUi();
        paint();
        break;
      case 'size':
        ui.size = k;
        keepUi();
        paint();
        break;
      case 'relations':
        modal = { kind: 'relations', back: [] };
        showModal();
        break;
      case 'open':
        openDetail(el.dataset.id, !!el.closest('.ct-modal'));
        break;
      case 'jump':
        openDetail(el.dataset.id, !!el.closest('.ct-modal'));
        break;
      case 'back': {
        const back = modal.back.slice();
        let id = back.pop();
        while (id && !byId(id)) id = back.pop();
        modal = id ? { kind: 'detail', id, back } : null;
        showModal();
        break;
      }
      case 'close':
        // the score window opened from a contact goes back to it
        if (modal && modal.kind === 'weights' && modal.back.length && byId(modal.back[modal.back.length - 1])) {
          const back = modal.back.slice();
          modal = { kind: 'detail', id: back.pop(), back };
          showModal();
          paint();
          break;
        }
        modal = null;
        showModal();
        paint();
        break;
      case 'cancel':
        closeModal();
        break;
      case 'edit':
        if (cur) openEdit(cur.id);
        break;
      case 'delete':
        if (cur && confirm(`Delete ${cur.name}? Their links to other contacts go too.`)) {
          const back = modal.back.filter((x) => x !== cur.id);
          remove(cur.id);
          let id = back.pop();
          while (id && !byId(id)) id = back.pop();
          modal = id ? { kind: 'detail', id, back } : null;
          showModal();
        }
        break;
      case 'stat':
        if (cur) {
          const n = +el.dataset.n;
          if (cur.stats[k] === n) delete cur.stats[k];
          else cur.stats[k] = n;
          touch(cur);
        }
        break;
      case 'dm': {
        const p = byId(el.dataset.id);
        if (p) openDm(p, el.dataset.s);
        break;
      }
      case 'dm-end':
        endDm();
        break;
      case 'del-soc':
        if (cur) {
          delSocial(cur, el.dataset.s);
          if (modal.chat === el.dataset.s) delete modal.chat;
          touch(cur);
        }
        break;
      case 'talked': {
        const p = byId(el.dataset.id);
        if (p) {
          p.lastContact = today();
    noteTalk(p);
          touch(p);
          ctx.toast(`Logged: talked to ${p.name} today.`);
        }
        break;
      }
      case 'sort-touch':
        ui.sort = 'touch';
        ui.dir = 'desc';
        keepUi();
        paint();
        break;
      case 'ig-rel':
        if (cur) {
          cur.relations = (k === 'estranged' ? cur.relations.filter((r) => !sameRel(r, 'friend')) : cur.relations).concat(k);
          touch(cur);
        }
        break;
      case 'ig-scan':
        if (!hasPane()) {
          ctx.toast('Scanning needs the Equerry extension (habit-tracker/extension).');
          break;
        }
        igScan();
        break;
      case 'ig-list':
        if (igData()) {
          modal = { kind: 'import', back: [] };
          gImport = { src: 'instagram', scanned: true, people: [], groups: {}, picked: new Set(), q: '', rel: 'auto', paste: '' };
          const U = igData().users;
          setSocialPeople(Object.keys(U).sort().map((u) => ({ rn: 'instagram:' + u, name: U[u].n || u, handle: u, photo: '', ig: igUnfollowed(U[u]) ? 'unfollowed' : igState(U[u]) })));
          const sn = igData().snaps || [];
          const last = sn[sn.length - 1];
          gImport.note = last ? `${last.fol} followers, ${last.ing} following · ${fmtWhen(last.d)}.` : '';
          gImport.igf = gImport.people.some((g) => g.ig === 'unfollowed') ? 'unfollowed' : 'theynot';
          showModal();
        }
        break;
      case 'imp-igf':
        if (gImport) {
          gImport.igf = k;
          showModal();
        }
        break;
      case 'toggle-rel':
        if (cur) {
          cur.relations = hasRel(cur.relations, k) ? cur.relations.filter((r) => !sameRel(r, k)) : cur.relations.concat(k);
          touch(cur);
        }
        break;
      case 'del-item':
        if (cur) {
          cur[el.dataset.list].splice(+el.dataset.n, 1);
          touch(cur);
        }
        break;
      case 'unlink':
        if (cur) {
          unlinkPair(cur, byId(el.dataset.id) || { id: el.dataset.id, links: [] });
          touch(cur);
        }
        break;
      // edit form buttons
      case 'add-rel': {
        const form = el.closest('form');
        syncDraft(form);
        const n = (modal.draft._newrel || '').trim();
        if (n) {
          const key = normRel(n);
          if (!isBuiltIn(key) && !hasRel(C().relations, key)) C().relations.push(key);
          if (!hasRel(modal.draft.relations, key)) modal.draft.relations.push(key);
          save(true);
        }
        redrawEdit('newrel');
        break;
      }
      case 'e-link': {
        syncDraft(el.closest('form'));
        if (modal.draft._linkto) modal.draft.links.push({ id: modal.draft._linkto, rel: modal.draft._linkrel || 'friend' });
        redrawEdit();
        break;
      }
      case 'e-unlink':
        syncDraft(el.closest('form'));
        modal.draft.links.splice(+el.dataset.n, 1);
        redrawEdit();
        break;
      case 'photo-remove':
        syncDraft(el.closest('form'));
        modal.draft._photoData = '';
        modal.draft._photo = '';
        modal.draft.photoUrl = '';
        redrawEdit();
        break;
      case 'del-rel':
        deleteRel(+el.dataset.n);
        showModal();
        paint();
        break;
      default:
        break;
    }
  }

  function handleChange(el) {
    const k = el.dataset.ctChange;
    if (k === 'q') {
      ui.q = el.value;
      paint();
    } else if (k === 'sort') {
      ui.sort = el.value;
      ui.dir = defaultDir(el.value);
      keepUi();
      paint();
    } else if (k === 'imp-q' && gImport) {
      gImport.q = el.value;
      showModal();
      const i = document.querySelector('[data-ct-change="imp-q"]');
      if (i) {
        i.focus();
        i.setSelectionRange(i.value.length, i.value.length);
      }
    } else if (k === 'imp-pick' && gImport) {
      if (el.checked) gImport.picked.add(el.value);
      else gImport.picked.delete(el.value);
      const b = document.querySelector('[data-ct="imp-go"]');
      const n = gImport.people.filter((g) => gImport.picked.has(g.rn)).length;
      if (b) {
        b.textContent = `${gImport.scanned ? 'Add' : 'Import'} ${n}`;
        b.disabled = !n;
      }
    } else if (k === 'imp-file' && gImport) {
      const t = document.querySelector('[data-ct-change="imp-paste"]');
      if (t) gImport.paste = t.value;
      if (el.files && el.files.length) readSocial(Array.from(el.files));
    } else if (k === 'imp-match' && gImport && gImport.match) {
      gImport.match[el.dataset.rn] = el.value;
    } else if (k === 'imp-paste' && gImport) {
      gImport.paste = el.value;
    } else if (k === 'imp-rel' && gImport) {
      gImport.rel = el.value;
    } else if (k === 'weight') {
      C().weights[el.dataset.k] = +el.value;
      save(true);
      if (onPage()) paint();
    } else if (k === 'every' || k === 'last-contact') {
      const cur = modal && modal.kind === 'detail' ? byId(modal.id) : null;
      if (cur) {
        if (k === 'every') {
          if (el.value === '') delete cur.every;
          else cur.every = +el.value;
        } else {
          cur.lastContact = /^\d{4}-\d{2}-\d{2}$/.test(el.value) && el.value <= today() ? el.value : '';
          noteTalk(cur);
        }
        touch(cur);
      }
    } else if (k === 'distance') {
      const cur = modal && modal.kind === 'detail' ? byId(modal.id) : null;
      if (cur) {
        cur.distance = normDist(el.value);
        touch(cur);
      }
    }
  }

  // ---------- examples ----------
  function addExamples() {
    const y = (n) => S.addDays(today(), -Math.round(n * 365.25));
    const mk = (o) => upsert(o, { noSave: true });
    const bday = (age, inDaysN) => {
      const d = S.parseKey(S.addDays(today(), inDaysN));
      return `${d.getFullYear() - age}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const a = mk({ name: 'Maya Ortiz', relations: ['friend'], job: 'Marine biologist', gender: 'Female', birthday: bday(29, 9), stats: { kindness: 9, usefulness: 6, sociability: 8, intelligence: 9, eq: 8, initiative: 7, wealth: 4, whimsy: 9, integrity: 9, curiosity: 10, resilience: 7, openness: 9, reliability: 8 }, events: [{ date: y(3).slice(0, 7), text: 'Moved to the coast for her research post' }, { date: y(11).slice(0, 4), text: 'We met at a climbing gym' }], achievements: [{ date: y(1), text: 'Published her first paper on kelp forests' }, { date: y(5).slice(0, 4), text: 'Freediving certificate' }] });
    const b = mk({ name: 'Tom Ortiz', relations: ['friend'], job: 'Carpenter', gender: 'Male', birthday: '--03-14', age: 33, stats: { kindness: 8, usefulness: 9, sociability: 5, intelligence: 7, eq: 6, initiative: 8, wealth: 5, whimsy: 4, integrity: 9, reliability: 10 }, achievements: [{ date: y(2).slice(0, 4), text: 'Built his own workshop' }] });
    const c = mk({ name: 'Ruth Hale', relations: ['employer'], job: 'Head of the lab', gender: 'Female', age: 52, stats: { kindness: 5, usefulness: 9, intelligence: 9, eq: 5, initiative: 9, wealth: 8, integrity: 7, reliability: 8 }, events: [{ date: y(2).slice(0, 7), text: 'Hired me' }] });
    const d = mk({ name: 'Sam Patel', relations: ['colleague', 'friend'], job: 'Lab technician', gender: 'Non-binary', birthday: bday(26, 40), stats: { kindness: 8, usefulness: 7, sociability: 9, whimsy: 8, curiosity: 7, reliability: 6 } });
    const e = mk({ name: 'Grandma Ilse', relations: ['family'], job: 'Retired teacher', gender: 'Female', birthday: bday(84, 2), stats: { kindness: 10, eq: 9, resilience: 10, integrity: 10, wealth: 5, whimsy: 7 }, events: [{ date: '1962', text: 'Moved countries on her own at 20' }], achievements: [{ date: '1990', text: 'Teacher of the year' }] });
    const f = mk({ name: 'Victor Crane', relations: ['antagonist'], job: 'Landlord', gender: 'Male', age: 47, stats: { kindness: 2, usefulness: 3, integrity: 2, wealth: 9, reliability: 3 }, events: [{ date: y(1).slice(0, 7), text: 'Kept the deposit without a reason' }] });
    const set = (p, likes, dislikes, distance) => upsert({ id: p.id, likes, dislikes, distance }, { noSave: true });
    set(a, ['Climbing', 'Ocean', 'Jazz', 'Dogs'], ['Smoking'], 'city');
    set(b, ['Woodwork', 'Climbing', 'Football'], ['Jazz'], 'town');
    set(c, ['Politics', 'Golf'], ['Dogs', 'Small talk'], 'city');
    set(d, ['Jazz', 'Board games', 'Dogs'], ['Golf'], 'city');
    set(e, ['Gardening', 'Board games'], ['Smoking', 'Politics'], 'abroad');
    set(f, ['Golf', 'Smoking'], ['Dogs'], 'neighbour');
    linkPair(a, b, 'family');
    linkPair(c, d, 'employee'); // Sam is Ruth's employee
    linkPair(a, d, 'friend');
    linkPair(e, a, 'family');
    linkPair(e, b, 'family');
    linkPair(f, b, 'antagonist');
    linkPair(c, f, 'friend');
    const g = mk({ name: 'Leo Brandt', relations: ['estranged'], job: 'Sound engineer', gender: 'Male', age: 31, distance: 'abroad', likes: ['Jazz', 'Climbing', 'Football'], dislikes: ['Golf'], stats: { kindness: 7, sociability: 8, whimsy: 8, reliability: 4, integrity: 6 }, events: [{ date: y(4).slice(0, 4), text: 'Moved abroad; we stopped talking' }] });
    linkPair(g, b, 'estranged');
  }

  // ---------- AI ----------
  function summaryForAI() {
    const c = C();
    if (!c.people.length) return { contacts: 0, note: 'No contacts yet.' };
    const ps = c.people.slice().sort((a, b) => (b.updated || 0) - (a.updated || 0)).slice(0, 200);
    return {
      stats_scale: '1-10 per stat: ' + STATS.map((s) => s.k).join(', '),
      relationship_score: 'sqrt(nice x useful), 1-10. nice = weighted ' + STATS.filter((s) => s.g === 'nice').map((s) => s.k + ' ' + C().weights[s.k]).join(', ') + '; useful = weighted ' + STATS.filter((s) => s.g === 'useful').map((s) => s.k + ' ' + C().weights[s.k]).join(', ') + ` + ${SKILL_LIFT} per skill (max +${SKILL_MAX}). The person wants friends who are both useful and nice; people sorted best first`,
      skill_tags: C().skills,
      interest_tags: C().interests,
      relations: allRelations().map(relName),
      birthdays_next_30_days: c.people
        .map((p) => ({ p, d: daysToBirthday(p) }))
        .filter((x) => x.d != null && x.d <= 30)
        .sort((x, y) => x.d - y.d)
        .map(({ p, d }) => ({ name: p.name, in_days: d, turns: /^\d{4}/.test(p.birthday) ? ageOf(p, S.addDays(today(), d)) : undefined })),
      people: ps.map((p) => {
        const o = { id: p.id, name: p.name };
        if (p.relations.length) o.relation = p.relations.map(relName);
        if (p.job) o.job = p.job;
        if (p.gender) o.gender = p.gender;
        const a = ageOf(p);
        if (a != null) o.age = a;
        if (p.birthday) o.birthday = p.birthday;
        if (Object.keys(p.stats).length) o.stats = p.stats;
        LISTS.forEach((x) => p[x.k].length && (o[x.k === 'events' ? 'canon_events' : x.k] = p[x.k].slice(0, 6).map((v) => (v.date ? v.date + ' ' : '') + v.text)));
        if (p.distance) o.distance = distName(p.distance);
        const tk = p.me ? null : touchOf(p);
        if (tk) o.keep_in_touch = `${everyName(tk.every)}${tk.auto ? ' (suggested)' : ''}; ${sinceText(tk.since)}${tk.level ? '; ' + { high: 'overdue', due: 'due now', soon: 'due soon' }[tk.level] : ''}`;
        if (p.lastContact) o.last_contact = p.lastContact;
        if (p.locations.length) o.locations = p.locations;
        if (p.skills.length) o.skills = p.skills;
        if (socialsOf(p).length) o.socials = p.socials.map(socialName);
        const ig = igOf(p);
        if (ig) o.instagram = igText(ig) + (ig.x.h.length ? ' (' + ig.x.h.slice(-3).map((e) => IG_EV[e.e] + ' ' + e.d).join(', ') + ')' : '');
        if (p.likes.length) o.interests = p.likes;
        if (p.dislikes.length) o.disinterests = p.dislikes;
        const sc = scoreOf(p);
        if (p.me) o.this_is_the_person = true;
        else if (sc != null) {
          o.relationship_score = +sc.toFixed(1);
          if (niceOf(p) != null) o.nice = +niceOf(p).toFixed(1);
          if (usefulOf(p) != null) o.useful = +usefulOf(p).toFixed(1);
        }
        const up = p.me ? null : upliftOf(p);
        if (up && up.signal) o.uplift = `${upliftWord(up.net)} ${up.net}`;
        const lk = linksOf(p);
        if (lk.length) o.related = lk.map((k) => ({ name: (byId(k.id) || {}).name, is_their: relName(k.rel), note: k.note || undefined })).filter((x) => x.name);
        if (p.notes) o.notes = p.notes.slice(0, 200);
        return o;
      }),
      shown_only: c.people.length > 200 ? `latest 200 of ${c.people.length}` : undefined,
    };
  }

  /** The AI tool: add or change a contact. */
  function aiSet(input) {
    const o = Object.assign({}, input);
    let p = o.id ? byId(o.id) : null;
    if (!p && o.id) throw new Error('No contact with id ' + o.id);
    if (!p && o.name) {
      const s = String(o.name).trim().toLowerCase();
      p = C().people.find((x) => x.name.toLowerCase() === s) || null;
    }
    const isNew = !p;
    const data = { id: p ? p.id : undefined, name: o.name, job: o.job, gender: o.gender, notes: o.notes, birthday: o.birthday, age: o.age, stats: o.stats, add_events: o.canon_events, add_achievements: o.achievements, distance: o.distance, add_likes: o.interests, add_dislikes: o.disinterests };
    if (o.relation !== undefined) data.relations = o.relation; // the full list; replaces what is there
    if (o.emails) data.emails = o.emails;
    if (o.phones) data.phones = o.phones;
    if (o.locations !== undefined) data.locations = o.locations;
    if (o.skills !== undefined) data.add_skills = o.skills;
    if (o.last_contact !== undefined) data.last_contact = o.last_contact;
    if (o.socials) data.add_socials = o.socials;
    if (o.keep_in_touch_days !== undefined) data.keep_in_touch_days = o.keep_in_touch_days;
    if (o.this_is_the_person !== undefined) data.me = !!o.this_is_the_person;
    Object.keys(data).forEach((k) => data[k] === undefined && delete data[k]);
    const saved = upsert(data, { noSave: true });
    const linked = [];
    (o.link_to || []).forEach((lt) => {
      const ref = typeof lt === 'string' ? { name: lt } : lt || {};
      const other = (ref.id && byId(ref.id)) || findByName(ref.name);
      if (!other) throw new Error(`No contact called “${ref.name || ref.id}” to link to. Add them first.`);
      linkPair(saved, other, ref.relation || 'friend', ref.note);
      linked.push(other.name);
    });
    save();
    if (onPage()) paint();
    return { contact: { id: saved.id, name: saved.name, relation: saved.relations.map(relName), stats: saved.stats }, added: isNew, linked };
  }

  // ---------- wiring ----------
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-ct]');
    if (!el || el.disabled) return;
    if (el.tagName === 'A') return;
    ev.preventDefault();
    handleClick(el);
  });
  document.addEventListener('input', (ev) => {
    const el = ev.target;
    if (el.dataset && (el.dataset.ctChange === 'q' || el.dataset.ctChange === 'imp-q')) handleChange(el);
  });
  document.addEventListener('change', (ev) => {
    const el = ev.target;
    if (!el.dataset) return;
    if (el.dataset.ctChange && el.dataset.ctChange !== 'q' && el.dataset.ctChange !== 'imp-q') handleChange(el);
    else if (el.dataset.ctRename != null) {
      renameRel(+el.dataset.ctRename, el.value);
      showModal();
      paint();
    } else if (el.dataset.ctRenameSkill != null) {
      renameSkill(+el.dataset.ctRenameSkill, el.value);
      showModal();
      paint();
    } else if (el.dataset.ctRenameLoc != null) {
      renameLocation(+el.dataset.ctRenameLoc, el.value);
      showModal();
      paint();
    } else if (el.dataset.ctRenameInt != null) {
      renameInterest(+el.dataset.ctRenameInt, el.value);
      showModal();
      paint();
    }
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && modal && document.querySelector('.ct-modal')) {
      ev.preventDefault();
      closeModal();
    } else if (ev.key === 'Enter' && ev.target.dataset && ev.target.dataset.ctEnter) {
      ev.preventDefault();
      const b = ev.target.parentElement.querySelector(`[data-ct="${ev.target.dataset.ctEnter}"]`);
      if (b) handleClick(b);
    }
  });
  document.addEventListener('submit', (ev) => {
    const form = ev.target.closest && ev.target.closest('[data-ct-form]');
    if (!form) return;
    ev.preventDefault();
    const cur = modal && modal.kind === 'detail' ? byId(modal.id) : null;
    try {
      const kind = form.dataset.ctForm;
      if (kind === 'edit') submitEdit(form);
      else if (kind === 'item' && cur) {
        const text = form.text.value.trim();
        if (!text) return;
        const list = form.dataset.list;
        cur[list].push({ date: cleanWhen(form.date.value), text });
        sortList(cur[list]);
        touch(cur);
        const again = document.querySelector(`.ct-add-item[data-list="${list}"] [name=text]`);
        if (again) again.focus();
      } else if (kind === 'link' && cur) {
        const other = byId(form.to.value);
        if (!other) return;
        linkPair(cur, other, form.rel.value);
        touch(cur);
      } else if (kind === 'int' && cur) {
        const key = ev.submitter && ev.submitter.value === 'dislikes' ? 'dislikes' : 'likes';
        const other = key === 'likes' ? 'dislikes' : 'likes';
        String(form.t.value || '').split(',').map((x) => x.trim()).filter(Boolean).forEach((n) => {
          const t = interestName(n);
          if (!hasRel(cur[key], t)) cur[key].push(t);
          cur[other] = cur[other].filter((x) => !sameRel(x, t));
        });
        touch(cur);
        const again = document.querySelector('.ct-add-int [name=t]');
        if (again) again.focus();
      } else if (kind === 'soc' && cur) {
        ui.socKind = form.k.value;
        String(form.t.value || '').split(/\s*[\n,]\s*|\s+(?=https?:)/).filter(Boolean).forEach((t) => addSocial(cur, t, form.k.value));
        touch(cur);
        const again = document.querySelector('.ct-add-soc [name=t]');
        if (again) again.focus();
      } else if (kind === 'loc' && cur) {
        String(form.t.value || '').split(',').map((x) => x.trim()).filter(Boolean).forEach((n) => {
          const t = locName(n);
          if (!hasRel(cur.locations, t)) cur.locations.push(t);
        });
        touch(cur);
        const again = document.querySelector('.ct-add-loc [name=t]');
        if (again) again.focus();
      } else if (kind === 'skill' && cur) {
        String(form.t.value || '').split(',').map((x) => x.trim()).filter(Boolean).forEach((n) => {
          const t = skillName(n);
          if (!hasRel(cur.skills, t)) cur.skills.push(t);
        });
        touch(cur);
        const again = document.querySelector('.ct-add-loc [name=t][list=ct-skill-list]');
        if (again) again.focus();
      } else if (kind === 'newskill') {
        skillName(form.t.value);
        save(true);
        showModal();
        paint();
        const i = document.querySelector('.ct-modal .lb-newtag-row input');
        if (i) i.focus();
      } else if (kind === 'newloc') {
        locName(form.t.value);
        save(true);
        showModal();
        paint();
        const i = document.querySelector('.ct-modal .lb-newtag-row input');
        if (i) i.focus();
      } else if (kind === 'newint') {
        interestName(form.t.value);
        save(true);
        showModal();
        paint();
        const i = document.querySelector('.ct-modal .lb-newtag-row input');
        if (i) i.focus();
      } else if (kind === 'newrel') {
        const n = form.t.value.trim();
        if (n && !isBuiltIn(normRel(n)) && !hasRel(C().relations, n)) C().relations.push(n);
        save(true);
        showModal();
        paint();
        const i = document.querySelector('.ct-modal .lb-newtag-row input');
        if (i) i.focus();
      }
    } catch (e) {
      console.error(e);
      alert(e.message);
    }
  });

  async function init(c) {
    ctx = Object.assign(ctx, c || {});
    await loadPhotos();
    if (onPage()) paint();
    dmFromLink();
  }

  /** Your own card's name and picture (for the post previews). */
  function meCardInfo() {
    const p = meCard();
    return p ? { name: p.name, photo: photoOf(p) || '' } : null;
  }

  window.Contacts = { init, renderPage, meCard: meCardInfo, summaryForAI, aiSet, photosForBackup, restorePhotos, thumbsForSync, applyThumbs, STATS, RELATIONS, _ui: ui };
})();
