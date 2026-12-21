/*
 * Body: things logged once per day about you, plus two timers-ish helpers.
 *
 * - Energy: one pick per day, Tired / Neutral / Energetic (1-3).
 *     state.energy['YYYY-MM-DD'] = 1..5 (state.energyScale = 5; older 1..3 picks move to 1, 3, 5)
 * - Symptoms: day toggles (congested nose, constipated, diarrhoea, headache).
 *   Ticked = you had it that day; a day left unticked after ticked days = resolved.
 *     state.symptoms['YYYY-MM-DD'] = { congested: true, ... }
 * - Area timers: one lazy start/stop timer per area on Today ("Fitness 1 h 2 min"),
 *   separate from the per-daily timers ("Push-ups 10 min").
 *     state.areaTimers[areaKey] = start ms; state.areaTime['YYYY-MM-DD'][areaKey] = minutes
 *   areaKey = category id, or 'other'.
 * - Sunrise alarm: rings at sunrise (or dawn) plus an offset, while the app is open.
 *     settings.alarmOn, alarmRef ('sunrise'|'dawn'), alarmOffset (min, minus = before),
 *     alarmDays ([0..6], 0 = Sunday), alarmSound ('chime'|'beep'|'soft')
 *
 * - Parts of the day: mood, energy and symptoms can each be logged for the
 *   morning, midday and evening (state.energyParts[date] = { morning: 1, evening: 4 },
 *   state.symptomParts[date] = { morning: { congested: true } }). The day value
 *   stays in state.energy / state.symptoms (average / any part), so days logged
 *   once before this keep working as one reading for the whole day.
 *   The part bar on Today picks which part the pickers and daily ticks log to.
 *
 * Exposed as window.Body. Loaded after store.js, before stats.js.
 */
(function () {
  'use strict';
  const S = window.Store;

  const SYMPTOMS = [
    { id: 'congested', name: 'Congested nose', more: 'a congested nose' },
    { id: 'constipated', name: 'Constipated', more: 'constipation' },
    { id: 'diarrhoea', name: 'Diarrhoea', more: 'diarrhoea' },
    { id: 'headache', name: 'Headache', more: 'a headache' },
  ];
  const ENERGY = ['Tired', 'Lethargic', 'Neutral', 'Peppy', 'Energetic'];
  // Energy used to be 3 levels (Tired, Neutral, Energetic). Move those picks
  // to the same words on the 5-level scale. Runs whenever energy is read, so
  // an old backup imported later is moved over too.
  function energyScale() {
    const s = S.getState();
    if (s.energyScale === 5) return;
    const e = s.energy || {};
    Object.keys(e).forEach((k) => (e[k] = { 1: 1, 2: 3, 3: 5 }[e[k]] || null) || delete e[k]);
    s.energyScale = 5;
    S.saveNow();
  }

  let hooks = { render() {}, toast() {} };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function bucket(name) {
    const s = S.getState();
    if (!s[name] || typeof s[name] !== 'object' || Array.isArray(s[name])) s[name] = {};
    return s[name];
  }

  // ---------- energy ----------
  function toEnergy(v) {
    if (v == null || v === '' || v === 'clear' || Number(v) === 0) return null;
    if (typeof v === 'string' && isNaN(Number(v))) {
      const i = ENERGY.findIndex((e) => e.toLowerCase() === v.trim().toLowerCase());
      if (i < 0) throw new Error(`Energy must be one of ${ENERGY.join(', ')}`);
      return i + 1;
    }
    const n = Math.round(Number(v));
    if (!(n >= 1 && n <= 5)) throw new Error('Energy level must be 1 to 5');
    return n;
  }
  // part: 'morning' | 'midday' | 'evening', or leave out for the whole day.
  function setEnergy(date, level, part) {
    date = date || S.todayKey();
    const n = toEnergy(level);
    energyScale();
    bucket('energy');
    const p = S.toPart(part);
    S.setDayLevel('energy', date, p, n);
    S.saveNow();
    return p ? S.getDayPart('energy', date, p) : getEnergy(date);
  }
  function getEnergyPart(date, part) {
    energyScale();
    return S.getDayPart('energy', date || S.todayKey(), part);
  }
  function getEnergy(date) {
    energyScale();
    return (S.getState().energy || {})[date || S.todayKey()] || null;
  }
  const energyName = (n) => (n ? ENERGY[n - 1] : '');
  function hasEnergy() {
    return Object.keys(S.getState().energy || {}).length > 0;
  }

  // ---------- symptoms ----------
  function symptomId(v) {
    const k = String(v || '').trim().toLowerCase();
    const s = SYMPTOMS.find((x) => x.id === k || x.name.toLowerCase() === k || (k.indexOf('congest') >= 0 && x.id === 'congested') || (k.indexOf('constip') >= 0 && x.id === 'constipated') || (k.indexOf('diarr') >= 0 && x.id === 'diarrhoea') || (k.indexOf('head') >= 0 && x.id === 'headache'));
    if (!s) throw new Error(`Symptom must be one of ${SYMPTOMS.map((x) => x.name).join(', ')}`);
    return s.id;
  }
  function getSymptoms(date) {
    return Object.assign({}, (S.getState().symptoms || {})[date || S.todayKey()] || {});
  }
  function hasSymptom(date, id) {
    const d = (S.getState().symptoms || {})[date];
    return !!(d && d[id]);
  }
  // Parts of the day a symptom was ticked: [] if not ticked, ['day'] if it was
  // ticked once for the whole day (before parts, or by the AI without a part).
  function symptomParts(date, id) {
    const sp = (S.getState().symptomParts || {})[date] || {};
    const got = S.PART_IDS.filter((p) => sp[p] && sp[p][id]);
    if (got.length) return got;
    return hasSymptom(date, id) ? ['day'] : [];
  }
  function hasSymptomPart(date, id, part) {
    const ps = symptomParts(date, id);
    return ps.includes(part) || ps[0] === 'day';
  }
  // part left out = the whole day (unticking clears it from every part).
  function setSymptom(date, id, on, part) {
    date = date || S.todayKey();
    id = symptomId(id);
    part = S.toPart(part);
    const b = bucket('symptoms');
    const parts = bucket('symptomParts');
    const sp = JSON.parse(JSON.stringify(parts[date] || {}));
    if (part) {
      // Ticked for the whole day before: now say which parts it was.
      if (!on && symptomParts(date, id)[0] === 'day') {
        S.PART_IDS.forEach((p) => p !== part && (sp[p] = Object.assign(sp[p] || {}, { [id]: true })));
      }
      sp[part] = Object.assign({}, sp[part] || {});
      if (on) sp[part][id] = true;
      else delete sp[part][id];
      if (!Object.keys(sp[part]).length) delete sp[part];
    } else S.PART_IDS.forEach((p) => sp[p] && (delete sp[p][id], Object.keys(sp[p]).length || delete sp[p]));
    if (Object.keys(sp).length) parts[date] = sp;
    else delete parts[date];
    const anyPart = S.PART_IDS.some((p) => sp[p] && sp[p][id]);
    const d = Object.assign({}, b[date] || {});
    if (part ? anyPart : on) d[id] = true;
    else delete d[id];
    on = !!d[id];
    if (Object.keys(d).length) b[date] = d;
    else delete b[date];
    // Remember from when symptoms are tracked, so unticked days count as "none".
    if (on) {
      const since = bucket('symptomSince');
      if (!since[id] || date < since[id]) since[id] = date;
    }
    S.saveNow();
    return !!on;
  }
  // Days in a row with this symptom, ending on `date` (0 if not ticked that day).
  function symptomRun(date, id) {
    let n = 0, k = date;
    while (hasSymptom(k, id) && n < 400) {
      n++;
      k = S.addDays(k, -1);
    }
    return n;
  }
  // First day a symptom was ever ticked; days after that without a tick are 0 (none).
  function symptomSince(id) {
    const since = (S.getState().symptomSince || {})[id];
    const days = Object.keys(S.getState().symptoms || {}).filter((k) => S.getState().symptoms[k][id]).sort();
    const first = days[0] || null;
    if (since && (!first || since < first)) return since;
    return first;
  }
  function symptomValue(date, id) {
    const since = symptomSince(id);
    if (!since || date < since || date > S.todayKey()) return null;
    return hasSymptom(date, id) ? 1 : 0;
  }

  // ---------- area timers ----------
  const areaKey = (cat) => (cat === '' || cat == null || cat === 'other' ? 'other' : cat);
  const areaCat = (key) => (key === 'other' ? '' : key);
  function areaTimerStart(key) {
    return (S.getState().areaTimers || {})[areaKey(key)] || null;
  }
  function startAreaTimer(key) {
    bucket('areaTimers')[areaKey(key)] = Date.now();
    S.saveNow();
  }
  // Stops the timer and adds the minutes to the day it started on. Returns minutes.
  function stopAreaTimer(key) {
    key = areaKey(key);
    const timers = bucket('areaTimers');
    const start = timers[key];
    delete timers[key];
    if (!start) {
      S.saveNow();
      return 0;
    }
    const mins = Math.max(1, Math.round((Date.now() - start) / 60000));
    const day = S.dateKey(new Date(start));
    const t = bucket('areaTime');
    t[day] = Object.assign({}, t[day] || {});
    t[day][key] = (t[day][key] || 0) + mins;
    S.saveNow();
    return mins;
  }
  function getAreaTime(date, key) {
    const d = (S.getState().areaTime || {})[date];
    return (d && d[areaKey(key)]) || 0;
  }
  function setAreaTime(date, key, minutes) {
    key = areaKey(key);
    const t = bucket('areaTime');
    const d = Object.assign({}, t[date] || {});
    const m = Math.max(0, Math.round(Number(minutes) || 0));
    if (m) d[key] = m;
    else delete d[key];
    if (Object.keys(d).length) t[date] = d;
    else delete t[date];
    S.saveNow();
    return m;
  }
  // [{ key, cat, values: [minutes per day key], total }] for areas with any area-timer time.
  function areaTimeSeries(keys) {
    const t = S.getState().areaTime || {};
    const found = new Set();
    keys.forEach((k) => t[k] && Object.keys(t[k]).forEach((a) => found.add(a)));
    return Array.from(found).map((key) => {
      const values = keys.map((k) => (t[k] && t[k][key]) || 0);
      return { key, cat: areaCat(key), values, total: values.reduce((a, b) => a + b, 0) };
    });
  }
  function runningAreaTimers() {
    const r = S.getState().areaTimers || {};
    return Object.keys(r).map((key) => ({ key, cat: areaCat(key), start: r[key] }));
  }

  const fmtMin = (m) => {
    m = Math.round(m);
    if (m < 60) return m + ' min';
    const h = Math.floor(m / 60), r = m % 60;
    return r ? `${h} h ${r} min` : `${h} h`;
  };

  // ---------- Today: pieces the board puts in place ----------
  // Area head: logged time chip (click to correct) + start/stop button.
  function areaTimer(cat, date, future) {
    const key = areaKey(cat);
    const name = S.categoryInfo(areaCat(key)).name;
    const logged = getAreaTime(date, key);
    const running = areaTimerStart(key);
    const isToday = date === S.todayKey();
    let h = '';
    if (logged) h += `<button class="area-time" data-action="body-area-edit" data-area="${key}" title="Area timer total for ${esc(name)}. Click to correct it.">${esc(fmtMin(logged))}</button>`;
    if (running) h += `<button class="timer-btn running area-timer" data-action="body-area-timer" data-area="${key}" title="Stop the ${esc(name)} timer and log the time"><span class="timer-elapsed" data-start="${running}">0:00</span> ■</button>`;
    else if (isToday && !future) h += `<button class="timer-btn area-timer" data-action="body-area-timer" data-area="${key}" title="Start a timer for ${esc(name)} as a whole (separate from each daily's own timer)">⏱</button>`;
    else if (!future && !logged) h += `<button class="area-time add" data-action="body-area-edit" data-area="${key}" title="Type in time spent on ${esc(name)} this day">+ time</button>`;
    return `<span class="area-timer-wrap">${h}</span>`;
  }

  // ---------- part of the day on Today ----------
  // null = follow the clock (morning until 11, midday until 17, then evening).
  let pickedPart = null;
  function currentPart(date) {
    return pickedPart || S.partNow();
  }
  S.partHint = (date) => currentPart(date);
  function setPickedPart(p) {
    pickedPart = p && p !== S.partNow() ? p : null;
  }
  // "Morning", "Midday", "Evening" buttons that choose what the pickers below log to.
  function partBar(date, future) {
    const cur = currentPart(date);
    const now = S.partNow();
    const isToday = date === S.todayKey();
    const btns = S.PARTS.map((p) => {
      const on = p.id === cur;
      const tip = `${p.name} (${p.hint})${isToday && p.id === now ? ', now' : ''}`;
      return `<button class="part-btn${on ? ' on' : ''}" data-action="body-part" data-part="${p.id}" aria-pressed="${on}" ${future ? 'disabled' : ''} title="${esc(tip)}">${esc(p.name)}${isToday && p.id === now ? '<span class="part-now" aria-hidden="true"></span>' : ''}</button>`;
    }).join('');
    const note = pickedPart ? `<button class="text-btn" data-action="body-part" data-part="auto">Follow the clock</button>` : `<span class="muted part-note">${isToday ? 'follows the clock' : 'pick the part of the day you are logging'}</span>`;
    return `<div class="body-row part-bar" role="group" aria-label="Part of the day you are logging"><span class="mood-label">Logging</span><span class="part-seg">${btns}</span>${note}</div>`;
  }
  // "Morn Tired → Mid Neutral → Eve Peppy" after a picker; '' when nothing logged.
  function partTrail(kind, date, names) {
    const parts = S.getDayParts(kind, date);
    const got = S.PARTS.filter((p) => parts[p.id]);
    if (!got.length) {
      const day = kind === 'mood' ? S.getMood(date) : getEnergy(date);
      return day ? `<span class="part-trail" title="Logged once for the whole day">whole day: ${esc(names[day - 1])}</span>` : '';
    }
    if (got.length === 1 && got[0].id === currentPart(date)) return '';
    return `<span class="part-trail">${got.map((p) => `<span class="${p.id === currentPart(date) ? 'cur' : ''}">${esc(p.short)} ${esc(names[parts[p.id] - 1])}</span>`).join(' → ')}</span>`;
  }
  // One row of level buttons (mood or energy) for the chosen part.
  // A day logged once (no parts) shows its value outlined in every part.
  function levelPicker(kind, date, future, o) {
    const part = currentPart(date);
    const parts = S.getDayParts(kind, date);
    const hasParts = Object.keys(parts).length > 0;
    const cur = hasParts ? parts[part] || null : null;
    const whole = hasParts ? null : kind === 'mood' ? S.getMood(date) : getEnergy(date);
    const pname = S.partName(part).toLowerCase();
    return `<div class="mood-picker${o.cls ? ' ' + o.cls : ''}" role="group" aria-label="${o.label} this ${pname}">
      <span class="mood-label">${o.label}</span>
      ${o.names.map((name, i) => {
        const lvl = i + 1;
        const on = cur === lvl;
        const w = whole === lvl;
        return `<button class="mood-btn${on ? ' on' : ''}${w ? ' whole' : ''}" style="--mood:var(--${o.token}-${lvl})" data-action="${o.action}" data-level="${lvl}" aria-pressed="${on}" ${future ? 'disabled' : ''} title="${on ? 'Click again to clear' : w ? `${name} for the whole day. Click to log it for the ${pname}` : `${name} this ${pname}`}"><i></i>${name}</button>`;
      }).join('')}
      ${partTrail(kind, date, o.names)}
    </div>`;
  }

  function todayStrip(date, future) {
    const energy = levelPicker('energy', date, future, { label: 'Energy', names: ENERGY, token: 'energy', action: 'body-energy', cls: 'body-row' });
    const prev = S.addDays(date, -1);
    const part = currentPart(date);
    const sym = SYMPTOMS.map((s) => {
      const on = hasSymptomPart(date, s.id, part);
      const ps = symptomParts(date, s.id);
      let note = '';
      if (ps.length && ps[0] !== 'day' && !(ps.length === 1 && ps[0] === part)) note += `<span class="sym-note">${esc(ps.map((p) => S.PARTS.find((x) => x.id === p).short).join(' + '))}</span>`;
      if (hasSymptom(date, s.id)) {
        const n = symptomRun(date, s.id);
        if (n > 1) note += `<span class="sym-note">day ${n}</span>`;
      } else if (hasSymptom(prev, s.id) && !future) {
        const n = symptomRun(prev, s.id);
        note = `<span class="sym-note good">resolved${n > 1 ? ` after ${n} days` : ''}</span>`;
      }
      const pname = S.partName(part).toLowerCase();
      return `<button class="sym-btn${on ? ' on' : ''}" data-action="body-symptom" data-symptom="${s.id}" aria-pressed="${on}" ${future ? 'disabled' : ''} title="${on ? `Untick if you didn't have it this ${pname}` : `Tick if you have this in the ${pname}`}"><span class="sym-box" aria-hidden="true">${on ? '✓' : ''}</span>${esc(s.name)}${note}</button>`;
    }).join('');
    const symRow = `<div class="body-row sym-row" role="group" aria-label="Symptoms this day"><span class="mood-label">Body</span>${sym}</div>`;
    // Area timers running in areas that aren't on the board this day.
    const onBoard = new Set(S.listTasks({ type: 'daily' }).filter((t) => !t.optional && S.isDue(t, date)).map((t) => areaKey(t.category)));
    const runs = runningAreaTimers().filter((r) => !onBoard.has(r.key));
    const runRow = runs.length
      ? `<div class="body-row"><span class="mood-label">Timing</span>${runs
          .map((r) => {
            const info = S.categoryInfo(r.cat);
            return `<button class="timer-btn running area-timer" data-action="body-area-timer" data-area="${r.key}" title="Stop and log"><i class="area-dot" style="background:${info.color}"></i>${esc(info.name)} <span class="timer-elapsed" data-start="${r.start}">0:00</span> ■</button>`;
          })
          .join('')}</div>`
      : '';
    return `<div class="body-strip">${energy}${symRow}${runRow}${alarmLine(date)}</div>`;
  }

  // ---------- sunrise alarm ----------
  const SOUNDS = { chime: 'Chime', soft: 'Soft rise', beep: 'Beep' };
  const REFS = { sunrise: 'Sunrise', dawn: 'Dawn (first light)' };
  const FIRED_KEY = 'minimal-tracker-alarm-fired';
  function alarmCfg() {
    const st = S.getState().settings;
    return {
      on: !!st.alarmOn,
      ref: st.alarmRef === 'dawn' ? 'dawn' : 'sunrise',
      offset: Number(st.alarmOffset) || 0,
      days: Array.isArray(st.alarmDays) ? st.alarmDays : [0, 1, 2, 3, 4, 5, 6],
      sound: SOUNDS[st.alarmSound] ? st.alarmSound : 'chime',
    };
  }
  function hasPlace() {
    return !!(window.Env && Env.location());
  }
  // Alarm time (ms) for a place-local date, or null (no location, or polar day/night).
  function alarmAt(dateKey, cfg) {
    cfg = cfg || alarmCfg();
    const loc = window.Env && Env.location();
    if (!loc) return null;
    const ev = Env.sunEvents(dateKey, loc.lat, loc.lon);
    const base = ev[cfg.ref];
    if (base == null || !isFinite(base)) return null;
    return { ms: base + cfg.offset * 60e3, base };
  }
  const dow = (key) => S.parseKey(key).getDay();
  function placeToday() {
    return window.Env && Env.location() ? Env.placeToday() : S.todayKey();
  }
  function nextAlarm() {
    const cfg = alarmCfg();
    if (!cfg.on || !hasPlace()) return null;
    const now = Date.now();
    let key = placeToday();
    for (let i = 0; i < 8; i++) {
      if (cfg.days.includes(dow(key)) && readFired() !== key) {
        const a = alarmAt(key, cfg);
        if (a && a.ms > now - 60e3) return Object.assign({ date: key }, a);
      }
      key = S.addDays(key, 1);
    }
    return null;
  }
  function readFired() {
    try {
      return localStorage.getItem(FIRED_KEY) || '';
    } catch (e) {
      return '';
    }
  }
  function writeFired(k) {
    try {
      localStorage.setItem(FIRED_KEY, k);
    } catch (e) {
      /* ignore */
    }
  }
  const clock = (ms) => (window.Env ? Env.fmtClock(ms) : new Date(ms).toTimeString().slice(0, 5));
  const dayName = (key) => S.parseKey(key).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  function offsetText(cfg) {
    if (!cfg.offset) return `at ${REFS[cfg.ref].toLowerCase()}`;
    return `${Math.abs(cfg.offset)} min ${cfg.offset < 0 ? 'before' : 'after'} ${cfg.ref === 'dawn' ? 'dawn' : 'sunrise'}`;
  }

  function alarmLine(date) {
    if (date !== S.todayKey()) return '';
    const cfg = alarmCfg();
    if (!cfg.on) return '';
    const n = nextAlarm();
    const txt = !hasPlace() ? 'needs a location (Outside page)' : n ? `${n.date === placeToday() ? 'today' : dayName(n.date)} ${clock(n.ms)} <span class="muted">(${esc(offsetText(cfg))}, ${cfg.ref} ${clock(n.base)})</span>` : 'no alarm in the next week';
    return `<div class="body-row alarm-line"><span class="mood-label">Alarm</span><span>⏰ ${txt}</span><button class="text-btn" data-action="nav" data-view="data">Change</button></div>`;
  }

  function alarmSettings() {
    const cfg = alarmCfg();
    const n = nextAlarm();
    const loc = window.Env && Env.location();
    const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const order = [1, 2, 3, 4, 5, 6, 0];
    const notif = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
    let next = '';
    if (!loc) next = '<p class="hint overdue">Set your location on the Outside page first; the alarm follows the sunrise there.</p>';
    else if (cfg.on) next = `<p class="alarm-next">Next alarm: <strong>${n ? `${esc(dayName(n.date))} ${clock(n.ms)}` : 'none in the next week'}</strong>${n ? ` <span class="muted">(${cfg.ref} ${clock(n.base)} in ${esc(loc.name)})</span>` : ''}</p>`;
    else {
      const a = alarmAt(S.addDays(placeToday(), 1), cfg);
      if (a) next = `<p class="muted">Tomorrow it would ring at ${clock(a.ms)} (${cfg.ref} ${clock(a.base)}).</p>`;
    }
    return `<section class="card" id="alarm-settings"><header class="card-head"><h3>Sunrise alarm</h3><p class="card-sub">Rings at sunrise (or first light) plus or minus a few minutes, so your wake time follows the seasons. It uses the sun times already worked out for your location.</p></header>
      <div class="alarm-form">
        <label class="inline"><input type="checkbox" data-alarm="alarmOn" ${cfg.on ? 'checked' : ''}> Alarm on</label>
        <div class="alarm-grid">
          <label class="field"><span>Ring</span><input type="number" data-alarm="alarmOffsetAbs" min="0" max="240" step="1" value="${Math.abs(cfg.offset)}"></label>
          <label class="field"><span>&nbsp;</span><select data-alarm="alarmDir"><option value="-1" ${cfg.offset < 0 ? 'selected' : ''}>min before</option><option value="1" ${cfg.offset >= 0 ? 'selected' : ''}>min after</option></select></label>
          <label class="field"><span>&nbsp;</span><select data-alarm="alarmRef">${Object.keys(REFS).map((k) => `<option value="${k}" ${cfg.ref === k ? 'selected' : ''}>${REFS[k]}</option>`).join('')}</select></label>
          <label class="field"><span>Sound</span><select data-alarm="alarmSound">${Object.keys(SOUNDS).map((k) => `<option value="${k}" ${cfg.sound === k ? 'selected' : ''}>${SOUNDS[k]}</option>`).join('')}</select></label>
        </div>
        <div class="alarm-days" role="group" aria-label="Days">${order.map((d) => `<label class="day-chip"><input type="checkbox" data-alarm-day="${d}" ${cfg.days.includes(d) ? 'checked' : ''}>${wd[d]}</label>`).join('')}</div>
        ${next}
        <div class="button-row"><button type="button" class="secondary-btn" data-action="body-alarm-test">Test sound</button>
          ${notif === 'default' ? '<button type="button" class="text-btn" data-action="body-alarm-notify">Also show a notification</button>' : notif === 'granted' ? '<span class="pill pill-pos">Notifications on</span>' : ''}</div>
        <p class="footnote">Browser limits: it only rings while this app is open in a tab and the computer is awake (not asleep or shut). Browsers only allow sound after you have clicked somewhere in the page, so press Test sound once after opening the app. Background tabs may ring up to a minute late. For a wake-up you can't miss, also keep a phone alarm.</p>
      </div>
    </section>`;
  }

  // Sounds are made with Web Audio, no files needed.
  let ctx = null;
  function audio() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!ctx) ctx = new AC();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function tone(c, freq, at, dur, vol, type) {
    const o = c.createOscillator(), g = c.createGain();
    o.type = type || 'sine';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), at + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g).connect(c.destination);
    o.start(at);
    o.stop(at + dur + 0.05);
  }
  // One burst of the chosen sound; `vol` 0..1.
  function playOnce(sound, vol) {
    const c = audio();
    if (!c) return;
    const t = c.currentTime + 0.02;
    const v = 0.05 + 0.3 * vol;
    if (sound === 'beep') [0, 0.25, 0.5].forEach((d) => tone(c, 880, t + d, 0.15, v, 'square'));
    else if (sound === 'soft') [392, 494, 587, 784].forEach((f, i) => tone(c, f, t + i * 0.35, 1.4, v * 0.8));
    else [659, 784, 988].forEach((f, i) => tone(c, f, t + i * 0.18, 1.1, v));
  }

  let ringing = null; // { started, loop, date }
  let snoozeUntil = 0;
  function ring(info) {
    if (ringing) return;
    const cfg = alarmCfg();
    ringing = { started: Date.now(), date: info.date };
    let n = 0;
    const burst = () => {
      // Gets louder over the first minute; stops by itself after 10 minutes.
      if (!ringing) return;
      if (Date.now() - ringing.started > 10 * 60e3) return stopRing();
      playOnce(cfg.sound, Math.min(1, n++ / 20));
    };
    burst();
    ringing.loop = setInterval(burst, 3000);
    const text = `${info.snoozed ? 'Snoozed alarm' : 'Good morning'} · ${cfg.ref} ${clock(info.base || Date.now())}`;
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        ringing.note = new Notification('Sunrise alarm', { body: text, requireInteraction: true, tag: 'sunrise-alarm' });
        ringing.note.onclick = () => {
          window.focus();
          stopRing();
        };
      }
    } catch (e) {
      /* some browsers only allow notifications from a service worker */
    }
    const el = document.createElement('div');
    el.className = 'alarm-ring';
    el.setAttribute('role', 'alertdialog');
    el.innerHTML = `<div class="alarm-card"><div class="alarm-sun" aria-hidden="true"></div><h2>${clock(Date.now())}</h2><p>${esc(text)}</p>
      <div class="button-row"><button class="primary-btn" data-action="body-alarm-stop">Stop</button><button class="secondary-btn" data-action="body-alarm-snooze">Snooze 9 min</button></div></div>`;
    document.body.appendChild(el);
    ringing.el = el;
    ringing.title = document.title;
    document.title = '⏰ Alarm · ' + ringing.title;
  }
  function stopRing() {
    if (!ringing) return;
    clearInterval(ringing.loop);
    if (ringing.el) ringing.el.remove();
    if (ringing.note) ringing.note.close();
    document.title = ringing.title || document.title;
    ringing = null;
  }
  function check() {
    const cfg = alarmCfg();
    const now = Date.now();
    if (snoozeUntil && now >= snoozeUntil) {
      snoozeUntil = 0;
      ring({ date: placeToday(), snoozed: true });
      return;
    }
    if (!cfg.on || ringing || !hasPlace()) return;
    const key = placeToday();
    if (readFired() === key || !cfg.days.includes(dow(key))) return;
    const a = alarmAt(key, cfg);
    // Ring if the time has come in the last 20 minutes (so opening the app at 9 doesn't ring).
    if (a && now >= a.ms && now - a.ms < 20 * 60e3) {
      writeFired(key);
      ring({ date: key, base: a.base });
    }
  }

  // ---------- actions ----------
  function handleAction(action, el) {
    const date = hooks.date ? hooks.date() : S.todayKey();
    switch (action) {
      case 'body-part':
        setPickedPart(el.dataset.part === 'auto' ? null : el.dataset.part);
        // Nothing is saved here, so the store won't redraw: redraw now so the switch shows straight away.
        hooks.render();
        return true;
      case 'body-energy': {
        const lvl = Number(el.dataset.level);
        const part = currentPart(date);
        setEnergy(date, getEnergyPart(date, part) === lvl ? null : lvl, part);
        return true;
      }
      case 'body-symptom': {
        const id = el.dataset.symptom;
        const part = currentPart(date);
        const on = !hasSymptomPart(date, id, part);
        setSymptom(date, id, on, part);
        if (!hasSymptom(date, id)) {
          const n = symptomRun(S.addDays(date, -1), id);
          if (n) hooks.toast(`${SYMPTOMS.find((s) => s.id === id).name}: marked resolved${n > 1 ? ` after ${n} days` : ''}.`);
        }
        return true;
      }
      case 'body-area-timer': {
        const key = el.dataset.area;
        const name = S.categoryInfo(areaCat(key)).name;
        if (areaTimerStart(key)) {
          const m = stopAreaTimer(key);
          hooks.toast(`Logged ${fmtMin(m)} to ${name}.`);
        } else {
          startAreaTimer(key);
          hooks.toast(`${name} timer started. Stop it when you're done with ${name.toLowerCase()} for now.`);
        }
        return true;
      }
      case 'body-area-edit': {
        const key = el.dataset.area;
        const name = S.categoryInfo(areaCat(key)).name;
        const cur = getAreaTime(date, key);
        const v = prompt(`Area timer minutes for ${name} on ${dayName(date)} (0 removes it):`, cur || '');
        if (v == null) return true;
        if (isNaN(Number(v)) || Number(v) < 0) {
          hooks.toast('Type a number of minutes.');
          return true;
        }
        setAreaTime(date, key, v);
        return true;
      }
      case 'body-alarm-test':
        playOnce(alarmCfg().sound, 0.8);
        hooks.toast('That is the alarm sound. Sound is now allowed for this tab.');
        return true;
      case 'body-alarm-notify':
        if (typeof Notification !== 'undefined') Notification.requestPermission().then(() => hooks.render());
        return true;
      case 'body-alarm-stop':
        stopRing();
        snoozeUntil = 0;
        return true;
      case 'body-alarm-snooze':
        stopRing();
        snoozeUntil = Date.now() + 9 * 60e3;
        hooks.toast(`Snoozed until ${clock(snoozeUntil)}.`);
        return true;
    }
    return false;
  }

  function setAlarm(k, v) {
    S.getState().settings[k] = v;
    S.saveNow();
  }
  document.addEventListener('change', (ev) => {
    const el = ev.target;
    if (el.matches('[data-alarm-day]')) {
      const d = Number(el.dataset.alarmDay);
      const days = new Set(alarmCfg().days);
      if (el.checked) days.add(d);
      else days.delete(d);
      setAlarm('alarmDays', Array.from(days).sort());
      return;
    }
    if (!el.matches('[data-alarm]')) return;
    const k = el.dataset.alarm;
    if (k === 'alarmOn') {
      setAlarm('alarmOn', el.checked);
      if (el.checked) {
        audio(); // this click unlocks sound for the tab
        const n = nextAlarm();
        hooks.toast(n ? `Alarm set for ${dayName(n.date)} ${clock(n.ms)}. Keep this tab open.` : 'Alarm on. Set a location on the Outside page so it knows when sunrise is.', 5000);
      }
    } else if (k === 'alarmOffsetAbs' || k === 'alarmDir') {
      const form = el.closest('.alarm-form');
      const abs = Math.max(0, Math.min(240, Math.round(Number(form.querySelector('[data-alarm="alarmOffsetAbs"]').value) || 0)));
      const dir = Number(form.querySelector('[data-alarm="alarmDir"]').value) || 1;
      setAlarm('alarmOffset', abs * dir);
    } else if (k === 'alarmRef' || k === 'alarmSound') {
      setAlarm(k, el.value);
      if (k === 'alarmSound') playOnce(el.value, 0.7);
    }
  });
  // Any click in the page lets the alarm play sound later (browser autoplay rules).
  document.addEventListener('pointerdown', () => alarmCfg().on && audio(), { passive: true });

  function init(h) {
    hooks = Object.assign(hooks, h || {});
    setInterval(check, 10e3);
    check();
  }

  // ---------- Graphs: "Through the day" card ----------
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  // Average level per part over the period, for 'mood' or 'energy'.
  function partAverages(kind, keys) {
    return S.PARTS.map((p) => {
      const v = keys.map((k) => S.getDayPart(kind, k, p.id)).filter((x) => x);
      return { part: p, mean: avg(v), n: v.length };
    });
  }
  // Days that started low (1-2) and were Neutral (3) or better later that day.
  function pickUps(kind, keys) {
    let days = 0, up = 0, down = 0;
    keys.forEach((k) => {
      const d = S.getDayParts(kind, k);
      const later = [d.midday, d.evening].filter((x) => x);
      if (!d.morning || !later.length) return;
      days++;
      if (d.morning <= 2 && Math.max(...later) >= 3) up++;
      if (d.morning >= 4 && Math.min(...later) <= 2) down++;
    });
    return { days, up, down };
  }
  function dayPartsCard(keys, tasks, label) {
    const kinds = [
      { kind: 'energy', title: 'Energy', names: ENERGY, token: 'energy', low: 'tired' },
      { kind: 'mood', title: 'Mood', names: S.MOODS, token: 'mood', low: 'low' },
    ].map((k) => Object.assign(k, { avgs: partAverages(k.kind, keys), ups: pickUps(k.kind, keys) })).filter((k) => k.avgs.some((a) => a.n));
    // Dailies (selected above) with ticks that say when they were done.
    const dailies = tasks.filter((t) => t.type === 'daily').map((t) => {
      const counts = { morning: 0, midday: 0, evening: 0 };
      let untagged = 0;
      keys.forEach((k) => S.entriesFor(t.id, k).filter((e) => e.outcome === 'success').forEach((e) => (e.part ? counts[e.part]++ : untagged++)));
      return { t, counts, total: counts.morning + counts.midday + counts.evening, untagged };
    }).filter((d) => d.total);
    if (!kinds.length && !dailies.length) return '';
    const fmtLvl = (k, m) => (m == null ? '–' : k.names[Math.round(m) - 1]);
    let h = `<section class="card dayparts-card"><header class="card-head"><h3>Through the day</h3><p class="card-sub">Morning, midday and evening readings, ${esc(label)}. Days logged once for the whole day are left out here.</p></header>`;
    if (kinds.length) {
      h += '<div class="dp-levels">';
      kinds.forEach((k) => {
        const max = 5;
        const cols = k.avgs.map((a) => {
          const pct = a.mean == null ? 0 : ((a.mean - 0.6) / (max - 0.6)) * 100;
          const lvl = a.mean == null ? 0 : Math.round(a.mean);
          return `<div class="dp-col" title="${esc(`${k.title}, ${a.part.name.toLowerCase()}: ${a.mean == null ? 'nothing logged' : `${fmtLvl(k, a.mean)} on average (${Math.round(a.mean * 10) / 10} of 5) over ${a.n} day${a.n === 1 ? '' : 's'}`}`)}">
            <div class="dp-bar-wrap"><div class="dp-bar" style="height:${Math.max(a.mean == null ? 0 : 6, pct)}%;${lvl ? `background:var(--${k.token}-${lvl})` : ''}"></div></div>
            <div class="dp-val">${esc(fmtLvl(k, a.mean))}</div><div class="dp-part">${esc(a.part.name)}<span class="muted"> · ${a.n}d</span></div></div>`;
        }).join('');
        const got = k.avgs.filter((a) => a.mean != null);
        let say = '';
        if (got.length >= 2) {
          const lo = got.reduce((a, b) => (b.mean < a.mean ? b : a)), hi = got.reduce((a, b) => (b.mean > a.mean ? b : a));
          if (hi.mean - lo.mean >= 0.4) say = `Usually highest in the ${hi.part.name.toLowerCase()} and lowest in the ${lo.part.name.toLowerCase()}.`;
          else say = 'About the same all day.';
        }
        if (k.ups.days) {
          if (k.ups.up) say += ` On ${k.ups.up} of ${k.ups.days} days you started ${k.low} and were ${k.kind === 'mood' ? 'Content' : 'Neutral'} or better later.`;
          if (k.ups.down) say += ` On ${k.ups.down} day${k.ups.down === 1 ? '' : 's'} a good morning dropped off later.`;
        }
        h += `<div class="dp-kind"><h4>${k.title}</h4><div class="dp-cols">${cols}</div>${say ? `<p class="dp-say">${esc(say.trim())}</p>` : ''}</div>`;
      });
      h += '</div>';
    }
    if (dailies.length) {
      h += `<h4 class="dp-sub">When dailies get done</h4><div class="dp-when">`;
      dailies.sort((a, b) => b.total - a.total).forEach((d) => {
        const segs = S.PARTS.map((p, i) => (d.counts[p.id] ? `<span class="dp-seg dp-seg-${i + 1}" style="flex:${d.counts[p.id]}" title="${esc(`${p.name}: ${d.counts[p.id]}×`)}">${d.counts[p.id]}</span>` : '')).join('');
        const top = S.PARTS.reduce((a, p) => (d.counts[p.id] > d.counts[a.id] ? p : a), S.PARTS[0]);
        const share = Math.round((d.counts[top.id] / d.total) * 100);
        h += `<div class="dp-row"><span class="dp-name">${esc(d.t.title)}</span><span class="dp-stack">${segs}</span><span class="dp-most muted">${share >= 60 ? `mostly ${top.name.toLowerCase()}` : 'spread out'}</span></div>`;
      });
      h += `</div><div class="legend">${S.PARTS.map((p, i) => `<span><i class="lg dp-seg-${i + 1}"></i>${p.name}</span>`).join('')}</div>`;
      // Does doing a daily in the morning go with a better evening?
      const ev = (kind) => keys.filter((k) => S.getDayPart(kind, k, 'evening'));
      const notes = [];
      ['energy', 'mood'].forEach((kind) => {
        const days = ev(kind);
        if (days.length < 6) return;
        dailies.forEach((d) => {
          const am = days.filter((k) => S.entryParts(d.t.id, k).includes('morning'));
          const rest = days.filter((k) => !S.entryParts(d.t.id, k).includes('morning'));
          if (am.length < 3 || rest.length < 3) return;
          const a = avg(am.map((k) => S.getDayPart(kind, k, 'evening'))), b = avg(rest.map((k) => S.getDayPart(kind, k, 'evening')));
          if (Math.abs(a - b) >= 0.5) notes.push({ diff: a - b, text: `On days you did “${d.t.title}” in the morning, your evening ${kind} was ${Math.abs(Math.round((a - b) * 10) / 10)} level${Math.abs(a - b) >= 1.05 ? 's' : ''} ${a > b ? 'higher' : 'lower'} (${am.length} vs ${rest.length} days).` });
        });
      });
      notes.sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff));
      if (notes.length) h += `<ul class="dp-notes">${notes.slice(0, 4).map((n) => `<li class="${n.diff > 0 ? 'pos' : 'neg'}">${esc(n.text)}</li>`).join('')}</ul><p class="footnote">Patterns, not proof: other things that day may explain it.</p>`;
      const untagged = dailies.reduce((s2, d) => s2 + d.untagged, 0);
      if (untagged) h += `<p class="footnote">${untagged} older tick${untagged === 1 ? '' : 's'} in this period have no part of day and are left out.</p>`;
    }
    return h + '</section>';
  }

  // Short text for the AI snapshot.
  function dayForAI(date) {
    const o = {};
    const e = getEnergy(date);
    if (e) o.energy = energyName(e);
    const ep = S.getDayParts('energy', date);
    if (Object.keys(ep).length) {
      o.energy_by_part = {};
      S.PART_IDS.forEach((p) => ep[p] && (o.energy_by_part[p] = energyName(ep[p])));
    }
    const s = SYMPTOMS.filter((x) => hasSymptom(date, x.id)).map((x) => x.name);
    if (s.length) o.symptoms = s;
    const sp = {};
    SYMPTOMS.forEach((x) => {
      const ps = symptomParts(date, x.id);
      if (ps.length && ps[0] !== 'day') sp[x.name] = ps;
    });
    if (Object.keys(sp).length) o.symptoms_by_part = sp;
    const t = (S.getState().areaTime || {})[date];
    if (t && Object.keys(t).length) {
      o.area_timer_min = {};
      Object.keys(t).forEach((k) => (o.area_timer_min[S.categoryInfo(areaCat(k)).name] = t[k]));
    }
    return o;
  }

  // Sample data: energy follows sleep and exercise, a stuffy nose comes with
  // high-pollen spells, diarrhoea sometimes follows a junk-food day, and the
  // Fitness / Research area timers run on exercise and study days.
  function addSample(st, o) {
    let seed = 24680;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const did = (id, d) => st.entries.some((e) => e.taskId === id && e.date === d && e.outcome === 'success');
    st.energy = {};
    st.energyScale = 5;
    st.symptoms = {};
    st.symptomSince = {};
    st.areaTime = {};
    st.areaTimers = {};
    let nose = 0;
    const tick = (d, id) => {
      st.symptoms[d] = Object.assign(st.symptoms[d] || {}, { [id]: true });
      if (!st.symptomSince[id] || d < st.symptomSince[id]) st.symptomSince[id] = d;
    };
    for (let d = o.start; d < o.today; d = S.addDays(d, 1)) {
      const ex = did(o.exerciseId, d), slept = did(o.sleepId, S.addDays(d, -1)), junk = did(o.junkId, S.addDays(d, -1));
      const raw = 1.6 + (slept ? 0.6 : -0.4) + (ex ? 0.4 : 0) + (rnd() - 0.5) * 1.2;
      if (rnd() < 0.9) st.energy[d] = Math.max(1, Math.min(5, Math.round(1 + (raw - 1) * 2)));
      const env = st.env && st.env[d];
      if (!nose && env && env.pollenLevel >= 3 && rnd() < 0.35) nose = 2 + Math.round(rnd() * 3);
      if (nose) {
        tick(d, 'congested');
        nose--;
        if (st.energy[d] > 1 && rnd() < 0.6) st.energy[d] -= 1 + Math.round(rnd());
        if (st.energy[d] < 1) st.energy[d] = 1;
      }
      if (junk && rnd() < 0.3) tick(d, 'diarrhoea');
      if (!slept && rnd() < 0.25) tick(d, 'headache');
      if (!ex && rnd() < 0.06) tick(d, 'constipated');
      const day = {};
      if (ex) day.fitness = 35 + Math.round(rnd() * 40);
      if (did(o.studyId, d)) day.research = 60 + Math.round(rnd() * 90);
      if (rnd() < 0.3) day.chores = 15 + Math.round(rnd() * 40);
      if (Object.keys(day).length) st.areaTime[d] = day;
    }
    // Parts of the day for the last three weeks: slow mornings after a bad
    // night that pick up by midday, a dip in the evening after a big day.
    // Older days stay as one reading per day, like data from before parts.
    st.energyParts = {};
    st.moodParts = {};
    const from = S.addDays(o.today, -21);
    for (let d = from; d < o.today; d = S.addDays(d, 1)) {
      const slept = did(o.sleepId, S.addDays(d, -1)), ex = did(o.exerciseId, d);
      const base = st.energy[d] || 3;
      const clamp = (v) => Math.max(1, Math.min(5, Math.round(v)));
      const morning = clamp(slept ? base + (rnd() - 0.5) : base - 1.4 + rnd() * 0.6);
      const midday = clamp(Math.max(morning, base) + (ex ? 0.6 : 0) + (rnd() - 0.6));
      const evening = clamp(midday - 0.6 + (rnd() - 0.5) * 1.2);
      st.energyParts[d] = { morning, midday, evening };
      if (rnd() < 0.15) delete st.energyParts[d].midday;
      const ev = st.energyParts[d], vals = Object.values(ev);
      st.energy[d] = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
      const m = st.moods && st.moods[d];
      if (m) {
        const mp = { morning: clamp(m - (slept ? 0 : 1) + (rnd() - 0.5) * 0.8), evening: clamp(m + (rnd() - 0.4)) };
        if (rnd() < 0.6) mp.midday = clamp(m + (rnd() - 0.3) * 0.8);
        st.moodParts[d] = mp;
        const mv = Object.values(mp);
        st.moods[d] = Math.round(mv.reduce((a, b) => a + b, 0) / mv.length);
      }
    }
    // Which part of the day each sample daily was done: from its time, else spread out.
    const tasks = {};
    st.tasks.forEach((t) => (tasks[t.id] = t));
    st.entries.forEach((e) => {
      const t = tasks[e.taskId];
      if (!t || e.outcome !== 'success') return;
      const time = t.schedule && t.schedule.time;
      if (time) {
        const h = Number(time.slice(0, 2)) + (rnd() - 0.5) * 3;
        e.part = h < 11 ? 'morning' : h < 17 ? 'midday' : 'evening';
      } else {
        const r = rnd();
        e.part = r < 0.3 ? 'morning' : r < 0.65 ? 'midday' : 'evening';
      }
    });
  }

  window.Body = {
    addSample,
    SYMPTOMS, ENERGY,
    setEnergy, getEnergy, getEnergyPart, energyName, hasEnergy, toEnergy,
    currentPart, setPickedPart, partBar, levelPicker, dayPartsCard,
    getSymptoms, hasSymptom, hasSymptomPart, symptomParts, setSymptom, symptomRun, symptomSince, symptomValue, symptomId,
    areaKey, areaTimerStart, startAreaTimer, stopAreaTimer, getAreaTime, setAreaTime, areaTimeSeries, runningAreaTimers,
    alarmCfg, nextAlarm, alarmAt,
    areaTimer, todayStrip, alarmSettings, handleAction, init, dayForAI, fmtMin,
  };
})();
