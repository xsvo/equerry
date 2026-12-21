/*
 * Stats: turns raw entries into per-day series, period summaries and
 * correlations. Pure functions on top of Store, no DOM.
 */
(function () {
  'use strict';
  const S = window.Store;

  // Pseudo-task that rolls all to-dos into one "to-dos completed" series.
  const TODOS_ID = '__todos';
  function todosPseudoTask() {
    const todos = S.listTasks({ type: 'todo', includeArchived: true });
    const created = todos.reduce((m, t) => (t.createdAt < m ? t.createdAt : m), S.todayKey());
    return { id: TODOS_ID, type: 'todo-all', title: 'To-dos completed', createdAt: created, measure: { kind: 'none' } };
  }

  // Pseudo-task for the daily mood scale (score 0..1 = Depressed..Euphoric).
  const MOOD_ID = '__mood';
  function moodPseudoTask() {
    const days = Object.keys(S.getState().moods || {}).sort();
    return { id: MOOD_ID, type: 'mood', title: 'Mood', createdAt: days[0] || S.todayKey(), measure: { kind: 'none' } };
  }
  function hasMood() {
    return Object.keys(S.getState().moods || {}).length > 0;
  }

  /*
   * Health pseudo-tasks from watch data (Garmin). Longevity is the
   * Don't Die style day score; the rest are raw numbers. In the
   * correlation grid the raw numbers are used as they are.
   */
  const LONGEVITY_ID = '__longevity';
  const HEALTH = [
    { id: '__h_sleepScore', key: 'sleepScore', title: 'Sleep score', unit: 'score', get: (h) => h.sleepScore, ref: () => 100, fmt: (v) => String(Math.round(v)) },
    { id: '__h_sleep', key: 'sleep', title: 'Hours slept', unit: 'h', get: (h) => (h.sleepSec != null ? h.sleepSec / 3600 : null), ref: () => S.longevityTargets().sleepH, fmt: (v) => (Math.round(v * 10) / 10).toString() },
    { id: '__h_bb', key: 'bb', title: 'Body Battery', unit: 'high', get: (h) => h.bbHigh, ref: () => 100, fmt: (v) => String(Math.round(v)) },
    { id: '__h_steps', key: 'steps', title: 'Steps', unit: 'steps', get: (h) => h.steps, ref: () => S.longevityTargets().steps, fmt: (v) => (v >= 1000 ? (Math.round(v / 100) / 10).toString() + 'k' : String(Math.round(v))) },
    { id: '__h_kcal', key: 'kcal', title: 'Active calories', unit: 'kcal', get: (h) => h.activeKcal, ref: () => S.longevityTargets().kcal, fmt: (v) => String(Math.round(v)) },
    { id: '__h_exercise', key: 'exercise', title: 'Exercise', unit: 'min', get: (h) => S.exerciseMin(h), ref: () => Number(S.getState().settings.exerciseTarget) || 30, fmt: (v) => String(Math.round(v)) },
  ];
  const HEALTH_BY_ID = {};
  HEALTH.forEach((m) => (HEALTH_BY_ID[m.id] = m));

  // Outside conditions (js/env.js), one value per day. They behave like
  // watch data: raw numbers in the grid and the correlations.
  const ENV = [
    { id: '__e_tmax', key: 'tmax', title: 'Max temperature', unit: '°C', more: 'warmer weather', get: (e) => e.tMax, ref: () => 35, fmt: (v) => String(Math.round(v)) },
    { id: '__e_rain', key: 'rain', title: 'Rain', unit: 'mm', more: 'more rain', get: (e) => e.rain, ref: () => 20, fmt: (v) => String(Math.round(v * 10) / 10) },
    { id: '__e_cloud', key: 'cloud', title: 'Cloud cover', unit: '%', more: 'more cloud', get: (e) => e.cloud, ref: () => 100, fmt: (v) => String(Math.round(v)) },
    { id: '__e_wind', key: 'wind', title: 'Wind', unit: 'km/h', more: 'more wind', get: (e) => e.wind, ref: () => 60, fmt: (v) => String(Math.round(v)) },
    { id: '__e_aqi', key: 'aqi', title: 'Air pollution (EU AQI)', unit: 'AQI', more: 'more air pollution', get: (e) => e.aqi, ref: () => 100, fmt: (v) => String(Math.round(v)) },
    { id: '__e_pm25', key: 'pm25', title: 'PM2.5 particles', unit: 'µg/m³', more: 'more fine particles', get: (e) => e.pm25, ref: () => 25, fmt: (v) => String(Math.round(v)) },
    { id: '__e_pollen', key: 'pollen', title: 'Pollen level', unit: '0-4', more: 'more pollen', get: (e) => e.pollenLevel, ref: () => 4, fmt: (v) => String(v) },
    { id: '__e_uv', key: 'uv', title: 'UV index', unit: 'UV', more: 'stronger sun (UV)', get: (e) => e.uv, ref: () => 11, fmt: (v) => String(Math.round(v)) },
    { id: '__e_daylight', key: 'daylight', title: 'Daylight', unit: 'h', more: 'longer days', get: (e) => e.daylightH, ref: () => 16, fmt: (v) => String(Math.round(v * 10) / 10) },
  ];
  ENV.forEach((m) => (HEALTH_BY_ID[m.id] = Object.assign({ env: true }, m)));
  function firstEnvDay() {
    return Object.keys(S.getState().env || {}).sort()[0] || S.todayKey();
  }
  function envTasks() {
    if (!S.hasEnv()) return [];
    const st = S.getState().env;
    // Only metrics that have at least one value.
    return ENV.filter((m) => Object.keys(st).some((k) => m.get(st[k]) != null)).map((m) => healthPseudoTask(m.id));
  }
  /*
   * Body (js/body.js): energy (1-3) and day symptoms (1 = had it, 0 = not
   * ticked, counted from the first day it was ever ticked). Shown like
   * watch data: raw numbers in the grid and the correlations.
   */
  const ENERGY_ID = '__b_energy';
  const B = window.Body;
  const BODY = [
    { id: ENERGY_ID, key: 'energy', title: 'Energy', unit: '', get: (k) => (B.getEnergy(k) ? S.dayMean('energy', k) : null), ref: () => 5, fmt: (v) => B.energyName(Math.round(v)).charAt(0), tip: (v) => B.energyName(Math.round(v)), say: (up) => `you tend to have ${up ? 'more' : 'less'} energy`, more: 'more energy', has: () => B.hasEnergy() },
  ].concat(
    // Mood and energy per part of the day ("Energy (morning)"), once any day has parts.
    ['energy', 'mood'].reduce((list, kind) => list.concat(S.PARTS.map((p) => {
      const names = kind === 'mood' ? S.MOODS : B.ENERGY;
      const noun = kind === 'mood' ? 'mood' : 'energy';
      const first = () => Object.keys(S.getState()[kind === 'mood' ? 'moodParts' : 'energyParts'] || {}).filter((k) => S.getDayPart(kind, k, p.id)).sort()[0] || null;
      return { id: `__p_${kind}_${p.id}`, key: `${kind}_${p.id}`, title: `${kind === 'mood' ? 'Mood' : 'Energy'} (${p.name.toLowerCase()})`, unit: '', get: (k) => S.getDayPart(kind, k, p.id), ref: () => 5, fmt: (v) => names[v - 1].charAt(0), tip: (v) => names[v - 1], say: (up) => `your ${p.name.toLowerCase()} ${noun} tends to be ${up ? 'higher' : 'lower'}`, more: `a better ${p.name.toLowerCase()} ${noun}`, has: () => !!first(), since: first };
    })), []),
    B.SYMPTOMS.map((x) => ({ id: '__b_' + x.id, key: x.id, title: x.name, unit: '', get: (k) => B.symptomValue(k, x.id), ref: () => 1, fmt: (v) => (v ? '●' : ''), tip: (v) => (v ? 'yes' : 'no'), say: (up) => `you're ${up ? 'more' : 'less'} likely to have ${x.more}`, more: x.more, has: () => !!B.symptomSince(x.id) }))
  );
  BODY.forEach((m) => (HEALTH_BY_ID[m.id] = Object.assign({ body: true }, m)));
  function bodyTasks() {
    return BODY.filter((m) => m.has()).map((m) => healthPseudoTask(m.id));
  }
  function firstBodyDay(m) {
    if (m.since) return m.since() || S.todayKey(); // added by health-data.js
    if (m.key === 'energy') return Object.keys(S.getState().energy || {}).sort()[0] || S.todayKey();
    return B.symptomSince(m.key) || S.todayKey();
  }
  function firstHealthDay() {
    return Object.keys(S.getState().health || {}).sort()[0] || S.todayKey();
  }
  function longevityPseudoTask() {
    return { id: LONGEVITY_ID, type: 'longevity', title: 'Longevity', createdAt: firstHealthDay(), measure: { kind: 'quantity', unit: '%', target: 100 } };
  }
  function healthPseudoTask(id) {
    const m = HEALTH_BY_ID[id];
    if (m.body) return { id, type: 'health', body: true, chip: m.chip, metric: m.key, more: m.more, say: m.say, title: m.title, createdAt: firstBodyDay(m), measure: { kind: 'quantity', unit: m.unit, target: null } };
    if (m.env) return { id, type: 'health', env: true, metric: m.key, more: m.more, title: m.title, createdAt: firstEnvDay(), measure: { kind: 'quantity', unit: m.unit, target: null } };
    return { id, type: 'health', metric: m.key, title: m.title, createdAt: firstHealthDay(), measure: { kind: 'quantity', unit: m.unit === 'score' || m.unit === 'high' ? '' : m.unit, target: m.key === 'sleepScore' || m.key === 'bb' ? null : m.ref() } };
  }
  function healthTasks() {
    if (!S.hasHealth()) return [];
    return [longevityPseudoTask()].concat(HEALTH.map((m) => healthPseudoTask(m.id)));
  }
  function healthValue(metricId, key) {
    if (HEALTH_BY_ID[metricId].body) {
      const v = key > S.todayKey() ? null : HEALTH_BY_ID[metricId].get(key);
      return v == null ? null : v;
    }
    if (HEALTH_BY_ID[metricId].env) {
      const e = S.getEnv(key);
      const v = e ? HEALTH_BY_ID[metricId].get(e) : null;
      return v == null ? null : v;
    }
    const h = S.getHealth(key);
    if (!h) return null;
    const v = HEALTH_BY_ID[metricId].get(h);
    return v == null ? null : v;
  }

  /*
   * Areas (daily categories). An area pseudo-task averages the scores of
   * its scheduled dailies each day, so it can be compared and correlated
   * like any other row. Optional dailies count towards effort (ticks) but
   * not towards the completion rate.
   */
  const AREA_PREFIX = '__area_';
  const AREA_IDS = S.CATEGORY_IDS.concat(['']);
  function areaDailies(cat) {
    return S.listTasks({ type: 'daily' }).filter((t) => (t.category || '') === cat);
  }
  function areaPseudoTask(cat) {
    const info = S.categoryInfo(cat);
    const list = areaDailies(cat);
    const created = list.reduce((m, t) => (S.startOf(t) < m ? S.startOf(t) : m), S.todayKey());
    return { id: AREA_PREFIX + (cat || 'other'), type: 'area', category: cat, title: info.name + ' (area)', createdAt: created, measure: { kind: 'none' }, areaColor: info.color };
  }
  function areaTasks() {
    return AREA_IDS.filter((c) => areaDailies(c).some((t) => !t.optional)).map(areaPseudoTask);
  }
  function areaDayInfo(cat, key) {
    if (key > S.todayKey()) return { status: 'none', score: null, count: 0, value: 0 };
    let n = 0, sum = 0, count = 0, value = 0, due = 0;
    areaDailies(cat).forEach((t) => {
      const i = S.dayStatus(t, key);
      if (i.status === 'success') count++;
      value += i.minutes || 0;
      if (t.optional) return;
      if (S.isDue(t, key)) due++;
      if (!t.optional && i.score != null) {
        n++;
        sum += i.score;
      }
    });
    if (!n) return { status: due ? 'pending' : 'not-due', score: null, count, value };
    const score = sum / n;
    return { status: score >= 1 ? 'success' : score <= 0 ? 'fail' : 'partial', fraction: score, score, count, value, glyph: score >= 1 ? '✓' : String(Math.round(score * 100)) };
  }

  // Effort per area over a set of days, for the "Effort by area" card.
  //   rate     = share of scheduled dailies done (partly done counts partly)
  //   done     = completions, scheduled and optional (partly done counts partly)
  //   minutes  = time logged on dailies that track time
  function areaEffort(keys) {
    const today = S.todayKey();
    return AREA_IDS.map((cat) => {
      const list = areaDailies(cat);
      let scored = 0, sum = 0, done = 0, minutes = 0, optTicks = 0;
      keys.forEach((k) => {
        if (k > today) return;
        list.forEach((t) => {
          const i = S.dayStatus(t, k);
          minutes += i.minutes || 0;
          if (t.optional) {
            if (i.status === 'success') {
              done++;
              optTicks++;
            }
            return;
          }
          if (i.score != null) {
            scored++;
            sum += i.score;
            done += i.score;
          } else if (i.status === 'success') done++;
        });
      });
      return { cat, info: S.categoryInfo(cat), count: list.length, scheduledCount: list.filter((t) => !t.optional).length, scored, rate: scored ? sum / scored : null, done, minutes, optTicks };
    });
  }

  /*
   * Time spent: minutes logged per day, grouped by task or by area.
   * Every task that logs time counts (dailies, to-dos, rewards). In the
   * area view to-dos and rewards get their own groups, since areas are for dailies.
   * Returns [{ id, title, color?, task?, values: [minutes per key], total, days }].
   */
  const TIME_GROUPS = { todo: { id: '__time_todos', title: 'To-dos' }, reward: { id: '__time_rewards', title: 'Rewards' } };
  const k_ok = (k, v) => (k > S.todayKey() ? 0 : v);
  function timeSpent(keys, by, tasks) {
    tasks = tasks || S.listTasks({ includeArchived: true }).filter((t) => t.type === 'daily' || t.type === 'todo' || t.type === 'reward');
    const groups = new Map();
    const groupOf = (t) => {
      if (by !== 'area') return { id: t.id, title: t.title, task: t };
      if (t.type === 'daily') {
        const info = S.categoryInfo(t.category || '');
        return { id: AREA_PREFIX + (t.category || 'other'), title: info.name, color: info.color, cat: t.category || '' };
      }
      return Object.assign({}, TIME_GROUPS[t.type]);
    };
    const today = S.todayKey();
    tasks.forEach((t) => {
      const vals = keys.map((k) => (k > today ? 0 : S.dayStatus(t, k).minutes || 0));
      if (!vals.some((v) => v) && !(by !== 'area' && S.tracksTime(t) && !t.archived)) return;
      const g0 = groupOf(t);
      const g = groups.get(g0.id) || Object.assign(g0, { values: keys.map(() => 0), tasks: [] });
      vals.forEach((v, i) => (g.values[i] += v));
      if (vals.some((v) => v)) g.tasks.push(t.title);
      groups.set(g.id, g);
    });
    // Area timers (js/body.js): their own rows by task; by area the day's
    // area time is the larger of the area timer and its dailies' own time.
    window.Body.areaTimeSeries(keys).forEach((a) => {
      const info = S.categoryInfo(a.cat);
      const id = by === 'area' ? AREA_PREFIX + a.key : '__areatimer_' + a.key;
      const g = groups.get(id) || { id, title: by === 'area' ? info.name : info.name + ' (area timer)', color: info.color, cat: a.cat, values: keys.map(() => 0), tasks: [] };
      a.values.forEach((v, i) => (g.values[i] = by === 'area' ? Math.max(g.values[i], k_ok(keys[i], v)) : g.values[i] + k_ok(keys[i], v)));
      if (a.total) g.tasks.push('area timer');
      groups.set(id, g);
    });
    return Array.from(groups.values()).map((g) => Object.assign(g, { total: g.values.reduce((a, b) => a + b, 0), days: g.values.filter((v) => v).length }));
  }

  function resolveTask(id) {
    if (id.indexOf(AREA_PREFIX) === 0) {
      const c = id.slice(AREA_PREFIX.length);
      return areaPseudoTask(c === 'other' ? '' : c);
    }
    if (id === LONGEVITY_ID) return longevityPseudoTask();
    if (HEALTH_BY_ID[id]) return healthPseudoTask(id);
    return id === TODOS_ID ? todosPseudoTask() : id === MOOD_ID ? moodPseudoTask() : S.getTask(id);
  }

  // A period is the 7 (week) or 30 (month) days ending on the anchor date,
  // so "this week" always has data, even on a Monday or the 1st.
  function periodLen(range) {
    return range === 'month' ? 30 : 7;
  }
  function periodKeys(range, anchor) {
    const len = periodLen(range);
    const keys = [];
    for (let i = len - 1; i >= 0; i--) keys.push(S.addDays(anchor, -i));
    return keys;
  }

  function shiftAnchor(range, anchor, dir) {
    return S.addDays(anchor, periodLen(range) * dir);
  }

  function periodLabel(range, keys) {
    const fmt = (k, o) => S.parseKey(k).toLocaleDateString(undefined, o);
    return `${fmt(keys[0], { day: 'numeric', month: 'short' })} – ${fmt(keys[keys.length - 1], { day: 'numeric', month: 'short', year: 'numeric' })}`;
  }

  // One day for one task -> { score, count, value, status, ... }
  function dayInfo(task, key) {
    if (task.type === 'todo-all') {
      if (key > S.todayKey() || key < task.createdAt) return { status: 'none', score: null, count: 0, value: 0 };
      const ids = new Set(S.listTasks({ type: 'todo', includeArchived: true }).map((t) => t.id));
      const n = S.getState().entries.filter((e) => ids.has(e.taskId) && e.date === key && e.outcome === 'success').length;
      return { status: n ? 'success' : 'none', score: n ? 1 : null, count: n, value: n };
    }
    if (task.type === 'mood') {
      // Days with several parts use the exact average for the score.
      const lvl = S.getMood(key);
      return lvl ? { status: 'mood', mood: lvl, score: (S.moodMean(key) - 1) / 4, count: 0, value: lvl } : { status: 'none', score: null, count: 0, value: 0 };
    }
    if (task.type === 'longevity') {
      const L = key > S.todayKey() ? null : S.longevity(key);
      if (!L) return { status: 'none', score: null, count: 0, value: 0 };
      return { status: L.complete ? 'success' : 'partial', fraction: L.score, score: L.score, count: 0, value: L.pct, longevity: L, glyph: L.complete ? '✓' : String(L.pct) };
    }
    if (task.type === 'health') {
      const m = HEALTH_BY_ID[task.id];
      const v = key > S.todayKey() ? null : healthValue(task.id, key);
      if (v == null) return { status: 'none', score: null, count: 0, value: 0 };
      const score = Math.max(0, Math.min(1, v / m.ref()));
      return { status: 'metric', fraction: score, score, count: 0, value: v, raw: v, glyph: m.fmt(v), tip: m.tip ? m.tip(v) : undefined };
    }
    if (task.type === 'area') return areaDayInfo(task.category, key);
    return S.dayStatus(task, key);
  }

  function series(task, keys, metric) {
    return keys.map((k) => {
      const i = dayInfo(task, k);
      if (metric === 'count') {
        if (k > S.todayKey() || k < (S.startOf ? S.startOf(task) : task.createdAt)) return null;
        if (task.type === 'daily' && i.status === 'not-due' && !i.count) return null;
        return i.count || 0;
      }
      if (metric === 'value') return i.status === 'none' && !i.value ? null : i.value;
      if (metric === 'minutes' || metric === 'amount') return i.status === 'none' && !i[metric] ? null : i[metric] || 0;
      if (metric === 'raw') return i.status === 'none' ? null : i.raw != null ? i.raw : i.score;
      return i.score;
    });
  }

  function summary(task, keys) {
    let scored = 0, sum = 0, success = 0, fail = 0, off = 0, count = 0, value = 0, valueDays = 0, minutes = 0, amount = 0, minuteDays = 0;
    keys.forEach((k) => {
      const i = dayInfo(task, k);
      if (i.score !== null && i.score !== undefined) {
        scored++;
        sum += i.score;
        if (i.score >= 1) success++;
        else if (i.status === 'off') off++;
        else if (i.score === 0) fail++;
      }
      count += i.count || 0;
      if (task.type !== 'area') {
        minutes += i.minutes || 0;
        amount += i.amount || 0;
        if (i.minutes) minuteDays++;
      }
      if (i.value) {
        value += i.value;
        valueDays++;
      }
    });
    return {
      rate: scored ? sum / scored : null,
      scoredDays: scored,
      success,
      fail,
      off,
      count,
      value,
      avgValue: valueDays ? value / valueDays : null,
      minutes,
      amount,
      minuteDays,
    };
  }

  // Rolling success rate (window of `win` days ending on each key).
  function rolling(task, keys, win) {
    return keys.map((k) => {
      if (k > S.todayKey()) return null;
      let n = 0, s = 0;
      for (let i = 0; i < win; i++) {
        const sc = dayInfo(task, S.addDays(k, -i)).score;
        if (sc !== null && sc !== undefined) {
          n++;
          s += sc;
        }
      }
      return n ? s / n : null;
    });
  }

  function pearson(xs, ys) {
    const pairs = [];
    for (let i = 0; i < xs.length; i++) {
      if (xs[i] != null && ys[i] != null) pairs.push([xs[i], ys[i]]);
    }
    const n = pairs.length;
    if (n < 3) return { r: null, n };
    const mx = pairs.reduce((s, p) => s + p[0], 0) / n;
    const my = pairs.reduce((s, p) => s + p[1], 0) / n;
    let sxy = 0, sxx = 0, syy = 0;
    pairs.forEach(([x, y]) => {
      sxy += (x - mx) * (y - my);
      sxx += (x - mx) ** 2;
      syy += (y - my) ** 2;
    });
    if (sxx === 0 || syy === 0) return { r: null, n, flat: true };
    return { r: sxy / Math.sqrt(sxx * syy), n };
  }

  // Correlation of A on day d with B on day d + lag.
  function correlate(taskA, taskB, keys, lag) {
    // Raw watch numbers (not capped at a target) say more than a 0-1 score.
    const m = (t) => (t.type === 'todo-all' || t.type === 'reward' ? 'count' : t.type === 'health' ? 'raw' : 'rate');
    const a = series(taskA, keys, m(taskA));
    const shifted = keys.map((k) => S.addDays(k, lag || 0));
    const b = series(taskB, shifted, m(taskB));
    return pearson(a, b);
  }

  function strength(r) {
    const a = Math.abs(r);
    if (a < 0.2) return 'no clear';
    if (a < 0.4) return 'weak';
    if (a < 0.6) return 'moderate';
    return 'strong';
  }

  window.Stats = { ENERGY_ID, BODY, bodyTasks, AREA_PREFIX, AREA_IDS, areaTasks, areaPseudoTask, areaDailies, areaEffort, timeSpent, LONGEVITY_ID, HEALTH, HEALTH_BY_ID, healthTasks, ENV, envTasks, longevityPseudoTask, healthPseudoTask, healthValue, TODOS_ID, todosPseudoTask, MOOD_ID, moodPseudoTask, hasMood, resolveTask, periodKeys, shiftAnchor, periodLabel, dayInfo, series, summary, rolling, pearson, correlate, strength };
})();
