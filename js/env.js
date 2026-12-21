/*
 * Env: outside conditions for one place.
 *
 * Live data comes from free services that need no key and work straight
 * from the browser:
 *   - Open-Meteo forecast (temperature, rain, cloud, wind, visibility, UV,
 *     sunrise/sunset), air quality (CAMS: PM2.5, PM10, AQI, and pollen in
 *     Europe) and marine (waves, sea temperature).
 *   - NOAA SWPC planetary K-index (only for drone flying: GPS trouble).
 *   - Optional: Google Pollen API with your own key, for pollen outside Europe.
 * Worked out here, no internet needed: the sun's position, dawn and dusk,
 * Earth's place on its orbit, seasons, and the nature calendar (what's in
 * season, fungi, leaves, flowers), shifted for hemisphere, latitude and height.
 *
 * Fly and swim verdicts are rules of thumb, not official advice.
 */
(function () {
  'use strict';
  const S = window.Store;
  const CACHE_KEY = 'minimal-tracker-env-cache';
  const POLLEN_KEY = 'minimal-tracker-google-pollen-key';
  const STALE_MS = 30 * 60e3;

  const SOURCES = {
    forecast: { name: 'Open-Meteo forecast', url: 'https://open-meteo.com/en/docs', note: 'national weather models (ECMWF, GFS, ICON and others), best one picked for the place' },
    air: { name: 'Open-Meteo air quality (Copernicus CAMS)', url: 'https://open-meteo.com/en/docs/air-quality-api', note: 'CAMS global model; pollen from CAMS Europe' },
    marine: { name: 'Open-Meteo marine', url: 'https://open-meteo.com/en/docs/marine-weather-api', note: 'wave models and sea surface temperature' },
    kp: { name: 'NOAA Space Weather Prediction Center', url: 'https://www.swpc.noaa.gov/products/planetary-k-index', note: 'planetary K-index' },
    gpollen: { name: 'Google Pollen API', url: 'https://developers.google.com/maps/documentation/pollen', note: 'your own key' },
    astro: { name: 'Worked out in the app', url: 'https://gml.noaa.gov/grad/solcalc/calcdetails.html', note: 'NOAA solar position formulas' },
    nature: { name: 'Built-in nature calendar', url: '', note: 'temperate calendar, shifted for hemisphere, latitude and height (Hopkins’ bioclimatic law)' },
    geo: { name: 'Open-Meteo geocoding', url: 'https://open-meteo.com/en/docs/geocoding-api', note: '' },
  };

  // ---------- small helpers ----------
  const rad = (d) => (d * Math.PI) / 180;
  const deg = (r) => (r * 180) / Math.PI;
  const norm360 = (x) => ((x % 360) + 360) % 360;
  const round = (v, n) => (v == null || !isFinite(v) ? null : Math.round(v * Math.pow(10, n || 0)) / Math.pow(10, n || 0));
  const mean = (a) => {
    const v = a.filter((x) => x != null && isFinite(x));
    return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
  };
  const max = (a) => {
    const v = a.filter((x) => x != null && isFinite(x));
    return v.length ? Math.max.apply(null, v) : null;
  };
  const sum = (a) => {
    const v = a.filter((x) => x != null && isFinite(x));
    return v.length ? v.reduce((s, x) => s + x, 0) : null;
  };

  let listeners = [];
  let loading = false;
  let lastError = '';
  let failedAt = 0; // last time the weather call failed: wait a bit before trying again
  let cache = readCache();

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
      /* full or blocked: keep it in memory */
    }
  }
  function notify() {
    listeners.forEach((f) => f());
  }
  function onChange(f) {
    listeners.push(f);
  }

  // ---------- location ----------
  function location() {
    const st = S.getState().settings;
    if (st.envLat == null || st.envLon == null || st.envLat === '' || st.envLon === '') return null;
    return { lat: Number(st.envLat), lon: Number(st.envLon), name: st.envPlace || `${round(st.envLat, 2)}, ${round(st.envLon, 2)}`, cc: (st.envCountry || '').toUpperCase(), elev: st.envElev == null ? null : Number(st.envElev) };
  }
  function setLocation(loc) {
    const st = S.getState().settings;
    st.envLat = round(Number(loc.lat), 4);
    st.envLon = round(Number(loc.lon), 4);
    st.envPlace = loc.name || '';
    st.envCountry = (loc.cc || '').toUpperCase();
    st.envElev = loc.elev == null || loc.elev === '' ? null : Number(loc.elev);
    S.setSetting('envLat', st.envLat);
    cache = {};
    writeCache();
    return refresh(true);
  }
  function clearLocation() {
    const st = S.getState().settings;
    Object.assign(st, { envLat: null, envLon: null, envPlace: '', envCountry: '', envElev: null });
    S.setSetting('envLat', null);
    cache = {};
    writeCache();
    notify();
  }

  async function getJSON(url) {
    const r = await fetch(url);
    if (!r.ok) {
      let msg = r.status + ' ' + r.statusText;
      try {
        const j = await r.json();
        if (j && j.reason) msg = j.reason;
        else if (j && j.error && j.error.message) msg = j.error.message;
      } catch (e) {
        /* not JSON */
      }
      throw new Error(msg);
    }
    return r.json();
  }

  async function searchPlaces(name) {
    const j = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&format=json&name=${encodeURIComponent(name)}`);
    return (j.results || []).map((p) => ({ lat: p.latitude, lon: p.longitude, name: [p.name, p.admin1, p.country].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(', '), cc: p.country_code || '', elev: p.elevation }));
  }

  // Ask the browser where we are, then name the place (free, keyless reverse geocoder).
  function useBrowserLocation() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('This browser cannot share its location. Search for your town instead.'));
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const lat = pos.coords.latitude, lon = pos.coords.longitude;
          let name = '', cc = '';
          try {
            const j = await getJSON(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`);
            name = [j.locality || j.city, j.principalSubdivision, j.countryName].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(', ');
            cc = j.countryCode || '';
          } catch (e) {
            /* keep coordinates only */
          }
          resolve({ lat, lon, name, cc, elev: pos.coords.altitude != null ? Math.round(pos.coords.altitude) : null });
        },
        (err) => reject(new Error(err.code === 1 ? 'Location permission was refused. Search for your town instead.' : 'Could not get your location: ' + err.message)),
        { timeout: 15000, maximumAge: 600000 }
      );
    });
  }

  // ---------- fetching ----------
  const HOURLY = 'temperature_2m,apparent_temperature,relative_humidity_2m,dew_point_2m,precipitation,precipitation_probability,weather_code,cloud_cover,cloud_cover_low,visibility,wind_speed_10m,wind_direction_10m,wind_gusts_10m,uv_index,is_day';
  const CURRENT = 'temperature_2m,apparent_temperature,relative_humidity_2m,dew_point_2m,precipitation,weather_code,cloud_cover,cloud_cover_low,visibility,wind_speed_10m,wind_direction_10m,wind_gusts_10m,uv_index,is_day';
  const DAILY = 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant,uv_index_max,sunrise,sunset,daylight_duration';
  const POLLEN_VARS = ['alder_pollen', 'birch_pollen', 'olive_pollen', 'grass_pollen', 'mugwort_pollen', 'ragweed_pollen'];
  const AQ_VARS = ['european_aqi', 'us_aqi', 'pm2_5', 'pm10', 'ozone', 'nitrogen_dioxide'];

  function getPollenKey() {
    try {
      return localStorage.getItem(POLLEN_KEY) || '';
    } catch (e) {
      return '';
    }
  }
  function setPollenKey(k) {
    try {
      if (k) localStorage.setItem(POLLEN_KEY, k);
      else localStorage.removeItem(POLLEN_KEY);
    } catch (e) {
      /* ignore */
    }
  }

  function needsRefresh() {
    const loc = location();
    if (!loc) return false;
    if (failedAt && Date.now() - failedAt < 2 * 60e3) return false;
    if (!cache.wx || !cache.loc || cache.loc.lat !== loc.lat || cache.loc.lon !== loc.lon) return true;
    return Date.now() - (cache.fetchedAt || 0) > STALE_MS;
  }

  async function refresh(force) {
    const loc = location();
    if (!loc || loading) return;
    if (!force && !needsRefresh()) return;
    loading = true;
    lastError = '';
    notify();
    const ll = `latitude=${loc.lat}&longitude=${loc.lon}`;
    const st = S.getState().settings;
    const jobs = {
      wx: getJSON(`https://api.open-meteo.com/v1/forecast?${ll}&timezone=auto&past_days=7&forecast_days=7&wind_speed_unit=kmh&current=${CURRENT}&hourly=${HOURLY}&daily=${DAILY}`),
      aq: getJSON(`https://air-quality-api.open-meteo.com/v1/air-quality?${ll}&timezone=auto&past_days=7&forecast_days=4&current=${AQ_VARS.concat(POLLEN_VARS).join(',')}&hourly=${AQ_VARS.concat(POLLEN_VARS).join(',')}`),
      marine: getJSON(`https://marine-api.open-meteo.com/v1/marine?${ll}&timezone=auto&forecast_days=3&current=wave_height,wave_period,sea_surface_temperature&hourly=wave_height,wave_period,wind_wave_height,swell_wave_height,sea_surface_temperature,ocean_current_velocity`),
    };
    if (st.envFly === 'drone') jobs.kp = getJSON('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json');
    const gkey = getPollenKey();
    if (gkey) jobs.gp = getJSON(`https://pollen.googleapis.com/v1/forecast:lookup?key=${encodeURIComponent(gkey)}&location.latitude=${loc.lat}&location.longitude=${loc.lon}&days=3&plantsDescription=false`);
    const names = Object.keys(jobs);
    const res = await Promise.allSettled(names.map((n) => jobs[n]));
    const next = { loc: { lat: loc.lat, lon: loc.lon }, fetchedAt: Date.now(), errors: {} };
    res.forEach((r, i) => {
      if (r.status === 'fulfilled') next[names[i]] = r.value;
      else next.errors[names[i]] = (r.reason && r.reason.message) || 'failed';
    });
    if (!next.wx) {
      // Keep the old numbers if the weather call failed (offline).
      lastError = 'Could not reach Open-Meteo: ' + next.errors.wx;
      failedAt = Date.now();
      if (cache.wx) cache.errors = next.errors;
    } else {
      // Marine data only makes sense for the sea; inland it comes back empty.
      failedAt = 0;
      cache = next;
      if (loc.elev == null && next.wx.elevation != null) S.getState().settings.envElev = next.wx.elevation;
      writeCache();
      S.mergeEnv(daySummaries());
    }
    loading = false;
    notify();
  }

  function isLoading() {
    return loading;
  }
  function error() {
    return lastError;
  }
  function fetchedAt() {
    return cache.fetchedAt || 0;
  }
  function errors() {
    return cache.errors || {};
  }

  // ---------- reading the data ----------
  // Open-Meteo gives local times at the place ("2026-10-24T13:00").
  function utcOffsetSec() {
    if (cache.wx && cache.wx.utc_offset_seconds != null) return cache.wx.utc_offset_seconds;
    return -new Date().getTimezoneOffset() * 60;
  }
  function placeNow() {
    const d = new Date(Date.now() + utcOffsetSec() * 1000);
    return d.toISOString().slice(0, 16);
  }
  function placeToday() {
    return placeNow().slice(0, 10);
  }

  function hourly(src) {
    const h = src && src.hourly;
    if (!h || !h.time) return [];
    const keys = Object.keys(h).filter((k) => k !== 'time');
    return h.time.map((t, i) => {
      const o = { time: t };
      keys.forEach((k) => (o[k] = h[k][i]));
      return o;
    });
  }

  function hourRow(wxRow, aqRow, marineRow) {
    const r = wxRow || {};
    return {
      time: r.time,
      temp: r.temperature_2m,
      feels: r.apparent_temperature,
      humidity: r.relative_humidity_2m,
      dew: r.dew_point_2m,
      rain: r.precipitation,
      prob: r.precipitation_probability,
      code: r.weather_code,
      cloud: r.cloud_cover,
      cloudLow: r.cloud_cover_low,
      vis: r.visibility,
      wind: r.wind_speed_10m,
      dir: r.wind_direction_10m,
      gust: r.wind_gusts_10m,
      uv: r.uv_index,
      isDay: r.is_day,
      aqi: aqRow ? aqRow.european_aqi : null,
      wave: marineRow ? marineRow.wave_height : null,
      sst: marineRow ? marineRow.sea_surface_temperature : null,
      wavePeriod: marineRow ? marineRow.wave_period : null,
      windWave: marineRow ? marineRow.wind_wave_height : null,
      swell: marineRow ? marineRow.swell_wave_height : null,
      flow: marineRow ? marineRow.ocean_current_velocity : null,
    };
  }

  function current() {
    if (!cache.wx || !cache.wx.current) return null;
    const c = cache.wx.current;
    const row = hourRow(c);
    row.time = c.time;
    const aq = cache.aq && cache.aq.current;
    const mc = cache.marine && cache.marine.current;
    if (mc) {
      row.wave = mc.wave_height;
      row.wavePeriod = mc.wave_period;
      row.sst = mc.sea_surface_temperature;
    }
    // Precipitation probability is hourly only.
    const hr = hours().find((h) => h.time === c.time.slice(0, 13) + ':00');
    if (hr) row.prob = hr.prob;
    row.air = aq || null;
    return row;
  }

  function hours() {
    const wx = hourly(cache.wx);
    const aqMap = new Map(hourly(cache.aq).map((r) => [r.time, r]));
    const mMap = new Map(hourly(cache.marine).map((r) => [r.time, r]));
    return wx.map((r) => hourRow(r, aqMap.get(r.time), mMap.get(r.time)));
  }

  function dailyRows() {
    const d = cache.wx && cache.wx.daily;
    if (!d || !d.time) return [];
    return d.time.map((t, i) => ({
      date: t,
      code: d.weather_code[i],
      tMax: d.temperature_2m_max[i],
      tMin: d.temperature_2m_min[i],
      rain: d.precipitation_sum[i],
      rainProb: d.precipitation_probability_max[i],
      wind: d.wind_speed_10m_max[i],
      gust: d.wind_gusts_10m_max[i],
      windDir: d.wind_direction_10m_dominant[i],
      uv: d.uv_index_max[i],
      sunrise: (d.sunrise[i] || '').slice(11, 16),
      sunset: (d.sunset[i] || '').slice(11, 16),
      daylightH: d.daylight_duration[i] != null ? d.daylight_duration[i] / 3600 : null,
    }));
  }

  // Pollen in grains/m³ from CAMS (Europe only), as levels 0-4.
  const POLLEN_TYPES = [
    { id: 'tree', name: 'Trees', vars: ['alder_pollen', 'birch_pollen', 'olive_pollen'], cuts: [1, 15, 90, 1500], plants: { alder_pollen: 'alder', birch_pollen: 'birch', olive_pollen: 'olive' } },
    { id: 'grass', name: 'Grass', vars: ['grass_pollen'], cuts: [1, 5, 20, 200], plants: { grass_pollen: 'grass' } },
    { id: 'weed', name: 'Weeds', vars: ['ragweed_pollen', 'mugwort_pollen'], cuts: [1, 10, 50, 500], plants: { ragweed_pollen: 'ragweed', mugwort_pollen: 'mugwort' } },
  ];
  const LEVELS = ['None', 'Low', 'Moderate', 'High', 'Very high'];
  function pollenLevel(type, v) {
    if (v == null) return null;
    const c = POLLEN_TYPES.find((p) => p.id === type).cuts;
    let l = 0;
    c.forEach((x, i) => v >= x && (l = i + 1));
    return l;
  }

  // Pollen right now: measured (CAMS / Google) or estimated from the season.
  function pollenNow(date) {
    const out = { types: [], source: '', estimated: false };
    const aq = cache.aq && cache.aq.current;
    const camsHas = aq && POLLEN_VARS.some((v) => aq[v] != null);
    const gp = cache.gp && cache.gp.dailyInfo && cache.gp.dailyInfo[0];
    if (gp && gp.pollenTypeInfo) {
      out.source = 'gpollen';
      const map = { TREE: 'tree', GRASS: 'grass', WEED: 'weed' };
      gp.pollenTypeInfo.forEach((p) => {
        const idx = p.indexInfo ? p.indexInfo.value : null;
        out.types.push({ id: map[p.code] || p.code, name: p.displayName, level: idx == null ? null : Math.min(4, Math.ceil(idx * 0.8)), label: p.indexInfo ? p.indexInfo.category : 'Not in season', detail: idx == null ? '' : `index ${idx}/5`, inSeason: p.inSeason });
      });
      const rag = (gp.plantInfo || []).find((p) => p.code === 'RAGWEED');
      if (rag) out.types.push({ id: 'ragweed', name: 'Ragweed', level: rag.indexInfo ? Math.min(4, Math.ceil(rag.indexInfo.value * 0.8)) : 0, label: rag.indexInfo ? rag.indexInfo.category : 'Not in season', detail: rag.indexInfo ? `index ${rag.indexInfo.value}/5` : '' });
      return out;
    }
    if (camsHas) {
      out.source = 'air';
      POLLEN_TYPES.forEach((t) => {
        const vals = t.vars.map((v) => aq[v]);
        const top = max(vals);
        const parts = t.vars.filter((v) => aq[v] != null).map((v) => `${t.plants[v]} ${round(aq[v], 0)}`);
        const lvl = pollenLevel(t.id, top);
        out.types.push({ id: t.id, name: t.name, level: lvl, label: LEVELS[lvl], detail: parts.join(', ') + ' grains/m³' });
      });
      const rag = aq.ragweed_pollen;
      if (rag != null) {
        const l = pollenLevel('weed', rag);
        out.types.push({ id: 'ragweed', name: 'Ragweed', level: l, label: LEVELS[l], detail: round(rag, 0) + ' grains/m³' });
      }
      return out;
    }
    // No pollen model here: estimate from the calendar.
    out.source = 'nature';
    out.estimated = true;
    const n = natureFor(date || placeToday());
    if (n && n.pollen) n.pollen.forEach((p) => out.types.push(Object.assign({ detail: 'typical for this time of year' }, p)));
    return out;
  }

  // One summary per day for the graphs (past days and today).
  function daySummaries() {
    const out = {};
    const today = placeToday();
    const hs = hours();
    const aqRows = hourly(cache.aq);
    const loc = location();
    dailyRows().forEach((d) => {
      if (d.date > today) return;
      const dh = hs.filter((h) => h.time.slice(0, 10) === d.date);
      const aq = aqRows.filter((r) => r.time.slice(0, 10) === d.date);
      const pollen = {};
      let pLvl = null;
      POLLEN_TYPES.forEach((t) => {
        const v = max(aq.map((r) => max(t.vars.map((k) => r[k]))));
        if (v != null) {
          pollen[t.id] = round(v, 0);
          const l = pollenLevel(t.id, v);
          pLvl = pLvl == null ? l : Math.max(pLvl, l);
        }
      });
      const rag = max(aq.map((r) => r.ragweed_pollen));
      if (rag != null) pollen.ragweed = round(rag, 0);
      out[d.date] = {
        tMax: round(d.tMax, 1), tMin: round(d.tMin, 1), rain: round(d.rain, 1), rainProb: d.rainProb, cloud: round(mean(dh.map((h) => h.cloud)), 0),
        wind: round(d.wind, 0), gust: round(d.gust, 0), windDir: d.windDir, uv: round(d.uv, 1), daylightH: round(d.daylightH, 2), code: d.code,
        sunrise: d.sunrise, sunset: d.sunset,
        aqi: round(mean(aq.map((r) => r.european_aqi)), 0), usAqi: round(mean(aq.map((r) => r.us_aqi)), 0),
        pm25: round(mean(aq.map((r) => r.pm2_5)), 1), pm10: round(mean(aq.map((r) => r.pm10)), 1),
        pollen: Object.keys(pollen).length ? pollen : undefined, pollenLevel: pLvl,
        place: loc ? loc.name : '', src: 'open-meteo',
      };
      Object.keys(out[d.date]).forEach((k) => out[d.date][k] === undefined && delete out[d.date][k]);
    });
    return out;
  }

  // ---------- words ----------
  const WMO = {
    0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Freezing fog',
    51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Heavy freezing drizzle',
    61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Heavy freezing rain',
    71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains', 80: 'Light showers', 81: 'Showers', 82: 'Violent showers',
    85: 'Snow showers', 86: 'Heavy snow showers', 95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Thunderstorm with heavy hail',
  };
  function weatherText(code) {
    return WMO[code] || (code == null ? '–' : 'Code ' + code);
  }
  function weatherIcon(code, isDay) {
    if (code == null) return '·';
    if (code >= 95) return '⛈';
    if (code >= 71 && code <= 77) return '❄';
    if (code === 85 || code === 86) return '🌨';
    if (code >= 51) return '🌧';
    if (code === 45 || code === 48) return '🌫';
    if (code === 3) return '☁';
    if (code === 2) return '⛅';
    return isDay === 0 ? '☾' : '☀';
  }
  const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  function compass(d) {
    return d == null ? '–' : COMPASS[Math.round(norm360(d) / 22.5) % 16];
  }
  function aqiInfo(v, scale) {
    if (v == null) return null;
    const eu = [[20, 'Good', 0], [40, 'Fair', 1], [60, 'Moderate', 2], [80, 'Poor', 3], [100, 'Very poor', 4], [Infinity, 'Extremely poor', 4]];
    const us = [[50, 'Good', 0], [100, 'Moderate', 1], [150, 'Unhealthy for sensitive groups', 2], [200, 'Unhealthy', 3], [300, 'Very unhealthy', 4], [Infinity, 'Hazardous', 4]];
    const row = (scale === 'us' ? us : eu).find((r) => v <= r[0]);
    return { label: row[1], level: row[2] };
  }
  function uvLabel(v) {
    if (v == null) return '';
    return v < 3 ? 'Low' : v < 6 ? 'Moderate' : v < 8 ? 'High' : v < 11 ? 'Very high' : 'Extreme';
  }

  // ---------- sun and orbit (NOAA low-precision formulas, good to a minute or so) ----------
  function sunPosition(ms) {
    const n = ms / 86400000 + 2440587.5 - 2451545.0;
    const L = norm360(280.46 + 0.9856474 * n);
    const g = rad(norm360(357.528 + 0.9856003 * n));
    const lambda = norm360(L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g));
    const eps = rad(23.439 - 0.0000004 * n);
    const lr = rad(lambda);
    const dec = Math.asin(Math.sin(eps) * Math.sin(lr));
    const ra = norm360(deg(Math.atan2(Math.cos(eps) * Math.sin(lr), Math.cos(lr))));
    let eot = L - ra;
    if (eot > 180) eot -= 360;
    if (eot < -180) eot += 360;
    const R = 1.00014 - 0.01671 * Math.cos(g) - 0.00014 * Math.cos(2 * g);
    return { lambda, dec: deg(dec), eotMin: eot * 4, au: R };
  }

  // Times (ms, UTC) when the sun's centre is at `alt` degrees on a local date.
  function sunEvents(dateKey, lat, lon) {
    const [y, m, d] = dateKey.split('-').map(Number);
    let noon = Date.UTC(y, m - 1, d, 12) - (lon / 15) * 3600e3;
    let p = sunPosition(noon);
    noon -= p.eotMin * 60e3;
    p = sunPosition(noon);
    const phi = rad(lat), dec = rad(p.dec);
    const at = (alt) => {
      const c = (Math.sin(rad(alt)) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec));
      if (c > 1) return { always: 'below' };
      if (c < -1) return { always: 'above' };
      const H = deg(Math.acos(c));
      return { rise: noon - (H / 15) * 3600e3, set: noon + (H / 15) * 3600e3 };
    };
    const sun = at(-0.833), civil = at(-6);
    const len = sun.always === 'above' ? 24 : sun.always === 'below' ? 0 : (sun.set - sun.rise) / 3600e3;
    return { noon, dawn: civil.rise, sunrise: sun.rise, sunset: sun.set, dusk: civil.set, polar: sun.always || '', dayLengthH: len, dec: p.dec, noonAltitude: 90 - Math.abs(lat - p.dec) };
  }

  const EVENTS = [
    { at: 0, name: 'March equinox' },
    { at: 90, name: 'June solstice' },
    { at: 180, name: 'September equinox' },
    { at: 270, name: 'December solstice' },
  ];
  // Next equinoxes and solstices: step day by day until the sun's longitude passes each mark.
  function nextSeasonMarks(ms) {
    const out = [];
    let prev = sunPosition(ms).lambda;
    for (let i = 1; i <= 370 && out.length < 4; i++) {
      const t = ms + i * 86400e3;
      const cur = sunPosition(t).lambda;
      EVENTS.forEach((e) => {
        const a = norm360(prev - e.at), b = norm360(cur - e.at);
        if (a > 300 && b < 60) {
          const frac = (360 - a) / (360 - a + b);
          out.push({ name: e.name, at: e.at, ms: t - 86400e3 + frac * 86400e3 });
        }
      });
      prev = cur;
    }
    return out.sort((x, y) => x.ms - y.ms);
  }

  function seasonInfo(ms, lat) {
    const p = sunPosition(ms);
    const south = lat < 0;
    const quarter = Math.floor(p.lambda / 90);
    const north = ['spring', 'summer', 'autumn', 'winter'];
    const southN = ['autumn', 'winter', 'spring', 'summer'];
    const astro = (south ? southN : north)[quarter];
    const mo = new Date(ms + utcOffsetSec() * 1000).getUTCMonth() + 1;
    const metN = mo <= 2 || mo === 12 ? 'winter' : mo <= 5 ? 'spring' : mo <= 8 ? 'summer' : 'autumn';
    const flip = { winter: 'summer', summer: 'winter', spring: 'autumn', autumn: 'spring' };
    const met = south ? flip[metN] : metN;
    const tropical = Math.abs(lat) < 23.44;
    return {
      lambda: p.lambda,
      earthAngle: norm360(p.lambda + 180),
      au: p.au,
      millionKm: p.au * 149.598,
      dec: p.dec,
      astro,
      met,
      tropical,
      fractionOfYear: p.lambda / 360,
      marks: nextSeasonMarks(ms),
      hemisphere: south ? 'Southern' : 'Northern',
    };
  }

  function fmtClock(ms) {
    if (ms == null || !isFinite(ms)) return '–';
    return new Date(ms + utcOffsetSec() * 1000).toISOString().slice(11, 16);
  }

  function sunToday(dateKey) {
    const loc = location();
    if (!loc) return null;
    const key = dateKey || placeToday();
    const ev = sunEvents(key, loc.lat, loc.lon);
    const prev = sunEvents(S.addDays(key, -1), loc.lat, loc.lon);
    ev.changeMin = Math.round((ev.dayLengthH - prev.dayLengthH) * 60 * 10) / 10;
    return ev;
  }

  // ---------- nature calendar ----------
  // Written for the temperate Northern Hemisphere by month. The Southern
  // Hemisphere uses it six months on. Hopkins' bioclimatic law moves it:
  // spring comes about 4 days earlier per degree nearer the equator and
  // per 30 m (100 ft) lower; autumn comes later by the same amount.
  const NATURE = [
    /* Jan */ { veg: ['Brussels sprouts', 'kale', 'leeks', 'parsnips', 'swede', 'cabbage', 'celeriac', 'cauliflower'], fruit: ['forced rhubarb', 'stored apples and pears', 'citrus (mild areas)'], fungi: ['velvet shank', 'oyster mushroom', 'jelly ear', 'scarlet elf cup'], fungiLevel: 1, leaves: 'bare', flowers: ['snowdrops', 'hellebores', 'winter jasmine', 'witch hazel'], pollen: [0, 0, 0] },
    /* Feb */ { veg: ['kale', 'leeks', 'parsnips', 'purple sprouting broccoli', 'cauliflower', 'celeriac', 'Jerusalem artichoke'], fruit: ['forced rhubarb', 'citrus (mild areas)', 'stored apples'], fungi: ['scarlet elf cup', 'jelly ear', 'velvet shank'], fungiLevel: 1, leaves: 'bare-buds', flowers: ['snowdrops', 'crocuses', 'hazel catkins', 'hellebores'], pollen: [1, 0, 0] },
    /* Mar */ { veg: ['purple sprouting broccoli', 'leeks', 'spring greens', 'spinach', 'radishes', 'wild garlic'], fruit: ['rhubarb', 'citrus (mild areas)'], fungi: ['scarlet elf cup', 'early morels'], fungiLevel: 1, leaves: 'budburst', flowers: ['daffodils', 'blackthorn', 'magnolia', 'primroses', 'crocuses'], pollen: [2, 0, 0] },
    /* Apr */ { veg: ['asparagus', 'spring onions', 'radishes', 'spinach', 'purple sprouting broccoli', 'wild garlic', 'lettuce'], fruit: ['rhubarb'], fungi: ['morels', 'St George’s mushroom'], fungiLevel: 2, leaves: 'leafing', flowers: ['tulips', 'cherry blossom', 'apple blossom', 'bluebells', 'forget-me-nots'], pollen: [3, 1, 0] },
    /* May */ { veg: ['asparagus', 'new potatoes', 'lettuce', 'peas', 'radishes', 'spinach', 'broad beans'], fruit: ['rhubarb', 'early strawberries (under cover)'], fungi: ['St George’s mushroom', 'morels', 'dryad’s saddle'], fungiLevel: 2, leaves: 'full', flowers: ['lilac', 'hawthorn', 'wisteria', 'rhododendrons', 'cow parsley'], pollen: [3, 2, 0] },
    /* Jun */ { veg: ['broad beans', 'peas', 'new potatoes', 'courgettes', 'lettuce', 'beetroot', 'carrots'], fruit: ['strawberries', 'cherries', 'gooseberries', 'elderflower'], fungi: ['chicken of the woods', 'dryad’s saddle', 'early chanterelles'], fungiLevel: 1, leaves: 'full', flowers: ['roses', 'elderflower', 'foxgloves', 'peonies', 'poppies'], pollen: [1, 3, 1] },
    /* Jul */ { veg: ['tomatoes', 'courgettes', 'French beans', 'cucumbers', 'beetroot', 'carrots', 'peas', 'fennel'], fruit: ['strawberries', 'raspberries', 'cherries', 'blueberries', 'currants', 'apricots'], fungi: ['chanterelles', 'chicken of the woods', 'summer boletes'], fungiLevel: 2, leaves: 'full', flowers: ['lavender', 'sunflowers', 'lime (linden)', 'hydrangeas', 'sweet peas'], pollen: [0, 3, 2] },
    /* Aug */ { veg: ['tomatoes', 'sweetcorn', 'courgettes', 'runner beans', 'aubergines', 'peppers', 'cucumbers'], fruit: ['plums', 'blackberries', 'peaches', 'blueberries', 'raspberries', 'early apples'], fungi: ['chanterelles', 'porcini (cep)', 'field mushroom', 'giant puffball'], fungiLevel: 2, leaves: 'full', flowers: ['sunflowers', 'dahlias', 'heather', 'buddleia', 'cosmos'], pollen: [0, 2, 3] },
    /* Sep */ { veg: ['sweetcorn', 'tomatoes', 'peppers', 'squash', 'marrows', 'kale', 'leeks'], fruit: ['apples', 'pears', 'plums', 'blackberries', 'figs', 'grapes', 'elderberries'], fungi: ['porcini (cep)', 'field mushroom', 'parasol', 'giant puffball', 'hedgehog fungus', 'honey fungus', 'fly agaric (poisonous)'], fungiLevel: 3, leaves: 'turning', flowers: ['asters', 'dahlias', 'ivy', 'sedum', 'Japanese anemones'], pollen: [0, 1, 2] },
    /* Oct */ { veg: ['pumpkins and squash', 'kale', 'leeks', 'cabbage', 'beetroot', 'celeriac', 'parsnips'], fruit: ['apples', 'pears', 'quinces', 'grapes', 'chestnuts', 'sloes'], fungi: ['porcini (cep)', 'parasol', 'shaggy ink cap', 'saffron milk cap (under pines)', 'slippery jack', 'honey fungus', 'fly agaric (poisonous)', 'death cap (deadly)'], fungiLevel: 3, leaves: 'falling', flowers: ['ivy', 'asters', 'cyclamen', 'late dahlias'], pollen: [0, 0, 1] },
    /* Nov */ { veg: ['parsnips', 'Brussels sprouts', 'kale', 'leeks', 'swede', 'cabbage', 'celeriac', 'Jerusalem artichoke'], fruit: ['apples', 'pears', 'quinces', 'chestnuts', 'cranberries'], fungi: ['wood blewit', 'oyster mushroom', 'shaggy ink cap', 'trumpet chanterelle', 'velvet shank'], fungiLevel: 3, leaves: 'mostly-down', flowers: ['mahonia', 'winter-flowering cherry', 'viburnum'], pollen: [0, 0, 0] },
    /* Dec */ { veg: ['Brussels sprouts', 'parsnips', 'kale', 'leeks', 'swede', 'red cabbage', 'celeriac'], fruit: ['stored apples and pears', 'citrus (mild areas)', 'cranberries'], fungi: ['wood blewit', 'velvet shank', 'oyster mushroom', 'jelly ear'], fungiLevel: 2, leaves: 'bare', flowers: ['winter jasmine', 'hellebores', 'mahonia', 'winter honeysuckle'], pollen: [0, 0, 0] },
  ];
  const LEAF = {
    bare: { text: 'Bare and dormant', losing: 'No, they are bare', phase: 0 },
    'bare-buds': { text: 'Bare, buds starting to swell', losing: 'No, they are bare', phase: 0 },
    budburst: { text: 'Buds breaking, first leaves on willow and hawthorn', losing: 'No, leaves are coming out', phase: 1 },
    leafing: { text: 'Leafing out', losing: 'No, leaves are coming out', phase: 1 },
    full: { text: 'Full leaf', losing: 'No', phase: 2 },
    turning: { text: 'Full leaf, first autumn colour', losing: 'Starting', phase: 3 },
    falling: { text: 'Autumn colour, leaves falling', losing: 'Yes', phase: 4 },
    'mostly-down': { text: 'Most leaves down', losing: 'Yes, the last ones', phase: 4 },
  };
  // Regional extras, by real calendar month.
  const LOCAL_FLOWERS = {
    NZ: [['kōwhai', [8, 9, 10]], ['mānuka', [10, 11, 12, 1]], ['pōhutukawa', [12, 1]], ['northern rātā', [11, 12, 1]], ['harakeke (flax)', [11, 12, 1]], ['clematis paniculata', [8, 9, 10]]],
    AU: [['golden wattle', [7, 8, 9]], ['jacaranda', [10, 11]], ['waratah', [9, 10, 11]], ['bottlebrush', [9, 10, 11, 12]]],
    US: [['dogwood', [4, 5]], ['goldenrod', [8, 9, 10]]],
    CA: [['trilliums', [5]], ['goldenrod', [8, 9]]],
  };
  const TROPICAL = {
    veg: ['sweet potato', 'cassava', 'taro', 'okra', 'eggplant', 'chillies', 'leafy greens', 'beans'],
    fruit: ['bananas', 'papaya', 'pineapple', 'coconut', 'citrus', 'mangoes (dry season)', 'passionfruit'],
  };

  function natureFor(dateKey) {
    const loc = location();
    if (!loc) return null;
    const alat = Math.abs(loc.lat);
    if (alat < 23.44) {
      return {
        tropical: true,
        veg: TROPICAL.veg,
        fruit: TROPICAL.fruit,
        fungi: ['Most fungi fruit in the wet season, a few days after heavy rain.'],
        fungiLevel: 2,
        leaves: { text: 'Mostly evergreen; dry-season deciduous trees drop leaves in the dry months.', losing: 'Only dry-season deciduous trees, in the dry season', phase: 2 },
        flowers: ['many plants flower year-round; the main burst is at the start of the wet season'],
        pollen: null,
        shiftDays: 0,
        basis: 'Tropics: there are no temperate seasons, so this is a year-round summary.',
      };
    }
    // Hopkins: about 4 days per degree from 48°, and 1 day per 30 m up. Capped to four weeks.
    const elev = loc.elev || 0;
    let shift = Math.round(4 * (alat - 48) + elev / 30);
    shift = Math.max(-28, Math.min(28, shift));
    const real = S.parseKey(dateKey);
    const realMonth = real.getMonth() + 1;
    // Months in the first half of the (northern) year are spring-ish: earlier
    // in warm places. The second half is autumn-ish: later in warm places.
    const south = loc.lat < 0;
    const nhMonthOf = (dk) => {
      const m = S.parseKey(dk).getMonth();
      return south ? (m + 6) % 12 : m;
    };
    const springSide = nhMonthOf(dateKey) < 7;
    const shifted = S.addDays(dateKey, springSide ? -shift : shift);
    const idx = nhMonthOf(shifted);
    const row = NATURE[idx];
    const local = (LOCAL_FLOWERS[loc.cc] || []).filter((f) => f[1].includes(realMonth)).map((f) => f[0]);
    const lvlName = ['None', 'Low', 'Moderate', 'High'];
    const pollen = [
      { id: 'tree', name: 'Trees', level: row.pollen[0], label: lvlName[row.pollen[0]] },
      { id: 'grass', name: 'Grass', level: row.pollen[1], label: lvlName[row.pollen[1]] },
      { id: 'weed', name: 'Weeds (incl. ragweed)', level: row.pollen[2], label: lvlName[row.pollen[2]] },
    ];
    const lean = shift < 0 ? `about ${-shift} days ahead of` : shift > 0 ? `about ${shift} days behind` : 'in step with';
    return {
      tropical: false,
      veg: row.veg,
      fruit: row.fruit,
      fungi: row.fungi,
      fungiLevel: row.fungiLevel,
      leaves: LEAF[row.leaves],
      flowers: row.flowers,
      localFlowers: local,
      pollen,
      shiftDays: shift,
      basis: `${south ? 'Southern' : 'Northern'} Hemisphere, ${round(alat, 1)}°${elev ? `, ${Math.round(elev)} m up` : ''}: spring here runs ${lean} the reference calendar (48°, sea level), so it reads like ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][idx]} in the north.`,
    };
  }

  // Are conditions right for mushrooms? Season + rain in the last week + mild, frost-free.
  function fungiConditions(dateKey) {
    const n = natureFor(dateKey);
    if (!n) return null;
    const days = [];
    for (let i = 0; i < 7; i++) days.push(S.getEnv(S.addDays(dateKey, -i)));
    const rain7 = sum(days.map((d) => (d ? d.rain : null)));
    const tAvg = mean(days.map((d) => (d && d.tMax != null && d.tMin != null ? (d.tMax + d.tMin) / 2 : null)));
    const frost = days.some((d) => d && d.tMin != null && d.tMin < 0);
    if (rain7 == null) return { level: null, text: 'Needs a few days of weather data to judge.', rain7, tAvg };
    let score = n.fungiLevel;
    const why = [];
    if (rain7 >= 20) {
      score += 1;
      why.push(`${round(rain7, 0)} mm of rain this week`);
    } else if (rain7 < 5) {
      score -= 1;
      why.push(`dry week (${round(rain7, 1)} mm)`);
    } else why.push(`some rain (${round(rain7, 0)} mm)`);
    if (tAvg != null) {
      if (tAvg >= 8 && tAvg <= 20) why.push(`mild (${round(tAvg, 0)}°C average)`);
      else {
        score -= 1;
        why.push(tAvg < 8 ? `cold (${round(tAvg, 0)}°C average)` : `warm (${round(tAvg, 0)}°C average)`);
      }
    }
    if (frost) {
      score -= 1;
      why.push('frost');
    }
    const level = score >= 4 ? 'Very good' : score >= 3 ? 'Good' : score >= 2 ? 'Fair' : 'Poor';
    return { level, text: why.join(', '), rain7, tAvg };
  }

  // ---------- safe to fly / safe to swim ----------
  const FLY_KINDS = [
    { id: 'drone', name: 'Drone' },
    { id: 'paraglider', name: 'Paraglider / hang glider' },
    { id: 'glider', name: 'Glider / light aircraft (VFR)' },
  ];
  const SWIM_KINDS = [
    { id: 'sea', name: 'Sea / beach' },
    { id: 'lake', name: 'Lake / river' },
    { id: 'pool', name: 'Outdoor pool' },
  ];
  const BOAT_KINDS = [
    { id: 'paddle', name: 'Kayak / SUP / canoe' },
    { id: 'power', name: 'Small motorboat' },
    { id: 'sail', name: 'Sailing boat' },
  ];
  const RANK = { go: 0, marginal: 1, nogo: 2 };
  const thunder = (c) => c != null && c >= 95;
  const kt = (kmh) => Math.round(kmh / 1.852);

  function check(list, label, value, level, why) {
    list.push({ label, value, level, why: why || '' });
  }
  function worst(checks) {
    return checks.reduce((w, c) => (c.level && RANK[c.level] > RANK[w] ? c.level : w), 'go');
  }
  // Cloud base above the ground from the temperature / dew point spread (~125 m per °C).
  function cloudBase(h) {
    if (h.temp == null || h.dew == null) return null;
    return Math.max(0, Math.round((h.temp - h.dew) * 125));
  }

  function latestKp() {
    const k = cache.kp;
    if (!Array.isArray(k) || k.length < 2) return null;
    const last = k[k.length - 1];
    const v = Array.isArray(last) ? Number(last[1]) : Number(last.Kp != null ? last.Kp : last.kp_index);
    return isFinite(v) ? v : null;
  }

  function flyVerdict(kind, h) {
    const c = [];
    if (!h) return null;
    const wind = h.wind, gust = h.gust, spread = gust != null && wind != null ? gust - wind : null;
    const base = cloudBase(h);
    if (thunder(h.code)) check(c, 'Thunderstorm', weatherText(h.code), 'nogo', 'Never fly near thunderstorms.');
    if (h.isDay === 0) check(c, 'Daylight', 'Dark', 'nogo', 'Most rules only allow flying in daylight.');
    else check(c, 'Daylight', 'Yes', 'go');
    const rain = h.rain || 0;
    if ([56, 57, 66, 67].includes(h.code)) check(c, 'Icing', weatherText(h.code), 'nogo', 'Freezing rain or drizzle ices wings and props.');
    if (kind === 'drone') {
      check(c, 'Wind', `${round(wind, 0)} km/h ${compass(h.dir)}`, wind <= 25 ? 'go' : wind <= 35 ? 'marginal' : 'nogo', 'Most small drones handle up to about 25-35 km/h.');
      check(c, 'Gusts', `${round(gust, 0)} km/h`, gust == null ? null : gust <= 30 ? 'go' : gust <= 40 ? 'marginal' : 'nogo');
      check(c, 'Rain', `${round(rain, 1)} mm/h${h.prob != null ? ` (${h.prob}% chance)` : ''}`, rain < 0.1 ? 'go' : rain < 0.5 ? 'marginal' : 'nogo', 'Most drones are not waterproof.');
      check(c, 'Visibility', h.vis == null ? '–' : `${round(h.vis / 1000, 1)} km`, h.vis == null ? null : h.vis >= 3000 ? 'go' : h.vis >= 1000 ? 'marginal' : 'nogo', 'Keep it in sight.');
      check(c, 'Temperature', `${round(h.temp, 0)}°C`, h.temp == null ? null : h.temp >= 0 && h.temp <= 40 ? 'go' : h.temp >= -10 ? 'marginal' : 'nogo', 'Batteries lose power in the cold.');
      const kp = latestKp();
      if (kp != null) check(c, 'Geomagnetic (Kp)', String(round(kp, 1)), kp < 5 ? 'go' : kp < 6 ? 'marginal' : 'nogo', 'A storm (Kp 5+) can upset GPS and compass.');
    } else if (kind === 'paraglider') {
      check(c, 'Wind', `${round(wind, 0)} km/h ${compass(h.dir)}`, wind <= 20 ? 'go' : wind <= 28 ? 'marginal' : 'nogo', 'Paragliders fly best below about 20-25 km/h.');
      check(c, 'Gust spread', spread == null ? '–' : `+${round(spread, 0)} km/h`, spread == null ? null : spread <= 10 ? 'go' : spread <= 15 ? 'marginal' : 'nogo', 'Big gaps between wind and gusts mean turbulence.');
      check(c, 'Rain', `${round(rain, 1)} mm/h`, rain < 0.1 ? 'go' : 'nogo', 'A wet wing can stall (parachutal stall).');
      check(c, 'Cloud base (est.)', base == null ? '–' : `${base} m`, base == null ? null : base >= 1000 ? 'go' : base >= 500 ? 'marginal' : 'nogo');
    } else {
      check(c, 'Visibility', h.vis == null ? '–' : `${round(h.vis / 1000, 1)} km`, h.vis == null ? null : h.vis >= 8000 ? 'go' : h.vis >= 5000 ? 'marginal' : 'nogo', 'VFR usually needs 5 km or more.');
      const low = h.cloudLow;
      check(c, 'Cloud base (est.)', base == null ? '–' : `${base} m (${Math.round(base * 3.281)} ft)${low != null ? `, low cloud ${low}%` : ''}`, base == null ? null : base >= 450 && (low == null || low < 70) ? 'go' : base >= 300 && (low == null || low < 90) ? 'marginal' : 'nogo', 'VFR circuits need about 1,500 ft clear of cloud.');
      check(c, 'Wind', `${round(wind, 0)} km/h (${kt(wind)} kt) ${compass(h.dir)}`, wind <= 37 ? 'go' : wind <= 46 ? 'marginal' : 'nogo', 'Check the crosswind for your runway.');
      check(c, 'Gust spread', spread == null ? '–' : `+${round(spread, 0)} km/h (${kt(spread)} kt)`, spread == null ? null : spread <= 18 ? 'go' : spread <= 28 ? 'marginal' : 'nogo');
      check(c, 'Precipitation', `${round(rain, 1)} mm/h`, rain < 0.1 ? 'go' : rain < 2.5 && !(h.code >= 71 && h.code <= 86 && h.code !== 80 && h.code !== 81 && h.code !== 82) ? 'marginal' : 'nogo');
    }
    return { level: worst(c), checks: c };
  }

  // Rain in the 48 hours before a time (runoff carries sewage and farm waste into water).
  function rainBefore(time, hoursBack) {
    const hs = hours();
    const i = hs.findIndex((h) => h.time === time);
    if (i < 0) return null;
    return sum(hs.slice(Math.max(0, i - hoursBack), i + 1).map((h) => h.rain));
  }

  function swimVerdict(kind, h, date) {
    if (!h) return null;
    const c = [];
    const hs = hours();
    const i = hs.findIndex((x) => x.time === (h.time || '').slice(0, 13) + ':00');
    const soon = i >= 0 ? hs.slice(i, i + 3) : [h];
    if (soon.some((x) => thunder(x.code))) check(c, 'Thunderstorm', 'Now or within 3 h', 'nogo', 'Get out of the water when there is thunder.');
    if (kind !== 'pool') {
      const r48 = rainBefore((h.time || '').slice(0, 13) + ':00', 48);
      if (r48 != null) check(c, 'Rain in the last 48 h', `${round(r48, 1)} mm`, r48 < 5 ? 'go' : r48 < 10 ? 'marginal' : 'nogo', 'After heavy rain, runoff and sewer overflows can make water unsafe for about 48 hours.');
    }
    if (kind === 'sea') {
      check(c, 'Waves', h.wave == null ? 'No data here' : `${round(h.wave, 1)} m`, h.wave == null ? null : h.wave <= 1 ? 'go' : h.wave <= 2 ? 'marginal' : 'nogo', 'Bigger surf brings rip currents. Swim between the flags.');
      check(c, 'Sea temperature', h.sst == null ? 'No data here' : `${round(h.sst, 1)}°C`, h.sst == null ? null : h.sst >= 16 ? 'go' : h.sst >= 12 ? 'marginal' : 'nogo', 'Below about 15°C cold shock is a risk; a wetsuit helps.');
    } else if (kind === 'lake') {
      check(c, 'Water temperature', 'Not measured', null, 'Lakes and rivers are often much colder than the air.');
    }
    if (kind !== 'pool') check(c, 'Wind', `${round(h.wind, 0)} km/h ${compass(h.dir)}`, h.wind <= 30 ? 'go' : h.wind <= 45 ? 'marginal' : 'nogo', 'Strong or offshore wind pushes swimmers out.');
    check(c, 'Air temperature', `${round(h.temp, 0)}°C`, h.temp == null ? null : h.temp >= (kind === 'pool' ? 18 : 15) ? 'go' : h.temp >= 10 ? 'marginal' : 'nogo');
    if (h.isDay === 0) check(c, 'Daylight', 'Dark', kind === 'pool' ? 'marginal' : 'nogo', 'Don’t swim in open water after dark.');
    if (h.uv != null && h.uv >= 8) check(c, 'UV', `${round(h.uv, 0)} (${uvLabel(h.uv)})`, 'marginal', 'Sunscreen and a shirt; avoid midday.');
    if (kind !== 'pool') {
      const env = S.getEnv(date || placeToday());
      const w = env && env.water;
      if (w) check(c, 'Water quality (yours)', w.level === 'good' ? 'Good' : w.level === 'caution' ? 'Caution' : 'Poor', w.level === 'good' ? 'go' : w.level === 'caution' ? 'marginal' : 'nogo', w.note || '');
      else check(c, 'Water quality', 'Not checked', null, 'No free worldwide feed. Check the local site below and record it.');
    }
    return { level: worst(c), checks: c };
  }

  // Safe to boat: wind (Beaufort), gusts, waves and how steep they are, fog,
  // thunder, daylight and (for paddlers) cold water. Limits are typical
  // small-craft guidance; inland there are no wave data, so wind decides.
  function beaufort(kmh) {
    const lim = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118];
    const i = lim.findIndex((x) => kmh < x);
    return i < 0 ? 12 : i;
  }
  function boatVerdict(kind, h) {
    if (!h) return null;
    const c = [];
    const hs = hours();
    const i = hs.findIndex((x) => x.time === (h.time || '').slice(0, 13) + ':00');
    const soon = i >= 0 ? hs.slice(i, i + 4) : [h];
    if (soon.some((x) => thunder(x.code))) check(c, 'Thunderstorm', 'Now or within 3 h', 'nogo', 'Lightning on open water is deadly. Stay ashore.');
    const L = {
      paddle: { wind: [15, 22], gust: [25, 35], wave: [0.5, 1], why: 'Paddlers struggle above Beaufort 3 (about 20 km/h), worst of all in offshore wind.' },
      power: { wind: [28, 38], gust: [40, 50], wave: [1, 1.5], why: 'Small-craft advisories usually start around Beaufort 5-6 (about 35-50 km/h).' },
      sail: { wind: [38, 49], gust: [50, 62], wave: [1.5, 2.5], why: 'Reef early above Beaufort 5; most small keelboats stay in above Beaufort 6.' },
    }[kind] || {};
    const wind = h.wind, gust = h.gust;
    const lv = (v, a) => (v == null ? null : v <= a[0] ? 'go' : v <= a[1] ? 'marginal' : 'nogo');
    check(c, 'Wind', wind == null ? '–' : `${round(wind, 0)} km/h (${kt(wind)} kt, Beaufort ${beaufort(wind)}) ${compass(h.dir)}`, lv(wind, L.wind), L.why);
    check(c, 'Gusts', gust == null ? '–' : `${round(gust, 0)} km/h (${kt(gust)} kt)`, lv(gust, L.gust));
    if (h.wave != null) {
      check(c, 'Waves', `${round(h.wave, 1)} m${h.swell != null ? `, swell ${round(h.swell, 1)} m` : ''}${h.windWave != null ? `, wind chop ${round(h.windWave, 1)} m` : ''}`, lv(h.wave, L.wave), 'Open-sea model values; bays and harbours are usually calmer, bar crossings far rougher.');
      if (h.wavePeriod != null && h.wave >= 0.5) {
        const steep = h.wave / h.wavePeriod; // m per second of period: high = short, steep chop
        check(c, 'Wave steepness', `${round(h.wavePeriod, 0)} s apart`, steep < 0.15 ? 'go' : steep < 0.25 ? 'marginal' : 'nogo', 'Short, steep waves (close together) are harder on small boats than long swell.');
      }
    } else check(c, 'Waves', 'No sea data here', null, 'Inland or sheltered water: wind decides. Wind against current makes rivers and estuaries choppy.');
    if (h.flow != null && h.flow > 0) check(c, 'Surface current', `${round(h.flow, 1)} km/h`, h.flow < 2 ? 'go' : h.flow < 4 ? 'marginal' : 'nogo', 'Model value offshore; tides near shore can be much stronger.');
    check(c, 'Visibility', h.vis == null ? '–' : `${round(h.vis / 1000, 1)} km`, h.vis == null ? null : h.vis >= 4000 ? 'go' : h.vis >= 1000 ? 'marginal' : 'nogo', 'Fog under 1 km: other boats can’t see you.');
    if (h.isDay === 0) check(c, 'Daylight', 'Dark', kind === 'paddle' ? 'nogo' : 'marginal', kind === 'paddle' ? 'Paddle craft are almost invisible at night.' : 'Needs navigation lights and local knowledge.');
    if (h.sst != null) check(c, 'Water temperature', `${round(h.sst, 1)}°C`, h.sst >= 15 ? 'go' : h.sst >= 10 || kind !== 'paddle' ? 'marginal' : 'nogo', 'Under 15°C cold shock can drown a fit swimmer; wear a life jacket and dress for immersion.');
    if ([56, 57, 66, 67].includes(h.code) || (h.temp != null && h.temp < 0)) check(c, 'Icing / cold', `${round(h.temp, 0)}°C`, 'marginal', 'Spray can freeze on deck.');
    if (h.uv != null && h.uv >= 8) check(c, 'UV', `${round(h.uv, 0)} (${uvLabel(h.uv)})`, 'marginal', 'Water reflects sun: hat, shirt, sunscreen.');
    return { level: worst(c), checks: c };
  }

  // Hours left today (daylight) with their verdicts, grouped into windows.
  function windows(fn, kind) {
    const today = placeToday();
    const nowH = placeNow().slice(0, 13) + ':00';
    const hs = hours().filter((h) => h.time.slice(0, 10) === today && h.time >= nowH);
    const rows = hs.map((h) => ({ time: h.time.slice(11, 16), v: fn(kind, h, today) })).filter((r) => r.v);
    const groups = [];
    rows.forEach((r) => {
      const g = groups[groups.length - 1];
      if (g && g.level === r.v.level) g.end = r.time;
      else groups.push({ level: r.v.level, start: r.time, end: r.time });
    });
    groups.forEach((g) => (g.end = String(Number(g.end.slice(0, 2)) + 1).padStart(2, '0') + ':00'));
    return groups;
  }

  function nowRow() {
    const c = current();
    if (!c) return null;
    const hr = hours().find((h) => h.time === (c.time || '').slice(0, 13) + ':00');
    // Current values, with hourly-only fields (visibility, waves) filled from the hour.
    return Object.assign({}, hr || {}, Object.fromEntries(Object.entries(c).filter(([, v]) => v != null)));
  }

  function fly() {
    const kind = S.getState().settings.envFly || 'drone';
    const v = flyVerdict(kind, nowRow());
    return v && Object.assign(v, { kind, windows: windows(flyVerdict, kind) });
  }
  function swim() {
    const kind = S.getState().settings.envSwim || 'sea';
    const v = swimVerdict(kind, nowRow(), placeToday());
    return v && Object.assign(v, { kind, windows: windows(swimVerdict, kind) });
  }

  function boat() {
    const kind = S.getState().settings.envBoat || 'paddle';
    const v = boatVerdict(kind, nowRow());
    return v && Object.assign(v, { kind, windows: windows(boatVerdict, kind) });
  }

  // Official marine forecasts for the country.
  function marineLinks() {
    const cc = (location() || {}).cc || '';
    const out = [];
    if (cc === 'NZ') out.push({ name: 'MetService marine forecasts', url: 'https://www.metservice.com/marine' }, { name: 'Maritime NZ boating safety', url: 'https://www.maritimenz.govt.nz/recreational/' }, { name: 'LINZ tide predictions', url: 'https://www.linz.govt.nz/products-services/tides-and-tidal-streams/tide-predictions' });
    if (cc === 'AU') out.push({ name: 'BoM marine and ocean', url: 'http://www.bom.gov.au/marine/' });
    if (cc === 'US') out.push({ name: 'NOAA marine forecasts', url: 'https://www.weather.gov/marine/' }, { name: 'NOAA tides and currents', url: 'https://tidesandcurrents.noaa.gov/' });
    if (cc === 'GB') out.push({ name: 'Met Office inshore waters forecast', url: 'https://weather.metoffice.gov.uk/specialist-forecasts/coast-and-sea/inshore-waters-forecast' });
    if (cc === 'CA') out.push({ name: 'Environment Canada marine', url: 'https://weather.gc.ca/marine/' });
    if (cc === 'IE') out.push({ name: 'Met Éireann sea area forecast', url: 'https://www.met.ie/forecasts/marine-inland-lakes/sea-area' });
    out.push({ name: 'Windy (wind and waves map)', url: 'https://www.windy.com/' });
    return out;
  }

  // Where to look up bathing water quality for this country.
  function waterLinks() {
    const cc = (location() || {}).cc || '';
    const EU = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS NO CH'.split(' ');
    const out = [];
    if (cc === 'NZ') out.push({ name: 'LAWA – Can I swim here?', url: 'https://www.lawa.org.nz/explore-data/swimming' });
    if (cc === 'AU') out.push({ name: 'Beachwatch (NSW) and state EPA beach reports', url: 'https://www.beachwatch.nsw.gov.au/' });
    if (cc === 'GB') out.push({ name: 'Environment Agency – Swimfo (England)', url: 'https://environment.data.gov.uk/bwq/profiles/' });
    if (EU.includes(cc)) out.push({ name: 'European Environment Agency – bathing water', url: 'https://www.eea.europa.eu/en/topics/in-depth/bathing-water' });
    if (cc === 'US') out.push({ name: 'EPA BEACON beach advisories', url: 'https://beacon.epa.gov/ords/beacon2/r/beacon_apex/beacon2/' });
    out.push({ name: 'Swim Guide (worldwide)', url: 'https://www.theswimguide.org/' });
    return out;
  }

  // Hours (0-23) on a date that are bad for being outside: likely rain,
  // thunder, dark, or a no-go wind. null when there is no forecast for it.
  function badHours(date) {
    const hs = hours().filter((h) => h.time.slice(0, 10) === date);
    if (!hs.length) return null;
    const bad = new Set();
    hs.forEach((h) => {
      if ((h.prob != null && h.prob >= 50) || (h.rain || 0) >= 0.5 || thunder(h.code) || h.isDay === 0 || (h.wind || 0) > 40) bad.add(Number(h.time.slice(11, 13)));
    });
    return bad;
  }

  // ---------- short forms for the Today strip and Claude ----------
  function forecastDays() {
    const today = placeToday();
    return dailyRows().filter((d) => d.date >= today);
  }

  function summaryForAI() {
    const loc = location();
    if (!loc) return 'not set up (no location)';
    if (!cache.wx) return `location ${loc.name}; no weather loaded yet`;
    const today = placeToday();
    const sun = sunToday(today);
    const season = seasonInfo(Date.now(), loc.lat);
    const out = {
      place: loc.name,
      source: 'Open-Meteo (weather, air quality), sun and season worked out in the app',
      today: {},
      season: `${season.astro} (astronomical), ${season.met} (by month), ${season.hemisphere} Hemisphere`,
      sun: `dawn ${fmtClock(sun.dawn)}, sunrise ${fmtClock(sun.sunrise)}, sunset ${fmtClock(sun.sunset)}, dusk ${fmtClock(sun.dusk)}`,
      forecast: forecastDays().map((d) => `${d.date}: ${weatherText(d.code)}, ${round(d.tMin, 0)}-${round(d.tMax, 0)}°C, rain ${round(d.rain, 1)} mm (${d.rainProb == null ? '?' : d.rainProb}%), wind up to ${round(d.wind, 0)} km/h`),
    };
    const c = current();
    if (c) out.today.now = `${weatherText(c.code)}, ${round(c.temp, 0)}°C, wind ${round(c.wind, 0)} km/h ${compass(c.dir)}`;
    // Hour by hour for today and tomorrow: rain chance, so outdoor tasks can go in dry hours.
    const hs = hours().filter((h) => h.time.slice(0, 10) >= today && h.time.slice(0, 10) <= S.addDays(today, 1) && h.time >= placeNow().slice(0, 13));
    out.hourly_rain_chance = hs.filter((h, i) => i % 2 === 0).map((h) => `${h.time.slice(5, 16).replace('T', ' ')} ${h.prob == null ? '?' : h.prob}%${h.rain ? ' ' + round(h.rain, 1) + 'mm' : ''}`).join('; ');
    const air = c && c.air;
    if (air && air.european_aqi != null) out.today.air = `EU AQI ${round(air.european_aqi, 0)} (${aqiInfo(air.european_aqi).label}), PM2.5 ${round(air.pm2_5, 1)}`;
    const p = pollenNow(today);
    if (p.types.length) out.today.pollen = (p.estimated ? 'estimated from season: ' : '') + p.types.map((t) => `${t.name} ${t.label}`).join(', ');
    const f = fly(), s = swim();
    const fmtW = (v) => v.windows.filter((w) => w.level === 'go').map((w) => `${w.start}-${w.end}`).join(', ') || 'none left today';
    if (f) out.today.fly = `${FLY_KINDS.find((k) => k.id === f.kind).name}: ${f.level} now; good hours ${fmtW(f)}`;
    if (s) out.today.swim = `${SWIM_KINDS.find((k) => k.id === s.kind).name}: ${s.level} now; good hours ${fmtW(s)}`;
    const b = boat();
    if (b) out.today.boat = `${BOAT_KINDS.find((k) => k.id === b.kind).name}: ${b.level} now; good hours ${fmtW(b)}`;
    return out;
  }

  window.Env = {
    SOURCES, FLY_KINDS, SWIM_KINDS, BOAT_KINDS, LEVELS, POLLEN_TYPES,
    location, setLocation, clearLocation, searchPlaces, useBrowserLocation,
    refresh, needsRefresh, isLoading, error, errors, fetchedAt, onChange, getPollenKey, setPollenKey,
    current, hours, dailyRows, forecastDays, placeToday, placeNow, utcOffsetSec,
    weatherText, weatherIcon, compass, aqiInfo, uvLabel, pollenNow, pollenLevel,
    sunPosition, sunEvents, sunToday, seasonInfo, nextSeasonMarks, fmtClock,
    natureFor, fungiConditions, flyVerdict, swimVerdict, fly, swim, boat, boatVerdict, beaufort, marineLinks, waterLinks, cloudBase, latestKp,
    daySummaries, summaryForAI, badHours,
  };
})();
