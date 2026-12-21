/*
 * Outside page: safety near you. Natural hazards, human-caused incidents
 * (from news), and disease outbreaks with how they spread, who they kill
 * and how far treatment has come.
 *
 * Every number shown names its source. Where no free live feed exists the
 * card says so instead of guessing.
 *
 *   Hazards   USGS earthquakes, GDACS (UN/EU JRC), NASA EONET, Smithsonian
 *             GVP weekly volcano report, NOAA tsunami centres, official
 *             warnings (US NWS, NZ MetService), plus the Open-Meteo forecast
 *             for storms, heat, cold, flooding rain and fire weather.
 *   Incidents GDELT news monitor: headlines from the last 7 days that
 *             mention your country, sorted into categories.
 *   Outbreaks WHO Disease Outbreak News, WHO COVID-19 weekly counts, and a
 *             built-in reference table from WHO / CDC fact sheets.
 *
 * Sites that block calls from web pages go through serve.py (/sky/fetch).
 */
(function () {
  'use strict';
  const S = window.Store;
  const E = window.Env;
  const esc = window.Charts.esc;
  const CACHE_KEY = 'minimal-tracker-alerts-cache';
  const DAY = 864e5;
  const STALE = { hazards: 30 * 60e3, news: 3 * 3600e3, health: 6 * 3600e3 };
  const RETRY_MS = 3 * 60e3; // after a failed round, wait before trying again

  const SOURCES = {
    usgs: { name: 'USGS earthquake catalogue', url: 'https://earthquake.usgs.gov/earthquakes/search/' },
    gdacs: { name: 'GDACS (UN OCHA / EU Joint Research Centre)', url: 'https://www.gdacs.org/' },
    eonet: { name: 'NASA EONET (Earth Observatory Natural Event Tracker)', url: 'https://eonet.gsfc.nasa.gov/' },
    gvp: { name: 'Smithsonian Global Volcanism Program weekly report', url: 'https://volcano.si.edu/reports_weekly.cfm' },
    tsunami: { name: 'NOAA Tsunami Warning Centers (PTWC / NTWC)', url: 'https://www.tsunami.gov/' },
    nws: { name: 'US National Weather Service alerts', url: 'https://www.weather.gov/alerts' },
    metservice: { name: 'MetService severe weather warnings (NZ)', url: 'https://www.metservice.com/warnings/home' },
    forecast: { name: 'Open-Meteo forecast', url: 'https://open-meteo.com/en/docs' },
    gdelt: { name: 'GDELT Project news monitor', url: 'https://www.gdeltproject.org/' },
    who: { name: 'WHO Disease Outbreak News', url: 'https://www.who.int/emergencies/disease-outbreak-news' },
    whocovid: { name: 'WHO COVID-19 dashboard data', url: 'https://data.who.int/dashboards/covid19/data' },
  };

  // ---------- small helpers ----------
  const rad = (d) => (d * Math.PI) / 180;
  function km(lat1, lon1, lat2, lon2) {
    const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
  const num = (v) => (v == null || v === '' || !isFinite(Number(v)) ? null : Number(v));
  const r0 = (v) => (v == null || !isFinite(v) ? '–' : String(Math.round(v)));
  const fmtDay = (ms) => (ms ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');
  const ago = (ms) => {
    if (!ms) return '';
    const h = (Date.now() - ms) / 3600e3;
    if (h < 1) return 'just now';
    if (h < 48) return `${Math.round(h)} h ago`;
    return `${Math.round(h / 24)} days ago`;
  };
  function countryName(cc) {
    if (!cc) return '';
    try {
      return new Intl.DisplayNames(['en'], { type: 'region' }).of(cc) || cc;
    } catch (e) {
      return cc;
    }
  }
  function townName(loc) {
    return ((loc && loc.name) || '').split(',')[0].trim();
  }

  // ---------- cache ----------
  let cache = readCache();
  const loading = { hazards: false, news: false, health: false };
  let newsStep = '';
  function readCache() {
    try {
      return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}') || {};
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

  // ---------- fetching ----------
  const viaServer = () => window.location.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);
  async function getText(url, headers) {
    const tries = viaServer() ? ['/sky/fetch?u=' + encodeURIComponent(url), url] : [url];
    let last;
    for (const u of tries) {
      try {
        const r = await fetch(u, { headers: headers || {} });
        if (r.ok) return await r.text();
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
    if (!viaServer() && last && /fetch/i.test(last.message)) throw new Error('blocked by the browser; open the app with start.bat / start.command (http://localhost:8765) so the local server can fetch it');
    throw last || new Error('failed');
  }
  async function getJSON(url, headers) {
    const t = await getText(url, headers);
    try {
      return JSON.parse(t);
    } catch (e) {
      // GDELT sometimes leaves raw control characters in titles.
      try {
        return JSON.parse(t.replace(/[\u0000-\u001f]+/g, ' '));
      } catch (e2) {
        throw new Error(t.trim().slice(0, 140) || 'not JSON');
      }
    }
  }
  function parseXml(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('could not read the feed');
    return doc;
  }
  const tagText = (el, name) => {
    const n = el.getElementsByTagName(name)[0];
    return n ? n.textContent.trim() : '';
  };
  const stripHtml = (s) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

  function locKey() {
    const loc = E.location();
    return loc ? `${loc.lat},${loc.lon},${radiusKm()}` : '';
  }
  function radiusKm() {
    return Number(S.getState().settings.envAlertKm) || 500;
  }
  function group(name) {
    return cache[name] || {};
  }
  function needs(name) {
    const g = group(name);
    if (loading[name]) return false;
    if (g.locKey !== locKey()) return true;
    if (g.failedAt && Date.now() - g.failedAt < RETRY_MS) return false;
    return !g.fetchedAt || Date.now() - g.fetchedAt > STALE[name];
  }
  function needsRefresh() {
    return !!E.location() && (needs('hazards') || needs('news') || needs('health'));
  }

  async function runJobs(jobs) {
    const names = Object.keys(jobs);
    const res = await Promise.allSettled(names.map((n) => jobs[n]()));
    const out = { data: {}, errors: {} };
    res.forEach((r, i) => {
      if (r.status === 'fulfilled') out.data[names[i]] = r.value;
      else out.errors[names[i]] = (r.reason && r.reason.message) || 'failed';
    });
    return out;
  }
  function store(name, out, keepOld) {
    const old = group(name);
    const sameLoc = old.locKey === locKey();
    const g = { fetchedAt: Date.now(), locKey: locKey(), errors: out.errors, data: Object.assign({}, keepOld && sameLoc ? old.data : {}, out.data) };
    if (Object.keys(out.data).length === 0) g.failedAt = Date.now();
    cache[name] = g;
    writeCache();
  }

  // ---------- natural hazards: loading ----------
  async function loadHazards() {
    const loc = E.location();
    const R = radiusKm();
    const today = new Date().toISOString().slice(0, 10);
    const from30 = new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10);
    const pad = R / 111 + 1;
    const bbox = [loc.lon - pad / Math.max(0.2, Math.cos(rad(loc.lat))), loc.lat + pad, loc.lon + pad / Math.max(0.2, Math.cos(rad(loc.lat))), loc.lat - pad].map((v) => Math.round(v * 100) / 100);
    const jobs = {
      usgs: async () => {
        const j = await getJSON(`https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&latitude=${loc.lat}&longitude=${loc.lon}&maxradiuskm=${Math.min(R, 20001)}&starttime=${new Date(Date.now() - 14 * DAY).toISOString().slice(0, 10)}&minmagnitude=2.5&orderby=time&limit=60`);
        return (j.features || []).map((f) => ({ mag: num(f.properties.mag), place: f.properties.place, ms: f.properties.time, url: f.properties.url, tsunami: !!f.properties.tsunami, alert: f.properties.alert, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], depth: f.geometry.coordinates[2] }));
      },
      gdacs: async () => {
        const j = await getJSON(`https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=EQ;TC;FL;VO;DR;WF&fromDate=${from30}&toDate=${today}&alertlevel=Green;Orange;Red`);
        return (j.features || []).map((f) => {
          const p = f.properties || {};
          const g = f.geometry || {};
          const c = g.type === 'Point' ? g.coordinates : null;
          const url = p.url && (p.url.report || p.url.details);
          return { type: p.eventtype, name: p.name || p.eventname, desc: p.description || p.htmldescription || '', level: String(p.alertlevel || '').toLowerCase(), country: p.country || '', iso: (p.affectedcountries || []).map((x) => x.iso2 || x.iso3).filter(Boolean).concat(p.iso2 ? [p.iso2] : []), from: Date.parse(p.fromdate) || null, to: Date.parse(p.todate) || null, current: String(p.iscurrent) === 'true', sev: p.severitydata ? p.severitydata.severitytext : '', url: url || `https://www.gdacs.org/report.aspx?eventtype=${p.eventtype}&eventid=${p.eventid}`, lat: c ? c[1] : null, lon: c ? c[0] : null };
        });
      },
      eonet: async () => {
        const j = await getJSON(`https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=60&bbox=${bbox.join(',')}`);
        return (j.events || []).map((ev) => {
          const geo = ev.geometry || [];
          const g = geo[geo.length - 1] || {};
          let c = g.coordinates;
          while (Array.isArray(c) && Array.isArray(c[0])) c = c[0];
          return { title: ev.title, cats: (ev.categories || []).map((x) => x.id), ms: Date.parse(g.date) || null, url: (ev.sources && ev.sources[0] && ev.sources[0].url) || ev.link, src: ev.sources && ev.sources[0] ? ev.sources[0].id : '', lat: c ? c[1] : null, lon: c ? c[0] : null };
        });
      },
      gvp: async () => {
        const doc = parseXml(await getText('https://volcano.si.edu/news/WeeklyVolcanoRSS.xml'));
        return Array.from(doc.getElementsByTagName('item')).map((it) => {
          const pt = (tagText(it, 'georss:point') || '').split(/\s+/).map(Number);
          return { title: tagText(it, 'title'), url: tagText(it, 'link'), ms: Date.parse(tagText(it, 'pubDate')) || null, text: stripHtml(tagText(it, 'description')).slice(0, 400), lat: isFinite(pt[0]) ? pt[0] : null, lon: isFinite(pt[1]) ? pt[1] : null };
        });
      },
      tsunami: async () => {
        const feeds = ['https://www.tsunami.gov/events/xml/PHEBAtom.xml', 'https://www.tsunami.gov/events/xml/PAAQAtom.xml'];
        const out = [];
        for (const f of feeds) {
          const doc = parseXml(await getText(f));
          Array.from(doc.getElementsByTagName('entry')).forEach((en) => {
            const link = en.getElementsByTagName('link')[0];
            out.push({ title: tagText(en, 'title'), ms: Date.parse(tagText(en, 'updated')) || null, text: stripHtml(tagText(en, 'summary')).slice(0, 300), url: link ? link.getAttribute('href') : SOURCES.tsunami.url, lat: num(tagText(en, 'geo:lat')), lon: num(tagText(en, 'geo:long')) });
          });
        }
        return out;
      },
    };
    if (loc.cc === 'US')
      jobs.nws = async () => {
        const j = await getJSON(`https://api.weather.gov/alerts/active?point=${loc.lat},${loc.lon}`, { Accept: 'application/geo+json' });
        return (j.features || []).map((f) => ({ event: f.properties.event, title: f.properties.headline || f.properties.event, severity: f.properties.severity, area: f.properties.areaDesc, ms: Date.parse(f.properties.effective) || null, until: Date.parse(f.properties.expires) || null, url: 'https://alerts.weather.gov/' }));
      };
    if (loc.cc === 'NZ')
      jobs.metservice = async () => {
        const doc = parseXml(await getText('https://alerts.metservice.com/cap/rss'));
        return Array.from(doc.getElementsByTagName('item')).map((it) => ({ event: tagText(it, 'title'), title: tagText(it, 'title'), area: stripHtml(tagText(it, 'description')).slice(0, 300), ms: Date.parse(tagText(it, 'pubDate')) || null, url: tagText(it, 'link') || SOURCES.metservice.url }));
      };
    loading.hazards = true;
    try {
      store('hazards', await runJobs(jobs), true);
    } finally {
      loading.hazards = false;
    }
  }

  // ---------- natural hazards: judging ----------
  const HAZARDS = [
    { id: 'quake', name: 'Earthquakes', icon: '〰' },
    { id: 'volcano', name: 'Volcanic eruptions', icon: '▲' },
    { id: 'tsunami', name: 'Tsunamis', icon: '≈' },
    { id: 'storm', name: 'Storms (thunder, lightning, hail)', icon: '⚡' },
    { id: 'tornado', name: 'Tornadoes', icon: '🌪' },
    { id: 'cyclone', name: 'Cyclones / hurricanes / typhoons', icon: '🌀' },
    { id: 'flood', name: 'Floods', icon: '🌊' },
    { id: 'drought', name: 'Droughts', icon: '☀' },
    { id: 'fire', name: 'Wildfires / forest fires', icon: '🔥' },
    { id: 'heat', name: 'Heatwaves', icon: '🌡' },
    { id: 'cold', name: 'Cold waves', icon: '❄' },
    { id: 'sinkhole', name: 'Sinkholes', icon: '◌' },
    { id: 'avalanche', name: 'Avalanches', icon: '⛰' },
    { id: 'landslide', name: 'Landslides and mudslides', icon: '⛰' },
  ];
  const RANK = { go: 0, marginal: 1, nogo: 2 };
  const LABEL = { go: 'Nothing found', marginal: 'Watch', nogo: 'Alert', none: 'No live data' };
  // Official warning text -> hazard type.
  const WARN_MAP = [
    [/tornado/i, 'tornado'],
    [/hurricane|typhoon|tropical (storm|cyclone|depression)|cyclone/i, 'cyclone'],
    [/tsunami/i, 'tsunami'],
    [/thunder|lightning|hail|severe weather|storm/i, 'storm'],
    [/flood|heavy rain|rain warning|rain watch|coastal/i, 'flood'],
    [/heat|high temperature/i, 'heat'],
    [/freeze|frost|cold|wind chill|blizzard|winter|snow|ice storm/i, 'cold'],
    [/fire|red flag/i, 'fire'],
    [/avalanche/i, 'avalanche'],
    [/landslide|debris flow|mudslide/i, 'landslide'],
    [/volcan|ash/i, 'volcano'],
    [/drought/i, 'drought'],
    [/wind/i, 'storm'],
  ];
  const GDACS_MAP = { EQ: 'quake', TC: 'cyclone', FL: 'flood', VO: 'volcano', DR: 'drought', WF: 'fire' };
  const EONET_MAP = { earthquakes: 'quake', volcanoes: 'volcano', severeStorms: 'cyclone', floods: 'flood', drought: 'drought', wildfires: 'fire', tempExtremes: 'heat', landslides: 'landslide' };

  function hazards() {
    const loc = E.location();
    if (!loc) return null;
    const R = radiusKm();
    const d = group('hazards').data || {};
    const errs = group('hazards').errors || {};
    const out = {};
    HAZARDS.forEach((h) => (out[h.id] = { level: null, items: [], notes: [], srcs: new Set() }));
    const add = (id, level, item, src) => {
      const o = out[id];
      if (!o) return;
      if (src) o.srcs.add(src);
      if (level && (o.level == null || RANK[level] > RANK[o.level])) o.level = level;
      if (item) o.items.push(item);
    };
    const covered = (id, src) => {
      out[id].srcs.add(src);
      if (out[id].level == null) out[id].level = 'go';
    };
    const dist = (lat, lon) => (lat == null || lon == null ? null : km(loc.lat, loc.lon, lat, lon));
    const now = Date.now();

    // Earthquakes (USGS)
    if (d.usgs) {
      covered('quake', 'usgs');
      d.usgs.forEach((q) => {
        const dk = dist(q.lat, q.lon);
        const recent = now - q.ms < 3 * DAY;
        const lvl = q.mag >= 6 && dk < 300 && recent ? 'nogo' : q.mag >= 4.5 && recent ? 'marginal' : null;
        add('quake', lvl, { ms: q.ms, text: `M${q.mag == null ? '?' : q.mag.toFixed(1)} ${q.place || ''}`, sub: `${r0(dk)} km away · ${r0(q.depth)} km deep`, url: q.url, lvl, big: q.mag >= 4.5 }, 'usgs');
        if (q.tsunami) add('tsunami', null, { ms: q.ms, text: `Tsunami flag on M${q.mag.toFixed(1)} ${q.place || ''}`, sub: 'USGS marks quakes big enough and near enough to the sea for the warning centres to look at; it is not itself a warning.', url: q.url }, 'usgs');
      });
      covered('tsunami', 'usgs');
    }
    // GDACS: big events, near you or in your country.
    if (d.gdacs) {
      Object.values(GDACS_MAP).forEach((id) => covered(id, 'gdacs'));
      d.gdacs.forEach((g) => {
        const id = GDACS_MAP[g.type];
        if (!id) return;
        const dk = dist(g.lat, g.lon);
        const inCountry = loc.cc && (g.iso.includes(loc.cc) || (g.country || '').toLowerCase().includes(countryName(loc.cc).toLowerCase()));
        const far = g.type === 'DR' || g.type === 'FL' ? R * 2 : R;
        if (!(inCountry || (dk != null && dk <= far))) return;
        const active = g.current || !g.to || now - g.to < 3 * DAY;
        const lvl = !active ? null : g.level === 'red' ? 'nogo' : g.level === 'orange' ? 'marginal' : null;
        add(id, lvl, { ms: g.from, text: `${g.level ? g.level[0].toUpperCase() + g.level.slice(1) + ' alert: ' : ''}${g.name || g.desc}`, sub: [g.sev, dk != null ? `${r0(dk)} km away` : '', g.country].filter(Boolean).join(' · '), url: g.url, lvl }, 'gdacs');
      });
    }
    // NASA EONET (satellite-tracked events in a box around you).
    if (d.eonet) {
      ['fire', 'volcano', 'cyclone', 'flood', 'landslide', 'drought'].forEach((id) => covered(id, 'eonet'));
      d.eonet.forEach((ev) => {
        const dk = dist(ev.lat, ev.lon);
        if (dk != null && dk > R) return;
        ev.cats.forEach((c) => {
          const id = c === 'severeStorms' && /tornado/i.test(ev.title) ? 'tornado' : c === 'tempExtremes' && /cold|freez/i.test(ev.title) ? 'cold' : EONET_MAP[c];
          if (!id) return;
          const lvl = dk != null && dk < Math.min(R, 100) && now - (ev.ms || 0) < 7 * DAY ? 'marginal' : null;
          add(id, lvl, { ms: ev.ms, text: ev.title, sub: `${dk != null ? r0(dk) + ' km away · ' : ''}satellite-tracked${ev.src ? ' (' + ev.src + ')' : ''}`, url: ev.url, lvl }, 'eonet');
        });
      });
    }
    // Volcanoes active this week (Smithsonian).
    if (d.gvp) {
      covered('volcano', 'gvp');
      d.gvp.forEach((v) => {
        const dk = dist(v.lat, v.lon);
        if (dk == null || dk > R) return;
        const lvl = dk < 100 ? 'marginal' : null;
        add('volcano', lvl, { ms: v.ms, text: v.title, sub: `${r0(dk)} km away · ${v.text.slice(0, 160)}${v.text.length > 160 ? '…' : ''}`, url: v.url, lvl }, 'gvp');
      });
    }
    // Tsunami messages from the last 2 days.
    if (d.tsunami) {
      covered('tsunami', 'tsunami');
      d.tsunami
        .filter((t) => t.ms && now - t.ms < 2 * DAY)
        .forEach((t) => {
          const dk = dist(t.lat, t.lon);
          const warn = /warning/i.test(t.title + ' ' + t.text) && !/no (tsunami )?(warning|threat)|not expected/i.test(t.text);
          const lvl = warn && (dk == null || dk < 4000) ? 'nogo' : /advisory|watch|threat/i.test(t.title) ? 'marginal' : null;
          add('tsunami', lvl, { ms: t.ms, text: t.title, sub: `${dk != null ? r0(dk) + ' km from you · ' : ''}${t.text.slice(0, 180)}`, url: t.url, lvl }, 'tsunami');
        });
    }
    // Official warnings (US, NZ).
    const town = townName(loc).toLowerCase();
    ['nws', 'metservice'].forEach((k) => {
      (d[k] || []).forEach((w) => {
        const m = WARN_MAP.find((x) => x[0].test(w.event || w.title));
        const id = m ? m[1] : 'storm';
        const text = `${w.title} ${w.area || ''}`;
        // MetService lists the whole country; only colour it when it names your area.
        const here = k === 'nws' || (town && text.toLowerCase().includes(town));
        const lvl = !here ? null : /red|extreme/i.test(`${w.severity || ''} ${w.title}`) ? 'nogo' : 'marginal';
        add(id, lvl, { ms: w.ms, text: w.title, sub: (w.area || '').slice(0, 200), url: w.url, lvl, official: true }, k);
      });
      if (d[k]) ['storm', 'flood', 'heat', 'cold', 'tornado'].forEach((id) => covered(id, k));
    });

    // Forecast-based signs for the next 3 days.
    forecastSigns(add, covered);

    // News-only hazards come from the GDELT round.
    const news = newsByCat();
    if (news) {
      NEWS_HAZARDS.forEach((c) => {
        covered(c.hazard, 'gdelt');
        (news[c.id] || []).forEach((a) => add(c.hazard, null, { ms: a.ms, text: a.title, sub: `news · ${a.domain}${a.local ? ' · mentions ' + townName(loc) : ''}`, url: a.url, news: true }, 'gdelt'));
      });
    }

    HAZARDS.forEach((h) => {
      const o = out[h.id];
      o.items.sort((a, b) => (RANK[b.lvl] || -1) - (RANK[a.lvl] || -1) || (b.ms || 0) - (a.ms || 0));
      o.srcs = Array.from(o.srcs);
    });
    // Honest gaps.
    out.sinkhole.notes.push('No live sinkhole feed exists anywhere; only news reports are checked.');
    out.avalanche.notes.push('No worldwide avalanche feed; use the regional advisory linked below before heading into snowy hills.');
    out.drought.notes.push('Droughts build over months; GDACS and NASA EONET only list major ones.');
    if (loc.cc !== 'US') out.tornado.notes.push('Live tornado warnings are only read for the US; elsewhere thunderstorms with strong gusts are flagged under Storms.');
    return { types: out, errors: errs, fetchedAt: group('hazards').fetchedAt };
  }

  function forecastSigns(add, covered) {
    const hs = E.hours();
    if (!hs.length) return;
    const today = E.placeToday();
    const end = S.addDays(today, 3);
    const nowH = E.placeNow().slice(0, 13) + ':00';
    const next = hs.filter((h) => h.time >= nowH && h.time.slice(0, 10) < end);
    const days = E.dailyRows().filter((d) => d.date >= today && d.date < end);
    if (!next.length) return;
    ['storm', 'flood', 'heat', 'cold', 'fire', 'landslide'].forEach((id) => covered(id, 'forecast'));
    const when = (h) => `${h.time.slice(0, 10) === today ? 'today' : new Date(h.time).toLocaleDateString(undefined, { weekday: 'short' })} ${h.time.slice(11, 16)}`;
    const firstOf = (fn) => next.find(fn);
    const th = firstOf((h) => h.code >= 95);
    if (th) add('storm', 'marginal', { ms: null, text: `Thunderstorm forecast from ${when(th)}`, sub: [96, 99].includes(th.code) ? 'with hail' : 'lightning risk: stay off open ground, water and summits', lvl: 'marginal', fc: true }, 'forecast');
    const g = next.reduce((m, h) => (h.gust != null && (!m || h.gust > m.gust) ? h : m), null);
    if (g && g.gust >= 75) add('storm', g.gust >= 90 ? 'nogo' : 'marginal', { text: `Damaging gusts up to ${r0(g.gust)} km/h around ${when(g)}`, sub: 'gale force: falling branches and flying debris', lvl: g.gust >= 90 ? 'nogo' : 'marginal', fc: true }, 'forecast');
    if (th && g && g.gust >= 70) add('tornado', null, { text: 'Thunderstorms with strong gusts forecast', sub: 'conditions where tornadoes can form in some regions; no tornado forecast for this place', fc: true }, 'forecast');
    days.forEach((d) => {
      if (d.rain >= 50) add('flood', d.rain >= 100 ? 'nogo' : 'marginal', { text: `${r0(d.rain)} mm of rain on ${d.date}`, sub: 'heavy rain: flash flooding in streams and low roads', lvl: d.rain >= 100 ? 'nogo' : 'marginal', fc: true }, 'forecast');
    });
    const burst = firstOf((h) => (h.rain || 0) >= 20);
    if (burst) add('flood', 'marginal', { text: `Downpour ${r0(burst.rain)} mm in an hour around ${when(burst)}`, sub: 'surface flooding likely', lvl: 'marginal', fc: true }, 'forecast');
    const r48 = days.slice(0, 2).reduce((s, d) => s + (d.rain || 0), 0);
    if (r48 >= 100) add('landslide', 'marginal', { text: `${r0(r48)} mm of rain in 2 days`, sub: 'saturated slopes can slip; avoid steep cuttings and gullies', lvl: 'marginal', fc: true }, 'forecast');
    const hot = days.filter((d) => d.tMax >= 32);
    if (hot.length) {
      const lvl = days.filter((d) => d.tMax >= 35).length >= 2 ? 'nogo' : hot.length >= 2 ? 'marginal' : null;
      add('heat', lvl, { text: `Up to ${r0(Math.max.apply(null, hot.map((d) => d.tMax)))}°C on ${hot.length} of the next ${days.length} days`, sub: 'drink water, shade, avoid hard exercise in the afternoon', lvl, fc: true }, 'forecast');
    }
    const cold = days.filter((d) => d.tMin <= -10);
    if (cold.length) {
      const lvl = days.some((d) => d.tMin <= -20) ? 'nogo' : 'marginal';
      add('cold', lvl, { text: `Down to ${r0(Math.min.apply(null, cold.map((d) => d.tMin)))}°C`, sub: 'frostbite and hypothermia risk; protect pipes', lvl, fc: true }, 'forecast');
    }
    const fire = next.filter((h) => h.temp >= 28 && h.humidity != null && h.humidity <= 25 && h.wind >= 25);
    if (fire.length) {
      const bad = fire.some((h) => h.temp >= 35 && h.humidity <= 15 && h.wind >= 40);
      add('fire', bad ? 'nogo' : 'marginal', { text: `Hot, dry and windy from ${when(fire[0])}`, sub: 'fire spreads fast: no outdoor fires or sparks (mowers, grinders)', lvl: bad ? 'nogo' : 'marginal', fc: true }, 'forecast');
    }
  }

  // ---------- incidents from news (GDELT) ----------
  // Each group is one GDELT query (GDELT allows one call every 5 seconds).
  const NEWS_GROUPS = [
    { id: 'unrest', q: '(riot OR riots OR protest OR protesters OR "civil unrest" OR curfew OR "martial law" OR lockdown OR "mass arrests")' },
    { id: 'violence', q: '("mass shooting" OR "terror attack" OR terrorism OR terrorist OR "gang violence" OR "armed conflict" OR "military occupation" OR airstrike OR invasion OR insurgents)' },
    { id: 'transport', q: '("plane crash" OR "air crash" OR "aviation accident" OR derailment OR "train crash" OR "rail accident" OR shipwreck OR capsized OR "ferry sinks" OR "bridge collapse" OR "building collapse" OR "dam collapse")' },
    { id: 'industry', q: '("oil spill" OR "chemical spill" OR "chemical leak" OR "toxic leak" OR "gas leak" OR "factory explosion" OR "industrial fire" OR "plant explosion" OR "mine collapse" OR "mining accident" OR "nuclear accident" OR "radiation leak")' },
    { id: 'other', q: '(cyberattack OR ransomware OR "lab leak" OR bioterrorism OR "toxic waste" OR "illegal dumping" OR deforestation OR desertification OR famine OR "food crisis")' },
    { id: 'nature', q: '(sinkhole OR avalanche OR landslide OR mudslide OR tornado)' },
  ];
  // Categories the person asked for, matched against headlines.
  const NEWS_CATS = [
    { id: 'unrest', name: 'Civil unrest and riots', re: /\briot|unrest|looting|clashes|violent (protest|demonstrat)/i },
    { id: 'protest', name: 'Protests', re: /protest|demonstrat|march(es|ers)? (against|for)|rally against|hikoi|strike action/i },
    { id: 'shooting', name: 'Mass shootings', re: /mass shooting|gunman|shooting (spree|attack)|(\d+|several|multiple) (people )?(shot|killed in shooting)/i },
    { id: 'arrests', name: 'Mass arrests', re: /mass arrests?|(hundreds|dozens|\d{2,}) (of people )?(arrested|detained)|crackdown/i },
    { id: 'occupation', name: 'Military occupation', re: /military occupation|occupied territor|troops (enter|seize|occupy)|annex/i },
    { id: 'martial', name: 'Martial law', re: /martial law|state of emergency|military rule|coup/i },
    { id: 'lockdown', name: 'Lockdowns', re: /lockdown|locked down|shelter in place/i },
    { id: 'curfew', name: 'Curfews', re: /curfew/i },
    { id: 'gangs', name: 'Gangs', re: /\bgangs?\b|cartel|organi[sz]ed crime/i },
    { id: 'terror', name: 'Terrorism', re: /terror/i },
    { id: 'war', name: 'War and armed conflict', re: /\bwar\b|armed conflict|airstrike|air strike|missile|shelling|insurgen|rebels|invasion|ceasefire/i },
    { id: 'cyber', name: 'Cyberattacks on critical infrastructure', re: /cyber ?attack|ransomware|hack(ed|ers)? .*(grid|hospital|water|port|airport|rail|power|bank|council)|outage.*(cyber|hack)/i },
    { id: 'maritime', name: 'Maritime disasters', re: /shipwreck|capsiz|ship (sinks|sank|sinking|aground|collision|fire)|ferry|vessel (sinks|sank|aground)|boat (sinks|sank|capsiz)|migrant boat/i },
    { id: 'aviation', name: 'Aviation accidents', re: /plane crash|air crash|aircraft (crash|accident)|helicopter crash|aviation accident|emergency landing|jet crash/i },
    { id: 'rail', name: 'Rail accidents', re: /derail|train (crash|collision|accident)|rail (crash|accident|disaster)/i },
    { id: 'collapse', name: 'Structural collapses', re: /(bridge|building|dam|roof|tower|stadium|tunnel|mall) collapse|collapsed (bridge|building)|building (falls|fell)/i },
    { id: 'oil', name: 'Oil spills', re: /oil spill|oil slick|oil leak|crude spill/i },
    { id: 'forest', name: 'Deforestation and desertification', re: /deforest|desertif|illegal logging|forest loss|land clearing/i },
    { id: 'famine', name: 'Human-induced famines', re: /famine|starvation|food crisis|hunger crisis|blockade of (food|aid)/i },
    { id: 'waste', name: 'Hazardous waste dumping', re: /toxic waste|hazardous waste|illegal dump|dumping|contaminat(ed|ion) (site|land|river)/i },
    { id: 'lab', name: 'Lab leaks', re: /lab leak|laboratory (leak|accident|breach)|biosafety/i },
    { id: 'bioterror', name: 'Bioterrorism', re: /bioterror|biological (attack|weapon)|anthrax|ricin/i },
    { id: 'chemical', name: 'Chemical spills and leaks', re: /chemical (spill|leak|fire)|toxic (gas|leak|cloud|plume)|gas leak|ammonia leak|chlorine leak/i },
    { id: 'nuclear', name: 'Nuclear and radiation accidents', re: /nuclear (accident|leak|incident|plant)|radiation|radioactive/i },
    { id: 'industrial', name: 'Industrial explosions and fires', re: /explosion|blast at|factory fire|plant fire|warehouse fire|industrial fire|refinery fire/i },
    { id: 'mining', name: 'Mining disasters', re: /mine (collapse|accident|disaster|blast|flood)|miners? (trapped|killed)|mining (accident|disaster)/i },
  ];
  const NEWS_HAZARDS = [
    { id: 'n-sinkhole', hazard: 'sinkhole', re: /sinkhole/i },
    { id: 'n-avalanche', hazard: 'avalanche', re: /avalanche/i },
    { id: 'n-landslide', hazard: 'landslide', re: /landslide|mudslide|land slip|landslip|debris flow/i },
    { id: 'n-tornado', hazard: 'tornado', re: /tornado|twister|waterspout/i },
  ];

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function loadNews(onStep) {
    const loc = E.location();
    const cn = countryName(loc.cc) || townName(loc);
    const all = [];
    const errors = {};
    loading.news = true;
    try {
      for (let i = 0; i < NEWS_GROUPS.length; i++) {
        const gq = NEWS_GROUPS[i];
        newsStep = `${i + 1} of ${NEWS_GROUPS.length}`;
        if (onStep) onStep();
        const q = `${gq.q} "${cn}" sourcelang:english`;
        const url = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(q)}&mode=artlist&format=json&maxrecords=75&timespan=7d&sort=datedesc`;
        let tries = 0;
        for (;;) {
          try {
            const j = await getJSON(url);
            (j.articles || []).forEach((a) => all.push({ title: a.title || '', url: a.url, domain: a.domain || '', ms: parseGdeltDate(a.seendate), country: a.sourcecountry || '' }));
            break;
          } catch (e) {
            // "Please limit requests to one every 5 seconds": wait and try once more.
            if (++tries < 2 && /limit|5 seconds/i.test(e.message)) {
              await sleep(6500);
              continue;
            }
            errors[gq.id] = e.message;
            break;
          }
        }
        if (i < NEWS_GROUPS.length - 1) await sleep(5500);
      }
      // Same article from several queries: keep one.
      const seen = new Set();
      const items = all.filter((a) => a.url && !seen.has(a.url) && seen.add(a.url));
      store('news', { data: items.length || !Object.keys(errors).length ? { items, country: cn } : {}, errors });
    } finally {
      loading.news = false;
      newsStep = '';
    }
  }
  function parseGdeltDate(s) {
    const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(s || '');
    return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
  }
  // Headlines sorted into the categories (a headline can sit in two).
  function newsByCat() {
    const d = group('news').data;
    if (!d || !d.items) return null;
    const town = townName(E.location()).toLowerCase();
    const out = {};
    d.items.forEach((a) => {
      const art = Object.assign({}, a, { local: town && town.length > 2 && a.title.toLowerCase().includes(town) });
      NEWS_CATS.concat(NEWS_HAZARDS).forEach((c) => {
        if (c.re.test(a.title)) (out[c.id] = out[c.id] || []).push(art);
      });
    });
    Object.values(out).forEach((l) => l.sort((a, b) => (b.local ? 1 : 0) - (a.local ? 1 : 0) || (b.ms || 0) - (a.ms || 0)));
    return out;
  }

  // ---------- outbreaks ----------
  // Reference facts per disease. Numbers are rounded from the linked fact
  // sheets; mortality depends hugely on care, vaccination and the strain.
  const DISEASES = [
    { id: 'covid', rate: '8–10 (Omicron, no immunity)', cases: 'Millions reported a year; true infections far higher', cfr: 'Under 0.5% of infections now (about 1% in 2020, before vaccines)', name: 'COVID-19', re: /covid|sars-cov-2|coronavirus disease 2019/i, always: true, spread: 'Breathed out in droplets and aerosols, worst indoors in poor ventilation.', r0: 'Omicron-era variants roughly 8–10 without immunity (ancestral virus about 2.5–3); far lower now with immunity.', mort: [['Under 20', 'about 1 in 100,000 infections'], ['25', 'about 1 in 10,000'], ['55', 'about 4 in 1,000'], ['65', 'about 1.4%'], ['75', 'about 4.6%'], ['85+', 'about 15%']], mortNote: 'Infection fatality before vaccines (Levin et al. 2020). Vaccination and prior infection now cut these many times over; risk still climbs steeply with age.', cure: 'No cure. Updated vaccines every year; antivirals (nirmatrelvir/ritonavir, remdesivir) cut severe illness when started early. Nasal and broader coronavirus vaccines are in trials.', url: 'https://www.who.int/news-room/fact-sheets/detail/coronavirus-disease-(covid-19)' },
    { id: 'flu', rate: '1.2–1.4', cases: 'About 1 billion a year, 3–5 million severe', cfr: 'About 0.05% (290,000–650,000 deaths a year)', name: 'Seasonal influenza', re: /seasonal influenza/i, always: true, spread: 'Droplets and aerosols from coughs and sneezes, and hands to face.', r0: 'About 1.2–1.4.', mort: [['Babies and toddlers', 'higher risk of severe illness'], ['Healthy adults', 'deaths rare'], ['65+', 'most flu deaths (roughly 70–85%)']], mortNote: 'About 1 in 1,000 symptomatic cases or fewer die (CDC burden estimates).', cure: 'Yearly vaccines; antivirals (oseltamivir, baloxavir) shorten illness if started within 2 days. Universal flu vaccines are in trials.', url: 'https://www.who.int/news-room/fact-sheets/detail/influenza-(seasonal)' },
    { id: 'avian', rate: 'Below 1 between people', cases: 'About 1,000 human H5N1 cases since 2003', cfr: 'About 48% of reported human H5N1 cases', name: 'Avian influenza (H5N1 and other bird flu)', re: /avian influenza|h5n1|h5n\d|a\(h5|a\(h7|a\(h9|zoonotic influenza|bird flu/i, spread: 'Close contact with sick birds, poultry, dairy cattle or raw milk. No lasting person-to-person spread so far.', r0: 'Well below 1 between people.', mort: [['All ages', 'about half of reported human H5N1 cases since 2003 died'], ['Recent US cases (2024–25)', 'mostly mild (eye infections)']], mortNote: 'Mild cases are often missed, so the true death rate is lower than the reported one (WHO).', cure: 'H5 vaccines are stockpiled and licensed for pandemic use in some countries; mRNA H5 vaccines in trials. Oseltamivir works against most strains.', url: 'https://www.who.int/news-room/fact-sheets/detail/avian-influenza-(h5n1)' },
    { id: 'measles', rate: '12–18', cases: 'About 10 million a year', cfr: 'About 1% worldwide; 1–3 in 1,000 in rich countries, up to 10% where care is poor', name: 'Measles', re: /measles/i, spread: 'Airborne; lingers in a room for up to 2 hours. The most contagious disease known.', r0: '12–18.', mort: [['Under 5', 'highest risk'], ['Over 20', 'higher risk'], ['Children in high-income countries', '1–3 in 1,000 die']], mortNote: 'Up to about 10% where malnutrition is common and care is poor (WHO).', cure: 'No antiviral. Two MMR doses protect about 97%. Vitamin A and supportive care lower deaths.', url: 'https://www.who.int/news-room/fact-sheets/detail/measles' },
    { id: 'mpox', rate: 'Usually below 2', cases: 'Over 100,000 confirmed since 2022', cfr: 'Clade I about 1–10% (lower recently); clade II about 0.2%', name: 'Mpox', re: /mpox|monkeypox/i, spread: 'Close skin-to-skin (including sexual) contact, face-to-face breath at close range, and shared bedding.', r0: 'Usually below 2, higher in close sexual networks.', mort: [['Children (clade I)', 'highest'], ['Clade I, all ages', 'about 1–10% in past outbreaks, lower recently'], ['Clade II', 'about 0.2% or less'], ['Advanced HIV', 'much higher']], mortNote: '', cure: 'Vaccines MVA-BN (Jynneos/Imvanex) and LC16m8. Tecovirimat did not speed recovery in 2024 trials; care is supportive.', url: 'https://www.who.int/news-room/fact-sheets/detail/mpox' },
    { id: 'dengue', rate: 'Set by mosquitoes', cases: '100–400 million infections a year', cfr: 'Under 1% of severe cases with care; 2–5% without', name: 'Dengue', re: /dengue/i, spread: 'Bites of Aedes mosquitoes (daytime biters). Not person to person.', r0: 'Depends on mosquitoes; spreads fast in warm, wet weather.', mort: [['With good care', 'under 1% of severe cases'], ['Babies, pregnant women, elderly', 'higher risk'], ['Second infection', 'more likely severe']], mortNote: '', cure: 'No antiviral yet. Vaccines: TAK-003 (Qdenga); Dengvaxia only for people infected before; Butantan single-dose vaccine approved in Brazil 2025.', url: 'https://www.who.int/news-room/fact-sheets/detail/dengue-and-severe-dengue' },
    { id: 'cholera', rate: 'About 1–3', cases: '1.3–4 million cases a year', cfr: 'Under 1% with treatment; up to 50% of severe untreated', name: 'Cholera', re: /cholera/i, spread: 'Water or food contaminated with faeces.', r0: 'Varies with sanitation, about 1–3.', mort: [['Treated', 'under 1%'], ['Severe, untreated', 'up to about half, within hours'], ['Children under 5', 'most at risk']], mortNote: '', cure: 'Oral rehydration salts cure most cases; antibiotics for severe ones. Oral vaccines exist but are in short supply.', url: 'https://www.who.int/news-room/fact-sheets/detail/cholera' },
    { id: 'ebola', rate: '1.5–2.5', cases: 'Outbreaks only', cfr: 'About 50% (25–90% in past outbreaks)', name: 'Ebola / Sudan virus disease', re: /ebola|sudan virus|bundibugyo/i, spread: 'Blood and body fluids of sick or dead people, and infected wild animals.', r0: 'About 1.5–2.5 without control.', mort: [['All ages', 'about 50% on average (25–90% in past outbreaks)']], mortNote: 'Early care and treatment lower it a lot.', cure: 'Zaire strain: Ervebo vaccine and antibody treatments (Inmazeb, Ebanga). Sudan and Bundibugyo strains: only trial vaccines.', url: 'https://www.who.int/news-room/fact-sheets/detail/ebola-virus-disease' },
    { id: 'marburg', rate: '1–2', cases: 'Outbreaks only', cfr: '24–88%', name: 'Marburg virus disease', re: /marburg/i, spread: 'Body fluids of sick people; fruit bats in mines and caves.', r0: 'About 1–2 without control.', mort: [['All ages', '24–88% in past outbreaks']], mortNote: '', cure: 'No licensed vaccine or drug; candidate vaccines and antibodies used in outbreak trials.', url: 'https://www.who.int/news-room/fact-sheets/detail/marburg-virus-disease' },
    { id: 'nipah', rate: 'Below 1', cases: 'Outbreaks only (mostly Bangladesh, India)', cfr: '40–75%', name: 'Nipah virus', re: /nipah/i, spread: 'Fruit bats (date palm sap, fruit), pigs, and close contact with sick people.', r0: 'Below 1.', mort: [['All ages', '40–75%']], mortNote: '', cure: 'No licensed vaccine or drug; ChAdOx1 NipahB vaccine and monoclonal antibodies in trials.', url: 'https://www.who.int/news-room/fact-sheets/detail/nipah-virus' },
    { id: 'mers', rate: 'Below 1', cases: 'About 2,600 cases since 2012', cfr: 'About 36% of reported cases', name: 'MERS coronavirus', re: /mers|middle east respiratory/i, spread: 'Dromedary camels; limited spread between people, mostly in hospitals.', r0: 'Below 1 outside hospital clusters.', mort: [['All reported cases', 'about 36%'], ['Older people, chronic illness', 'highest']], mortNote: '', cure: 'No vaccine or specific treatment; vaccines in early trials.', url: 'https://www.who.int/news-room/fact-sheets/detail/middle-east-respiratory-syndrome-coronavirus-(mers-cov)' },
    { id: 'yellow', rate: 'Set by mosquitoes', cases: 'About 200,000 severe cases a year (estimate)', cfr: 'About half of the 15% who get the toxic phase', name: 'Yellow fever', re: /yellow fever/i, spread: 'Bites of Aedes and Haemagogus mosquitoes.', r0: 'Depends on mosquitoes.', mort: [['Most infections', 'mild or no symptoms'], ['Toxic phase (about 15%)', 'about half die within 7–10 days']], mortNote: '', cure: 'One vaccine dose protects for life. No antiviral.', url: 'https://www.who.int/news-room/fact-sheets/detail/yellow-fever' },
    { id: 'chik', rate: 'Set by mosquitoes', cases: 'Hundreds of thousands a year in outbreaks', cfr: 'Under 0.1%', name: 'Chikungunya', re: /chikungunya/i, spread: 'Bites of Aedes mosquitoes.', r0: 'Depends on mosquitoes.', mort: [['Most people', 'deaths rare (under 1 in 1,000)'], ['Newborns, 65+, chronic illness', 'higher risk; joint pain can last months']], mortNote: '', cure: 'Vaccines: Vimkunya, and Ixchiq (restricted in older adults after side effects in 2025). No antiviral.', url: 'https://www.who.int/news-room/fact-sheets/detail/chikungunya' },
    { id: 'polio', rate: '5–7', cases: 'Wild polio under 100 cases a year', cfr: '5–10% of those paralysed (1 in 200 infections paralyse)', name: 'Polio', re: /polio/i, spread: 'Faecal-oral (dirty hands, water, food).', r0: 'About 5–7.', mort: [['Infections', 'about 1 in 200 cause paralysis'], ['Paralysed', '5–10% die when breathing muscles stop'], ['Adults', 'more severe']], mortNote: '', cure: 'No cure. IPV and oral vaccines; wild polio only remains in Pakistan and Afghanistan, vaccine-derived outbreaks elsewhere.', url: 'https://www.who.int/news-room/fact-sheets/detail/poliomyelitis' },
    { id: 'pertussis', rate: '12–17', cases: 'About 24 million cases a year (estimate)', cfr: 'About 1% of babies in hospital; rare in adults', name: 'Whooping cough (pertussis)', re: /pertussis|whooping cough/i, spread: 'Droplets from coughs and sneezes.', r0: 'About 12–17.', mort: [['Babies under 1', 'about 1 in 100 of those in hospital die'], ['Older children, adults', 'rarely fatal; weeks of coughing']], mortNote: '', cure: 'Antibiotics early; vaccines for babies, boosters, and in pregnancy to protect newborns.', url: 'https://www.who.int/health-topics/pertussis' },
    { id: 'tb', rate: 'Varies', cases: '10.8 million fell ill in 2023', cfr: 'About 12% overall (1.25 million deaths); about 50% if untreated', name: 'Tuberculosis', re: /tuberculosis/i, spread: 'Airborne, usually after long close contact.', r0: 'Varies widely.', mort: [['Untreated', 'about half die'], ['Treated', 'about 85–90% cured'], ['HIV, malnourished, elderly', 'highest risk']], mortNote: '', cure: 'Curable with 4–6 months of antibiotics; shorter regimens for drug-resistant TB (BPaL/BPaLM). BCG for infants; M72/AS01E vaccine in phase 3 trials.', url: 'https://www.who.int/news-room/fact-sheets/detail/tuberculosis' },
    { id: 'oropouche', rate: 'Set by insects', cases: 'Over 20,000 cases in the Americas in 2024', cfr: 'Very rare', name: 'Oropouche', re: /oropouche/i, spread: 'Bites of biting midges (and some mosquitoes); can pass to an unborn baby.', r0: 'Depends on insects.', mort: [['Most people', 'deaths very rare (first ones reported in 2024)'], ['Pregnancy', 'risk of miscarriage and birth defects']], mortNote: '', cure: 'No vaccine or drug.', url: 'https://www.cdc.gov/oropouche/' },
    { id: 'rsv', rate: 'About 3', cases: 'About 33 million severe infections in under-5s a year', cfr: 'Low; about 100,000 under-5 deaths a year', name: 'RSV', re: /\brsv\b|respiratory syncytial/i, spread: 'Droplets and contaminated hands and surfaces.', r0: 'About 3.', mort: [['Babies under 6 months', 'highest risk'], ['Adults 75+', 'high risk'], ['Others', 'like a cold']], mortNote: '', cure: 'Vaccines for older adults and in pregnancy; long-acting antibodies (nirsevimab, clesrovimab) for babies. No cure.', url: 'https://www.who.int/news-room/fact-sheets/detail/respiratory-syncytial-virus-(rsv)' },
    { id: 'lassa', rate: 'Below 1', cases: '100,000–300,000 infections a year', cfr: 'About 1% overall; about 15% in hospital', name: 'Lassa fever', re: /lassa/i, spread: 'Food or household items soiled by rat urine or droppings; body fluids in hospitals.', r0: 'Below 1.', mort: [['All infections', 'about 1%'], ['In hospital', 'about 15%'], ['Late pregnancy', 'very high']], mortNote: '', cure: 'Ribavirin if given early; vaccines in trials.', url: 'https://www.who.int/news-room/fact-sheets/detail/lassa-fever' },
  ];

  // Case and death counts from a WHO report's summary, e.g. "a total of 1 234
  // cases, including 56 deaths". Only the first number of each kind is taken.
  function donCounts(text) {
    const n = (v) => Number(String(v).replace(/[ ,\u00a0]/g, ''));
    const c = /(\d[\d,\u00a0 ]{0,9}\d|\d)\s+(?:[a-z-]+\s+){0,4}?cases?\b/i.exec(text || '');
    const d = /(\d[\d,\u00a0 ]{0,9}\d|\d)\s+(?:[a-z-]+\s+){0,2}?deaths?\b/i.exec(text || '');
    const out = {};
    if (c && n(c[1]) > 0) out.cases = n(c[1]);
    if (d && n(d[1]) >= 0) out.deaths = n(d[1]);
    if (out.cases && out.deaths != null && out.deaths <= out.cases) out.cfr = Math.round((out.deaths / out.cases) * 1000) / 10;
    return out;
  }

  async function loadHealth() {
    const loc = E.location();
    const jobs = {
      don: async () => {
        const j = await getJSON('https://www.who.int/api/news/diseaseoutbreaknews?sf_culture=en&$orderby=PublicationDateAndTime%20desc&$top=40');
        return (j.value || []).map((x) => {
          const path = x.ItemDefaultUrl || (x.UrlName ? '/' + x.UrlName : '');
          const text = String(x.Summary || x.Overview || x.Epidemiology || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
          return Object.assign({ title: x.Title || x.OverrideTitle || '', ms: Date.parse(x.PublicationDateAndTime || x.PublicationDate) || null, url: x.Url || (path ? 'https://www.who.int/emergencies/disease-outbreak-news/item' + path : SOURCES.who.url) }, donCounts(text));
        });
      },
    };
    if (loc.cc)
      jobs.covid = async () => {
        // About 3 MB of weekly counts for every country; keep only ours.
        const t = await getText('https://srhdpeuwpubsa.blob.core.windows.net/whdh/COVID/WHO-COVID-19-global-data.csv');
        const lines = t.split(/\r?\n/);
        const head = lines[0].split(',');
        const col = (n) => head.indexOf(n);
        const iD = col('Date_reported'), iC = col('Country_code'), iN = col('New_cases'), iD2 = col('New_deaths');
        if (iD < 0 || iC < 0) throw new Error('unexpected file layout');
        const rows = [];
        lines.forEach((l) => {
          if (l.indexOf(',' + loc.cc + ',') < 0) return;
          const p = l.split(',');
          if (p[iC] === loc.cc) rows.push({ date: p[iD], cases: num(p[iN]), deaths: num(p[iD2]) });
        });
        return rows.slice(-16);
      };
    loading.health = true;
    try {
      store('health', await runJobs(jobs), true);
    } finally {
      loading.health = false;
    }
  }

  function outbreaks() {
    const loc = E.location();
    const d = group('health').data || {};
    const cn = countryName(loc && loc.cc).toLowerCase();
    const since = Date.now() - 180 * DAY;
    const don = (d.don || []).filter((x) => !x.ms || x.ms >= since).map((x) => {
      const dis = DISEASES.find((z) => z.re.test(x.title));
      return Object.assign({}, x, { disease: dis ? dis.id : null, here: !!cn && x.title.toLowerCase().includes(cn) });
    });
    const activeIds = new Set(don.map((x) => x.disease).filter(Boolean));
    let covid = null;
    if (d.covid && d.covid.length) {
      const rows = d.covid;
      const last4 = rows.slice(-4), prev4 = rows.slice(-8, -4);
      const s = (a, k) => a.reduce((t, r) => t + (r[k] || 0), 0);
      covid = { upTo: rows[rows.length - 1].date, cases: s(last4, 'cases'), deaths: s(last4, 'deaths'), prevCases: s(prev4, 'cases') };
      covid.change = covid.prevCases ? Math.round(((covid.cases - covid.prevCases) / covid.prevCases) * 100) : null;
    }
    return { don, activeIds, covid, errors: group('health').errors || {}, fetchedAt: group('health').fetchedAt };
  }

  // ---------- refresh ----------
  let hooks = { render: () => {}, toast: () => {} };
  function init(h) {
    hooks = Object.assign(hooks, h);
  }
  function refresh(force) {
    if (!E.location()) return;
    const done = () => hooks.render();
    const jobs = [];
    if (!loading.hazards && (force || needs('hazards'))) jobs.push(loadHazards().then(done, done));
    if (!loading.health && (force || needs('health'))) jobs.push(loadHealth().then(done, done));
    if (!loading.news && (force || needs('news'))) jobs.push(loadNews(() => {
      const el = document.getElementById('alerts-news-step');
      if (el) el.textContent = newsStep ? `Reading news ${newsStep}…` : '';
    }).then(done, done));
    return Promise.all(jobs);
  }

  // ---------- drawing ----------
  function pill(level, text) {
    return `<span class="verdict verdict-${level || 'none'}">${esc(text || LABEL[level || 'none'])}</span>`;
  }
  function dot(level) {
    return `<i class="vdot vdot-${level || 'none'}" aria-hidden="true"></i>`;
  }
  function srcLinks(ids) {
    return ids.map((id) => (SOURCES[id] ? `<a href="${SOURCES[id].url}" target="_blank" rel="noopener">${esc(SOURCES[id].name)}</a>` : '')).filter(Boolean).join(' · ');
  }
  function itemRow(it) {
    const title = it.url ? `<a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.text)}</a>` : esc(it.text);
    return `<li>${it.lvl ? dot(it.lvl) : '<i class="vdot vdot-none" aria-hidden="true"></i>'}<div><span>${title}${it.official ? ' <span class="pill">official</span>' : ''}${it.news ? ' <span class="pill">news</span>' : ''}</span><small class="muted">${it.ms ? fmtDay(it.ms) + ' · ' : ''}${esc(it.sub || '')}</small></div></li>`;
  }

  function warningLinks(cc) {
    const out = [];
    if (cc === 'NZ') out.push(['MetService warnings', 'https://www.metservice.com/warnings/home'], ['GeoNet (quakes, volcanoes)', 'https://www.geonet.org.nz/'], ['NZ Avalanche Advisory', 'https://www.avalanche.net.nz/'], ['Civil Defence (NEMA)', 'https://www.civildefence.govt.nz/'], ['Fire and Emergency NZ (fire danger)', 'https://www.checkitsalright.nz/']);
    if (cc === 'AU') out.push(['BoM warnings', 'http://www.bom.gov.au/australia/warnings/'], ['Fires Near Me / state fire services', 'https://www.rfs.nsw.gov.au/fire-information/fires-near-me']);
    if (cc === 'US') out.push(['weather.gov', 'https://www.weather.gov/'], ['Avalanche.org', 'https://avalanche.org/'], ['US Drought Monitor', 'https://droughtmonitor.unl.edu/'], ['FEMA', 'https://www.fema.gov/']);
    if (cc === 'GB') out.push(['Met Office warnings', 'https://weather.metoffice.gov.uk/warnings-and-advice/uk-warnings'], ['Flood warnings', 'https://check-for-flooding.service.gov.uk/']);
    if (cc === 'CA') out.push(['Environment Canada alerts', 'https://weather.gc.ca/warnings/'], ['Avalanche Canada', 'https://avalanche.ca/']);
    const EU = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS NO CH'.split(' ');
    if (EU.includes(cc)) out.push(['Meteoalarm (official European warnings)', 'https://meteoalarm.org/'], ['European Avalanche Warning Services', 'https://www.avalanches.org/'], ['European Drought Observatory', 'https://edo.jrc.ec.europa.eu/']);
    if (cc === 'JP') out.push(['JMA warnings', 'https://www.jma.go.jp/bosai/en_warning/']);
    out.push(['WMO Severe Weather Information Centre', 'https://severeweather.wmo.int/']);
    return out;
  }

  // which: 'alert' = only hazards on watch or alert, 'calm' = only the rest
  // (nothing found / no live data), anything else = all of them.
  function hazardsCard(which) {
    const loc = E.location();
    const hz = hazards();
    const g = group('hazards');
    let h = `<section class="card env-card alerts-card"><header class="card-head"><h3>Natural hazards within ${radiusKm()} km</h3><p class="card-sub">${which === 'alert' ? 'On watch or alert now. Everything with nothing found is under Show more.' : 'Live feeds plus the next 3 days of forecast.'} ${loading.hazards ? 'Loading…' : g.fetchedAt ? 'Checked ' + ago(g.fetchedAt) + '.' : ''}</p></header>`;
    if (!hz || (!g.fetchedAt && loading.hazards)) return h + '<p class="empty">Loading…</p></section>';
    const hot = (t) => hz.types[t.id].level === 'nogo' || hz.types[t.id].level === 'marginal';
    const rows = HAZARDS.filter((t) => (which === 'alert' ? hot(t) : which === 'calm' ? !hot(t) : true));
    h += '<ul class="hz-list">';
    rows.forEach((t) => {
      const o = hz.types[t.id];
      const lvl = o.level;
      const n = o.items.length;
      const top = o.items[0];
      const summary = n ? `${n} item${n === 1 ? '' : 's'}${top ? ': ' + top.text : ''}` : lvl ? 'nothing in the feeds' : '';
      h += `<li class="hz-row"><details${lvl === 'nogo' || lvl === 'marginal' ? ' open' : ''}><summary>${dot(lvl)}<span class="hz-name">${esc(t.name)}</span>${pill(lvl, lvl === 'go' && n ? 'Minor / far' : '')}<small class="muted hz-sum">${esc(summary.slice(0, 110))}${summary.length > 110 ? '…' : ''}</small></summary>
        ${n ? `<ul class="hz-items">${o.items.slice(0, 12).map(itemRow).join('')}</ul>${n > 12 ? `<p class="muted small">and ${n - 12} more</p>` : ''}` : ''}
        ${o.notes.map((x) => `<p class="muted small">${esc(x)}</p>`).join('')}
        <p class="src">Checked: ${o.srcs.length ? srcLinks(o.srcs) : 'no free live feed for this place'}</p></details></li>`;
    });
    h += '</ul>';
    if (which === 'alert') return h + `<p class="src">Sources: ${srcLinks(['usgs', 'gdacs', 'eonet', 'gvp', 'tsunami'].concat(loc.cc === 'US' ? ['nws'] : loc.cc === 'NZ' ? ['metservice'] : [], ['forecast']))}</p></section>`;
    const errs = Object.entries(hz.errors);
    if (errs.length) h += `<p class="hint small">Could not load: ${errs.map(([k, v]) => `${esc((SOURCES[k] || { name: k }).name)} (${esc(v)})`).join('; ')}</p>`;
    h += `<p class="small" style="margin-top:10px">Official warnings: ${warningLinks(loc.cc).map((l) => `<a href="${l[1]}" target="_blank" rel="noopener">${esc(l[0])}</a>`).join(' · ')}</p>`;
    h += `<p class="src">Sources: ${srcLinks(['usgs', 'gdacs', 'eonet', 'gvp', 'tsunami'].concat(loc.cc === 'US' ? ['nws'] : loc.cc === 'NZ' ? ['metservice'] : [], ['forecast', 'gdelt']))}</p>`;
    return h + '</section>';
  }

  function incidentsCard() {
    const loc = E.location();
    const g = group('news');
    const cats = newsByCat();
    const cn = (g.data && g.data.country) || countryName(loc.cc) || townName(loc);
    let h = `<section class="card env-card alerts-card"><header class="card-head card-head-row"><div><h3>Incidents in ${esc(cn)} (news, last 7 days)</h3><p class="card-sub">Headlines that mention ${esc(cn)}, sorted by topic. ${loading.news ? '<span id="alerts-news-step">Reading news…</span>' : g.fetchedAt ? 'Checked ' + ago(g.fetchedAt) + '.' : ''}</p></div></header>`;
    if (!cats) {
      if (loading.news) return h + '<p class="empty">Reading news. GDELT allows one search every 5 seconds, so this takes about half a minute.</p></section>';
      const e = Object.values(g.errors || {})[0];
      return h + `<p class="empty">${e ? 'Could not reach GDELT: ' + esc(e) : 'Not loaded yet.'}</p>${src()}</section>`;
    }
    h += '<ul class="hz-list">';
    NEWS_CATS.forEach((c) => {
      const items = cats[c.id] || [];
      const local = items.filter((a) => a.local).length;
      const lvl = local ? 'nogo' : items.length ? 'marginal' : 'go';
      const text = items.length ? `${items.length} headline${items.length === 1 ? '' : 's'}${local ? `, ${local} naming ${townName(loc)}` : ''}` : 'none';
      h += `<li class="hz-row"><details><summary>${dot(lvl)}<span class="hz-name">${esc(c.name)}</span><small class="muted hz-sum">${esc(text)}</small></summary>
        ${items.length ? `<ul class="hz-items">${items.slice(0, 8).map((a) => itemRow({ text: a.title, url: a.url, ms: a.ms, sub: a.domain + (a.local ? ' · mentions ' + townName(loc) : ''), lvl: a.local ? 'nogo' : null })).join('')}</ul>` : ''}</details></li>`;
    });
    h += '</ul>';
    const errs = Object.keys(g.errors || {});
    if (errs.length) h += `<p class="hint small">${errs.length} of ${NEWS_GROUPS.length} news searches failed (${esc(Object.values(g.errors)[0])}), so some topics may be missing.</p>`;
    h += `<p class="small" style="margin-top:10px">These are news mentions, not verified incidents: a headline can be about ${esc(cn)}'s reaction to events elsewhere. Check the article. For travel safety: ${travelLinks(loc.cc)}.</p>`;
    h += `<p class="muted small">Not used: ACLED (best conflict and protest data, but needs a free account and key) and national police feeds (no common format).</p>`;
    return h + src() + '</section>';
    function src() {
      return `<p class="src">Source: ${srcLinks(['gdelt'])} (DOC 2.0 API, English-language news worldwide, updated every 15 minutes)</p>`;
    }
  }
  function travelLinks(cc) {
    const l = [['SafeTravel (NZ)', 'https://www.safetravel.govt.nz/'], ['Smartraveller (AU)', 'https://www.smartraveller.gov.au/'], ['UK FCDO travel advice', 'https://www.gov.uk/foreign-travel-advice'], ['US travel advisories', 'https://travel.state.gov/content/travel/en/traveladvisories/traveladvisories.html']];
    if (cc === 'NZ') l.push(['CERT NZ / NCSC (cyber)', 'https://www.ncsc.govt.nz/']);
    if (cc === 'US') l.push(['CISA (cyber)', 'https://www.cisa.gov/news-events/cybersecurity-advisories']);
    if (cc === 'GB') l.push(['NCSC (cyber)', 'https://www.ncsc.gov.uk/']);
    return l.map((x) => `<a href="${x[1]}" target="_blank" rel="noopener">${esc(x[0])}</a>`).join(' · ');
  }

  function countsText(n) {
    if (!n || !n.cases) return '';
    return `${n.cases.toLocaleString()} case${n.cases === 1 ? '' : 's'}${n.deaths != null ? `, ${n.deaths.toLocaleString()} death${n.deaths === 1 ? '' : 's'}` : ''}${n.cfr != null ? ` (${n.cfr}% died)` : ''}`;
  }

  function diseaseBlock(dz, open, news) {
    return `<details class="dz"${open ? ' open' : ''}><summary><b>${esc(dz.name)}</b>${news.length ? ` <span class="pill pill-neg">WHO report ${fmtDay(news[0].ms)}</span>` : ''}${news.some((n) => n.here) ? ' <span class="verdict verdict-nogo">in your country</span>' : ''}</summary>
      <dl class="dz-facts">
        <dt>How it spreads</dt><dd>${esc(dz.spread)}</dd>
        <dt>Mortality rate</dt><dd>${esc(dz.cfr || '–')}</dd>
        <dt>Cases</dt><dd>${esc(dz.cases || '–')}</dd>
        <dt>Spread rate (R₀)</dt><dd>${esc(dz.r0)} <span class="muted">people infected by each case where nobody is immune</span></dd>
        <dt>Deaths by age</dt><dd><table class="dz-age"><tbody>${dz.mort.map((m) => `<tr><td>${esc(m[0])}</td><td>${esc(m[1])}</td></tr>`).join('')}</tbody></table>${dz.mortNote ? `<span class="muted small">${esc(dz.mortNote)}</span>` : ''}</dd>
        <dt>Treatment and cure</dt><dd>${esc(dz.cure)}</dd>
        ${news.length ? `<dt>WHO reports</dt><dd>${news.slice(0, 4).map((n) => `<a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a> <span class="muted">${fmtDay(n.ms)}</span>`).join('<br>')}</dd>` : ''}
      </dl>
      <p class="src">Facts: <a href="${dz.url}" target="_blank" rel="noopener">${dz.url.indexOf('cdc.gov') >= 0 ? 'CDC' : 'WHO'} fact sheet</a></p></details>`;
  }

  function outbreaksCard() {
    const loc = E.location();
    const ob = outbreaks();
    const g = group('health');
    const cn = countryName(loc.cc);
    let h = `<section class="card env-card alerts-card"><header class="card-head"><h3>Disease outbreaks</h3><p class="card-sub">What WHO has reported in the last 6 months, how each disease spreads, who it kills and how far treatment has come. ${loading.health ? 'Loading…' : g.fetchedAt ? 'Checked ' + ago(g.fetchedAt) + '.' : ''}</p></header>`;
    // COVID in this country.
    if (ob.covid) {
      const c = ob.covid;
      h += `<div class="env-stats alerts-covid"><div class="env-stat"><span>COVID-19 cases in ${esc(cn)}</span><b>${c.cases.toLocaleString()}</b><small>4 weeks to ${esc(c.upTo)}${c.change != null ? ` · ${c.change >= 0 ? '+' : ''}${c.change}% vs the 4 weeks before` : ''}</small></div><div class="env-stat"><span>COVID-19 deaths</span><b>${c.deaths.toLocaleString()}</b><small>same 4 weeks</small></div><div class="env-stat"><span>Cases per week</span><b>${Math.round(c.cases / 4).toLocaleString()}</b><small>${c.change != null ? (c.change > 10 ? 'rising' : c.change < -10 ? 'falling' : 'steady') : 'reported infection rate'}</small></div><div class="env-stat"><span>Deaths per 100 reported cases</span><b>${c.cases ? (Math.round((c.deaths / c.cases) * 1000) / 10).toFixed(1) : '–'}</b><small>reported mortality rate, same 4 weeks</small></div></div>
        <p class="muted small">Reported cases only; many countries now test little, so true infections are far higher. Source: ${srcLinks(['whocovid'])}.</p>`;
    } else if (ob.errors.covid) h += `<p class="hint small">WHO COVID-19 counts could not be loaded (${esc(ob.errors.covid)}).</p>`;
    // At a glance: how fast each disease spreads and how many it kills.
    const newsFor0 = (id) => ob.don.filter((n) => n.disease === id);
    const shown = DISEASES.filter((dz) => ob.activeIds.has(dz.id) || dz.always);
    h += `<h4 class="env-sub">Infection and death rates${ob.activeIds.size ? ' (diseases WHO reported in the last 6 months)' : ''}</h4>
      <div class="table-wrap"><table class="data-table dz-rates"><thead><tr><th>Disease</th><th>Infection rate<br><small class="muted">R₀: people each case infects</small></th><th>Cases</th><th>Mortality rate<br><small class="muted">share of cases who die</small></th><th>This outbreak<br><small class="muted">from the latest WHO report</small></th></tr></thead><tbody>
      ${shown.map((dz) => {
        const rep = newsFor0(dz.id).find((n) => n.cases);
        return `<tr><td><b>${esc(dz.name)}</b></td><td>${esc(dz.rate || '–')}</td><td>${esc(dz.cases || '–')}</td><td>${esc(dz.cfr || '–')}</td><td>${rep ? `${esc(countsText(rep))}<br><small class="muted">${fmtDay(rep.ms)}</small>` : dz.id === 'covid' && ob.covid ? `${ob.covid.cases.toLocaleString()} cases, ${ob.covid.deaths.toLocaleString()} deaths in ${esc(cn)} (4 weeks)` : '<span class="muted">–</span>'}</td></tr>`;
      }).join('')}
      </tbody></table></div>
      <p class="muted small">Infection rate (R₀) is for a population with no immunity; vaccines and past infection lower it. Mortality rate is the typical share of diagnosed cases who die; it depends a lot on care, age and the strain. Typical values from WHO and CDC fact sheets; outbreak numbers are read from the WHO report text.</p>`;
    // WHO outbreak news list.
    if (ob.don.length) {
      h += `<h4 class="env-sub">WHO Disease Outbreak News</h4><ul class="hz-items">${ob.don.slice(0, 10).map((n) => itemRow({ text: n.title, url: n.url, ms: n.ms, sub: [n.here ? 'your country' : '', countsText(n)].filter(Boolean).join(' · '), lvl: n.here ? 'nogo' : null })).join('')}</ul>`;
    } else if (ob.errors.don) h += `<p class="hint small">WHO Disease Outbreak News could not be loaded (${esc(ob.errors.don)}). <a href="${SOURCES.who.url}" target="_blank" rel="noopener">Open it on who.int</a>.</p>`;
    else if (loading.health) h += '<p class="empty">Loading…</p>';
    // Disease facts: reported ones first.
    const newsFor = (id) => ob.don.filter((n) => n.disease === id);
    const active = DISEASES.filter((dz) => ob.activeIds.has(dz.id) || dz.always);
    const rest = DISEASES.filter((dz) => !active.includes(dz));
    h += `<h4 class="env-sub">Active now${ob.activeIds.size ? '' : ' (always tracked)'}</h4>${active.map((dz) => diseaseBlock(dz, newsFor(dz.id).some((n) => n.here), newsFor(dz.id))).join('')}`;
    h += `<details class="dz-more"><summary>Other diseases (${rest.length})</summary>${rest.map((dz) => diseaseBlock(dz, false, [])).join('')}</details>`;
    h += `<p class="small" style="margin-top:10px">No free feed gives live case counts, spread rates or deaths by age for most diseases, so those come from the fact sheets (typical values, rounded). Spread rate and deaths change with vaccination, care and the strain. For your country check: ${healthLinks(loc.cc)}.</p>`;
    h += `<p class="src">Sources: ${srcLinks(['who', 'whocovid'])} · WHO and CDC fact sheets (linked per disease)</p>`;
    return h + '</section>';
  }
  function healthLinks(cc) {
    const l = [];
    if (cc === 'NZ') l.push(['Health NZ – diseases and outbreaks', 'https://www.tewhatuora.govt.nz/health-services-and-programmes/notifiable-diseases'], ['ESR surveillance (flu, COVID)', 'https://www.esr.cri.nz/digital-library/']);
    if (cc === 'AU') l.push(['Australian CDC', 'https://www.cdc.gov.au/']);
    if (cc === 'US') l.push(['CDC respiratory illness data', 'https://www.cdc.gov/respiratory-viruses/data/']);
    if (cc === 'GB') l.push(['UKHSA data dashboard', 'https://ukhsa-dashboard.data.gov.uk/']);
    l.push(['ECDC threats report', 'https://www.ecdc.europa.eu/en/publications-and-data/monitoring/weekly-threats-reports'], ['WHO FluNet', 'https://www.who.int/tools/flunet']);
    return l.map((x) => `<a href="${x[1]}" target="_blank" rel="noopener">${esc(x[0])}</a>`).join(' · ');
  }

  // The three safety parts, each folded on the Outside page. A part with an
  // alert goes to the top of the page, open; a calm one waits under "Show more".
  function sections() {
    const loc = E.location();
    if (!loc) return [];
    if (needsRefresh()) setTimeout(() => refresh(false), 0);
    const R = radiusKm();
    const busy = loading.hazards || loading.news || loading.health;
    const out = [];
    const safe = (f) => {
      try {
        return f();
      } catch (e) {
        return `<section class="card"><p class="empty">This part failed: ${esc(e.message)}</p></section>`;
      }
    };
    // Natural hazards
    const hz = hazards();
    const hits = hz ? HAZARDS.filter((t) => hz.types[t.id].level === 'nogo' || hz.types[t.id].level === 'marginal') : [];
    const hzBad = hits.some((t) => hz.types[t.id].level === 'nogo');
    const controls = `<div class="alerts-head" id="outside-safety"><span class="muted small">Distance</span>
        <div class="segmented small" role="group" aria-label="Distance">${[100, 300, 500, 1000, 2000].map((k) => `<button class="${k === R ? 'on' : ''}" data-action="env-alert-km" data-km="${k}">${k} km</button>`).join('')}</div>
        <button class="text-btn" data-action="env-alert-refresh" ${busy ? 'disabled' : ''}>Refresh</button></div>`;
    // Only hazards on watch or alert show at the top; the "nothing found"
    // ones always wait under Show more.
    if (hits.length)
      out.push({
        id: 'hazards',
        title: 'Safety near you: natural hazards',
        alert: true,
        level: hzBad ? 'nogo' : 'marginal',
        summary: `${hzBad ? 'Alert' : 'Watch'}: ${hits.map((t) => t.name).join(', ')}`,
        body: controls + safe(() => hazardsCard('alert')),
      });
    const quiet = hz ? HAZARDS.length - hits.length : 0;
    out.push({
      id: 'hazards-calm',
      title: hits.length ? 'Natural hazards: nothing found' : 'Safety near you: natural hazards',
      alert: false,
      level: hz ? 'go' : 'none',
      summary: hz ? (hits.length ? `${quiet} other hazard types: nothing found or no live data within ${R} km` : `Nothing on watch or alert within ${R} km`) : loading.hazards ? 'Checking…' : 'Not checked yet',
      body: (hits.length ? '' : controls) + safe(() => hazardsCard(hits.length ? 'calm' : '')),
    });
    // News incidents
    const cats = newsByCat();
    const g = group('news');
    const cn = (g.data && g.data.country) || countryName(loc.cc) || townName(loc);
    const localCats = cats ? NEWS_CATS.filter((c) => (cats[c.id] || []).some((a) => a.local)) : [];
    const total = cats ? NEWS_CATS.reduce((t, c) => t + (cats[c.id] || []).length, 0) : 0;
    out.push({
      id: 'incidents',
      title: `Incidents in ${cn} (news)`,
      alert: localCats.length > 0,
      level: localCats.length ? 'nogo' : cats ? (total ? 'marginal' : 'go') : 'none',
      summary: localCats.length ? `Naming ${townName(loc)}: ${localCats.map((c) => c.name).join(', ')}` : cats ? `${total} headline${total === 1 ? '' : 's'} in 7 days, none naming ${townName(loc)}` : loading.news ? 'Reading news…' : 'Not checked yet',
      body: safe(incidentsCard),
    });
    // Outbreaks
    const ob = outbreaks();
    const here = ob.don.filter((n) => n.here);
    out.push({
      id: 'outbreaks',
      title: 'Disease outbreaks',
      alert: here.length > 0,
      level: here.length ? 'nogo' : ob.don.length ? 'marginal' : ob.fetchedAt ? 'go' : 'none',
      summary: here.length ? `WHO report for ${countryName(loc.cc)}: ${here[0].title}` : ob.don.length ? `${ob.don.length} WHO report${ob.don.length === 1 ? '' : 's'} in 6 months, none for ${countryName(loc.cc) || 'your country'}` : loading.health ? 'Loading…' : 'No WHO reports loaded',
      body: safe(outbreaksCard),
    });
    return out;
  }

  // Kept for anything that still wants all three in one block.
  function renderCards() {
    return sections().map((x) => x.body).join('');
  }

  // Small badge for the Today strip: only when something is on alert.
  function stripBadge() {
    if (!E.location()) return '';
    const hz = hazards();
    if (!hz) return '';
    const hits = HAZARDS.filter((t) => hz.types[t.id].level === 'nogo' || hz.types[t.id].level === 'marginal');
    if (!hits.length) return '';
    const bad = hits.some((t) => hz.types[t.id].level === 'nogo');
    return `<span title="${esc(hits.map((t) => t.name).join(', '))}">${pill(bad ? 'nogo' : 'marginal', `${bad ? 'Alert' : 'Watch'}: ${hits.length > 2 ? hits.length + ' hazards' : hits.map((t) => t.name.split(/[ (/]/)[0]).join(', ')}`)}</span>`;
  }

  function handleAction(action, el) {
    if (action === 'env-alert-km') {
      S.setSetting('envAlertKm', Number(el.dataset.km));
      refresh(false);
      hooks.render();
      return true;
    }
    if (action === 'env-alert-refresh') {
      refresh(true);
      hooks.render();
      return true;
    }
    return false;
  }

  // Short form for Claude.
  function summaryForAI() {
    const loc = E.location();
    if (!loc) return undefined;
    const out = { source: 'USGS, GDACS, NASA EONET, Smithsonian GVP, NOAA tsunami centres, official warnings (US/NZ), Open-Meteo forecast; incidents from GDELT news headlines (unverified); outbreaks from WHO', radius_km: radiusKm() };
    const hz = hazards();
    if (hz) {
      out.natural_hazards = HAZARDS.filter((t) => hz.types[t.id].items.length || hz.types[t.id].level === 'nogo' || hz.types[t.id].level === 'marginal').map((t) => {
        const o = hz.types[t.id];
        return `${t.name}: ${o.level === 'go' && o.items.length ? 'minor or far away only' : LABEL[o.level || 'none']}${o.items.length ? '; ' + o.items.slice(0, 3).map((i) => i.text + (i.sub ? ` (${i.sub.slice(0, 60)})` : '')).join('; ') : ''}`;
      });
    }
    const cats = newsByCat();
    if (cats) out.news_incidents_7d = NEWS_CATS.filter((c) => cats[c.id]).map((c) => `${c.name}: ${cats[c.id].length} headlines, e.g. "${cats[c.id][0].title.slice(0, 90)}"`);
    const ob = outbreaks();
    if (ob.don.length) out.who_outbreak_reports = ob.don.slice(0, 8).map((n) => `${n.ms ? new Date(n.ms).toISOString().slice(0, 10) : ''} ${n.title}${n.here ? ' [your country]' : ''}`);
    if (ob.covid) out.covid_in_country = `${ob.covid.cases} reported cases and ${ob.covid.deaths} deaths in 4 weeks to ${ob.covid.upTo}`;
    return out;
  }

  window.Alerts = { _donCounts: donCounts, init, refresh, needsRefresh, renderCards, sections, stripBadge, handleAction, summaryForAI, hazards, newsByCat, outbreaks, DISEASES, HAZARDS, NEWS_CATS, SOURCES };
})();
