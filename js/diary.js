/*
 * Diary page: a daily "what happened" entry plus a medical diary.
 * The medical side pulls in what is already tracked (mood, energy and
 * symptoms by part of day, itch / pain, sore muscles, watch data,
 * longevity score, lab results and health record events) and adds the
 * person's own notes and medicines.
 *
 * state.diary[date] = { text, med, meds: [{ name, dose, time }], doctor, updated }
 * Clicks with data-action="dy-..." and inputs inside [data-form^="dy-"] are
 * handled here (capture listeners), so app.js only routes the view.
 */
(function () {
  'use strict';
  const S = window.Store;
  const B = window.Body;
  const St = window.Stats;
  const C = window.Charts;
  const H = window.HealthData;
  const esc = C.esc;
  const fmtDay = C.fmtDay;

  const ui = { date: null, q: '', more: 0, reportDays: 30, onlyMed: false, report: false };
  let hooks = { render: () => {}, toast: () => {} };
  let dirty = false;

  function init(h) {
    hooks = Object.assign(hooks, h);
  }
  const today = () => S.todayKey();
  const curDate = () => ui.date || today();

  // ---------- data ----------
  function book() {
    const st = S.getState();
    if (!st.diary || typeof st.diary !== 'object') st.diary = {};
    return st.diary;
  }
  function getDay(date) {
    const d = book()[date];
    return Object.assign({ text: '', med: '', meds: [], doctor: false }, d || {}, { meds: ((d && d.meds) || []).slice() });
  }
  function isEmpty(d) {
    return !d || (!String(d.text || '').trim() && !String(d.med || '').trim() && !(d.meds || []).length && !d.doctor);
  }
  // Change some fields of a day. save=false keeps it in memory only (while typing).
  function setDay(date, fields, save) {
    const b = book();
    const d = Object.assign(getDay(date), fields, { updated: new Date().toISOString() });
    d.text = String(d.text || '').slice(0, 20000);
    d.med = String(d.med || '').slice(0, 20000);
    d.meds = (d.meds || []).filter((m) => m && String(m.name || '').trim()).map((m) => ({ name: String(m.name).trim().slice(0, 80), dose: String(m.dose || '').trim().slice(0, 40), time: /^\d\d:\d\d$/.test(m.time || '') ? m.time : '' }));
    d.doctor = !!d.doctor;
    if (isEmpty(d)) delete b[date];
    else b[date] = d;
    if (save === false) dirty = true;
    else if (window.Links) Links.diaryChanged(date);
    if (save === false) return b[date] || null;
    if (save === 'quiet') quietSave();
    else {
      dirty = false;
      S.saveNow();
    }
    return b[date] || null;
  }
  // Write to the browser without re-drawing the page (re-drawing while typing
  // would drop the cursor, or eat the click that moved focus away).
  function quietSave() {
    if (dirty && window.Links) Links.diaryChanged(curDate());
    dirty = false;
    S.saveQuiet();
  }
  function addMed(date, med) {
    const d = getDay(date);
    d.meds.push(med);
    d.meds.sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
    return setDay(date, { meds: d.meds });
  }
  function removeMed(date, i) {
    const d = getDay(date);
    d.meds.splice(i, 1);
    return setDay(date, { meds: d.meds });
  }
  // Medicines used before, most used first, with the last dose given.
  function knownMeds() {
    const b = book();
    const map = {};
    Object.keys(b).sort().forEach((k) => (b[k].meds || []).forEach((m) => {
      const key = m.name.toLowerCase();
      map[key] = { name: m.name, dose: m.dose, n: ((map[key] && map[key].n) || 0) + 1 };
    }));
    return Object.values(map).sort((a, b) => b.n - a.n);
  }
  function days() {
    return Object.keys(book()).filter((k) => !isEmpty(book()[k])).sort().reverse();
  }

  // ---------- what the tracker already knows about a day ----------
  const MOOD_NAME = (n) => S.moodName(n);
  function partsLine(kind, date) {
    const names = kind === 'mood' ? MOOD_NAME : B.energyName;
    const p = S.getDayParts(kind, date);
    const got = S.PART_IDS.filter((id) => p[id]);
    if (got.length === 3 && got.every((id) => p[id] === p[got[0]])) return `${names(p[got[0]])} all day`;
    if (got.length) return got.map((id) => `${S.partName(id)} ${names(p[id]).toLowerCase()}`).join(', ');
    const whole = kind === 'mood' ? S.getMood(date) : B.getEnergy(date);
    return whole ? `${names(whole)} (whole day)` : '';
  }
  function symptomsList(date) {
    return B.SYMPTOMS.filter((x) => B.hasSymptom(date, x.id)).map((x) => {
      const ps = B.symptomParts(date, x.id);
      const run = B.symptomRun(date, x.id);
      return { name: x.name, parts: ps[0] === 'day' ? 'whole day' : ps.map((p) => S.partName(p).toLowerCase()).join(', '), run };
    });
  }
  function flareList(date) {
    if (!H || !H.FLARES) return [];
    const out = [];
    H.FLARES.forEach((f) => {
      const marks = H.flareDay(f.id, date);
      f.locs.forEach(([id, name]) => {
        if (marks[id] > 0) out.push({ kind: f.name, place: name, level: H.LEVELS[marks[id]] });
      });
    });
    return out;
  }
  function gymList(date) {
    if (!H || !H.gymDay) return { sore: [], trained: [] };
    const g = H.gymDay(date) || {};
    const name = (id) => ((H.MUSCLES || []).find((m) => m.id === id) || { name: id }).name;
    const s = g.s || {};
    return {
      sore: Object.keys(s).filter((id) => s[id] === 'sore' || s[id] === 'pain').map((id) => `${name(id)} ${H.FEEL[s[id]].toLowerCase()}`),
      trained: (g.t || []).map(name),
    };
  }
  function watchList(date) {
    const h = S.getHealth(date);
    if (!h) return [];
    const out = [];
    if (h.sleepSec != null) out.push(['Sleep', `${Math.floor(h.sleepSec / 3600)} h ${String(Math.round((h.sleepSec % 3600) / 60)).padStart(2, '0')} min${h.sleepScore != null ? ` · score ${h.sleepScore}` : ''}`]);
    if (h.restingHr) out.push(['Resting heart rate', `${h.restingHr} bpm`]);
    if (h.bbHigh != null) out.push(['Body Battery', `${h.bbLow != null ? h.bbLow + '–' : ''}${h.bbHigh}`]);
    if (h.steps != null) out.push(['Steps', Number(h.steps).toLocaleString()]);
    if (h.activeKcal != null) out.push(['Active calories', `${h.activeKcal} kcal`]);
    const ex = S.exerciseMin(h);
    if (ex) out.push(['Exercise', `${Math.round(ex)} min`]);
    (h.activities || []).forEach((a) => out.push(['Activity', `${a.name || a.type}${a.min ? ` · ${a.min} min` : ''}${a.start ? ` at ${a.start}` : ''}`]));
    return out;
  }
  function weatherLine(date) {
    const e = S.getEnv ? S.getEnv(date) : null;
    if (!e) return '';
    const bits = [];
    if (e.tMax != null) bits.push(`${Math.round(e.tMin)}–${Math.round(e.tMax)} °C`);
    if (e.rain) bits.push(`${e.rain} mm rain`);
    if (e.pollenLevel) bits.push(`pollen ${['none', 'low', 'moderate', 'high', 'very high'][e.pollenLevel] || e.pollenLevel}`);
    if (e.aqi != null) bits.push(`air quality ${e.aqi} AQI`);
    return bits.join(', ');
  }
  function labList(date) {
    if (!H || !H.results) return [];
    return H.results().filter((r) => r.date === date).map((r) => {
      const m = H.BY_KEY[r.key] || { name: r.key };
      return { name: m.n || m.name || r.key, value: H.fmtRec(r), cls: H.classify(r.key, r.v, date) };
    });
  }
  function eventList(date) {
    if (!H || !H.events) return [];
    return H.events().filter((e) => e.date === date);
  }
  function dailiesDone(date) {
    const done = [], missed = [];
    S.listTasks({ type: 'daily', includeArchived: true }).forEach((t) => {
      const s = S.dayStatus(t, date);
      if (s.status === 'success' || s.status === 'partial') done.push(t.title);
      else if (s.status === 'fail') missed.push(t.title);
    });
    const ids = new Set(S.listTasks({ type: 'todo', includeArchived: true }).map((t) => t.id));
    const todos = S.getState().entries.filter((e) => e.date === date && e.outcome === 'success' && ids.has(e.taskId)).map((e) => (S.getTask(e.taskId) || {}).title).filter(Boolean);
    return { done, missed, todos };
  }

  // ---------- page ----------
  function renderPage() {
    const date = curDate();
    const isToday = date === today();
    const label = S.parseKey(date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: date.slice(0, 4) === today().slice(0, 4) ? undefined : 'numeric' });
    const d = getDay(date);
    let h = '<div class="diary-page">';
    h += `<div class="dy-head"><div><h2>Diary</h2><p class="muted">What happened each day, with a medical diary built from what you already track.</p></div></div>`;
    h += `<div class="hl-datebar">
      <button class="icon-btn" data-action="dy-day" data-step="-1" aria-label="Previous day">‹</button>
      <b>${isToday ? 'Today' : esc(label)}</b>${isToday ? `<span class="muted">${esc(label)}</span>` : ''}
      <button class="icon-btn" data-action="dy-day" data-step="1" aria-label="Next day" ${isToday ? 'disabled' : ''}>›</button>
      ${isToday ? '' : '<button class="text-btn" data-action="dy-day" data-step="0">Back to today</button>'}
      ${d.updated ? `<span class="muted dy-saved">Saved ${esc(new Date(d.updated).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</span>` : ''}
    </div>`;
    h += '<div class="dy-grid"><div class="dy-main">';
    h += `<section class="card"><div class="card-head"><h3>What happened</h3><p class="card-sub">Anything about the day: what you did, who you saw, how it went. Saves as you type.</p></div>
      <form class="settings-form" data-form="dy-text" onsubmit="return false"><textarea class="dy-text" data-field="text" rows="9" placeholder="Today I…">${esc(d.text)}</textarea></form></section>`;
    h += renderMedical(date, d);
    h += '</div><div class="dy-side">';
    h += renderTracked(date);
    h += '</div></div>';
    h += renderRecent(date);
    h += renderHistory(date);
    h += renderReport(date);
    return h + '</div>';
  }

  function renderMedical(date, d) {
    const known = knownMeds().filter((k) => !d.meds.some((m) => m.name.toLowerCase() === k.name.toLowerCase())).slice(0, 8);
    let h = `<section class="card"><div class="card-head card-head-row"><div><h3>Medical diary</h3><p class="card-sub">Your own notes, medicines taken, and a flag for things to bring up with a doctor. Mood, energy and symptoms come from Today and Health.</p></div>
      <label class="dy-flag"><input type="checkbox" data-action="dy-doctor" ${d.doctor ? 'checked' : ''}> Bring up with a doctor</label></div>`;
    h += `<form class="settings-form" data-form="dy-med" onsubmit="return false"><label class="field"><span>Notes</span><textarea data-field="med" rows="5" placeholder="Symptoms in your words, what helped, side effects, appointments…">${esc(d.med)}</textarea></label></form>`;
    h += '<div class="field"><span>Medicines and supplements</span>';
    if (d.meds.length) {
      h += `<ul class="dy-meds">${d.meds.map((m, i) => `<li><b>${esc(m.name)}</b>${m.dose ? ` <span>${esc(m.dose)}</span>` : ''}${m.time ? ` <span class="muted">at ${esc(m.time)}</span>` : ''}<button class="text-btn" data-action="dy-med-del" data-i="${i}" aria-label="Remove ${esc(m.name)}">Remove</button></li>`).join('')}</ul>`;
    } else h += '<p class="muted dy-none">None logged for this day.</p>';
    h += `<form class="dy-med-add" data-form="dy-med-add">
        <input name="name" placeholder="Name, e.g. Cetirizine" list="dy-med-names" required>
        <input name="dose" placeholder="Dose, e.g. 10 mg">
        <input name="time" type="time" value="${date === today() ? S.fromMin(new Date().getHours() * 60 + new Date().getMinutes()) : ''}">
        <button class="secondary-btn" type="submit">Add</button>
        <datalist id="dy-med-names">${knownMeds().map((k) => `<option value="${esc(k.name)}">`).join('')}</datalist>
      </form>`;
    if (known.length) h += `<div class="dy-quick"><span class="muted">Again:</span>${known.map((k) => `<button class="chip" data-action="dy-med-again" data-name="${esc(k.name)}" data-dose="${esc(k.dose)}">${esc(k.name)}${k.dose ? ` <span class="chip-kind">${esc(k.dose)}</span>` : ''}</button>`).join('')}</div>`;
    return h + '</div></section>';
  }

  function row(label, value) {
    return `<div class="dy-row"><span>${esc(label)}</span><b>${value}</b></div>`;
  }
  function renderTracked(date) {
    const future = date > today();
    let h = `<section class="card"><div class="card-head"><h3>From your tracking</h3><p class="card-sub">Read from the rest of the app. Change these on Today or Health.</p></div>`;
    if (future) return h + '<p class="muted">Nothing yet, this day is still ahead.</p></section>';
    let body = '';
    const mood = partsLine('mood', date), energy = partsLine('energy', date);
    if (mood) body += row('Mood', esc(mood));
    if (energy) body += row('Energy', esc(energy));
    const sy = symptomsList(date);
    if (sy.length) body += row('Symptoms', sy.map((s) => `${esc(s.name)} <span class="muted">(${esc(s.parts)}${s.run > 1 ? `, day ${s.run}` : ''})</span>`).join('<br>'));
    const fl = flareList(date);
    if (fl.length) body += row('Itch and pain', fl.map((f) => `${esc(f.kind)}: ${esc(f.place.toLowerCase())} ${esc(f.level.toLowerCase())}`).join('<br>'));
    const g = gymList(date);
    if (g.sore.length) body += row('Sore muscles', esc(g.sore.join(', ')));
    if (g.trained.length) body += row('Trained', esc(g.trained.join(', ')));
    const L = S.longevity(date);
    if (L) body += row('Longevity score', `<span data-tip="${esc(C.longevityTip(date, L))}">${L.pct}%${L.complete ? ' ✓' : ''}</span>`);
    watchList(date).forEach(([k, v]) => (body += row(k, esc(v))));
    const w = weatherLine(date);
    if (w) body += row('Outside', esc(w));
    if (window.Links) Links.diaryRows(date).forEach(([k, v]) => (body += row(k, v)));
    const dd = dailiesDone(date);
    if (dd.done.length) body += row('Dailies done', esc(dd.done.join(', ')));
    if (dd.missed.length) body += row('Missed', esc(dd.missed.join(', ')));
    if (dd.todos.length) body += row('To-dos done', esc(dd.todos.join(', ')));
    const labs = labList(date);
    if (labs.length) body += row('Lab results', labs.map((r) => `${esc(r.name)} ${esc(r.value)}${r.cls ? ` <span class="hl-pill hl-${r.cls}">${esc(H.CLASS_NAME[r.cls] || '')}</span>` : ''}`).join('<br>'));
    eventList(date).forEach((e) => (body += row('Health record', `${esc(e.title)}${e.clinician ? ` <span class="muted">· ${esc(e.clinician)}</span>` : ''}`)));
    if (!body) body = `<p class="muted">Nothing tracked for this day yet. Log mood, energy and symptoms on <button class="link-btn" data-action="nav" data-view="board">Today</button>.</p>`;
    return h + `<div class="dy-rows">${body}</div></section>`;
  }

  // The same day grid as on Graphs, for the 14 days up to this one.
  function renderRecent(date) {
    const end = date > today() ? today() : date;
    const keys = [];
    for (let i = 13; i >= 0; i--) keys.push(S.addDays(end, -i));
    let tasks = [];
    if (St.hasMood && St.hasMood()) tasks.push(Object.assign(St.moodPseudoTask(), { _color: 'var(--mood-line)' }));
    tasks = tasks.concat(St.bodyTasks().filter((t) => t.id.indexOf('__p_') !== 0));
    if (S.hasHealth()) tasks = tasks.concat([St.longevityPseudoTask()].concat(['__h_sleep', '__h_sleepScore'].map((id) => St.healthPseudoTask(id))));
    if (!tasks.length) return '';
    tasks = tasks.map((t, i) => (t._color ? t : Object.assign({}, t, { _color: i < 8 ? `var(--series-${i + 1})` : `hsl(${Math.round((i * 137.508 + 20) % 360)} 62% 52%)` })));
    // Page is at most 1180 wide; take off main's and the card's padding.
    const width = Math.max(520, Math.min(1180, ((document.querySelector('#main') || {}).clientWidth || 1000) - 64) - 52);
    return `<section class="card"><div class="card-head"><h3>Last 14 days</h3><p class="card-sub">Mood, energy, symptoms and sleep up to ${esc(fmtDay(end))}, to see how this day fits in. Compare more on Graphs.</p></div>
      <div class="chart-wrap">${C.dayGrid(tasks, keys, width)}</div></section>`;
  }

  function renderHistory(date) {
    const q = ui.q.trim().toLowerCase();
    let list = days().map((k) => ({ k, d: book()[k] }));
    if (ui.onlyMed) list = list.filter((x) => String(x.d.med || '').trim() || (x.d.meds || []).length || x.d.doctor);
    if (q) list = list.filter((x) => (x.d.text + ' ' + x.d.med + ' ' + (x.d.meds || []).map((m) => m.name).join(' ')).toLowerCase().indexOf(q) >= 0);
    const shown = list.slice(0, 15 + ui.more);
    let h = `<section class="card"><div class="card-head card-head-row"><div><h3>Past entries</h3><p class="card-sub">${days().length} day${days().length === 1 ? '' : 's'} written. Click one to open it.</p></div>
      <form class="settings-form dy-filter" data-form="dy-filter" onsubmit="return false">
        <input type="search" data-field="q" placeholder="Search" value="${esc(ui.q)}">
        <label><input type="checkbox" data-action="dy-only-med" ${ui.onlyMed ? 'checked' : ''}> Medical only</label>
      </form></div>`;
    if (!shown.length) return h + `<p class="muted">${q || ui.onlyMed ? 'No entries match.' : 'No entries yet. Write about today above.'}</p></section>`;
    h += '<ul class="dy-list">';
    shown.forEach(({ k, d }) => {
      const first = String(d.text || d.med || '').trim().split('\n')[0];
      const sy = symptomsList(k).map((s) => s.name);
      const tags = [];
      if (d.doctor) tags.push('<span class="dy-tag dy-tag-doc">Doctor</span>');
      if ((d.meds || []).length) tags.push(`<span class="dy-tag">${d.meds.length} medicine${d.meds.length === 1 ? '' : 's'}</span>`);
      if (String(d.med || '').trim()) tags.push('<span class="dy-tag">Medical note</span>');
      sy.forEach((s) => tags.push(`<span class="dy-tag dy-tag-sy">${esc(s)}</span>`));
      h += `<li class="${k === date ? 'on' : ''}"><button data-action="dy-open" data-date="${k}"><span class="dy-when">${esc(fmtDay(k, { weekday: 'short', day: 'numeric', month: 'short', year: k.slice(0, 4) === today().slice(0, 4) ? undefined : 'numeric' }))}</span><span class="dy-first">${esc(first.slice(0, 160)) || '<span class="muted">(no text)</span>'}</span><span class="dy-tags">${tags.join('')}</span></button></li>`;
    });
    h += '</ul>';
    if (list.length > shown.length) h += `<button class="text-btn" data-action="dy-more">Show ${Math.min(15, list.length - shown.length)} more</button>`;
    return h + '</section>';
  }

  // ---------- report for a doctor ----------
  function reportText(end, n) {
    const lines = [];
    const start = S.addDays(end, -(n - 1));
    lines.push(`Health diary ${fmtDay(start, { day: 'numeric', month: 'short', year: 'numeric' })} to ${fmtDay(end, { day: 'numeric', month: 'short', year: 'numeric' })}`);
    const p = H && H.profile ? H.profile() : null;
    if (p && (p.birth || p.sex)) lines.push([p.sex ? (p.sex === 'f' ? 'Female' : 'Male') : '', p.birth ? `age ${H.ageOn(end)}` : ''].filter(Boolean).join(', '));
    // Totals first: symptom days and medicines.
    const symDays = {}, medDays = {};
    let flagged = 0;
    for (let i = 0; i < n; i++) {
      const k = S.addDays(start, i);
      symptomsList(k).forEach((s) => (symDays[s.name] = (symDays[s.name] || 0) + 1));
      flareList(k).forEach((f) => {
        const key = `${f.kind} (${f.place.toLowerCase()})`;
        symDays[key] = (symDays[key] || 0) + 1;
      });
      const d = book()[k];
      if (d) {
        (d.meds || []).forEach((m) => (medDays[m.name] = (medDays[m.name] || 0) + 1));
        if (d.doctor) flagged++;
      }
    }
    lines.push('');
    lines.push('Summary');
    const sk = Object.keys(symDays).sort((a, b) => symDays[b] - symDays[a]);
    lines.push(sk.length ? `- Symptom days: ${sk.map((s) => `${s} ${symDays[s]}`).join(', ')}` : '- No symptoms logged');
    const mk = Object.keys(medDays).sort((a, b) => medDays[b] - medDays[a]);
    if (mk.length) lines.push(`- Medicines (days taken): ${mk.map((m) => `${m} ${medDays[m]}`).join(', ')}`);
    const avg = (f) => {
      const v = [];
      for (let i = 0; i < n; i++) {
        const x = f(S.addDays(start, i));
        if (x != null && !isNaN(x)) v.push(x);
      }
      return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
    };
    const sleep = avg((k) => { const h = S.getHealth(k); return h && h.sleepSec != null ? h.sleepSec / 3600 : null; });
    const rhr = avg((k) => { const h = S.getHealth(k); return h && h.restingHr ? h.restingHr : null; });
    const moodAvg = avg((k) => (S.getMood(k) ? S.dayMean('mood', k) : null));
    const enAvg = avg((k) => (B.getEnergy(k) ? S.dayMean('energy', k) : null));
    if (sleep != null) lines.push(`- Average sleep: ${(Math.round(sleep * 10) / 10).toFixed(1)} h`);
    if (rhr != null) lines.push(`- Average resting heart rate: ${Math.round(rhr)} bpm`);
    if (moodAvg != null) lines.push(`- Average mood: ${(Math.round(moodAvg * 10) / 10).toFixed(1)} of 5 (1 depressed, 5 euphoric)`);
    if (enAvg != null) lines.push(`- Average energy: ${(Math.round(enAvg * 10) / 10).toFixed(1)} of 5 (1 tired, 5 energetic)`);
    if (flagged) lines.push(`- ${flagged} day${flagged === 1 ? '' : 's'} flagged to bring up with a doctor (marked ★)`);
    lines.push('');
    lines.push('Day by day (days with something medical)');
    let any = false;
    for (let i = n - 1; i >= 0; i--) {
      const k = S.addDays(start, i);
      const d = book()[k] || {};
      const bits = [];
      const sy = symptomsList(k);
      if (sy.length) bits.push(`Symptoms: ${sy.map((s) => `${s.name.toLowerCase()} (${s.parts})`).join(', ')}`);
      const fl = flareList(k);
      if (fl.length) bits.push(`${fl.map((f) => `${f.kind} ${f.place.toLowerCase()} ${f.level.toLowerCase()}`).join(', ')}`);
      const g = gymList(k);
      if (g.sore.length) bits.push(`Sore: ${g.sore.join(', ').toLowerCase()}`);
      if ((d.meds || []).length) bits.push(`Took: ${d.meds.map((m) => [m.name, m.dose, m.time ? 'at ' + m.time : ''].filter(Boolean).join(' ')).join('; ')}`);
      if (String(d.med || '').trim()) bits.push(`Notes: ${String(d.med).trim().replace(/\s*\n+\s*/g, ' / ')}`);
      labList(k).forEach((r) => bits.push(`Lab: ${r.name} ${r.value}${r.cls === 'improve' ? ' (outside range)' : ''}`));
      eventList(k).forEach((e) => bits.push(`Record: ${e.title}${e.clinician ? ' (' + e.clinician + ')' : ''}`));
      if (!bits.length && !d.doctor) continue;
      any = true;
      const ctx = [];
      const mood = partsLine('mood', k), en = partsLine('energy', k);
      if (mood) ctx.push('mood ' + mood.toLowerCase());
      if (en) ctx.push('energy ' + en.toLowerCase());
      const h = S.getHealth(k);
      if (h && h.sleepSec != null) ctx.push(`slept ${(Math.round((h.sleepSec / 3600) * 10) / 10).toFixed(1)} h`);
      lines.push('');
      lines.push(`${d.doctor ? '★ ' : ''}${fmtDay(k, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}${ctx.length ? ' · ' + ctx.join(', ') : ''}`);
      bits.forEach((b) => lines.push('  ' + b));
    }
    if (!any) lines.push('Nothing medical logged in these days.');
    lines.push('');
    lines.push('Made with Equerry. Self-reported, not a medical record.');
    return lines.join('\n');
  }
  function renderReport(date) {
    const end = date > today() ? today() : date;
    let h = `<section class="card"><div class="card-head card-head-row"><div><h3>Report for a doctor</h3><p class="card-sub">A plain-text summary of symptoms, medicines, notes and results up to ${esc(fmtDay(end))}, to copy into an email or print.</p></div>
      <div class="segmented" role="group" aria-label="Report length">${[14, 30, 90].map((n) => `<button class="${ui.reportDays === n ? 'on' : ''}" data-action="dy-report-days" data-n="${n}">${n} days</button>`).join('')}</div></div>`;
    h += `<div class="dy-report-btns"><button class="secondary-btn" data-action="dy-report-show">${ui.report ? 'Hide' : 'Show'} report</button><button class="secondary-btn" data-action="dy-report-copy">Copy</button><button class="secondary-btn" data-action="dy-report-save">Download .txt</button></div>`;
    if (ui.report) h += `<pre class="dy-report">${esc(reportText(end, ui.reportDays))}</pre>`;
    return h + '</section>';
  }

  // ---------- events ----------
  function handleAction(action, el) {
    const date = curDate();
    switch (action) {
      case 'dy-day': {
        const step = Number(el.dataset.step);
        ui.date = step === 0 ? null : S.addDays(date, step);
        if (ui.date && ui.date >= today()) ui.date = null;
        break;
      }
      case 'dy-open':
        ui.date = el.dataset.date === today() ? null : el.dataset.date;
        window.scrollTo({ top: 0, behavior: 'smooth' });
        break;
      case 'dy-doctor':
        setDay(date, { doctor: el.checked });
        hooks.toast(el.checked ? 'Flagged to bring up with a doctor.' : 'Flag removed.');
        break;
      case 'dy-med-del':
        removeMed(date, Number(el.dataset.i));
        break;
      case 'dy-med-again': {
        const now = new Date();
        addMed(date, { name: el.dataset.name, dose: el.dataset.dose, time: date === today() ? S.fromMin(now.getHours() * 60 + now.getMinutes()) : '' });
        hooks.toast(`Added ${el.dataset.name}.`);
        break;
      }
      case 'dy-only-med':
        ui.onlyMed = el.checked;
        ui.more = 0;
        break;
      case 'dy-more':
        ui.more += 15;
        break;
      case 'dy-report-days':
        ui.reportDays = Number(el.dataset.n) || 30;
        break;
      case 'dy-report-show':
        ui.report = !ui.report;
        break;
      case 'dy-report-copy': {
        const txt = reportText(date > today() ? today() : date, ui.reportDays);
        const done = () => hooks.toast('Report copied.');
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, () => fallbackCopy(txt) && done());
        else if (fallbackCopy(txt)) done();
        return true;
      }
      case 'dy-report-save': {
        const end = date > today() ? today() : date;
        const blob = new Blob([reportText(end, ui.reportDays)], { type: 'text/plain' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `health-diary-${end}.txt`;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => (URL.revokeObjectURL(a.href), a.remove()), 500);
        return true;
      }
      default:
        return false;
    }
    hooks.render();
    return true;
  }
  function fallbackCopy(txt) {
    const ta = document.createElement('textarea');
    ta.value = txt;
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (e) {
      ok = false;
    }
    ta.remove();
    return ok;
  }

  // Clicks: run before app.js's own handler so dy- actions stay here.
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest && ev.target.closest('[data-action^="dy-"]');
    if (!el || el.disabled) return;
    ev.stopPropagation();
    handleAction(el.dataset.action, el);
  }, true);

  // Typing: keep it in memory as you type, write it out when you leave the box.
  let typingTimer = null;
  document.addEventListener('input', (ev) => {
    const form = ev.target.closest && ev.target.closest('[data-form^="dy-"]');
    if (!form) return;
    const f = ev.target.dataset.field;
    if (f === 'q') {
      ui.q = ev.target.value;
      ui.more = 0;
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => {
        const pos = ev.target.selectionStart;
        hooks.render();
        const box = document.querySelector('[data-form="dy-filter"] [data-field="q"]');
        if (box) {
          box.focus();
          try { box.setSelectionRange(pos, pos); } catch (e) { /* ignore */ }
        }
      }, 250);
      return;
    }
    if (f === 'text' || f === 'med') {
      setDay(curDate(), { [f]: ev.target.value }, false);
      clearTimeout(typingTimer);
      typingTimer = setTimeout(quietSave, 800);
    }
  }, true);
  document.addEventListener('change', (ev) => {
    const form = ev.target.closest && ev.target.closest('[data-form="dy-text"], [data-form="dy-med"]');
    if (form && dirty) quietSave();
  }, true);
  document.addEventListener('submit', (ev) => {
    const form = ev.target.closest && ev.target.closest('[data-form="dy-med-add"]');
    if (!form) return;
    ev.preventDefault();
    ev.stopPropagation();
    const fd = new FormData(form);
    const name = String(fd.get('name') || '').trim();
    if (!name) return;
    let dose = String(fd.get('dose') || '').trim();
    if (!dose) {
      const k = knownMeds().find((m) => m.name.toLowerCase() === name.toLowerCase());
      if (k) dose = k.dose;
    }
    addMed(curDate(), { name, dose, time: String(fd.get('time') || '') });
    hooks.render();
    const box = document.querySelector('[data-form="dy-med-add"] input[name="name"]');
    if (box) box.focus();
  }, true);
  // Never lose a half-written entry when the tab closes.
  window.addEventListener('beforeunload', () => dirty && quietSave());

  // Busy = typing in the diary, so background refreshes can wait.
  function isBusy() {
    const a = document.activeElement;
    return !!(a && a.closest && a.closest('[data-form^="dy-"]') && a.matches('input, textarea'));
  }

  // ---------- for the AI ----------
  function dayForAI(date) {
    const d = book()[date];
    if (!d) return null;
    const o = {};
    if (d.text) o.text = d.text.length > 600 ? d.text.slice(0, 600) + '…' : d.text;
    if (d.med) o.medical_notes = d.med.length > 600 ? d.med.slice(0, 600) + '…' : d.med;
    if ((d.meds || []).length) o.medicines = d.meds.map((m) => [m.name, m.dose, m.time ? 'at ' + m.time : ''].filter(Boolean).join(' '));
    if (d.doctor) o.flag_for_doctor = true;
    return o;
  }
  // Used by the AI tool: append (default) or replace text.
  function write(date, input) {
    const d = getDay(date);
    const join = (a, b) => (a && b ? a.replace(/\s+$/, '') + '\n' + b : a || b);
    const f = {};
    if (input.text != null) f.text = input.replace ? String(input.text) : join(d.text, String(input.text));
    if (input.medical_notes != null) f.med = input.replace ? String(input.medical_notes) : join(d.med, String(input.medical_notes));
    if (input.flag_for_doctor != null) f.doctor = !!input.flag_for_doctor;
    setDay(date, f);
    (input.medicines || []).forEach((m) => m && m.name && addMed(date, { name: m.name, dose: m.dose || '', time: m.time || '' }));
    return dayForAI(date) || {};
  }

  window.Diary = { init, renderPage, handleAction, isBusy, getDay, setDay, addMed, removeMed, days, dayForAI, write, reportText };
})();
