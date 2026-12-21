/*
 * Sky and wildlife for the Outside page.
 *
 * Planets: worked out in the app from JPL's "approximate positions of the
 * planets" (Keplerian elements, good to a fraction of a degree 1800-2050).
 * From those: where every planet is round the Sun, how far each one is from
 * Earth and from each other, when each is next closest / farthest, Mercury
 * and Venus at their best, planets passing close in the sky, and "parades"
 * (five or more planets in the evening or morning sky together).
 *
 * Comets and close flybys: NASA JPL Small-Body Database (comets with their
 * orbits, so the app can place them and estimate brightness) and the JPL
 * close-approach list (anything passing within 0.05 AU in the next 60 days).
 * JPL does not let web pages call it directly, so these go through serve.py
 * (start.bat / start.command) at http://localhost:8765.
 *
 * Migrations: a built-in calendar of bird, mammal, fish and insect
 * migrations by region, checked against recent sightings near you from
 * iNaturalist (free, no key) and, if you add a key, eBird.
 */
(function () {
  'use strict';
  const S = window.Store;
  const E = window.Env;
  const esc = window.Charts.esc;
  const CACHE_KEY = 'minimal-tracker-sky-cache';
  const EBIRD_KEY = 'minimal-tracker-ebird-key';
  const STALE_MS = 6 * 3600e3;
  const AU_KM = 149597870.7;
  const LD_AU = 0.00256955529; // Moon's mean distance in AU
  const DAY = 86400e3;

  const SOURCES = {
    planets: { name: 'JPL approximate planet positions', url: 'https://ssd.jpl.nasa.gov/planets/approx_pos.html' },
    sbdb: { name: 'NASA JPL Small-Body Database', url: 'https://ssd-api.jpl.nasa.gov/doc/sbdb_query.html' },
    cad: { name: 'NASA JPL close approaches', url: 'https://cneos.jpl.nasa.gov/ca/' },
    neows: { name: 'NASA NeoWs (Near Earth Object Web Service)', url: 'https://api.nasa.gov/' },
    inat: { name: 'iNaturalist', url: 'https://www.inaturalist.org/' },
    ebird: { name: 'eBird', url: 'https://ebird.org/' },
  };

  // ---------- planets ----------
  // a (AU), e, I, L, long. perihelion, long. node (degrees) and their change per century.
  const PLANETS = [
    { id: 'mercury', name: 'Mercury', color: '#9b9a95', eye: true, el: [0.38709927, 0.00000037, 0.20563593, 0.00001906, 7.00497902, -0.00594749, 252.2503235, 149472.67411175, 77.45779628, 0.16047689, 48.33076593, -0.12534081] },
    { id: 'venus', name: 'Venus', color: '#e2b65c', eye: true, el: [0.72333566, 0.0000039, 0.00677672, -0.00004107, 3.39467605, -0.0007889, 181.9790995, 58517.81538729, 131.60246718, 0.00268329, 76.67984255, -0.27769418] },
    { id: 'earth', name: 'Earth', color: 'var(--accent)', eye: false, el: [1.00000261, 0.00000562, 0.01671123, -0.00004392, -0.00001531, -0.01294668, 100.46457166, 35999.37244981, 102.93768193, 0.32327364, 0, 0] },
    { id: 'mars', name: 'Mars', color: '#d0603a', eye: true, el: [1.52371034, 0.00001847, 0.0933941, 0.00007882, 1.84969142, -0.00813131, -4.55343205, 19140.30268499, -23.94362959, 0.44441088, 49.55953891, -0.29257343] },
    { id: 'jupiter', name: 'Jupiter', color: '#c98f55', eye: true, el: [5.202887, -0.00011607, 0.04838624, -0.00013253, 1.30439695, -0.00183714, 34.39644051, 3034.74612775, 14.72847983, 0.21252668, 100.47390909, 0.20469106] },
    { id: 'saturn', name: 'Saturn', color: '#cdb36d', eye: true, el: [9.53667594, -0.0012506, 0.05386179, -0.00050991, 2.48599187, 0.00193609, 49.95424423, 1222.49362201, 92.59887831, -0.41897216, 113.66242448, -0.28867794] },
    { id: 'uranus', name: 'Uranus', color: '#5fb3c4', eye: false, el: [19.18916464, -0.00196176, 0.04725744, -0.00004397, 0.77263783, -0.00242939, 313.23810451, 428.48202785, 170.9542763, 0.40805281, 74.01692503, 0.04240589] },
    { id: 'neptune', name: 'Neptune', color: '#4a6fd8', eye: false, el: [30.06992276, 0.00026291, 0.00859048, 0.00005105, 1.77004347, 0.00035372, -55.12002969, 218.45945325, 44.96476227, -0.32241464, 131.78422574, -0.00508664] },
  ];
  const OTHERS = PLANETS.filter((p) => p.id !== 'earth');
  const byId = {};
  PLANETS.forEach((p) => (byId[p.id] = p));

  const rad = (d) => (d * Math.PI) / 180;
  const deg = (r) => (r * 180) / Math.PI;
  const norm360 = (x) => ((x % 360) + 360) % 360;
  const jdOf = (ms) => ms / DAY + 2440587.5;
  const msOfJd = (jd) => (jd - 2440587.5) * DAY;
  const len = (v) => Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
  const angle = (a, b) => deg(Math.acos(Math.max(-1, Math.min(1, (a.x * b.x + a.y * b.y + a.z * b.z) / (len(a) * len(b))))));

  // Orbit plane -> ecliptic (J2000) coordinates.
  function rotate(xp, yp, w, node, inc) {
    const cw = Math.cos(rad(w)), sw = Math.sin(rad(w)), cn = Math.cos(rad(node)), sn = Math.sin(rad(node)), ci = Math.cos(rad(inc)), si = Math.sin(rad(inc));
    return {
      x: (cw * cn - sw * sn * ci) * xp + (-sw * cn - cw * sn * ci) * yp,
      y: (cw * sn + sw * cn * ci) * xp + (-sw * sn + cw * cn * ci) * yp,
      z: sw * si * xp + cw * si * yp,
    };
  }
  function kepler(M, e) {
    let Ea = e < 0.8 ? M : M + 0.85 * e * Math.sign(Math.sin(M) || 1);
    for (let i = 0; i < 60; i++) {
      const d = (Ea - e * Math.sin(Ea) - M) / (1 - e * Math.cos(Ea));
      Ea -= d;
      if (Math.abs(d) < 1e-10) break;
    }
    return Ea;
  }
  function elements(p, jd) {
    const T = (jd - 2451545) / 36525, el = p.el;
    const a = el[0] + el[1] * T, e = el[2] + el[3] * T, I = el[4] + el[5] * T, L = el[6] + el[7] * T, peri = el[8] + el[9] * T, node = el[10] + el[11] * T;
    return { a, e, I, L, peri, node };
  }
  // Heliocentric ecliptic position in AU.
  function helio(p, jd) {
    const o = elements(p, jd);
    let M = norm360(o.L - o.peri);
    if (M > 180) M -= 360;
    const Ea = kepler(rad(M), o.e);
    return rotate(o.a * (Math.cos(Ea) - o.e), o.a * Math.sqrt(1 - o.e * o.e) * Math.sin(Ea), o.peri - o.node, o.node, o.I);
  }
  function orbitPath(p, jd, n) {
    const o = elements(p, jd), pts = [];
    for (let i = 0; i <= n; i++) {
      const Ea = (i / n) * 2 * Math.PI;
      pts.push(rotate(o.a * (Math.cos(Ea) - o.e), o.a * Math.sqrt(1 - o.e * o.e) * Math.sin(Ea), o.peri - o.node, o.node, o.I));
    }
    return pts;
  }

  // Everything about the planets at one moment.
  function snapshot(ms) {
    const jd = jdOf(ms);
    const earth = helio(byId.earth, jd);
    const sunDir = { x: -earth.x, y: -earth.y, z: -earth.z };
    const sunLon = norm360(deg(Math.atan2(sunDir.y, sunDir.x)));
    const out = { ms, earth, planets: {} };
    PLANETS.forEach((p) => {
      const h = p.id === 'earth' ? earth : helio(p, jd);
      const r = { id: p.id, h, sunDist: len(h), helioLon: norm360(deg(Math.atan2(h.y, h.x))) };
      if (p.id !== 'earth') {
        const g = sub(h, earth);
        r.g = g;
        r.dist = len(g);
        r.lon = norm360(deg(Math.atan2(g.y, g.x)));
        r.elong = angle(g, sunDir);
        const east = norm360(r.lon - sunLon);
        r.evening = east < 180; // east of the Sun: sets after it
      }
      out.planets[p.id] = r;
    });
    return out;
  }

  // Scan day by day for the next ~26 months and pick out the events.
  let eventsCache = null;
  function events() {
    const today = startOfToday();
    if (eventsCache && eventsCache.day === today) return eventsCache;
    const N = 800;
    const snaps = [];
    for (let i = -1; i <= N + 1; i++) snaps.push(snapshot(today + i * DAY));
    const at = (i) => snaps[i + 1];
    const list = [];
    const next = {};
    OTHERS.forEach((p) => {
      const n = (next[p.id] = {});
      for (let i = 0; i <= N; i++) {
        const a = at(i - 1).planets[p.id], b = at(i).planets[p.id], c = at(i + 1).planets[p.id];
        if (!n.close && b.dist < a.dist && b.dist <= c.dist) n.close = { ms: at(i).ms, dist: b.dist };
        if (!n.far && b.dist > a.dist && b.dist >= c.dist) n.far = { ms: at(i).ms, dist: b.dist };
        if (p.id === 'mercury' || p.id === 'venus') {
          if (b.elong > a.elong && b.elong >= c.elong) list.push({ ms: at(i).ms, kind: 'elong', p: [p.id], text: `${p.name} at its best: furthest from the Sun in the ${b.evening ? 'evening' : 'morning'} sky (${Math.round(b.elong)}°)` });
        }
      }
      if (n.close) list.push({ ms: n.close.ms, kind: 'close', p: [p.id], text: `${p.name} closest to Earth: ${fmtAU(n.close.dist)}${p.id === 'mercury' || p.id === 'venus' ? ' (between us and the Sun, so not visible)' : ' (opposite the Sun: up all night and at its brightest)'}` });
      if (n.far) list.push({ ms: n.far.ms, kind: 'far', p: [p.id], text: `${p.name} farthest from Earth: ${fmtAU(n.far.dist)} (behind the Sun, not visible)` });
    });
    // Two planets close together in the sky.
    for (let x = 0; x < OTHERS.length; x++) {
      for (let y = x + 1; y < OTHERS.length; y++) {
        const A = OTHERS[x], B = OTHERS[y];
        const sep = (i) => angle(at(i).planets[A.id].g, at(i).planets[B.id].g);
        for (let i = 0; i <= N; i++) {
          const s = sep(i);
          if (s < 3 && s < sep(i - 1) && s <= sep(i + 1)) {
            const pa = at(i).planets[A.id], pb = at(i).planets[B.id];
            if (pa.elong < 12 || pb.elong < 12) continue;
            const needs = !A.eye || !B.eye ? ' (binoculars)' : '';
            list.push({ ms: at(i).ms, kind: 'conj', p: [A.id, B.id], text: `${A.name} and ${B.name} close together in the ${pa.evening ? 'evening' : 'morning'} sky, ${s < 1 ? s.toFixed(1) : Math.round(s * 10) / 10}° apart${needs}` });
          }
        }
      }
    }
    // Parades: five or more planets on the same side of the Sun, all far enough from it to see.
    let run = null;
    const flush = () => {
      if (run && run.days >= 3) list.push({ ms: run.peakMs, end: run.endMs, start: run.startMs, kind: 'parade', p: run.ids, text: `Planet parade: ${run.ids.length} planets in the ${run.side} sky together (${run.ids.map((id) => byId[id].name).join(', ')})` });
      run = null;
    };
    for (let i = 0; i <= N; i++) {
      const s = at(i);
      let best = null;
      ['evening', 'morning'].forEach((side) => {
        const ids = OTHERS.filter((p) => s.planets[p.id].elong > 15 && s.planets[p.id].evening === (side === 'evening')).map((p) => p.id);
        const eye = ids.filter((id) => byId[id].eye).length;
        if (ids.length >= 5 && eye >= 3 && (!best || ids.length > best.ids.length)) best = { side, ids };
      });
      if (best && run && run.side === best.side) {
        run.days++;
        run.endMs = s.ms;
        if (best.ids.length > run.ids.length) Object.assign(run, { ids: best.ids, peakMs: s.ms });
      } else {
        flush();
        if (best) run = { side: best.side, ids: best.ids, startMs: s.ms, endMs: s.ms, peakMs: s.ms, days: 1 };
      }
    }
    flush();
    list.sort((a, b) => a.ms - b.ms);
    eventsCache = { day: today, list, next };
    return eventsCache;
  }

  function startOfToday() {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    return d.getTime();
  }
  function fmtAU(au) {
    const mk = au * AU_KM / 1e6;
    return `${mk >= 1000 ? (Math.round(mk / 10) / 100).toLocaleString() + ' billion' : Math.round(mk).toLocaleString() + ' million'} km`;
  }
  function fmtDate(ms, year) {
    return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: year || new Date(ms).getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined });
  }
  function daysFromNow(ms) {
    const d = Math.round((ms - startOfToday()) / DAY);
    return d === 0 ? 'today' : d === 1 ? 'tomorrow' : d > 0 ? `in ${d} days` : `${-d} days ago`;
  }
  function lightTime(au) {
    const min = (au * AU_KM) / 299792.458 / 60;
    return min < 60 ? `${min.toFixed(1)} light-min` : `${(min / 60).toFixed(1)} light-hours`;
  }

  // ---------- comets ----------
  // Built-in list so comets show even without the local server (JPL blocks
  // web pages). Orbits from the JPL Small-Body Database and brightness
  // observed by amateurs, from Seiichi Yoshida's weekly bright-comet report
  // (2026 Oct 17 issue). Brightness is carried forward from that sighting
  // using the comet's distance; it gets less reliable each week after.
  const SNAPSHOT = { date: '2026-10-17', ms: Date.UTC(2026, 9, 17) };
  const BUILTIN_COMETS = [
    { name: '161P/Hartley-IRAS', e: 0.8345, q: 1.279, i: 95.72, om: 1.43, w: 46.91, tp: 2461373.26, obs: [10.3, Date.UTC(2026, 9, 9)], note: 'Perihelion late November 2026; expected to fade after that' },
    { name: '10P/Tempel 2', e: 0.538, q: 1.42, i: 12, om: 118, w: 196, tp: 2457340.761, period: 1956.9, obs: [11.2, Date.UTC(2026, 9, 13)], note: 'Peaked near magnitude 7 in August; fading' },
    { name: 'P/2026 R2 (Leonard)', e: 0.8988, q: 0.79, i: 78.1, om: 179.23, w: 205.53, tp: 2461338.74, obs: [11.8, Date.UTC(2026, 9, 12)], note: 'Passed perihelion about 25 October; orbit still rough (32 days of data)' },
    { name: 'C/2026 A2 (Bok)', e: 0.9976, q: 1.938, i: 82.31, om: 206.59, w: 155.94, tp: 2461396.85, obs: [12.5, Date.UTC(2026, 9, 12)], note: 'Perihelion about 22 December 2026; stays around magnitude 13–14' },
    { name: 'C/2024 T5 (ATLAS)', e: 1.0, q: 3.84, i: 52.4, om: 101, w: 352, tp: 2461531.723, obs: [13.0, Date.UTC(2026, 9, 14)], note: 'Far out (perihelion May 2027) but steady around magnitude 12–13' },
    { name: '169P/NEAT', e: 0.768, q: 0.604, i: 11.3, om: 176, w: 218, tp: 2458238.103, period: 1533.2, obs: [12.5, Date.UTC(2026, 9, 8)], note: 'Perihelion was 21 September; fading fast' },
    { name: '220P/McNaught', e: 0.501, q: 1.55, i: 8.13, om: 150, w: 181, tp: 2459194.023, obs: [12.4, Date.UTC(2026, 9, 14)], note: 'Prone to outbursts (to magnitude 6.4 in August 2026)' },
  ];
  // Periodic comets: move the perihelion date forward by whole orbits.
  function builtinComets() {
    return BUILTIN_COMETS.map((c) => {
      const out = Object.assign({}, c);
      const P = c.period || (c.e < 1 ? 365.25 * Math.pow(c.q / (1 - c.e), 1.5) : 0);
      if (P && c.e < 1) while (out.tp + P / 2 < jdOf(SNAPSHOT.ms)) out.tp += P;
      return out;
    });
  }
  const K = 0.01720209895;
  function cometPos(c, jd) {
    const dt = jd - c.tp;
    let xp, yp;
    if (Math.abs(c.e - 1) < 1e-6) {
      const W = (3 * K * dt) / Math.sqrt(2 * c.q * c.q * c.q);
      const Y = Math.cbrt(W / 2 + Math.sqrt((W * W) / 4 + 1));
      const s = Y - 1 / Y, nu = 2 * Math.atan(s), r = c.q * (1 + s * s);
      xp = r * Math.cos(nu);
      yp = r * Math.sin(nu);
    } else if (c.e < 1) {
      const a = c.q / (1 - c.e);
      let M = (K / Math.pow(a, 1.5)) * dt;
      M = Math.atan2(Math.sin(M), Math.cos(M));
      const Ea = kepler(M, c.e);
      xp = a * (Math.cos(Ea) - c.e);
      yp = a * Math.sqrt(1 - c.e * c.e) * Math.sin(Ea);
    } else {
      const a = c.q / (c.e - 1);
      const M = (K / Math.pow(a, 1.5)) * dt;
      let H = Math.asinh(M / c.e);
      for (let i = 0; i < 60; i++) {
        const d = (c.e * Math.sinh(H) - H - M) / (c.e * Math.cosh(H) - 1);
        H -= d;
        if (Math.abs(d) < 1e-10) break;
      }
      xp = a * (c.e - Math.cosh(H));
      yp = a * Math.sqrt(c.e * c.e - 1) * Math.sinh(H);
    }
    return rotate(xp, yp, c.w, c.om, c.i);
  }
  function cometMag(c, r, delta) {
    if (c.obs) {
      // Carry the last sighting forward: brightness falls with distance from
      // Earth (5 log Δ) and from the Sun (about 10 log r for a typical comet).
      const jd0 = jdOf(c.obs[1]);
      const h0 = cometPos(c, jd0);
      const r0 = len(h0), d0 = len(sub(h0, helio(byId.earth, jd0)));
      return c.obs[0] + 5 * Math.log10(delta / d0) + 10 * Math.log10(r / r0);
    }
    if (c.M1 == null || !isFinite(c.M1)) return null;
    return c.M1 + 5 * Math.log10(delta) + (c.K1 == null || !isFinite(c.K1) ? 10 : c.K1) * Math.log10(r);
  }
  function seeWith(m) {
    if (m == null) return 'brightness unknown';
    if (m <= 6) return 'naked eye (dark sky)';
    if (m <= 9) return 'binoculars';
    if (m <= 12) return 'small telescope';
    return 'large telescope';
  }

  let cache = readCache();
  let loading = false;
  function readCache() {
    try {
      return JSON.parse(localStorage.getItem(CACHE_KEY) || 'null') || {};
    } catch (e) {
      return {};
    }
  }
  function writeCache() {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
    } catch (e) {
      /* full: keep in memory */
    }
  }
  function getEbirdKey() {
    try {
      return localStorage.getItem(EBIRD_KEY) || '';
    } catch (e) {
      return '';
    }
  }
  function setEbirdKey(k) {
    try {
      if (k) localStorage.setItem(EBIRD_KEY, k);
      else localStorage.removeItem(EBIRD_KEY);
    } catch (e) {
      /* blocked */
    }
  }

  const NASA_KEY = 'minimal-tracker-nasa-key';
  function getNasaKey() {
    try {
      return localStorage.getItem(NASA_KEY) || '';
    } catch (e) {
      return '';
    }
  }
  // NeoWs feed: every asteroid passing Earth in the next 7 days.
  function parseNeo(j) {
    const out = [];
    Object.values((j && j.near_earth_objects) || {}).forEach((list) =>
      (list || []).forEach((o) => {
        const ca = (o.close_approach_data || []).find((c) => c.orbiting_body === 'Earth') || (o.close_approach_data || [])[0];
        if (!ca) return;
        const m = (o.estimated_diameter && o.estimated_diameter.meters) || {};
        out.push({
          name: String(o.name || '').replace(/^\((.*)\)$/, '$1'),
          ms: Number(ca.epoch_date_close_approach) || Date.parse(ca.close_approach_date_full || ca.close_approach_date) || null,
          dist: num(ca.miss_distance && ca.miss_distance.astronomical),
          v: num(ca.relative_velocity && ca.relative_velocity.kilometers_per_second),
          dMin: num(m.estimated_diameter_min),
          dMax: num(m.estimated_diameter_max),
          hazardous: !!o.is_potentially_hazardous_asteroid,
          url: o.nasa_jpl_url || '',
        });
      })
    );
    return out.filter((x) => x.dist != null && x.ms).sort((a, b) => a.dist - b.dist);
  }

  const viaServer = () => location.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  // JPL (and sometimes eBird) don't allow calls from web pages, so ask serve.py to fetch them.
  async function getJSON(url, headers) {
    const tries = viaServer() ? ['/sky/fetch?u=' + encodeURIComponent(url), url] : [url];
    let last;
    for (const u of tries) {
      try {
        const r = await fetch(u, { headers: headers || {} });
        if (r.ok) return await r.json();
        let msg = r.status + ' ' + r.statusText;
        try {
          const j = await r.json();
          if (j && (j.error || j.message)) msg = j.error || j.message;
        } catch (e) {
          /* not JSON */
        }
        last = new Error(msg);
      } catch (e) {
        last = e;
      }
    }
    if (/ssd-api\.jpl\.nasa\.gov/.test(url)) throw new Error('JPL only answers through the app’s local server (start.bat / start.command)');
    throw last || new Error('failed');
  }

  function rows(j) {
    if (!j || !j.fields || !j.data) return [];
    return j.data.map((r) => {
      const o = {};
      j.fields.forEach((f, i) => (o[f] = r[i]));
      return o;
    });
  }
  const num = (v) => (v == null || v === '' || !isFinite(Number(v)) ? null : Number(v));

  function needsRefresh() {
    const loc = E.location();
    const key = loc ? `${loc.lat},${loc.lon}` : '';
    return !cache.fetchedAt || Date.now() - cache.fetchedAt > STALE_MS || cache.locKey !== key || !!getEbirdKey() !== !!cache.ebirdTried;
  }

  async function refresh(force, onDone) {
    if (loading || (!force && !needsRefresh())) return;
    loading = true;
    const loc = E.location();
    const jd = jdOf(Date.now());
    const cdata = JSON.stringify({ AND: ['q|LT|2.5', `tp|RG|${Math.round(jd - 500)}|${Math.round(jd + 500)}`] });
    const jobs = {
      comets: getJSON(`https://ssd-api.jpl.nasa.gov/sbdb_query.api?fields=full_name,e,q,i,om,w,tp,M1,K1&sb-kind=c&sb-cdata=${encodeURIComponent(cdata)}`),
      cad: getJSON('https://ssd-api.jpl.nasa.gov/cad.api?date-min=now&date-max=%2B60&dist-max=0.05&fullname=true&sort=date'),
      // NASA NeoWs allows calls from web pages, so flybys load without the local server.
      neo: getJSON(`https://api.nasa.gov/neo/rest/v1/feed?start_date=${new Date().toISOString().slice(0, 10)}&end_date=${new Date(Date.now() + 7 * DAY).toISOString().slice(0, 10)}&api_key=${encodeURIComponent(getNasaKey() || 'DEMO_KEY')}`),
    };
    if (loc) {
      const d1 = new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10);
      jobs.inat = getJSON(`https://api.inaturalist.org/v1/observations/species_counts?lat=${loc.lat}&lng=${loc.lon}&radius=60&d1=${d1}&iconic_taxa=Aves,Mammalia,Actinopterygii,Insecta,Reptilia,Arachnida&per_page=500`);
      const key = getEbirdKey();
      if (key) jobs.ebird = getJSON(`https://api.ebird.org/v2/data/obs/geo/recent?lat=${loc.lat}&lng=${loc.lon}&dist=30&back=14`, { 'X-eBirdApiToken': key });
    }
    const names = Object.keys(jobs);
    const res = await Promise.allSettled(names.map((n) => jobs[n]));
    const next = { fetchedAt: Date.now(), locKey: loc ? `${loc.lat},${loc.lon}` : '', ebirdTried: !!getEbirdKey(), errors: {} };
    res.forEach((r, i) => {
      const n = names[i];
      if (r.status === 'rejected') {
        next.errors[n] = (r.reason && r.reason.message) || 'failed';
        if (cache[n] && next.locKey === cache.locKey) {
          next[n] = cache[n]; // keep the last good copy
          if (n === 'inat') next.inatTotal = cache.inatTotal;
        }
        return;
      }
      const v = r.value;
      if (n === 'comets') next.comets = rows(v).map((c) => ({ name: c.full_name.trim(), e: num(c.e), q: num(c.q), i: num(c.i), om: num(c.om), w: num(c.w), tp: num(c.tp), M1: num(c.M1), K1: num(c.K1) })).filter((c) => c.e != null && c.q != null && c.tp != null && c.i != null);
      else if (n === 'cad') next.cad = rows(v).map((c) => ({ name: (c.fullname || c.des || '').trim(), des: c.des, ms: msOfJd(num(c.jd)), dist: num(c.dist), v: num(c.v_rel), h: num(c.h), sigma: c.t_sigma_f }));
      else if (n === 'neo') next.neo = parseNeo(v);
      else if (n === 'inat') next.inatTotal = v.total_results, next.inat = (v.results || []).map((x) => ({ sci: x.taxon && x.taxon.name, common: x.taxon && x.taxon.preferred_common_name, n: x.count, group: x.taxon && x.taxon.iconic_taxon_name }));
      else if (n === 'ebird') next.ebird = (v || []).map((x) => ({ sci: x.sciName, common: x.comName, n: x.howMany, at: x.obsDt, where: x.locName }));
    });
    cache = next;
    // Wipe any old key-protected data if the key was removed.
    if (!getEbirdKey()) delete cache.ebird;
    writeCache();
    loading = false;
    if (onDone) onDone();
  }

  // Live JPL list when the local server can reach it, else the built-in one.
  function cometSource() {
    return cache.comets && cache.comets.length ? 'jpl' : 'builtin';
  }
  function cometList(ms) {
    const src = cometSource();
    const base = src === 'jpl' ? cache.comets : builtinComets();
    const jd = jdOf(ms);
    const earth = helio(byId.earth, jd);
    return base
      .map((c) => {
        const h = cometPos(c, jd);
        const r = len(h), delta = len(sub(h, earth));
        const mag = cometMag(c, r, delta);
        // Closest to Earth in the next year.
        let best = { d: delta, jd };
        for (let k = 1; k <= 365; k += 2) {
          const d = len(sub(cometPos(c, jd + k), helio(byId.earth, jd + k)));
          if (d < best.d) best = { d, jd: jd + k };
        }
        return Object.assign({}, c, { h, r, delta, mag, nextClose: best });
      })
      .filter((c) => src === 'builtin' || c.delta < 3 || (c.mag != null && c.mag < 14))
      .sort((a, b) => (a.mag == null ? 99 : a.mag) - (b.mag == null ? 99 : b.mag) || a.delta - b.delta);
  }
  function shortName(n) {
    const m = /\(([^)]+)\)/.exec(n);
    return (m ? m[1] : n).trim();
  }
  function sizeFromH(h) {
    if (h == null) return '';
    const lo = (1329 / Math.sqrt(0.25)) * Math.pow(10, -h / 5) * 1000, hi = (1329 / Math.sqrt(0.05)) * Math.pow(10, -h / 5) * 1000;
    const f = (m) => (m >= 1000 ? `${Math.round(m / 100) / 10} km` : `${Math.round(m)} m`);
    return `${f(lo)}–${f(hi)}`;
  }

  // ---------- migrations ----------
  // months: phase months (1-12). Typical timings; they shift with the year's weather and with latitude.
  const MIGRANTS = [
    // New Zealand
    { r: 'nz', k: 'bird', name: 'Bar-tailed godwit (kuaka)', sci: 'Limosa lapponica', phases: [[[9, 10], 'Arriving after a non-stop 11,000+ km flight from Alaska'], [[11, 12, 1, 2], 'Feeding on harbour mudflats'], [[3], 'Leaving for the Yellow Sea and Alaska']] },
    { r: 'nz', k: 'bird', name: 'Shining cuckoo (pīpīwharauroa)', sci: 'Chrysococcyx lucidus', phases: [[[9, 10], 'Arriving from the Solomon Islands and PNG, listen for the call'], [[11, 12, 1], 'Breeding (lays in grey warbler nests)'], [[2, 3], 'Leaving north']] },
    { r: 'nz', k: 'bird', name: 'Long-tailed cuckoo (koekoeā)', sci: 'Urodynamis taitensis', phases: [[[10], 'Arriving from Pacific islands'], [[11, 12, 1, 2], 'Breeding in native forest'], [[3], 'Leaving']] },
    { r: 'nz', k: 'bird', name: 'Red knot (huahou)', sci: 'Calidris canutus', phases: [[[9, 10], 'Arriving from the Siberian Arctic'], [[11, 12, 1, 2], 'On estuaries'], [[3, 4], 'Leaving north']] },
    { r: 'nz', k: 'bird', name: 'Sooty shearwater (tītī)', sci: 'Ardenna grisea', phases: [[[9, 10], 'Returning to burrows from the North Pacific'], [[11, 12, 1, 2, 3], 'Breeding; huge flocks offshore'], [[4, 5], 'Leaving on a figure-of-eight loop of the Pacific']] },
    { r: 'nz', k: 'bird', name: 'Wrybill (ngutuparore)', sci: 'Anarhynchus frontalis', phases: [[[8, 9, 10, 11, 12], 'Breeding on South Island braided rivers'], [[1, 2], 'Flying north to Firth of Thames and Kaipara'], [[3, 4, 5, 6, 7], 'Wintering on northern harbours']] },
    { r: 'nz', k: 'mammal', name: 'Humpback whale', sci: 'Megaptera novaeangliae', phases: [[[6, 7, 8], 'Heading north past NZ to tropical breeding grounds'], [[9, 10, 11], 'Heading back south to Antarctica']] },
    { r: 'nz', k: 'mammal', name: 'Southern right whale (tohorā)', sci: 'Eubalaena australis', phases: [[[6, 7, 8, 9, 10], 'Winter visits to sheltered bays to calve']] },
    { r: 'nz', k: 'fish', name: 'Whitebait (inanga and others)', sci: 'Galaxias maculatus', phases: [[[8, 9, 10, 11], 'Juveniles running upriver from the sea (check DOC season dates)']] },
    { r: 'nz', k: 'fish', name: 'Longfin eel (tuna)', sci: 'Anguilla dieffenbachii', phases: [[[3, 4, 5], 'Adult eels going downriver on dark rainy nights to spawn near Tonga'], [[8, 9, 10, 11], 'Glass eels arriving in rivers']] },
    { r: 'nz', k: 'insect', name: 'Monarch butterfly (kahuku)', sci: 'Danaus plexippus', phases: [[[5, 6, 7, 8], 'Overwintering in clusters in sheltered trees'], [[9, 10], 'Dispersing from winter clusters']] },
    // Australia
    { r: 'au', k: 'insect', name: 'Bogong moth', sci: 'Agrotis infusa', phases: [[[9, 10, 11], 'Flying up to caves in the Australian Alps (often drawn to city lights)'], [[12, 1], 'Resting in alpine caves'], [[2, 3, 4], 'Returning to the plains to breed']] },
    { r: 'au', k: 'insect', name: 'Caper white butterfly', sci: 'Belenois java', phases: [[[10, 11, 12], 'Mass movements south-east across eastern Australia']] },
    { r: 'au', k: 'mammal', name: 'Humpback whale', sci: 'Megaptera novaeangliae', phases: [[[5, 6, 7, 8], 'Northern migration up the east and west coasts'], [[9, 10, 11], 'Southern migration with calves']] },
    { r: 'au', k: 'mammal', name: 'Southern right whale', sci: 'Eubalaena australis', phases: [[[6, 7, 8, 9, 10], 'Calving in southern bays']] },
    { r: 'au', k: 'bird', name: 'Short-tailed shearwater (muttonbird)', sci: 'Ardenna tenuirostris', phases: [[[9, 10], 'Arriving at Bass Strait and Tasmanian colonies'], [[11, 12, 1, 2, 3], 'Breeding'], [[4, 5], 'Leaving for the North Pacific']] },
    { r: 'au', k: 'bird', name: 'Eastern curlew', sci: 'Numenius madagascariensis', phases: [[[8, 9], 'Arriving from Russia and China'], [[10, 11, 12, 1, 2], 'On mudflats'], [[3, 4], 'Leaving north']] },
    { r: 'au', k: 'bird', name: 'Rainbow bee-eater', sci: 'Merops ornatus', phases: [[[9, 10], 'Southern birds returning to breed'], [[3, 4], 'Southern birds moving north for winter']] },
    { r: 'au', k: 'fish', name: 'Sea mullet run', sci: 'Mugil cephalus', phases: [[[4, 5, 6], 'Schools moving north along the NSW coast to spawn']] },
    { r: 'au', k: 'animal', name: 'Christmas Island red crab', sci: 'Gecarcoidea natalis', phases: [[[10, 11, 12], 'Tens of millions walking to the sea after the first wet-season rains (Christmas Island)']] },
    // Europe
    { r: 'eu', k: 'bird', name: 'Barn swallow', sci: 'Hirundo rustica', phases: [[[3, 4, 5], 'Arriving from Africa'], [[8, 9, 10], 'Gathering on wires and leaving for Africa']] },
    { r: 'eu', k: 'bird', name: 'Common swift', sci: 'Apus apus', phases: [[[4, 5], 'Arriving'], [[7, 8], 'Leaving for Africa (one of the first to go)']] },
    { r: 'eu', k: 'bird', name: 'White stork', sci: 'Ciconia ciconia', phases: [[[2, 3, 4], 'Returning to nests'], [[8, 9], 'Leaving via Gibraltar and the Bosphorus']] },
    { r: 'eu', k: 'bird', name: 'Common crane', sci: 'Grus grus', phases: [[[2, 3], 'Spring passage north'], [[10, 11], 'Autumn passage south (big stopovers in NE Germany and France)']] },
    { r: 'eu', k: 'bird', name: 'Pink-footed and barnacle geese', sci: 'Anser brachyrhynchus', phases: [[[9, 10], 'Arriving from Iceland, Greenland and Svalbard'], [[11, 12, 1, 2], 'Wintering'], [[3, 4], 'Leaving north']] },
    { r: 'eu', k: 'bird', name: 'Redwing and fieldfare', sci: 'Turdus iliacus', phases: [[[10, 11], 'Arriving from Scandinavia, often heard calling at night'], [[12, 1, 2], 'Wintering on berries'], [[3, 4], 'Leaving']] },
    { r: 'eu', k: 'bird', name: 'Common cuckoo', sci: 'Cuculus canorus', phases: [[[4, 5], 'Arriving from Central Africa'], [[6, 7], 'Adults leaving already']] },
    { r: 'eu', k: 'mammal', name: 'Nathusius’ pipistrelle (bat)', sci: 'Pipistrellus nathusii', phases: [[[8, 9, 10], 'Migrating south-west across the North Sea and Baltic'], [[4, 5], 'Returning north-east']] },
    { r: 'eu', k: 'fish', name: 'Atlantic salmon', sci: 'Salmo salar', phases: [[[6, 7, 8, 9], 'Running upriver from the sea'], [[10, 11, 12], 'Spawning in gravel beds']] },
    { r: 'eu', k: 'fish', name: 'European eel', sci: 'Anguilla anguilla', phases: [[[9, 10, 11, 12], 'Silver eels heading to the sea and the Sargasso'], [[2, 3, 4, 5], 'Glass eels arriving in estuaries']] },
    { r: 'eu', k: 'insect', name: 'Painted lady', sci: 'Vanessa cardui', phases: [[[5, 6], 'Arriving from North Africa'], [[8, 9, 10], 'New generation flying south (high up, rarely seen)']] },
    { r: 'eu', k: 'insect', name: 'Marmalade hoverfly', sci: 'Episyrphus balteatus', phases: [[[8, 9, 10], 'Billions moving south through mountain passes'], [[4, 5, 6], 'Moving north']] },
    { r: 'eu', k: 'insect', name: 'Hummingbird hawk-moth', sci: 'Macroglossum stellatarum', phases: [[[5, 6, 7, 8, 9], 'Summer arrivals from southern Europe']] },
    // North America
    { r: 'na', k: 'insect', name: 'Monarch butterfly', sci: 'Danaus plexippus', phases: [[[8, 9, 10], 'Flying south to Mexico and coastal California'], [[11, 12, 1, 2], 'Overwintering in Mexican fir forests'], [[3, 4, 5, 6], 'Generations moving back north']] },
    { r: 'na', k: 'insect', name: 'Common green darner', sci: 'Anax junius', phases: [[[8, 9, 10], 'Swarms moving south'], [[3, 4, 5], 'Arriving north']] },
    { r: 'na', k: 'bird', name: 'Broad-winged hawk', sci: 'Buteo platypterus', phases: [[[9], 'Huge kettles over hawk watches (peak mid-September)'], [[4, 5], 'Returning']] },
    { r: 'na', k: 'bird', name: 'Snow goose', sci: 'Anser caerulescens', phases: [[[10, 11, 12], 'Flocks arriving on wintering grounds'], [[2, 3, 4], 'Heading north to the Arctic']] },
    { r: 'na', k: 'bird', name: 'Sandhill crane', sci: 'Antigone canadensis', phases: [[[3, 4], 'Spring stopover (Platte River, Nebraska)'], [[10, 11], 'Autumn passage south']] },
    { r: 'na', k: 'bird', name: 'Ruby-throated hummingbird', sci: 'Archilochus colubris', phases: [[[4, 5], 'Arriving across the Gulf of Mexico'], [[8, 9], 'Leaving south']] },
    { r: 'na', k: 'bird', name: 'Warblers', sci: 'Setophaga', phases: [[[5], 'Spring warbler wave'], [[9, 10], 'Autumn passage (night migration, radar-visible)']] },
    { r: 'na', k: 'mammal', name: 'Gray whale', sci: 'Eschrichtius robustus', phases: [[[12, 1, 2], 'Going south along the Pacific coast to Baja lagoons'], [[3, 4, 5], 'Going north with calves']] },
    { r: 'na', k: 'mammal', name: 'Caribou', sci: 'Rangifer tarandus', phases: [[[4, 5, 6], 'Moving to calving grounds'], [[9, 10, 11], 'Moving to winter range']] },
    { r: 'na', k: 'fish', name: 'Pacific salmon', sci: 'Oncorhynchus', phases: [[[7, 8, 9, 10, 11], 'Spawning runs up Pacific rivers']] },
    { r: 'na', k: 'fish', name: 'American shad', sci: 'Alosa sapidissima', phases: [[[3, 4, 5, 6], 'Spring runs up Atlantic rivers']] },
    // Africa
    { r: 'af', k: 'mammal', name: 'Wildebeest (Great Migration)', sci: 'Connochaetes taurinus', phases: [[[1, 2, 3], 'Calving in the southern Serengeti'], [[4, 5, 6], 'Moving north-west through the Serengeti'], [[7, 8, 9, 10], 'In the Masai Mara (Mara River crossings)'], [[11, 12], 'Heading back south with the short rains']] },
    { r: 'af', k: 'mammal', name: 'Straw-coloured fruit bat', sci: 'Eidolon helvum', phases: [[[10, 11, 12], 'Millions roosting at Kasanka, Zambia']] },
    { r: 'af', k: 'fish', name: 'Sardine run', sci: 'Sardinops sagax', phases: [[[5, 6, 7], 'Shoals moving up the Eastern Cape and KwaZulu-Natal coast']] },
    { r: 'af', k: 'bird', name: 'European migrants (swallows, storks, bee-eaters)', sci: 'Hirundo rustica', phases: [[[9, 10, 11], 'Arriving from Europe'], [[12, 1, 2], 'Wintering'], [[3, 4], 'Leaving north']] },
    { r: 'af', k: 'bird', name: 'Amur falcon', sci: 'Falco amurensis', phases: [[[11, 12, 1, 2, 3], 'Wintering in southern Africa after crossing the Indian Ocean']] },
    // Asia
    { r: 'as', k: 'bird', name: 'Amur falcon', sci: 'Falco amurensis', phases: [[[10, 11], 'Huge roosts in Nagaland (India) before the ocean crossing'], [[4, 5], 'Returning to East Asia']] },
    { r: 'as', k: 'bird', name: 'Bar-headed goose', sci: 'Anser indicus', phases: [[[10, 11], 'Flying over the Himalaya to India'], [[3, 4], 'Returning to Central Asia']] },
    { r: 'as', k: 'bird', name: 'Shorebirds of the Yellow Sea', sci: 'Limosa lapponica', phases: [[[3, 4, 5], 'Northward stopover on Yellow Sea mudflats'], [[8, 9, 10], 'Southward stopover']] },
    { r: 'as', k: 'insect', name: 'Globe skimmer dragonfly', sci: 'Pantala flavescens', phases: [[[10, 11, 12], 'Crossing from India to East Africa over the Indian Ocean']] },
    // South America
    { r: 'sa', k: 'mammal', name: 'Humpback whale', sci: 'Megaptera novaeangliae', phases: [[[7, 8, 9, 10, 11], 'Breeding off Brazil (Abrolhos) and Colombia/Ecuador']] },
    { r: 'sa', k: 'mammal', name: 'Southern right whale', sci: 'Eubalaena australis', phases: [[[6, 7, 8, 9, 10, 11, 12], 'In Península Valdés bays, Argentina']] },
    { r: 'sa', k: 'bird', name: 'Magellanic penguin', sci: 'Spheniscus magellanicus', phases: [[[9, 10], 'Returning to Patagonian colonies'], [[11, 12, 1, 2], 'Breeding'], [[3, 4], 'Leaving north to winter at sea']] },
    { r: 'sa', k: 'bird', name: 'North American shorebirds and swallows', sci: 'Hirundo rustica', phases: [[[9, 10, 11], 'Arriving for the southern summer'], [[3, 4], 'Leaving north']] },
  ];
  const REGION_NAMES = { nz: 'New Zealand', au: 'Australia', eu: 'Europe', na: 'North America', af: 'Africa', as: 'Asia', sa: 'South America' };
  const KINDS = { bird: 'Birds', mammal: 'Mammals', fish: 'Fish', insect: 'Insects', animal: 'Other animals' };
  const EU_CC = 'AD AL AT BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GI GR HR HU IE IM IS IT LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS SE SI SK SM UA VA XK'.split(' ');

  function region(loc) {
    if (!loc) return null;
    const { lat, lon } = loc;
    const cc = loc.cc;
    if (cc === 'NZ') return 'nz';
    if (cc === 'AU') return 'au';
    if (EU_CC.indexOf(cc) >= 0 || (lat > 34 && lat < 72 && lon > -25 && lon < 45)) return 'eu';
    if (lat > 14 && lat < 75 && lon > -170 && lon < -50) return 'na';
    if (lat > -56 && lat <= 14 && lon > -82 && lon < -34) return 'sa';
    if (lat > -36 && lat < 37 && lon > -18 && lon < 52) return 'af';
    if (lat > -11 && lat < 75 && lon >= 45 && lon < 150) return 'as';
    if (lat < -10 && lon > 110 && lon < 155) return 'au';
    if (lat < -30 && lon > 160) return 'nz';
    return null;
  }
  function migrationsNow(month) {
    const r = region(E.location());
    if (!r) return { region: null, now: [], soon: [] };
    const m = month || new Date().getMonth() + 1;
    const nextM = (m % 12) + 1;
    const all = MIGRANTS.filter((x) => x.r === r);
    const now = [], soon = [];
    all.forEach((x) => {
      const ph = x.phases.find((p) => p[0].indexOf(m) >= 0);
      if (ph) now.push(Object.assign({ phase: ph[1], seen: seen(x.sci) }, x));
      else {
        const nx = x.phases.find((p) => p[0].indexOf(nextM) >= 0);
        if (nx) soon.push(Object.assign({ phase: nx[1], seen: seen(x.sci) }, x));
      }
    });
    return { region: r, name: REGION_NAMES[r], all, now, soon };
  }
  // Recent sightings near you (iNaturalist, eBird) for this species or genus.
  function seen(sci) {
    if (!sci) return null;
    const s = sci.toLowerCase();
    const hit = (x) => x.sci && (x.sci.toLowerCase() === s || x.sci.toLowerCase().indexOf(s + ' ') === 0);
    const i = (cache.inat || []).filter(hit).reduce((t, x) => t + (x.n || 0), 0);
    const b = (cache.ebird || []).filter(hit);
    return i || b.length ? { inat: i, ebird: b.length, ebirdLatest: b.length ? b.map((x) => x.at).sort().pop() : null } : null;
  }

  // ---------- drawing ----------
  const ui = { offset: 0, pick: 'mars', showComets: true, zoom: 'all' };
  const SIZE = 420, C = SIZE / 2, RMAX = C - 18;
  const INNER_AU = 2.4;
  // Whole system: square-root scale out to Neptune. Inner: true scale out to 2.4 AU, anything further sits on the edge.
  const scaleR = (au) => (ui.zoom === 'inner' ? RMAX * 0.9 * Math.min(au, INNER_AU * 1.06) / INNER_AU : RMAX * Math.sqrt(Math.min(au, 31) / 31));
  function toXY(v) {
    const r = Math.sqrt(v.x * v.x + v.y * v.y);
    if (!r) return [C, C];
    const s = scaleR(r) / r;
    return [C + v.x * s, C - v.y * s];
  }
  const offEdge = (v) => ui.zoom === 'inner' && Math.sqrt(v.x * v.x + v.y * v.y) > INNER_AU * 1.06;
  const f1 = (n) => Math.round(n * 10) / 10;

  function systemSvg(ms) {
    const snap = snapshot(ms);
    const jd = jdOf(ms);
    let s = `<svg class="sky-svg" viewBox="0 0 ${SIZE} ${SIZE}" role="img" aria-label="Top-down view of the solar system on ${esc(fmtDate(ms, true))}">`;
    // Direction marker: the March equinox direction (where the Sun appears from Earth in March is the opposite).
    s += `<line x1="${C}" y1="${C}" x2="${SIZE - 6}" y2="${C}" class="sky-axis"/><text x="${SIZE - 6}" y="${C + 12}" class="sky-tiny" text-anchor="end">♈︎ March equinox direction</text>`;
    if (ui.zoom === 'inner') s += `<circle cx="${C}" cy="${C}" r="${f1(RMAX * 0.954)}" class="sky-edge"/>`;
    PLANETS.forEach((p) => {
      if (ui.zoom === 'inner' && elements(p, jd).a > INNER_AU) return;
      const pts = orbitPath(p, jd, 120).map(toXY);
      s += `<polyline class="sky-orbit${p.id === 'earth' ? ' earth' : ''}" points="${pts.map((x) => f1(x[0]) + ',' + f1(x[1])).join(' ')}"/>`;
    });
    // Comets: a stretch of their path and where they are.
    const comets = ui.showComets ? (cometList(ms) || []).slice(0, 6) : [];
    comets.forEach((c) => {
      // Split the path where it leaves the picture so it doesn't run along the edge.
      const segs = [[]];
      for (let k = -150; k <= 150; k += 5) {
        const v = cometPos(c, jd + k);
        if (offEdge(v)) {
          if (segs[segs.length - 1].length) segs.push([]);
        } else segs[segs.length - 1].push(toXY(v));
      }
      segs.filter((g) => g.length > 1).forEach((g) => (s += `<polyline class="sky-comet-path" points="${g.map((x) => f1(x[0]) + ',' + f1(x[1])).join(' ')}"/>`));
    });
    s += `<circle cx="${C}" cy="${C}" r="7" class="orbit-sun"><title>Sun</title></circle>`;
    const ep = toXY(snap.earth);
    const pick = ui.pick && snap.planets[ui.pick];
    if (pick && ui.pick !== 'earth') {
      const pp = toXY(pick.h);
      s += `<line x1="${f1(ep[0])}" y1="${f1(ep[1])}" x2="${f1(pp[0])}" y2="${f1(pp[1])}" class="sky-ray"/>`;
      const mx = (ep[0] + pp[0]) / 2, my = (ep[1] + pp[1]) / 2;
      s += `<text x="${f1(mx)}" y="${f1(my - 5)}" class="sky-ray-label" text-anchor="middle">${esc(fmtAU(pick.dist))}</text>`;
    }
    comets.forEach((c) => {
      const [x, y] = toXY(c.h);
      s += `<g class="sky-comet"><path d="M${f1(x)} ${f1(y - 4)} L${f1(x + 4)} ${f1(y)} L${f1(x)} ${f1(y + 4)} L${f1(x - 4)} ${f1(y)} Z"/><text x="${f1(x + 6)}" y="${f1(y + 3)}" class="sky-tiny">${esc(shortName(c.name))}</text><title>${esc(c.name)}: ${esc(fmtAU(c.delta))} from Earth</title></g>`;
    });
    PLANETS.forEach((p) => {
      const r = snap.planets[p.id];
      const [x, y] = toXY(r.h);
      const big = ui.zoom === 'inner' ? (offEdge(r.h) ? 3.5 : 5.5) : { jupiter: 6, saturn: 5.5, uranus: 4.5, neptune: 4.5, earth: 4.5, venus: 4.5 }[p.id] || 3.5;
      s += `<g class="sky-planet${ui.pick === p.id ? ' on' : ''}" data-action="env-sky-pick" data-p="${p.id}"><circle cx="${f1(x)}" cy="${f1(y)}" r="${big}" style="fill:${p.color}"/>${ui.pick === p.id ? `<circle cx="${f1(x)}" cy="${f1(y)}" r="${big + 3.5}" class="sky-ring"/>` : ''}<text x="${f1(x)}" y="${f1(y - big - 4)}" class="sky-label" text-anchor="${x > SIZE - 45 ? 'end' : x < 45 ? 'start' : 'middle'}">${p.name}${offEdge(r.h) ? ' →' : ''}</text><title>${p.name}: ${f1(r.sunDist * 100) / 100} AU from the Sun${r.dist ? `, ${esc(fmtAU(r.dist))} from Earth` : ''}</title></g>`;
    });
    return s + '</svg>';
  }

  function distanceRows(ms) {
    const snap = snapshot(ms);
    const ev = events();
    return OTHERS.map((p) => {
      const r = snap.planets[p.id];
      const tomorrow = snapshot(ms + DAY).planets[p.id].dist;
      const n = ev.next[p.id] || {};
      const where = r.elong < 15 ? 'too close to the Sun to see' : `${r.evening ? 'evening' : 'morning'} sky, ${Math.round(r.elong)}° from the Sun${p.eye ? '' : ' (telescope/binoculars)'}`;
      return `<tr class="${ui.pick === p.id ? 'on' : ''}"><td><button class="sky-pick" data-action="env-sky-pick" data-p="${p.id}"><i style="background:${p.color}"></i>${p.name}</button></td>
        <td><b>${esc(fmtAU(r.dist))}</b><br><small class="muted">${r.dist.toFixed(2)} AU · ${lightTime(r.dist)}</small></td>
        <td>${tomorrow < r.dist ? '↘ closer' : '↗ farther'}</td>
        <td class="small">${esc(where)}</td>
        <td class="small">${n.close ? `${esc(fmtDate(n.close.ms))}<br><span class="muted">${esc(fmtAU(n.close.dist))}</span>` : '–'}</td>
        <td class="small">${n.far ? `${esc(fmtDate(n.far.ms))}<br><span class="muted">${esc(fmtAU(n.far.dist))}</span>` : '–'}</td></tr>`;
    }).join('');
  }

  function matrix(ms) {
    const snap = snapshot(ms);
    let h = '<div class="table-wrap"><table class="data-table sky-matrix"><thead><tr><th>AU apart</th>' + PLANETS.map((p) => `<th>${p.name.slice(0, 3)}</th>`).join('') + '</tr></thead><tbody>';
    PLANETS.forEach((a) => {
      h += `<tr><th>${a.name}</th>` + PLANETS.map((b) => (a === b ? '<td class="muted">–</td>' : `<td>${len(sub(snap.planets[a.id].h, snap.planets[b.id].h)).toFixed(2)}</td>`)).join('') + '</tr>';
    });
    return h + '</tbody></table></div><p class="muted small">1 AU = Earth–Sun distance = 149.6 million km.</p>';
  }

  function dayLabel(ms) {
    return `${fmtDate(ms, true)}${ui.offset ? ` (${daysFromNow(ms)})` : ' (today)'}`;
  }

  function planetsCard() {
    const ms = startOfToday() + ui.offset * DAY;
    const ev = events();
    const upcoming = ev.list.filter((e) => (e.end || e.ms) >= startOfToday() - DAY && e.ms <= startOfToday() + 730 * DAY);
    const icon = { close: '◎', far: '○', elong: '✦', conj: '⚭', parade: '☰' };
    const evRow = (e) => `<li><span class="sky-ev-icon" aria-hidden="true">${icon[e.kind]}</span><span class="sky-ev-date">${esc(e.kind === 'parade' && e.start !== e.end ? `${fmtDate(e.start)} – ${fmtDate(e.end)}` : fmtDate(e.ms))}</span><span>${esc(e.text)} <span class="muted">${esc(daysFromNow(e.ms))}</span></span><button class="text-btn" data-action="env-sky-go" data-ms="${e.ms}">Show</button></li>`;
    const first = upcoming.slice(0, 10), rest = upcoming.slice(10);
    return `<section class="card env-card sky-card" id="sky-planets"><header class="card-head"><h3>Planets and orbits</h3><p class="card-sub">Where every planet is right now, how far apart they are, and when they come closest, go farthest and line up in the sky</p></header>
      <div class="sky-row">
        <div class="sky-vis">
          <div id="sky-svg-box">${systemSvg(ms)}</div>
          <div class="segmented small sky-zoom" role="group" aria-label="Zoom">${[['all', 'Whole system'], ['inner', 'Inner planets (true scale)']].map(([k, n]) => `<button class="${ui.zoom === k ? 'on' : ''}" data-action="env-sky-zoom" data-zoom="${k}">${n}</button>`).join('')}</div>
          <div class="sky-slider"><input id="sky-day" type="range" min="-365" max="730" step="1" value="${ui.offset}" aria-label="Move the date"><div><span id="sky-day-label">${esc(dayLabel(ms))}</span> <button class="text-btn" data-action="env-sky-go" data-ms="">Today</button></div></div>
          <p class="muted small">Seen from above the Earth’s orbit. “Whole system” uses a square-root scale so the inner planets fit; “Inner planets” is to scale, with the outer planets on the edge in their direction. Drag the slider to move up to a year back or two years ahead. Tap a planet to draw its line from Earth.</p>
        </div>
        <div class="sky-side">
          <h4 class="env-sub" style="margin-top:0">Coming up</h4>
          ${upcoming.length ? `<ul class="sky-events">${first.map(evRow).join('')}</ul>${rest.length ? `<details class="sky-more"><summary>${rest.length} more in the next two years</summary><ul class="sky-events">${rest.map(evRow).join('')}</ul></details>` : ''}` : '<p class="empty">Nothing found.</p>'}
        </div>
      </div>
      <h4 class="env-sub">Distance from Earth <span class="muted" id="sky-dist-date">on ${esc(fmtDate(ms, true))}</span></h4>
      <div class="table-wrap"><table class="data-table sky-table"><thead><tr><th>Planet</th><th>Now</th><th>Trend</th><th>Where to look</th><th>Next closest</th><th>Next farthest</th></tr></thead><tbody id="sky-dist-body">${distanceRows(ms)}</tbody></table></div>
      <details class="sky-more"><summary>Distances between all planets</summary><div id="sky-matrix">${matrix(ms)}</div></details>
      <p class="src">Source: worked out in the app from <a href="${SOURCES.planets.url}" target="_blank" rel="noopener">${esc(SOURCES.planets.name)}</a> (accurate to well under a degree; dates can be off by a day). “Closest” for Mercury and Venus means between us and the Sun. Parade = 5+ planets (3+ bright) on the same side of the Sun and 15°+ from it.</p>
    </section>`;
  }

  function fmtMeters(a, b) {
    const f = (m) => (m >= 1000 ? `${Math.round(m / 100) / 10} km` : `${Math.round(m)} m`);
    return a == null ? '' : `${f(a)}–${f(b)}`;
  }
  function cometsCard() {
    const ms = Date.now();
    const list = cometList(ms) || [];
    const src = cometSource();
    const errs = cache.errors || {};
    const weeks = Math.floor((ms - SNAPSHOT.ms) / (7 * DAY));
    let h = `<section class="card env-card sky-card"><header class="card-head card-head-row"><div><h3>Comets and near-Earth flybys</h3><p class="card-sub">The brightest comets right now, and asteroids passing Earth this week</p></div>
      <div class="button-row"><label class="inline small"><input type="checkbox" data-sky-comets ${ui.showComets ? 'checked' : ''}> Show on orbit map</label><button class="text-btn" data-action="env-sky-refresh" ${loading ? 'disabled' : ''}>${loading ? 'Loading…' : 'Refresh'}</button></div></header>`;
    const shown = list.filter((c) => c.mag == null || c.mag < 15).slice(0, 8);
    const best = shown.reduce((m, c) => (c.mag != null && (m == null || c.mag < m) ? c.mag : m), null);
    h += `<p class="small">${best == null ? 'No comet brightness available.' : best <= 6 ? '<b>A comet is bright enough to see without binoculars under a dark sky.</b>' : best <= 9 ? '<b>The brightest comet needs binoculars.</b>' : '<b>No comet is bright enough for the eye or binoculars right now.</b> The brightest need a telescope.'}</p>`;
    if (shown.length) {
      h += `<div class="table-wrap"><table class="data-table sky-table"><thead><tr><th>Comet</th><th>From Earth</th><th>From Sun</th><th>Brightness</th><th>Closest to Earth</th></tr></thead><tbody>
        ${shown.map((c) => `<tr><td><b>${esc(shortName(c.name))}</b><br><small class="muted">${esc(c.name)}${c.note ? ' · ' + esc(c.note) : ''}</small></td><td>${esc(fmtAU(c.delta))}<br><small class="muted">${c.delta.toFixed(2)} AU</small></td><td>${c.r.toFixed(2)} AU<br><small class="muted">perihelion ${esc(fmtDate(msOfJd(c.tp), true))}</small></td><td>${c.mag == null ? '–' : 'mag ' + c.mag.toFixed(1)}<br><small class="muted">${esc(seeWith(c.mag))}</small></td><td>${c.nextClose.jd > jdOf(ms) + 1 ? `${esc(fmtDate(msOfJd(c.nextClose.jd)))}<br><small class="muted">${esc(fmtAU(c.nextClose.d))}</small>` : '<span class="muted">now, moving away</span>'}</td></tr>`).join('')}
      </tbody></table></div>`;
    }
    h += src === 'builtin'
      ? `<p class="muted small">Built-in list from ${esc(fmtDate(SNAPSHOT.ms, true))}: orbits from JPL, brightness from amateur sightings carried forward by distance${weeks >= 6 ? `. <b>It is ${weeks} weeks old</b>, so new comets are missing; check the links below or update the app` : ''}. Lower magnitude = brighter; 6 is the naked-eye limit under a dark sky. For live JPL data open the app with start.bat / start.command.</p>`
      : '<p class="muted small">Live list from JPL. Brightness is a forecast from JPL’s comet magnitude parameters; comets often end up brighter or fainter than predicted. Lower magnitude = brighter (6 is the naked-eye limit).</p>';
    h += `<p class="small">Current sightings: <a href="http://aerith.net/comet/weekly/current.html" target="_blank" rel="noopener">Weekly bright comets (Seiichi Yoshida)</a> · <a href="https://cobs.si/" target="_blank" rel="noopener">COBS observations</a> · <a href="https://theskylive.com/comets" target="_blank" rel="noopener">TheSkyLive comet finder</a></p>`;
    // Flybys: JPL's 60-day list when the local server is there, else NASA NeoWs (7 days).
    if (cache.cad && cache.cad.length) {
      h += '<h4 class="env-sub">Close flybys in the next 60 days <span class="muted">(within 0.05 AU, about 19 Moon distances)</span></h4>';
      h += `<div class="table-wrap"><table class="data-table sky-table"><thead><tr><th>Date</th><th>Object</th><th>Distance</th><th>Speed</th><th>Size (est.)</th></tr></thead><tbody>
        ${cache.cad.slice(0, 20).map((c) => `<tr><td>${esc(fmtDate(c.ms))}<br><small class="muted">${esc(daysFromNow(c.ms))}</small></td><td>${esc(c.name)}</td><td><b>${(c.dist / LD_AU).toFixed(1)}</b> Moon distances<br><small class="muted">${Math.round((c.dist * AU_KM) / 1000).toLocaleString()} thousand km</small></td><td>${c.v == null ? '–' : c.v.toFixed(1) + ' km/s'}</td><td>${esc(sizeFromH(c.h))}</td></tr>`).join('')}
      </tbody></table></div>`;
    } else if (cache.neo && cache.neo.length) {
      const near = cache.neo.filter((c) => c.ms >= ms - DAY);
      h += `<h4 class="env-sub">Asteroids passing Earth in the next 7 days <span class="muted">(${near.length} in total, closest first)</span></h4>`;
      h += `<div class="table-wrap"><table class="data-table sky-table"><thead><tr><th>Date</th><th>Object</th><th>Distance</th><th>Speed</th><th>Size (est.)</th></tr></thead><tbody>
        ${near.slice(0, 10).map((c) => `<tr><td>${esc(fmtDate(c.ms))}<br><small class="muted">${esc(daysFromNow(c.ms))}</small></td><td>${c.url ? `<a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.name)}</a>` : esc(c.name)}${c.hazardous ? '<br><small class="muted">on NASA’s “potentially hazardous” list (a size and orbit class, not a threat now)</small>' : ''}</td><td><b>${(c.dist / LD_AU).toFixed(1)}</b> Moon distances<br><small class="muted">${Math.round((c.dist * AU_KM) / 1000).toLocaleString()} thousand km</small></td><td>${c.v == null ? '–' : c.v.toFixed(1) + ' km/s'}</td><td>${esc(fmtMeters(c.dMin, c.dMax))}</td></tr>`).join('')}
      </tbody></table></div>`;
    } else {
      h += '<h4 class="env-sub">Asteroids passing Earth this week</h4>';
      h += `<p class="empty">${loading ? 'Loading…' : cache.neo ? 'No asteroid passes listed for the next 7 days.' : esc(errs.neo ? 'NASA NeoWs could not be loaded: ' + errs.neo : 'Not loaded yet.')}</p>`;
    }
    h += '<p class="muted small">None of these is on a collision course. Size is a range because it is worked out from brightness.</p>';
    h += `<p class="src">Sources: ${src === 'jpl' ? `<a href="${SOURCES.sbdb.url}" target="_blank" rel="noopener">${SOURCES.sbdb.name}</a>` : `orbits from <a href="${SOURCES.sbdb.url}" target="_blank" rel="noopener">${SOURCES.sbdb.name}</a>, sightings from <a href="http://aerith.net/comet/weekly/current.html" target="_blank" rel="noopener">aerith.net</a>`} · ${cache.cad && cache.cad.length ? `<a href="${SOURCES.cad.url}" target="_blank" rel="noopener">${SOURCES.cad.name}</a>` : `<a href="${SOURCES.neows.url}" target="_blank" rel="noopener">${SOURCES.neows.name}</a>`}${cache.fetchedAt ? ` · loaded ${new Date(cache.fetchedAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}</p>`;
    return h + '</section>';
  }

  function monthBar(x, cur) {
    const on = new Set();
    x.phases.forEach((p) => p[0].forEach((m) => on.add(m)));
    let s = '<span class="mig-months" aria-hidden="true">';
    for (let m = 1; m <= 12; m++) s += `<i class="${on.has(m) ? 'on' : ''}${m === cur ? ' cur' : ''}" title="${new Date(2000, m - 1, 1).toLocaleDateString(undefined, { month: 'short' })}"></i>`;
    return s + '</span>';
  }

  function migrationsCard() {
    const loc = E.location();
    const m = new Date().getMonth() + 1;
    const mig = migrationsNow(m);
    const errs = cache.errors || {};
    const key = getEbirdKey();
    let h = `<section class="card env-card sky-card"><header class="card-head"><h3>Migrations</h3><p class="card-sub">Birds, animals, fish and insects on the move ${mig.name ? `in ${esc(mig.name)}` : 'near you'} this month</p></header>`;
    if (!mig.region) {
      h += `<p class="empty">No built-in migration calendar for this part of the world yet. Recent sightings near you are below.</p>`;
    } else {
      const seenTxt = (x) => (x.seen ? `<span class="pill pill-pos" title="Recent records within about 60 km">seen nearby${x.seen.inat ? ` · ${x.seen.inat} iNat` : ''}${x.seen.ebird ? ` · eBird ${esc(String(x.seen.ebirdLatest || '').slice(5, 10))}` : ''}</span>` : '');
      const groups = {};
      mig.now.forEach((x) => (groups[x.k] = groups[x.k] || []).push(x));
      h += Object.keys(KINDS).filter((k) => groups[k]).map((k) => `<h4 class="env-sub">${KINDS[k]}</h4><ul class="mig-list">${groups[k].map((x) => `<li><div><b>${esc(x.name)}</b> <i class="muted">${esc(x.sci)}</i> ${seenTxt(x)}<br><span class="small">${esc(x.phase)}</span></div>${monthBar(x, m)}</li>`).join('')}</ul>`).join('');
      if (!mig.now.length) h += '<p class="empty">Nothing in the calendar for this month.</p>';
      if (mig.soon.length) h += `<p class="small" style="margin-top:12px"><b>Starting next month:</b> ${mig.soon.map((x) => `${esc(x.name)} <span class="muted">(${esc(x.phase.toLowerCase())})</span>`).join('; ')}</p>`;
    }
    // Live: migratory-looking things seen nearby recently.
    if (loc) {
      if (cache.inat) {
        const total = cache.inatTotal || cache.inat.length;
        const top = cache.inat.slice(0, 8).map((x) => `${esc(x.common || x.sci)} <span class="muted">${x.n}</span>`).join(', ');
        h += `<h4 class="env-sub">Seen near you in the last 30 days</h4><p class="small">${total} species on iNaturalist within 60 km${top ? `; most recorded: ${top}` : ''}.</p>`;
      } else if (errs.inat) h += `<p class="hint small">iNaturalist could not be loaded: ${esc(errs.inat)}</p>`;
      if (cache.ebird) h += `<p class="small">eBird: ${cache.ebird.length} bird species reported within 30 km in the last 14 days.</p>`;
      else if (key && errs.ebird) h += `<p class="hint small">eBird could not be loaded: ${esc(errs.ebird)}</p>`;
    }
    h += `<form class="settings-form sky-ebird" data-form="env-sky-ebird"><label class="field"><span>eBird API key (optional) ${key ? '<span class="pill pill-pos">saved</span>' : ''}</span><input type="password" name="key" autocomplete="off" placeholder="${key ? '•••••••• (saved)' : 'For live bird reports near you'}"></label><div class="button-row"><button type="submit" class="secondary-btn">Save</button>${key ? '<button type="button" class="text-btn danger" data-action="env-sky-ebird-forget">Remove key</button>' : ''}</div><p class="footnote">Free from <a href="https://ebird.org/api/keygen" target="_blank" rel="noopener">ebird.org/api/keygen</a> (needs an eBird account). Stays in this browser, never in backups.</p></form>`;
    h += `<p class="src">Source: built-in migration calendar (typical months; each year shifts with the weather), live records from <a href="${SOURCES.inat.url}" target="_blank" rel="noopener">iNaturalist</a>${key ? ` and <a href="${SOURCES.ebird.url}" target="_blank" rel="noopener">eBird</a>` : ''}</p>`;
    return h + '</section>';
  }

  let hooks = { render: () => {}, toast: () => {} };
  function init(h) {
    hooks = Object.assign(hooks, h);
  }
  function renderCards() {
    if (needsRefresh() && !loading) setTimeout(() => refresh(false, () => hooks.render()), 0);
    let html = '';
    try {
      html += planetsCard();
    } catch (e) {
      html += `<section class="card"><p class="empty">Planet view failed: ${esc(e.message)}</p></section>`;
    }
    html += '<div class="outside-grid">' + cometsCard() + migrationsCard() + '</div>';
    return html;
  }

  // Slider: redraw just the picture and the table, so dragging stays smooth.
  function redrawAt() {
    const ms = startOfToday() + ui.offset * DAY;
    const box = document.getElementById('sky-svg-box');
    if (box) box.innerHTML = systemSvg(ms);
    const lbl = document.getElementById('sky-day-label');
    if (lbl) lbl.textContent = dayLabel(ms);
    const dd = document.getElementById('sky-dist-date');
    if (dd) dd.textContent = 'on ' + fmtDate(ms, true);
    const tb = document.getElementById('sky-dist-body');
    if (tb) tb.innerHTML = distanceRows(ms);
    const mx = document.getElementById('sky-matrix');
    if (mx) mx.innerHTML = matrix(ms);
  }
  document.addEventListener('input', (ev) => {
    if (ev.target && ev.target.id === 'sky-day') {
      ui.offset = Number(ev.target.value) || 0;
      redrawAt();
    }
  });
  document.addEventListener('change', (ev) => {
    if (ev.target && ev.target.matches && ev.target.matches('[data-sky-comets]')) {
      ui.showComets = ev.target.checked;
      redrawAt();
    }
  });

  function handleAction(action, el) {
    switch (action) {
      case 'env-sky-pick':
        ui.pick = ui.pick === el.dataset.p ? null : el.dataset.p;
        redrawAt();
        return true;
      case 'env-sky-go': {
        const ms = Number(el.dataset.ms);
        ui.offset = ms ? Math.max(-365, Math.min(730, Math.round((ms - startOfToday()) / DAY))) : 0;
        const sl = document.getElementById('sky-day');
        if (sl) sl.value = ui.offset;
        redrawAt();
        const card = document.getElementById('sky-planets');
        if (card && ms) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return true;
      }
      case 'env-sky-zoom':
        ui.zoom = el.dataset.zoom;
        document.querySelectorAll('[data-action="env-sky-zoom"]').forEach((b) => b.classList.toggle('on', b.dataset.zoom === ui.zoom));
        redrawAt();
        return true;
      case 'env-sky-refresh':
        refresh(true, () => hooks.render());
        hooks.render();
        return true;
      case 'env-sky-ebird-forget':
        setEbirdKey('');
        delete cache.ebird;
        writeCache();
        hooks.toast('eBird key removed.');
        hooks.render();
        return true;
    }
    return false;
  }
  function handleSubmit(form) {
    if (form.dataset.form !== 'env-sky-ebird') return false;
    const k = form.key.value.trim();
    if (k) setEbirdKey(k);
    hooks.toast(k ? 'Saved. Loading eBird…' : 'Nothing to save.');
    if (k) refresh(true, () => hooks.render());
    return true;
  }

  // Short form for Claude.
  function summaryForAI() {
    const now = Date.now();
    const snap = snapshot(now);
    const out = {
      source: 'planets worked out in the app (JPL approximate elements); comets from NASA JPL (or a built-in list), flybys from NASA JPL or NeoWs; migrations from a built-in calendar plus iNaturalist/eBird sightings',
      planets: OTHERS.map((p) => {
        const r = snap.planets[p.id];
        return `${p.name}: ${r.dist.toFixed(2)} AU from Earth, ${r.elong < 15 ? 'too close to the Sun to see' : `${r.evening ? 'evening' : 'morning'} sky ${Math.round(r.elong)}° from Sun`}`;
      }),
      upcoming: events().list.filter((e) => e.ms >= startOfToday() - DAY).slice(0, 8).map((e) => `${new Date(e.ms).toISOString().slice(0, 10)}: ${e.text}`),
    };
    const cl = cometList(now);
    if (cl) out.comets = cl.slice(0, 4).map((c) => `${shortName(c.name)}: ${c.delta.toFixed(2)} AU from Earth, mag ${c.mag == null ? '?' : c.mag.toFixed(1)} (${seeWith(c.mag)})`);
    if (!cache.cad && cache.neo) out.flybys_7d = cache.neo.slice(0, 5).map((c) => `${new Date(c.ms).toISOString().slice(0, 10)} ${c.name} at ${(c.dist / LD_AU).toFixed(1)} lunar distances`);
    if (cache.cad) out.flybys_60d = cache.cad.slice(0, 5).map((c) => `${new Date(c.ms).toISOString().slice(0, 10)} ${c.name} at ${(c.dist / LD_AU).toFixed(1)} lunar distances`);
    const mig = migrationsNow();
    if (mig.region) out.migrations_now = mig.now.map((x) => `${x.name} (${x.k}): ${x.phase}${x.seen ? ' [seen nearby recently]' : ''}`);
    return out;
  }

  window.Sky = { init, renderCards, handleAction, handleSubmit, refresh, needsRefresh, summaryForAI, snapshot, events, cometPos, cometList, migrationsNow, region, MIGRANTS, PLANETS };
})();
