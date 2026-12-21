/*
 * Outside page and the small weather strip on Today. Data and rules are
 * in env.js; this file only draws and handles clicks for them.
 */
(function () {
  'use strict';
  const S = window.Store;
  const E = window.Env;
  const esc = window.Charts.esc;
  const ui = { results: null, searching: false, msg: '', msgBad: false };
  let hooks = { render: () => {}, toast: () => {} };

  const VERDICT = { go: 'Good to go', marginal: 'Marginal', nogo: 'No-go' };
  const r0 = (v) => (v == null || !isFinite(v) ? '–' : String(Math.round(v)));
  const r1 = (v) => (v == null || !isFinite(v) ? '–' : String(Math.round(v * 10) / 10));

  function init(h) {
    hooks = Object.assign(hooks, h);
    if (window.Sky) Sky.init(hooks);
    if (window.Country) Country.init(hooks);
    if (window.World) World.init(hooks);
    if (window.Alerts) Alerts.init(hooks);
  }

  function pill(level, text) {
    return `<span class="verdict verdict-${level || 'none'}">${esc(text || VERDICT[level] || 'Not judged')}</span>`;
  }
  function dot(level) {
    return `<i class="vdot vdot-${level || 'none'}" aria-hidden="true"></i>`;
  }
  function src(id, extra) {
    const s = E.SOURCES[id];
    if (!s) return '';
    const name = s.url ? `<a href="${s.url}" target="_blank" rel="noopener">${esc(s.name)}</a>` : esc(s.name);
    return `<p class="src">Source: ${name}${extra ? ' · ' + extra : ''}</p>`;
  }
  function dayName(key) {
    const t = E.placeToday();
    if (key === t) return 'Today';
    if (key === S.addDays(t, 1)) return 'Tomorrow';
    return S.parseKey(key).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' });
  }
  function windArrow(dir, size) {
    if (dir == null) return '';
    const s = size || 16;
    // Arrow points where the wind blows to (it is named for where it comes from).
    return `<svg class="wind-arrow" width="${s}" height="${s}" viewBox="0 0 16 16" aria-hidden="true" style="transform:rotate(${(dir + 180) % 360}deg)"><path d="M8 1.5 L12 9 H9 V14.5 H7 V9 H4 Z" fill="currentColor"/></svg>`;
  }

  // ---------- Today strip ----------
  function todayStrip(date) {
    const loc = E.location();
    if (!loc) return `<div class="env-strip empty"><span class="mood-label">Outside</span><button class="text-btn" data-action="nav" data-view="outside">Set your location for weather, sun and safe-to-fly / swim</button></div>`;
    const today = E.placeToday();
    let d = S.getEnv(date);
    const fc = E.dailyRows().find((x) => x.date === date);
    if (fc && (date >= today || !d)) d = Object.assign({}, d || {}, fc);
    if (!d || d.tMax == null) return `<div class="env-strip empty"><span class="mood-label">Outside</span><span class="muted">${E.isLoading() ? 'Loading weather…' : 'No weather for this day.'}</span><button class="text-btn" data-action="nav" data-view="outside">Open</button></div>`;
    const parts = [];
    const isToday = date === today;
    const c = isToday ? E.current() : null;
    parts.push(`<span class="env-main" title="${esc(E.weatherText(d.code))}">${E.weatherIcon(c ? c.code : d.code, c ? c.isDay : 1)} ${c ? `<b>${r0(c.temp)}°</b> ` : ''}<span class="muted">${r0(d.tMin)}–${r0(d.tMax)}°C</span></span>`);
    parts.push(`<span>Rain <b>${r1(d.rain)}</b> mm${d.rainProb != null ? ` · ${d.rainProb}%` : ''}</span>`);
    parts.push(`<span>Wind ${windArrow(c ? c.dir : d.windDir, 12)} <b>${r0(c ? c.wind : d.wind)}</b> km/h ${E.compass(c ? c.dir : d.windDir)}</span>`);
    const aqi = c && c.air ? c.air.european_aqi : d.aqi;
    if (aqi != null) parts.push(`<span>Air <b>${r0(aqi)}</b> ${esc(E.aqiInfo(aqi).label.toLowerCase())}</span>`);
    if (isToday) {
      const p = E.pollenNow(date);
      const top = p.types.reduce((m, t) => (t.level != null && (!m || t.level > m.level) ? t : m), null);
      if (top) parts.push(`<span>Pollen <b>${esc(top.label.toLowerCase())}</b>${p.estimated ? '*' : ''}</span>`);
    }
    const sun = E.sunToday(date);
    if (sun && !sun.polar) parts.push(`<span>☀ ${E.fmtClock(sun.sunrise)}–${E.fmtClock(sun.sunset)}</span>`);
    if (isToday) {
      const f = E.fly(), s = E.swim();
      if (f) parts.push(`<span>Fly ${pill(f.level)}</span>`);
      if (s) parts.push(`<span>Swim ${pill(s.level)}</span>`);
      const b = E.boat && E.boat();
      if (b) parts.push(`<span>Boat ${pill(b.level)}</span>`);
      const a = window.Alerts ? Alerts.stripBadge() : '';
      if (a) parts.push(a);
    }
    return `<div class="env-strip"><span class="mood-label">Outside</span>${parts.join('')}<button class="text-btn" data-action="nav" data-view="outside">More</button></div>`;
  }

  // ---------- page ----------
  function renderPage() {
    const loc = E.location();
    if (E.needsRefresh()) setTimeout(() => E.refresh(), 0);
    let html = '<div class="outside-page">';
    html += `<div class="outside-head">
      <div><h2>${loc ? esc(loc.name) : 'Outside'}</h2>
        <p class="muted">${loc ? `${r1(loc.lat)}°, ${r1(loc.lon)}°${loc.elev != null ? ` · ${Math.round(loc.elev)} m` : ''} · ${E.isLoading() ? 'Updating…' : E.fetchedAt() ? 'Updated ' + new Date(E.fetchedAt()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Not loaded yet'}${window.Country && Country.status() ? ' · ' + Country.status() : ''}` : 'Weather, air, pollen, sun, season and nature for where you are.'}
        ${loc ? `<button class="text-btn" data-action="env-refresh" ${E.isLoading() ? 'disabled' : ''}>Refresh</button>` : ''}</p>
        ${E.error() ? `<p class="hint overdue">${esc(E.error())}</p>` : ''}
      </div>
      ${locationForm(!loc)}
    </div>`;
    if (!loc) return html + `<section class="card"><p class="card-sub">Pick a place to start. Weather comes from Open-Meteo (free, no account). Your location stays in this browser and is only sent to the weather services to ask for that spot.</p></section>${window.World ? World.renderCards() : ''}</div>`;
    const now = Date.now();
    // Safety: a part with an alert sits at the top, open. Calm parts wait under "Show more".
    const safety = window.Alerts ? Alerts.sections() : [];
    safety.filter((x) => x.alert).forEach((x) => (html += fold(x, true)));
    html += '<div class="outside-grid">';
    html += weatherCard();
    html += sunCard(loc, now);
    html += airCard();
    html += natureCard();
    html += '</div>';
    html += activityCard();
    html += forecastCard();
    if (window.Sky) html += Sky.renderCards();
    if (window.Country) html += Country.renderCards();
    if (window.World) html += World.renderCards();
    const calm = safety.filter((x) => !x.alert);
    if (calm.length) {
      html += `<details class="more-box" data-keep="outside-more"${isOpen('outside-more', false) ? ' open' : ''}><summary><span class="more-title">Show more</span><span class="muted small">${calm.map((x) => `${dot(x.level)}${esc(x.title.replace(/^Safety near you: /, ''))}`).join(' ')}</span></summary>
        <p class="muted small more-note">Nothing here is on alert right now. If something comes up it moves to the top of the page and opens.</p>
        ${calm.map((x) => fold(x, false)).join('')}</details>`;
    }
    html += settingsCard();
    html += `<p class="footnote">Fly, swim and boat verdicts and hazard levels are rules of thumb from forecast data, not official advice. Always check the official aviation forecast, local rules, lifeguards and signs.</p>`;
    return html + '</div>';
  }

  // ---------- folding parts that remember open / closed ----------
  const OPEN_KEY = 'minimal-tracker-outside-open';
  const TAB_KEY = 'minimal-tracker-outside-tab';
  function readOpen() {
    try {
      return JSON.parse(localStorage.getItem(OPEN_KEY) || '{}') || {};
    } catch (e) {
      return {};
    }
  }
  function isOpen(id, def) {
    const o = readOpen();
    return id in o ? !!o[id] : def;
  }
  // <details> toggles don't bubble, so listen in the capture phase.
  document.addEventListener(
    'toggle',
    (ev) => {
      const d = ev.target;
      if (!d || !d.dataset || !d.dataset.keep) return;
      const o = readOpen();
      o[d.dataset.keep] = d.open;
      try {
        localStorage.setItem(OPEN_KEY, JSON.stringify(o));
      } catch (e) {
        /* blocked: still works for this visit */
      }
    },
    true
  );
  // One safety part. Alert and calm states remember open / closed separately,
  // so a new alert always opens even if you closed the calm version.
  function fold(x, alert) {
    const key = `safety-${x.id}-${alert ? 'alert' : 'calm'}`;
    return `<details class="card fold${alert ? ' fold-alert' : ''}" data-keep="${key}"${isOpen(key, alert) ? ' open' : ''}><summary>${dot(x.level)}<h3>${esc(x.title)}</h3><span class="fold-sum">${esc(x.summary)}</span></summary><div class="fold-body">${x.body}</div></details>`;
  }

  // ---------- fly / swim / boat, one card with tabs ----------
  const TABS = [
    { id: 'fly', name: 'Fly', get: () => E.fly() },
    { id: 'swim', name: 'Swim', get: () => E.swim() },
    { id: 'boat', name: 'Boat', get: () => (E.boat ? E.boat() : null) },
  ];
  function currentTab() {
    let t = '';
    try {
      t = localStorage.getItem(TAB_KEY) || '';
    } catch (e) {
      /* blocked */
    }
    return TABS.some((x) => x.id === t) ? t : 'fly';
  }
  function activityCard() {
    const cur = currentTab();
    const tabs = `<div class="act-tabs" role="tablist" aria-label="Safe to fly, swim or boat">${TABS.map((t) => {
      const v = t.get();
      return `<button role="tab" aria-selected="${t.id === cur}" class="act-tab${t.id === cur ? ' on' : ''}" data-action="env-tab" data-tab="${t.id}"><span>Safe to ${t.name.toLowerCase()}?</span>${dot(v && v.level)}<small>${esc(v ? VERDICT[v.level] || 'Not judged' : '…')}</small></button>`;
    }).join('')}</div>`;
    const body = cur === 'swim' ? swimCard(tabs) : cur === 'boat' ? boatCard(tabs) : flyCard(tabs);
    return `<div class="act-wrap">${body}</div>`;
  }

  function locationForm(open) {
    const list = ui.results
      ? ui.results.length
        ? `<div class="place-results">${ui.results.map((p, i) => `<button class="place-result" data-action="env-pick" data-i="${i}">${esc(p.name)} <span class="muted">${r1(p.lat)}°, ${r1(p.lon)}°</span></button>`).join('')}</div>`
        : '<p class="muted">No places found.</p>'
      : '';
    return `<div class="loc-box${open ? ' open' : ''}">
      <form class="loc-form" data-form="env-search"><input name="q" type="search" placeholder="Search a town or place" aria-label="Search a place" ${open ? 'autofocus' : ''}><button class="secondary-btn" type="submit" ${ui.searching ? 'disabled' : ''}>${ui.searching ? 'Searching…' : 'Search'}</button><button class="secondary-btn" type="button" data-action="env-geo">Use my location</button></form>
      ${ui.msg ? `<p class="hint${ui.msgBad ? ' overdue' : ''}">${esc(ui.msg)}</p>` : ''}
      ${list}
    </div>`;
  }

  function stat(label, value, sub) {
    return `<div class="env-stat"><span>${label}</span><b>${value}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  }

  function weatherCard() {
    const c = E.current();
    if (!c) return `<section class="card"><header class="card-head"><h3>Weather now</h3></header><p class="empty">${E.isLoading() ? 'Loading…' : 'No weather yet. Press Refresh.'}</p></section>`;
    const base = E.cloudBase(c);
    return `<section class="card env-card"><header class="card-head"><h3>Weather now</h3><p class="card-sub">${esc(E.weatherText(c.code))} · at ${esc((c.time || '').slice(11, 16))} local time</p></header>
      <div class="env-hero"><span class="env-icon">${E.weatherIcon(c.code, c.isDay)}</span><span class="env-temp">${r0(c.temp)}°C</span><span class="muted">feels like ${r0(c.feels)}°C</span></div>
      <div class="env-stats">
        ${stat('Precipitation', `${r1(c.rain)} mm`, c.prob != null ? `${c.prob}% chance this hour` : '')}
        ${stat('Cloud', `${r0(c.cloud)}%`, `low cloud ${r0(c.cloudLow)}%${base != null ? ` · base ~${base} m` : ''}`)}
        ${stat('Wind', `${windArrow(c.dir)} ${r0(c.wind)} km/h`, `from the ${E.compass(c.dir)} (${r0(c.dir)}°) · gusts ${r0(c.gust)}`)}
        ${stat('Humidity', `${r0(c.humidity)}%`, `dew point ${r0(c.dew)}°C`)}
        ${stat('Visibility', c.vis == null ? '–' : `${r1(c.vis / 1000)} km`)}
        ${stat('UV index', r1(c.uv), E.uvLabel(c.uv))}
      </div>
      ${src('forecast', E.SOURCES.forecast.note)}
    </section>`;
  }

  function orbitSvg(season, south) {
    const W = 220, H = 160, cx = 110, cy = 80, rx = 82, ry = 56;
    const pt = (a) => [cx + rx * Math.cos((a * Math.PI) / 180), cy - ry * Math.sin((a * Math.PI) / 180)];
    // Earth sits opposite the sun's direction: heliocentric angle = sun's longitude + 180°.
    const marks = [
      { a: 180, n: south ? 'Autumn eq.' : 'Spring eq.', d: 'Mar' },
      { a: 270, n: south ? 'Winter sol.' : 'Summer sol.', d: 'Jun' },
      { a: 0, n: south ? 'Spring eq.' : 'Autumn eq.', d: 'Sep' },
      { a: 90, n: south ? 'Summer sol.' : 'Winter sol.', d: 'Dec' },
    ];
    const [ex, ey] = pt(season.earthAngle);
    let s = `<svg class="orbit" viewBox="0 0 ${W} ${H}" role="img" aria-label="Earth is ${Math.round(season.lambda)} degrees round its orbit from the March equinox">`;
    s += `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" class="orbit-path"/>`;
    marks.forEach((m) => {
      const [x, y] = pt(m.a);
      const lx = x + (m.a === 0 ? 6 : m.a === 180 ? -6 : 0), ly = y + (m.a === 90 ? -8 : m.a === 270 ? 16 : 4);
      s += `<circle cx="${x}" cy="${y}" r="2.5" class="orbit-mark"/><text x="${lx}" y="${ly}" class="orbit-label" text-anchor="${m.a === 0 ? 'start' : m.a === 180 ? 'end' : 'middle'}">${m.d}</text>`;
    });
    s += `<circle cx="${cx}" cy="${cy}" r="9" class="orbit-sun"/>`;
    s += `<line x1="${cx}" y1="${cy}" x2="${ex}" y2="${ey}" class="orbit-ray"/>`;
    s += `<circle cx="${ex}" cy="${ey}" r="6" class="orbit-earth"/>`;
    return s + '</svg>';
  }

  function sunCard(loc, now) {
    const sun = E.sunToday();
    const season = E.seasonInfo(now, loc.lat);
    const cap = (x) => x[0].toUpperCase() + x.slice(1);
    const fmtDate = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    const daysTo = (ms) => Math.max(0, Math.round((ms - now) / 86400e3));
    const hm = (h) => `${Math.floor(h)} h ${String(Math.round((h % 1) * 60)).padStart(2, '0')} min`;
    const ch = sun.changeMin;
    const next = season.marks[0];
    return `<section class="card env-card"><header class="card-head"><h3>Sun, orbit and season</h3><p class="card-sub">${cap(season.astro)} (astronomical) · ${cap(season.met)} (by month) · ${season.hemisphere} Hemisphere</p></header>
      <div class="sun-row">
        <div class="env-stats sun-stats">
          ${sun.polar ? stat('Sun', sun.polar === 'above' ? 'Midnight sun' : 'Polar night') : ''}
          ${stat('Dawn', E.fmtClock(sun.dawn), 'first light (civil)')}
          ${stat('Sunrise', E.fmtClock(sun.sunrise))}
          ${stat('Solar noon', E.fmtClock(sun.noon), `sun ${r0(sun.noonAltitude)}° high`)}
          ${stat('Sunset', E.fmtClock(sun.sunset))}
          ${stat('Dusk', E.fmtClock(sun.dusk), 'last light (civil)')}
          ${stat('Day length', hm(sun.dayLengthH), ch ? `${ch > 0 ? '+' : ''}${r1(ch)} min vs yesterday` : '')}
        </div>
        <div class="orbit-box">${orbitSvg(season, loc.lat < 0)}
          <p class="orbit-text"><b>${r1(season.lambda)}°</b> round the orbit from the March equinox (${Math.round(season.fractionOfYear * 100)}% of the way round). ${r1(season.millionKm)} million km from the sun (${(Math.round(season.au * 1000) / 1000).toFixed(3)} AU). Sun overhead at ${r1(Math.abs(season.dec))}°${season.dec >= 0 ? 'N' : 'S'}.</p>
        </div>
      </div>
      <p class="muted small">${next ? `Next: <b>${esc(next.name)}</b> on ${fmtDate(next.ms)} (in ${daysTo(next.ms)} days)` : ''}${season.marks[1] ? ` · then ${esc(season.marks[1].name)} on ${fmtDate(season.marks[1].ms)}` : ''}</p>
      ${src('astro', 'times shown in the place’s local time')}
    </section>`;
  }

  function levelBar(level, max) {
    const n = max || 4;
    let s = '<span class="lvl-bar" aria-hidden="true">';
    for (let i = 1; i <= n; i++) s += `<i class="${i <= (level || 0) ? 'on lvl-' + Math.min(4, level) : ''}"></i>`;
    return s + '</span>';
  }

  function airCard() {
    const c = E.current();
    const a = c && c.air;
    let html = `<section class="card env-card"><header class="card-head"><h3>Air and pollen</h3><p class="card-sub">Airborne particles and pollen right now</p></header>`;
    if (a && a.european_aqi != null) {
      const eu = E.aqiInfo(a.european_aqi), us = E.aqiInfo(a.us_aqi, 'us');
      html += `<div class="env-stats">
        ${stat('European AQI', `${r0(a.european_aqi)} ${levelBar(eu.level + (eu.level ? 0 : 1))}`, eu.label)}
        ${us ? stat('US AQI', r0(a.us_aqi), us.label) : ''}
        ${stat('PM2.5', `${r1(a.pm2_5)} µg/m³`, `fine particles · WHO day limit 15`)}
        ${stat('PM10', `${r1(a.pm10)} µg/m³`, `coarse particles · WHO day limit 45`)}
        ${a.ozone != null ? stat('Ozone', `${r0(a.ozone)} µg/m³`) : ''}
        ${a.nitrogen_dioxide != null ? stat('NO₂', `${r0(a.nitrogen_dioxide)} µg/m³`) : ''}
      </div>${src('air')}`;
    } else html += `<p class="empty">${E.errors().aq ? 'Air quality could not be loaded: ' + esc(E.errors().aq) : 'No air quality data yet.'}</p>`;
    const p = E.pollenNow();
    html += '<h4 class="env-sub">Pollen</h4>';
    if (p.types.length) {
      html += `<div class="pollen-list">${p.types.map((t) => `<div class="pollen-row"><span>${esc(t.name)}</span>${levelBar(t.level)}<b>${esc(t.label)}</b><small class="muted">${esc(t.detail || '')}</small></div>`).join('')}</div>`;
    }
    if (p.estimated) html += `<p class="hint small">* Estimated from the season: no free pollen model covers this place (Open-Meteo’s pollen is Europe only). For measured pollen add a Google Pollen API key under Settings below.</p>`;
    if (p.source === 'gpollen') html += src('gpollen', 'Universal Pollen Index 0-5');
    else if (p.source === 'air') html += src('air', 'pollen from CAMS Europe, grains/m³');
    else html += src('nature');
    return html + '</section>';
  }

  function verdictCard(title, v, kinds, settingKey, action, extra, tabs) {
    const kind = S.getState().settings[settingKey] || (v && v.kind);
    let html = `<section class="card env-card act-card">${tabs || ''}<header class="card-head card-head-row"><div><h3>${title}</h3></div>
      <div class="segmented small" role="group" aria-label="${title} type">${kinds.map((k) => `<button class="${k.id === kind ? 'on' : ''}" data-action="${action}" data-kind="${k.id}">${esc(k.name)}</button>`).join('')}</div></header>`;
    if (!v) return html + `<p class="empty">${E.isLoading() ? 'Loading…' : 'Needs weather data.'}</p></section>`;
    html += `<div class="verdict-big">${pill(v.level)}<span class="muted">right now</span></div>`;
    html += `<ul class="check-list">${v.checks.map((c) => `<li>${dot(c.level)}<span class="ck-label">${esc(c.label)}</span><b>${esc(c.value)}</b>${c.why ? `<small class="muted">${esc(c.why)}</small>` : ''}</li>`).join('')}</ul>`;
    if (v.windows && v.windows.length) {
      const start = Number(v.windows[0].start.slice(0, 2)), end = 24;
      html += `<div class="win-bar" aria-label="Rest of today">${v.windows.map((w) => {
        const a = Number(w.start.slice(0, 2)), b = Number(w.end.slice(0, 2)) || 24;
        return `<span class="win win-${w.level}" style="flex:${b - a}" title="${w.start}–${w.end}: ${VERDICT[w.level]}">${b - a >= 2 ? w.start : ''}</span>`;
      }).join('')}</div><p class="muted small">Rest of today, ${String(start).padStart(2, '0')}:00–${end}:00. Good hours: ${v.windows.filter((w) => w.level === 'go').map((w) => `${w.start}–${w.end}`).join(', ') || 'none'}.</p>`;
    }
    return html + (extra || '') + '</section>';
  }

  function flyCard(tabs) {
    const v = E.fly();
    const cc = (E.location() || {}).cc;
    const kind = S.getState().settings.envFly;
    const links = [];
    if (cc === 'NZ') links.push(kind === 'drone' ? ['AirShare (NZ drone map and rules)', 'https://www.airshare.co.nz/'] : ['MetFlight GA (NZ aviation weather)', 'https://gaflight.metservice.com/']);
    if (cc === 'AU') links.push(kind === 'drone' ? ['CASA drone rules', 'https://www.casa.gov.au/drones'] : ['BoM aviation weather', 'http://www.bom.gov.au/aviation/']);
    if (cc === 'US') links.push(kind === 'drone' ? ['FAA B4UFLY', 'https://www.faa.gov/uas/getting_started/b4ufly'] : ['aviationweather.gov', 'https://aviationweather.gov/']);
    if (cc === 'GB') links.push(kind === 'drone' ? ['CAA Drone Code', 'https://register-drones.caa.co.uk/drone-code'] : ['Met Office aviation', 'https://www.metoffice.gov.uk/services/transport/aviation']);
    links.push(['METAR / TAF worldwide', 'https://aviationweather.gov/data/metar/']);
    const extra = `<p class="small">Check before flying: ${links.map((l) => `<a href="${l[1]}" target="_blank" rel="noopener">${esc(l[0])}</a>`).join(' · ')}</p>${src('forecast', kind === 'drone' ? 'Kp from ' + `<a href="${E.SOURCES.kp.url}" target="_blank" rel="noopener">NOAA SWPC</a>` : 'cloud base estimated from temperature and dew point')}`;
    return verdictCard('Safe to fly?', v, E.FLY_KINDS, 'envFly', 'env-fly', extra, tabs);
  }

  function swimCard(tabs) {
    const v = E.swim();
    const kind = S.getState().settings.envSwim;
    const env = S.getEnv(E.placeToday());
    const w = env && env.water;
    let extra = '';
    if (kind !== 'pool') {
      extra = `<h4 class="env-sub">Water quality</h4>
        <p class="small">There is no free worldwide water-quality feed, so check the local monitoring site and record what it says for today. Heavy rain in the last 48 hours is already counted above.</p>
        <p class="small">${E.waterLinks().map((l) => `<a href="${l.url}" target="_blank" rel="noopener">${esc(l.name)}</a>`).join(' · ')}</p>
        <div class="water-row"><input id="env-water-note" type="text" placeholder="Spot or note (optional)" value="${esc(w ? w.note : '')}" aria-label="Water quality note">
          <div class="segmented small" role="group" aria-label="Water quality today">${[['good', 'Good'], ['caution', 'Caution'], ['poor', 'Poor']].map(([k, n]) => `<button class="${w && w.level === k ? 'on' : ''}" data-action="env-water" data-level="${k}">${n}</button>`).join('')}${w ? '<button data-action="env-water" data-level="">Clear</button>' : ''}</div></div>`;
    }
    extra += src(kind === 'sea' ? 'marine' : 'forecast', kind === 'sea' ? 'waves and sea temperature; rain and wind from the forecast' : '');
    return verdictCard('Safe to swim?', v, E.SWIM_KINDS, 'envSwim', 'env-swim', extra, tabs);
  }

  function boatCard(tabs) {
    if (!E.boat) return '';
    const v = E.boat();
    const extra = `<p class="small">Before you go: ${E.marineLinks().map((l) => `<a href="${l.url}" target="_blank" rel="noopener">${esc(l.name)}</a>`).join(' · ')}. Tides and bar crossings are not covered here. Always wear a life jacket and tell someone your plan.</p>${src('marine', 'waves, swell, current and sea temperature; wind, gusts, fog and thunder from the forecast')}`;
    return verdictCard('Safe to boat?', v, E.BOAT_KINDS, 'envBoat', 'env-boat', extra, tabs);
  }

  function list(items) {
    return items && items.length ? items.map(esc).join(', ') : '–';
  }

  function natureCard() {
    const today = E.placeToday();
    const n = E.natureFor(today);
    if (!n) return '';
    const f = E.fungiConditions(today);
    const cap = (s) => s[0].toUpperCase() + s.slice(1);
    return `<section class="card env-card"><header class="card-head"><h3>In season</h3><p class="card-sub">${esc(n.basis)}</p></header>
      <dl class="nature">
        <dt>Vegetables</dt><dd>${cap(list(n.veg))}</dd>
        <dt>Fruit</dt><dd>${cap(list(n.fruit))}</dd>
        <dt>Fungi</dt><dd>${f && f.level ? `${pill(f.level === 'Poor' ? 'nogo' : f.level === 'Fair' ? 'marginal' : 'go', f.level + ' conditions')} <span class="muted">${esc(f.text)}</span><br>` : f ? `<span class="muted">${esc(f.text)}</span><br>` : ''}Fruiting now: ${list(n.fungi)}. <span class="muted">Never eat a wild mushroom without an expert ID.</span></dd>
        <dt>Deciduous trees</dt><dd>${esc(n.leaves.text)}. Losing leaves: <b>${esc(n.leaves.losing)}</b></dd>
        <dt>Flowering</dt><dd>${cap(list(n.flowers))}${n.localFlowers && n.localFlowers.length ? `; locally ${list(n.localFlowers)}` : ''}</dd>
      </dl>
      ${src('nature', 'fungi conditions use the last 7 days of saved weather')}
    </section>`;
  }

  function forecastCard() {
    const days = E.forecastDays();
    if (!days.length) return '';
    return `<section class="card"><header class="card-head"><h3>Next 7 days</h3></header>
      <div class="table-wrap"><table class="data-table forecast-table"><thead><tr><th>Day</th><th></th><th>Temp</th><th>Rain</th><th>Wind</th><th>UV</th><th>Sun</th></tr></thead><tbody>
      ${days.map((d) => `<tr><td>${esc(dayName(d.date))}</td><td title="${esc(E.weatherText(d.code))}">${E.weatherIcon(d.code)} <span class="muted">${esc(E.weatherText(d.code))}</span></td><td>${r0(d.tMin)}–${r0(d.tMax)}°C</td><td>${r1(d.rain)} mm <span class="muted">${d.rainProb != null ? d.rainProb + '%' : ''}</span></td><td>${windArrow(d.windDir, 12)} ${r0(d.wind)} <span class="muted">gusts ${r0(d.gust)}</span></td><td>${r0(d.uv)}</td><td>${esc(d.sunrise)}–${esc(d.sunset)}</td></tr>`).join('')}
      </tbody></table></div>${src('forecast')}</section>`;
  }

  function settingsCard() {
    const st = S.getState().settings;
    const key = E.getPollenKey();
    return `<section class="card" id="outside-settings"><header class="card-head"><h3>Settings</h3><p class="card-sub">Daily summaries (temperature, rain, cloud, wind, air, pollen, daylight) are saved so the Graphs page can compare them with your tasks and mood.</p></header>
      <form class="settings-form" data-form="env-pollen">
        <label class="field"><span>Google Pollen API key (optional) ${key ? '<span class="pill pill-pos">saved</span>' : ''}</span><input type="password" name="key" autocomplete="off" placeholder="${key ? '•••••••• (saved)' : 'For measured pollen outside Europe'}"></label>
        <p class="footnote">Google Cloud console → enable “Pollen API” → create an API key. Free monthly allowance; stays in this browser, never in backups.</p>
        <label class="inline"><input type="checkbox" name="auto" ${st.envAuto !== false ? 'checked' : ''}> Refresh by itself every 30 minutes while the app is open</label>
        <div class="button-row" style="margin-top:10px"><button type="submit" class="secondary-btn">Save</button>${key ? '<button type="button" class="text-btn danger" data-action="env-pollen-forget">Remove key</button>' : ''}
          <button type="button" class="text-btn" data-action="env-clear-loc">Forget location</button>
          <button type="button" class="text-btn danger" data-action="env-clear-history">Delete saved weather history</button></div>
      </form>
    </section>`;
  }

  // ---------- events ----------
  function say(msg, bad) {
    ui.msg = msg;
    ui.msgBad = !!bad;
  }

  function handleAction(action, el) {
    switch (action) {
      case 'env-refresh':
        // One Refresh for the whole page: weather, safety, sky, country and world news.
        E.refresh(true);
        if (window.Alerts) Alerts.refresh(true);
        if (window.Country) Country.refresh(true);
        if (window.Sky) Sky.refresh(true, () => hooks.render());
        if (window.World) World.refresh(true);
        hooks.render();
        return true;
      case 'env-tab':
        try {
          localStorage.setItem(TAB_KEY, el.dataset.tab);
        } catch (e) {
          /* blocked: falls back to Fly next time */
        }
        hooks.render();
        return true;
      case 'env-geo':
        say('Asking the browser for your location…');
        hooks.render();
        E.useBrowserLocation()
          .then((loc) => {
            say('');
            ui.results = null;
            return E.setLocation(loc);
          })
          .catch((e) => {
            say(e.message, true);
            hooks.render();
          });
        return true;
      case 'env-pick': {
        const p = ui.results && ui.results[Number(el.dataset.i)];
        if (!p) return true;
        ui.results = null;
        say('');
        E.setLocation(p);
        hooks.render();
        return true;
      }
      case 'env-fly':
        S.setSetting('envFly', el.dataset.kind);
        if (el.dataset.kind === 'drone' && !E.latestKp()) E.refresh(true);
        return true;
      case 'env-swim':
        S.setSetting('envSwim', el.dataset.kind);
        return true;
      case 'env-boat':
        S.setSetting('envBoat', el.dataset.kind);
        return true;
      case 'env-water': {
        const note = (document.getElementById('env-water-note') || {}).value || '';
        S.setWaterQuality(E.placeToday(), el.dataset.level, note.trim());
        hooks.toast(el.dataset.level ? 'Water quality saved for today.' : 'Water quality cleared.');
        return true;
      }
      case 'env-pollen-forget':
        E.setPollenKey('');
        E.refresh(true);
        hooks.toast('Pollen key removed.');
        return true;
      case 'env-clear-loc':
        if (!confirm('Forget this location? Saved weather history stays.')) return true;
        E.clearLocation();
        return true;
      case 'env-clear-history':
        if (!confirm('Delete all saved daily weather, air and pollen summaries (and water notes)?')) return true;
        S.clearEnv();
        hooks.toast('Weather history deleted.');
        return true;
    }
    if (window.Alerts && Alerts.handleAction(action, el)) return true;
    if (window.Country && Country.handleAction(action, el)) return true;
    if (window.World && World.handleAction(action, el)) return true;
    return window.Sky ? Sky.handleAction(action, el) : false;
  }

  function handleSubmit(form) {
    const kind = form.dataset.form;
    if (kind === 'env-search') {
      const q = form.q.value.trim();
      if (!q) return true;
      ui.searching = true;
      say('');
      hooks.render();
      E.searchPlaces(q)
        .then((r) => (ui.results = r))
        .catch((e) => say('Search failed: ' + e.message, true))
        .finally(() => {
          ui.searching = false;
          hooks.render();
        });
      return true;
    }
    if (kind === 'env-pollen') {
      const k = form.key.value.trim();
      if (k) E.setPollenKey(k);
      S.setSetting('envAuto', form.auto.checked);
      hooks.toast(k ? 'Saved. Loading pollen…' : 'Saved.');
      if (k) E.refresh(true);
      return true;
    }
    return window.Sky ? Sky.handleSubmit(form) : false;
  }

  window.Outside = { init, renderPage, todayStrip, handleAction, handleSubmit };
})();
