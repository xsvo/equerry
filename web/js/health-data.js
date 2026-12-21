/*
 * Health page data and rules: gym recovery (muscle soreness per day) and
 * health standards (occasional vitals, blood/urine tests and fitness tests).
 *
 * Data lives in the normal tracker state, so it is saved, backed up and
 * restored with everything else:
 *   state.gym = { days: { 'YYYY-MM-DD': { s: { quads: 'sore', ... }, t: ['quads', ...] } } }
 *     s = how each muscle feels that day: 'ok' (painless), 'sore' (bruised), 'pain' (in pain)
 *     t = muscles trained that day
 *   state.standards = { profile: { sex: 'm'|'f'|'', birth: 'YYYY-MM-DD', age: n },
 *                       results: [{ id, date, key, v, u, raw }], ranges: { key: [a, b, c, d] } }
 *
 * A range is [normalFrom, idealFrom, idealTo, normalTo] (null = no limit).
 *   v < a or v > d         -> To improve
 *   a <= v < b, c < v <= d -> Normal (usual population / lab range)
 *   b <= v <= c            -> Ideal (tighter, best-function range)
 * A lab range saved with a result replaces a..d as the Normal range for it.
 * Ranges are general adult reference values (US lab units by default) and
 * are only a rough guide, not medical advice. Each one can be changed.
 */
(function () {
  'use strict';
  const S = window.Store;

  // ---------- gym recovery ----------

  const MUSCLES = [
    { id: 'chest', name: 'Chest', region: 'upper' },
    { id: 'shoulders', name: 'Shoulders', region: 'upper' },
    { id: 'upperBack', name: 'Upper back & lats', region: 'upper' },
    { id: 'traps', name: 'Traps & neck', region: 'upper' },
    { id: 'biceps', name: 'Biceps', region: 'arms' },
    { id: 'triceps', name: 'Triceps', region: 'arms' },
    { id: 'forearms', name: 'Forearms & grip', region: 'arms' },
    { id: 'abs', name: 'Abs & obliques', region: 'core' },
    { id: 'lowerBack', name: 'Lower back', region: 'core' },
    { id: 'glutes', name: 'Glutes', region: 'legs' },
    { id: 'quads', name: 'Quads', region: 'legs' },
    { id: 'hamstrings', name: 'Hamstrings', region: 'legs' },
    { id: 'calves', name: 'Calves', region: 'legs' },
  ];
  const REGIONS = { upper: 'Upper body', arms: 'Arms', core: 'Core', legs: 'Legs' };
  const FEEL = { ok: 'Painless', sore: 'Bruised', pain: 'In pain' };
  const muscle = (id) => MUSCLES.find((m) => m.id === id);

  function gym() {
    const st = S.getState();
    if (!st.gym || typeof st.gym !== 'object') st.gym = { days: {} };
    if (!st.gym.days) st.gym.days = {};
    return st.gym;
  }
  function gymDay(date) {
    return gym().days[date] || { s: {}, t: [] };
  }
  function cleanDay(date) {
    const g = gym();
    const d = g.days[date];
    if (d && !Object.keys(d.s || {}).length && !(d.t || []).length) delete g.days[date];
  }
  function setFeel(date, id, feel) {
    if (!muscle(id)) throw new Error('Unknown muscle group');
    const g = gym();
    const d = g.days[date] || (g.days[date] = { s: {}, t: [] });
    if (!d.s) d.s = {};
    if (!feel || d.s[id] === feel) delete d.s[id];
    else if (FEEL[feel]) d.s[id] = feel;
    cleanDay(date);
    S.saveNow();
  }
  function toggleTrained(date, id, on) {
    if (!muscle(id)) throw new Error('Unknown muscle group');
    const g = gym();
    const d = g.days[date] || (g.days[date] = { s: {}, t: [] });
    const set = new Set(d.t || []);
    const want = on == null ? !set.has(id) : !!on;
    if (want) set.add(id);
    else set.delete(id);
    d.t = MUSCLES.map((m) => m.id).filter((x) => set.has(x));
    cleanDay(date);
    S.saveNow();
  }
  const dayDiff = (a, b) => Math.round((S.parseKey(b) - S.parseKey(a)) / 864e5);

  /*
   * Recovery episodes for one muscle. An episode starts on a training day
   * (or the first sore / painful day when no training was ticked in the 3
   * days before) and ends on the first day marked painless after it.
   * days = painless date - start date.
   */
  function episodes(id, upTo) {
    const days = gym().days;
    const keys = Object.keys(days).filter((k) => !upTo || k <= upTo).sort();
    const out = [];
    let cur = null;
    keys.forEach((k) => {
      const d = days[k];
      const trained = (d.t || []).includes(id);
      const feel = (d.s || {})[id];
      if (trained) {
        if (cur && !cur.end) cur.cut = true; // trained again before recovering
        cur = { start: k, worst: null, trained: true, end: null, days: null };
        out.push(cur);
      }
      if (!feel) return;
      if (feel === 'ok') {
        if (cur && !cur.end && k > cur.start) {
          cur.end = k;
          cur.days = dayDiff(cur.start, k);
        }
        return;
      }
      if (!cur || cur.end) {
        cur = { start: k, worst: null, trained: false, end: null, days: null };
        out.push(cur);
      }
      if (feel === 'pain' || !cur.worst) cur.worst = feel === 'pain' ? 'pain' : cur.worst || 'sore';
    });
    return out;
  }

  function median(a) {
    if (!a.length) return null;
    const s = a.slice().sort((x, y) => x - y);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  // Everything the page needs about one muscle on a given day.
  function muscleInfo(id, date) {
    const days = gym().days;
    const today = gymDay(date);
    let feel = (today.s || {})[id] || null;
    let feelFrom = feel ? date : null;
    // Carry the last mark from up to 2 days before when nothing is set today.
    if (!feel) {
      for (let i = 1; i <= 2; i++) {
        const k = S.addDays(date, -i);
        const f = days[k] && (days[k].s || {})[id];
        if (f) {
          feel = f;
          feelFrom = k;
          break;
        }
      }
    }
    let lastTrained = null;
    Object.keys(days)
      .filter((k) => k <= date && (days[k].t || []).includes(id))
      .forEach((k) => {
        if (!lastTrained || k > lastTrained) lastTrained = k;
      });
    const eps = episodes(id, date);
    const done = eps.filter((e) => e.days != null);
    const open = eps.length && !eps[eps.length - 1].end && !eps[eps.length - 1].cut ? eps[eps.length - 1] : null;
    // Days in a row it has been sore or in pain, up to this date.
    let soreRun = 0;
    let painRun = 0;
    for (let i = 0; i < 60; i++) {
      const f = days[S.addDays(date, -i)] && (days[S.addDays(date, -i)].s || {})[id];
      if (f === 'sore' || f === 'pain') {
        soreRun++;
        if (f === 'pain') painRun++;
      } else if (i > 0 || f) break;
    }
    const since = S.addDays(date, -28);
    const painEpisodes = eps.filter((e) => e.worst === 'pain' && e.start >= since).length;
    const durations = done.map((e) => e.days);
    return {
      id,
      name: muscle(id).name,
      region: muscle(id).region,
      feel,
      feelFrom,
      trainedToday: (today.t || []).includes(id),
      lastTrained,
      daysSinceTrained: lastTrained ? dayDiff(lastTrained, date) : null,
      episodes: eps,
      done,
      open,
      openDays: open ? dayDiff(open.start, date) : null,
      soreRun,
      painRun,
      painEpisodes,
      typical: median(durations),
      last: durations.length ? durations[durations.length - 1] : null,
      durations,
    };
  }

  // Ready = not sore or in pain, and not trained hard in the last 48 hours.
  function isReady(info) {
    if (info.feel === 'sore' || info.feel === 'pain') return false;
    if (info.trainedToday) return false;
    if (info.daysSinceTrained != null && info.daysSinceTrained < 2 && info.feel !== 'ok') return false;
    return true;
  }

  function advise(date) {
    const infos = MUSCLES.map((m) => muscleInfo(m.id, date));
    const ready = infos.filter(isReady).sort((a, b) => (b.daysSinceTrained == null ? 999 : b.daysSinceTrained) - (a.daysSinceTrained == null ? 999 : a.daysSinceTrained));
    const per = {};
    const tips = [];
    const otherRegions = (region) => {
      const list = ready.filter((r) => r.region !== region);
      const byRegion = {};
      list.forEach((r) => (byRegion[r.region] = byRegion[r.region] || []).push(r.name));
      return Object.keys(byRegion).map((k) => ({ region: REGIONS[k], muscles: byRegion[k] }));
    };
    const altText = (region) => {
      const alts = otherRegions(region);
      if (!alts.length) return 'take a rest day or do easy mobility work';
      return 'train ' + alts.slice(0, 3).map((a) => `${a.region.toLowerCase()} (${a.muscles.slice(0, 3).join(', ')})`).join(' or ') + ' instead';
    };
    infos.forEach((i) => {
      let level = 'ready';
      let text = '';
      let why = '';
      const slow = i.typical != null && i.last != null && i.durations.length >= 3 && i.last >= Math.max(3, i.typical * 1.5);
      const fast = i.durations.length >= 3 && i.durations.slice(-3).every((d) => d <= 2) && !i.episodes.slice(-3).some((e) => e.worst === 'pain');
      if (i.feel === 'pain') {
        level = 'stop';
        text = `In pain: don't train it today, ${altText(i.region)}.`;
        if (i.painRun >= 4 || i.painEpisodes >= 2) {
          why = `Pain ${i.painRun >= 4 ? `for ${i.painRun} days` : `${i.painEpisodes} times in 4 weeks`}: drop the load about 20–30% and pause progressive overload for 1–2 weeks. Sharp, joint or week-long pain is worth getting checked.`;
          text += ' ' + why;
          level = 'reduce';
        }
      } else if (i.feel === 'sore') {
        level = 'rest';
        text = `Still bruised: ${altText(i.region)}, or keep it to light work.`;
        if (i.soreRun >= 4 || (i.typical != null && i.openDays != null && i.openDays > i.typical + 1)) {
          level = 'reduce';
          why = `Slower than usual (${i.openDays != null ? i.openDays : i.soreRun} days${i.typical != null ? `, usually ${fmtDays(i.typical)}` : ''}): don't add weight next session.`;
          text += ' ' + why;
        }
      } else if (i.trainedToday) {
        level = 'done';
        text = 'Trained today. Mark how it feels over the next days to time its recovery.';
      } else if (i.daysSinceTrained != null && i.daysSinceTrained < 2) {
        level = i.feel === 'ok' ? 'ready' : 'rest';
        text = i.feel === 'ok' ? 'Feels fine already. About 48 hours between hard sessions for the same muscle is the usual guide.' : 'Trained yesterday. Give it about 48 hours before training it hard again.';
      } else {
        level = 'ready';
        text = i.daysSinceTrained == null ? 'Not trained yet in the app.' : `Last trained ${i.daysSinceTrained} days ago.`;
      }
      if (slow && (level === 'ready' || level === 'done')) {
        level = level === 'done' ? 'done' : 'slow';
        why = `Last recovery took ${fmtDays(i.last)} vs ${fmtDays(i.typical)} usually: slow progressive overload (smaller jumps, e.g. 2.5% instead of 5%).`;
        text += ' ' + why;
      } else if (fast && level === 'ready') {
        text += ' Recovering fast: fine to keep adding load.';
      }
      per[i.id] = { level, text, why };
    });

    // Overall tips for the day.
    const hurtRegions = {};
    infos.filter((i) => i.feel === 'sore' || i.feel === 'pain').forEach((i) => (hurtRegions[i.region] = hurtRegions[i.region] || []).push(i));
    Object.keys(hurtRegions).forEach((r) => {
      const list = hurtRegions[r];
      const alts = otherRegions(r);
      tips.push({
        level: list.some((i) => i.feel === 'pain') ? 'stop' : 'rest',
        text: `${REGIONS[r]} recovering (${list.map((i) => `${i.name.toLowerCase()} ${i.feel === 'pain' ? 'in pain' : 'bruised'}`).join(', ')}). ${alts.length ? `Instead of ${REGIONS[r].toLowerCase()}, try ${alts.slice(0, 3).map((a) => a.region.toLowerCase()).join(' or ')}: ${alts.slice(0, 3).map((a) => a.muscles.slice(0, 3).join(', ')).join('; ')}.` : 'Nothing else is fully recovered: a rest day or easy cardio fits best.'}`,
      });
    });
    infos.filter((i) => per[i.id].level === 'reduce' || per[i.id].level === 'slow').forEach((i) => {
      tips.push({ level: per[i.id].level, text: `${i.name}: ${per[i.id].why}` });
    });
    if (!tips.length) {
      const top = ready.slice(0, 4).map((r) => r.name);
      tips.push({ level: 'ready', text: top.length ? `Everything feels fine. Most rested: ${top.join(', ')}.` : 'Nothing marked yet. Tick what you trained and how each muscle feels.' });
    }
    return { infos, per, tips, ready };
  }

  function fmtDays(n) {
    if (n == null) return '–';
    const r = Math.round(n * 10) / 10;
    return `${r} day${r === 1 ? '' : 's'}`;
  }

  // ---------- itch and pain ----------
  /*
   * Day-by-day intensity per body location, for things like psoriasis or
   * eczema (itch) and migraines or joint pain (throbbing).
   *   state.flares = { itch: { 'YYYY-MM-DD': { scalp: 2, ... } }, throb: { ... } }
   * Levels 0 None, 1 Subtle, 2 Annoying, 3 Intense. A flare is a run of
   * days above None; it ends on the first day marked None.
   */
  const LEVELS = ['None', 'Subtle', 'Annoying', 'Intense'];
  const FLARES = [
    {
      id: 'itch',
      name: 'Itch',
      sub: 'For itchy conditions like psoriasis or eczema.',
      noun: 'itch',
      locs: [['scalp', 'Scalp'], ['face', 'Face & neck'], ['armpits', 'Armpits'], ['groin', 'Groin'], ['back', 'Back'], ['torso', 'Chest & belly'], ['arms', 'Arms'], ['hands', 'Hands'], ['legs', 'Legs'], ['feet', 'Feet']],
    },
    {
      id: 'throb',
      name: 'Pain',
      sub: 'For aches like migraines, toothache or inflamed joints.',
      noun: 'pain',
      locs: [['head', 'Head'], ['temples', 'Temples'], ['eyes', 'Behind the eyes'], ['jaw', 'Jaw & teeth'], ['neck', 'Neck'], ['shoulders', 'Shoulders'], ['back', 'Back'], ['abdomen', 'Belly'], ['arms', 'Arms'], ['hands', 'Hands & wrists'], ['legs', 'Legs'], ['knees', 'Knees'], ['feet', 'Feet & ankles']],
    },
  ];
  const flareDef = (id) => FLARES.find((f) => f.id === id);
  function flareStore(kind) {
    const st = S.getState();
    if (!st.flares || typeof st.flares !== 'object') st.flares = {};
    if (!st.flares[kind]) st.flares[kind] = {};
    return st.flares[kind];
  }
  function flareDay(kind, date) {
    return flareStore(kind)[date] || {};
  }
  function setFlare(kind, date, loc, level) {
    const def = flareDef(kind);
    if (!def || !def.locs.some((l) => l[0] === loc)) throw new Error('Unknown place');
    const days = flareStore(kind);
    const d = Object.assign({}, days[date] || {});
    const n = level === '' || level == null ? null : Math.round(Number(level));
    if (n == null || d[loc] === n) delete d[loc];
    else if (n >= 0 && n <= 3) d[loc] = n;
    if (Object.keys(d).length) days[date] = d;
    else delete days[date];
    S.saveNow();
  }
  // Mark every place None for the day (a quick "all clear").
  function clearFlareDay(kind, date) {
    const days = flareStore(kind);
    const d = {};
    flareDef(kind).locs.forEach((l) => (d[l[0]] = 0));
    days[date] = d;
    S.saveNow();
  }
  function flareEpisodes(kind, loc, upTo) {
    const days = flareStore(kind);
    const keys = Object.keys(days).filter((k) => (!upTo || k <= upTo) && days[k][loc] != null).sort();
    const out = [];
    let cur = null;
    keys.forEach((k) => {
      const v = days[k][loc];
      if (v > 0) {
        if (!cur || cur.end) {
          cur = { start: k, last: k, end: null, peak: v, days: null };
          out.push(cur);
        }
        cur.last = k;
        cur.peak = Math.max(cur.peak, v);
      } else if (cur && !cur.end) {
        cur.end = k;
        cur.days = dayDiff(cur.start, k);
      }
    });
    return out;
  }
  // Level for a day: its own mark, or the last mark from up to 2 days before.
  function flareLevel(kind, loc, date) {
    const days = flareStore(kind);
    for (let i = 0; i <= 2; i++) {
      const k = S.addDays(date, -i);
      if (days[k] && days[k][loc] != null) return { v: days[k][loc], from: k };
    }
    return null;
  }
  function flareInfo(kind, date) {
    const def = flareDef(kind);
    const since90 = S.addDays(date, -90);
    const locs = def.locs.map(([id, name]) => {
      const eps = flareEpisodes(kind, id, date);
      const done = eps.filter((e) => e.days != null);
      const open = eps.length && !eps[eps.length - 1].end ? eps[eps.length - 1] : null;
      const lv = flareLevel(kind, id, date);
      const durations = done.map((e) => e.days);
      return {
        id,
        name,
        mark: flareDay(kind, date)[id],
        level: lv ? lv.v : null,
        from: lv ? lv.from : null,
        open,
        openDays: open ? dayDiff(open.start, date) + 1 : null,
        typical: median(durations),
        last: durations.length ? durations[durations.length - 1] : null,
        durations,
        recent: eps.filter((e) => e.start >= since90).length,
        ever: eps.length > 0,
      };
    });
    const tips = [];
    locs.forEach((l) => {
      if (!l.open) return;
      const long = l.typical != null && l.openDays > l.typical + 2;
      if (l.level === 3 && l.openDays >= 3) tips.push({ level: 'stop', text: `${l.name}: intense ${def.noun} for ${l.openDays} days. Worth showing a doctor${kind === 'itch' ? ' or dermatologist' : ''} if it keeps up.` });
      else if (long) tips.push({ level: 'rest', text: `${l.name}: this flare is longer than usual (${l.openDays} days, usually ${fmtDays(l.typical)}).` });
    });
    const flaring = locs.filter((l) => l.level > 0);
    if (!tips.length) {
      tips.push({
        level: flaring.length ? 'rest' : 'ready',
        text: flaring.length ? `${def.name} now: ${flaring.map((l) => `${l.name.toLowerCase()} ${LEVELS[l.level].toLowerCase()}${l.openDays ? ` (day ${l.openDays})` : ''}`).join(', ')}.` : locs.some((l) => l.ever) ? `No ${def.noun} marked right now.` : `Nothing marked yet. Mark places with ${def.noun} each day, and None when it's gone, to time each flare.`,
      });
    }
    if (kind === 'throb' && locs.some((l) => ['head', 'temples', 'eyes'].includes(l.id) && l.mark === 3)) {
      tips.push({ level: 'stop', text: 'A sudden, very bad headache (the worst ever), or one with fever, stiff neck, confusion, weakness or trouble speaking, needs urgent medical help.' });
    }
    return { def, locs, tips };
  }
  // Worst level across places for a day (null when nothing is known).
  function flareWorst(kind, date) {
    let worst = null;
    flareDef(kind).locs.forEach(([id]) => {
      const lv = flareLevel(kind, id, date);
      if (lv && (worst == null || lv.v > worst)) worst = lv.v;
    });
    return worst;
  }
  function flareSince(kind, loc) {
    const days = flareStore(kind);
    return Object.keys(days).filter((k) => (loc ? days[k][loc] != null : Object.keys(days[k]).length)).sort()[0] || null;
  }
  // Worst muscle feeling for a day: 0 painless, 1 bruised, 2 in pain.
  function sorenessWorst(date) {
    const d = gym().days[date];
    if (!d || !d.s || !Object.keys(d.s).length) return null;
    return Math.max.apply(null, Object.values(d.s).map((f) => (f === 'pain' ? 2 : f === 'sore' ? 1 : 0)));
  }
  function sorenessSince() {
    return Object.keys(gym().days).filter((k) => Object.keys(gym().days[k].s || {}).length).sort()[0] || null;
  }

  // Graphs: worst level per tracker and one row per place, as Compare chips.
  function registerGraphs() {
    const St = window.Stats;
    if (!St || !St.BODY || !St.HEALTH_BY_ID) return;
    const add = (m) => {
      if (St.HEALTH_BY_ID[m.id]) return;
      const full = Object.assign({ body: true, unit: '', ref: () => 3 }, m);
      St.BODY.push(full);
      St.HEALTH_BY_ID[m.id] = full;
    };
    add({ id: '__g_sore', key: 'g_sore', title: 'Muscle soreness', get: (k) => sorenessWorst(k), ref: () => 2, fmt: (v) => ['', 'B', 'P'][v] || '', tip: (v) => ['painless', 'bruised', 'in pain'][v], say: (up) => `your muscles tend to be ${up ? 'more' : 'less'} sore`, more: 'more muscle soreness', has: () => !!sorenessSince(), since: () => sorenessSince() });
    FLARES.forEach((f) => {
      const fmt = (v) => (v ? String(v) : '');
      const tip = (v) => LEVELS[v] || '';
      add({ id: `__f_${f.id}`, key: `f_${f.id}`, title: `${f.name} (worst)`, get: (k) => flareWorst(f.id, k), fmt, tip, say: (up) => `${f.noun} tends to be ${up ? 'worse' : 'milder'}`, more: `worse ${f.noun}`, has: () => !!flareSince(f.id), since: () => flareSince(f.id) });
      f.locs.forEach(([loc, name]) => {
        add({ id: `__f_${f.id}_${loc}`, key: `f_${f.id}_${loc}`, title: `${f.name}: ${name.toLowerCase()}`, get: (k) => { const lv = flareLevel(f.id, loc, k); return lv ? lv.v : null; }, fmt, tip, say: (up) => `${f.noun} on the ${name.toLowerCase()} tends to be ${up ? 'worse' : 'milder'}`, more: `worse ${f.noun} (${name.toLowerCase()})`, has: () => !!flareSince(f.id, loc), since: () => flareSince(f.id, loc) });
      });
    });
  }
  registerGraphs();

  // ---------- health standards ----------

  // Choice lists reused by many urine and antibody tests.
  const NEG = [['Negative', 'ideal'], ['Trace', 'normal'], ['Positive', 'improve']];
  const NEG_SCALE = [['Negative', 'ideal'], ['Trace', 'normal'], ['1+', 'improve'], ['2+', 'improve'], ['3+', 'improve']];
  const NONE_FEW = [['None seen', 'ideal'], ['Few', 'normal'], ['Moderate', 'improve'], ['Many', 'improve']];
  const DETECT = [['Not detected', 'ideal'], ['Detected', 'improve']];
  const ANA_TITER = [['Not detected', 'ideal'], ['1:40', 'normal'], ['1:80', 'normal'], ['1:160', 'improve'], ['1:320', 'improve'], ['1:640', 'improve'], ['1:1280 or more', 'improve']];

  const age = (c) => (c.age != null ? c.age : 35);
  const isM = (c) => c.sex === 'm';
  const isF = (c) => c.sex === 'f';
  // Higher is better: ideal at or above n, normal down to b, to improve below.
  const hi = (n, b) => [b, n, null, null];
  // Lower is better: ideal up to n, normal up to b, to improve above.
  const lo = (n, b) => [null, null, n, b];
  const bioAge = (c) => (c.age != null ? [null, null, c.age, c.age + 5] : null);
  const bySex = (m, f) => (c) => (isM(c) ? m : isF(c) ? f : null);

  /*
   * Each metric: k key, n name, u unit, r range (array, {m, f} or function
   * of { age, sex, weight }), and optional:
   *   opts  choice list [[label, class]] (class null = record only)
   *   kind  'time' (enter m:ss, stored as minutes)
   *   alt   other units { unit: factor or fn } -> value in u
   *   dir   'higher' | 'lower' when no range but one way is better
   *   note  short hint shown next to the range
   *   aka   other names, used when reading pasted lab reports
   */
  const VITALS = [
    { k: 'height', n: 'Height', u: 'cm', r: null, alt: { in: 2.54 } },
    { k: 'weight', n: 'Weight', u: 'kg', r: null, alt: { lb: 0.45359 }, note: 'Judged through BMI and body fat' },
    { k: 'bpSys', n: 'Blood pressure (systolic)', u: 'mmHg', r: [90, 100, 120, 129], aka: ['systolic'] },
    { k: 'bpDia', n: 'Blood pressure (diastolic)', u: 'mmHg', r: [55, 60, 79, 84], aka: ['diastolic'] },
    { k: 'bodyFat', n: 'Body fat', u: '%', r: bySex([6, 10, 18, 24], [14, 18, 28, 32])},
    { k: 'bmi', n: 'Body mass index', u: 'kg/m²', r: [18.5, 20, 24.9, 27], aka: ['bmi'], note: 'Filled in from height and weight' },
    { k: 'temp', n: 'Body temperature', u: '°C', r: [35, 36.1, 37.2, 38], alt: { '°F': (x) => ((x - 32) * 5) / 9 } },
    { k: 'boneT', n: 'Bone density T-score', u: 'SD', r: [-2.5, -1, null, null], note: '−1 to −2.5 = osteopenia' },
    { k: 'boneZ', n: 'Bone density Z-score', u: 'SD', r: [-2, -1, null, null] },
    { k: 'hrRecovery', n: 'Heart rate recovery', u: 'bpm drop in 1 min', r: hi(20, 12), aka: ['hrr'] },
    { k: 'hrReserve', n: 'Heart rate reserve', u: 'bpm', r: (c) => { const e = Math.round(208 - 0.7 * age(c) - 70); return hi(e, e - 20); }, note: 'Max heart rate minus resting', aka: ['heart rate reverse'] },
    { k: 'hrv', n: 'HRV (overnight RMSSD)', u: 'ms', r: (c) => { const n = Math.max(20, Math.round(60 - 0.6 * age(c))); return hi(n, Math.round(n * 0.6)); }, aka: ['hrv', 'heart rate variability'] },
    { k: 'vo2max', n: 'VO2 max', u: 'mL/kg/min', r: (c) => { const a = Math.max(0, age(c) - 25); const n = Math.round((isF(c) ? 37.5 - 0.27 * a : 45 - 0.3 * a) * 10) / 10; return hi(n, Math.round((n - 7) * 10) / 10); }, aka: ['vo2'] },
    { k: 'rhr7', n: 'Resting heart rate (7-day average)', u: 'bpm', r: [40, 45, 65, 100], watch: true },
    { k: 'rhr30', n: 'Resting heart rate (30-day average)', u: 'bpm', r: [40, 45, 65, 100], watch: true },
    { k: 'rhr90', n: 'Resting heart rate (90-day average)', u: 'bpm', r: [40, 45, 65, 100], watch: true },
    { k: 'rhrMax', n: 'Resting heart rate, highest (90 days)', u: 'bpm', r: [40, 45, 70, 100], watch: true },
    { k: 'rhrMin', n: 'Resting heart rate, lowest (90 days)', u: 'bpm', r: [35, 40, 60, 90], watch: true },
    { k: 'hrAvg', n: 'Average heart rate (whole day)', u: 'bpm', r: [null, 45, 80, 95] },
    { k: 'spo2', n: 'Oxygen saturation (SpO2)', u: '%', r: [94, 96, null, null], aka: ['oxygen saturation', 'spo2', 'o2 sats'] },
    { k: 'respRate', n: 'Respiratory rate', u: 'breaths/min', r: [10, 12, 18, 20], aka: ['respiratory rate', 'rr'] },
  ];

  const BIOMARKERS = [
    { k: 'agRatio', n: 'A/G ratio', u: 'ratio', r: [0.8, 1, 2.5, 3], aka: ['albumin/globulin ratio'] },
    { k: 'aaEpa', n: 'AA/EPA ratio', u: 'ratio', r: lo(11, 20), aka: ['arachidonic acid/epa ratio'] },
    { k: 'abo', n: 'ABO grouping', u: '', opts: [['A', null], ['B', null], ['AB', null], ['O', null]], aka: ['blood type', 'abo group'] },
    { k: 'acr', n: 'ACR (urine albumin/creatinine)', u: 'mg/g', r: lo(30, 300), aka: ['albumin/creatinine ratio', 'microalbumin/creatinine ratio'] },
    { k: 'albumin', n: 'Albumin, serum', u: 'g/dL', r: [3, 3.6, 5.1, 5.5], alt: { 'g/L': 0.1 }, aka: ['albumin'] },
    { k: 'albuminUrine', n: 'Albumin, urine', u: 'mg/L', r: lo(20, 200), aka: ['microalbumin', 'albumin urine'] },
    { k: 'alp', n: 'ALP', u: 'U/L', r: [20, 36, 130, 200], aka: ['alkaline phosphatase'] },
    { k: 'alt', n: 'ALT', u: 'U/L', r: bySex(lo(25, 45), lo(20, 35)), aka: ['alanine aminotransferase', 'sgpt'] },
    { k: 'amh', n: 'AMH', u: 'ng/mL', r: (c) => (isF(c) ? [0.3, 1, 6, 10] : null), note: 'Ovarian reserve; falls with age', aka: ['anti-mullerian hormone', 'anti-müllerian hormone'] },
    { k: 'amylase', n: 'Amylase', u: 'U/L', r: [10, 21, 101, 300] },
    { k: 'ana', n: 'ANA by IFA (screen)', u: '', opts: [['Negative', 'ideal'], ['Positive', 'normal']], note: 'Positive: look at titer and pattern with a doctor', aka: ['ana screen', 'ana by ifa rfx titer/pattern', 'antinuclear antibodies'] },
    { k: 'anaCentromere', n: 'ANA centromere pattern', u: 'titer', opts: ANA_TITER },
    { k: 'anaHomogeneous', n: 'ANA homogeneous pattern', u: 'titer', opts: ANA_TITER, aka: ['ana hemogeneous pattern'] },
    { k: 'anaNuclearDot', n: 'ANA nuclear dot pattern', u: 'titer', opts: ANA_TITER },
    { k: 'anaNucleolar', n: 'ANA nucleolar pattern', u: 'titer', opts: ANA_TITER },
    { k: 'anaSpeckled', n: 'ANA speckled pattern', u: 'titer', opts: ANA_TITER },
    { k: 'anaSpindle', n: 'ANA spindle apparatus pattern', u: 'titer', opts: ANA_TITER },
    { k: 'apoA1', n: 'Apolipoprotein A1', u: 'mg/dL', r: bySex(hi(115, 94), hi(125, 101)), alt: { 'g/L': 100 }, aka: ['apo a1', 'apoa1'] },
    { k: 'apoB', n: 'Apolipoprotein B', u: 'mg/dL', r: lo(80, 110), alt: { 'g/L': 100 }, aka: ['apo b', 'apob'] },
    { k: 'aa', n: 'Arachidonic acid', u: '% of fatty acids', r: [5, 8.6, 15.6, 20] },
    { k: 'ast', n: 'AST', u: 'U/L', r: bySex(lo(25, 40), lo(22, 35)), aka: ['aspartate aminotransferase', 'sgot'] },
    { k: 'basoPct', n: 'Basophil %', u: '%', pair: 'basoCount', r: lo(2, 3), aka: ['basophils %', 'basophils'] },
    { k: 'basoCount', n: 'Basophil count', u: 'cells/µL', alt: { '×10⁹/L': 1000 }, r: lo(200, 300), aka: ['absolute basophils'] },
    { k: 'bili', n: 'Bilirubin, total', u: 'mg/dL', r: lo(1, 1.5), alt: { 'µmol/L': 0.05848 }, aka: ['bilirubin', 'bilirubin total', 'total bilirubin'] },
    { k: 'biliUrine', n: 'Bilirubin, urine', u: '', opts: NEG },
    { k: 'ageBlood', n: 'Blood age', u: 'years', r: bioAge, note: 'Ideal = at or below your age' },
    { k: 'ageBrain', n: 'Brain age', u: 'years', r: bioAge },
    { k: 'bun', n: 'BUN', u: 'mg/dL', r: [5, 7, 25, 35], alt: { 'mmol/L': 2.801, 'mmol/L urea': 2.801 }, aka: ['urea', 'urea nitrogen', 'blood urea nitrogen'] },
    { k: 'bunCreat', n: 'BUN/creatinine ratio', u: 'ratio', r: [4, 6, 22, 30] },
    { k: 'calcium', n: 'Calcium', u: 'mg/dL', r: [8, 8.6, 10.3, 11], alt: { 'mmol/L': 4.008 } },
    { k: 'calcAdj', n: 'Calcium (albumin adjusted)', u: 'mg/dL', r: [8, 8.6, 10.3, 11], alt: { 'mmol/L': 4.008 }, aka: ['adjusted calcium', 'calcium (albumin adjusted)', 'corrected calcium'] },
    { k: 'phosphate', n: 'Phosphate', u: 'mg/dL', r: [2.3, 2.8, 4.0, 4.6], alt: { 'mmol/L': 3.097 }, aka: ['phosphate', 'phosphorus'] },
    { k: 'co2', n: 'Carbon dioxide, total', u: 'mmol/L', r: [18, 20, 32, 35], aka: ['bicarbonate', 'co2'] },
    { k: 'chloride', n: 'Chloride', u: 'mmol/L', r: [95, 98, 110, 115] },
    { k: 'chol', n: 'Cholesterol, total', u: 'mg/dL', r: lo(180, 199), alt: { 'mmol/L': 38.67 }, aka: ['cholesterol', 'total cholesterol', 'cholesterol total'] },
    { k: 'cortisol', n: 'Cortisol, total (LC/MS, morning)', u: 'µg/dL', r: [2, 4, 22, 30], alt: { 'nmol/L': 0.03625 }, aka: ['cortisol', 'chortisol total lc/ms', 'cortisol total lc/ms'] },
    { k: 'creat', n: 'Creatinine, serum', u: 'mg/dL', r: bySex([0.5, 0.6, 1.26, 1.5], [0.4, 0.5, 1.0, 1.3]), alt: { 'µmol/L': 1 / 88.4 }, aka: ['creatinine (enzymatic)', 'creatinine', 'creatine serum', 'creatinine serum'] },
    { k: 'creatUrine', n: 'Creatinine, urine', u: 'mg/dL', r: [null, 20, 320, null], aka: ['creatine urine', 'creatinine urine'] },
    { k: 'crystalType', n: 'Crystal type, urine', u: '', opts: [['None seen', 'ideal'], ['Amorphous', 'ideal'], ['Calcium oxalate', 'normal'], ['Uric acid', 'normal'], ['Triple phosphate', 'normal'], ['Cystine', 'improve'], ['Other', 'normal']] },
    { k: 'crystals', n: 'Crystals, urine', u: '', opts: NONE_FEW },
    { k: 'dha', n: 'DHA', u: '% of fatty acids', r: hi(2, 1.4), aka: ['docosahexaenoic acid'] },
    { k: 'dheas', n: 'DHEA-S', u: 'µg/dL', r: (c) => { const f = Math.max(0.4, 1 - Math.max(0, age(c) - 30) * 0.015); return isF(c) ? [Math.round(35 * f), Math.round(57 * f), 350, 500] : isM(c) ? [Math.round(70 * f), Math.round(100 * f), 500, 700] : null; }, aka: ['dhea sulfate', 'dhea-sulfate'] },
    { k: 'dpa', n: 'DPA', u: '% of fatty acids', r: hi(0.8, 0.5), aka: ['docosapentaenoic acid'] },
    { k: 'egfr', n: 'eGFR', u: 'mL/min/1.73m²', alt: { 'mL/min': 1 }, r: hi(90, 60) },
    { k: 'eosPct', n: 'Eosinophil %', u: '%', pair: 'eosCount', r: lo(6, 10), aka: ['eosinophils %', 'eosinophils'] },
    { k: 'eosCount', n: 'Eosinophil count', u: 'cells/µL', alt: { '×10⁹/L': 1000 }, r: lo(300, 500), aka: ['absolute eosinophils'] },
    { k: 'epa', n: 'EPA', u: '% of fatty acids', r: hi(0.5, 0.2), aka: ['eicosapentaenoic acid'] },
    { k: 'epaDpaDha', n: 'EPA+DPA+DHA', u: '% of fatty acids', r: hi(6, 4) },
    { k: 'epiNonRenal', n: 'Epithelial cells (non-renal), urine', u: '/HPF', r: lo(5, 15), aka: ['squamous epithelial cells', 'epithelial cells (non renal)'] },
    { k: 'epiRenal', n: 'Epithelial cells (renal), urine', u: '/HPF', r: lo(2, 5), aka: ['renal epithelial cells', 'epithelial cells (renal)'] },
    { k: 'estradiol', n: 'Estradiol', u: 'pg/mL', r: bySex([5, 10, 40, 60], [null, 15, 350, null]), alt: { 'pmol/L': 0.2724 }, note: 'Women: varies with the cycle', aka: ['oestradiol', 'e2'] },
    { k: 'ferritin', n: 'Ferritin', u: 'ng/mL', r: bySex([30, 50, 150, 400], [15, 40, 120, 200]), alt: { 'µg/L': 1 } },
    { k: 'folate', n: 'Folate, serum', u: 'ng/mL', r: hi(5.4, 3), alt: { 'nmol/L': 0.4413 }, aka: ['folate', 'folic acid'] },
    { k: 'freeT', n: 'Free testosterone', u: 'pg/mL', r: bySex([35, 46, 224, 300], [null, 0.2, 5, 8]), alt: { 'pmol/L': 0.2884, 'nmol/L': 288.4 }, aka: ['free testostrone', 'testosterone free'] },
    { k: 'fsh', n: 'FSH', u: 'mIU/mL', r: bySex([null, 1.4, 12.8, 20], [null, 1.5, 12.5, 30]), aka: ['follicle stimulating hormone'] },
    { k: 'ggt', n: 'GGT', u: 'U/L', r: bySex(lo(25, 60), lo(20, 40)), aka: ['gamma-glutamyl transferase', 'gamma gt'] },
    { k: 'globulin', n: 'Globulin, total', u: 'g/dL', alt: { 'g/L': 0.1 }, r: [1.5, 1.9, 3.7, 4.5], aka: ['globulin'] },
    { k: 'glucose', n: 'Glucose (fasting)', u: 'mg/dL', r: [65, 72, 90, 99], alt: { 'mmol/L': 18.016 }, aka: ['glucose', 'fasting glucose'] },
    { k: 'glucoseUrine', n: 'Glucose, urine', u: '', opts: NEG },
    { k: 'granCast', n: 'Granular cast, urine', u: '/LPF', opts: [['None seen', 'ideal'], ['Few', 'normal'], ['Many', 'improve']], aka: ['granular casts'] },
    { k: 'hba1c', n: 'HbA1c', u: '%', r: lo(5.4, 5.6), alt: { 'mmol/mol': (x) => 0.0915 * x + 2.15 }, aka: ['hemoglobin a1c', 'a1c', 'haemoglobin a1c'] },
    { k: 'hdl', n: 'HDL-C', u: 'mg/dL', r: bySex(hi(50, 40), hi(60, 50)), alt: { 'mmol/L': 38.67 }, aka: ['cholesterol (hdl)', 'hdl-c', 'hdl cholesterol (direct)', 'hdl cholesterol', 'hdl'] },
    { k: 'cholHdl', n: 'Cholesterol/HDL ratio', u: 'ratio', r: lo(3.5, 4.5), aka: ['cholesterol (total/hdl)', 'total/hdl ratio', 'chol/hdl ratio', 'tc/hdl', 'total cholesterol/hdl ratio'] },
    { k: 'hdlP', n: 'HDL-P (total)', u: 'µmol/L', r: hi(30.5, 24), aka: ['hdl particle number', 'hdl-p'] },
    { k: 'hrLab', n: 'Heart rate (at test)', u: 'bpm', r: [40, 50, 85, 100], aka: ['heart rate', 'pulse'] },
    { k: 'tropT', n: 'hs-Troponin T', u: 'ng/L', r: lo(10, 14), note: 'Heart muscle damage marker', aka: ['hs troponin t', 'high sensitivity troponin t', 'troponin t'] },
    { k: 'ttgIga', n: 'Coeliac antibodies (tTG IgA)', u: 'U/mL', r: lo(7, 15), aka: ['ttg iga ab', 'ttg iga', 'tissue transglutaminase iga'] },
    { k: 'igaTotal', n: 'IgA (total)', u: 'g/L', r: [0.7, 1.0, 3.5, 4.0], aka: ['iga', 'immunoglobulin a'] },
    { k: 'hct', n: 'Hematocrit', u: '%', alt: { 'L/L': 100 }, frac: 'L/L', r: bySex([35, 38.5, 50, 54], [32, 35, 45, 49]), aka: ['haematocrit', 'hct'] },
    { k: 'hgb', n: 'Hemoglobin', u: 'g/dL', r: bySex([12, 13.2, 17.1, 18.5], [10.5, 11.7, 15.5, 17]), alt: { 'g/L': 0.1 }, aka: ['haemoglobin', 'hgb'] },
    { k: 'hcy', n: 'Homocysteine', u: 'µmol/L', r: lo(8, 12), aka: ['homocyst(e)ine', 'homocystine'] },
    { k: 'ageHormone', n: 'Hormone age', u: 'years', r: bioAge },
    { k: 'hscrp', n: 'hs-CRP', u: 'mg/L', r: lo(1, 3), aka: ['high sensitivity crp', 'hs crp', 'crp (high sensitivity)'] },
    { k: 'crp', n: 'CRP (standard)', u: 'mg/L', r: lo(1, 5), note: 'Standard CRP; less sensitive than hs-CRP', aka: ['crp', 'c-reactive protein'] },
    { k: 'igf1', n: 'IGF-1', u: 'ng/mL', r: (c) => { const f = Math.max(0.5, 1 - Math.max(0, age(c) - 30) * 0.012); return [Math.round(60 * f), Math.round(90 * f), Math.round(300 * f), Math.round(400 * f)]; }, note: 'Falls with age', aka: ['insulin-like growth factor 1', 'igf 1'] },
    { k: 'igPct', n: 'Immature granulocyte %', u: '%', pair: 'igCount', r: lo(0.5, 2), aka: ['immature granulocytes %', 'immature granulocytes'] },
    { k: 'igCount', n: 'Immature granulocyte count', u: 'cells/µL', alt: { '×10⁹/L': 1000 }, r: lo(100, 300), aka: ['absolute immature granulocytes'] },
    { k: 'ageImmune', n: 'Immune system age', u: 'years', r: bioAge },
    { k: 'ageInflam', n: 'Inflammation age', u: 'years', r: bioAge },
    { k: 'insulin', n: 'Insulin (fasting)', u: 'µIU/mL', r: [2, 3, 8, 20], alt: { 'pmol/L': 0.144 }, aka: ['insulin'] },
    { k: 'il6', n: 'Interleukin-6', u: 'pg/mL', r: lo(2, 5), aka: ['il-6', 'il6'] },
    { k: 'iron', n: 'Iron', u: 'µg/dL', r: [30, 50, 180, 250], alt: { 'µmol/L': 5.585 }, aka: ['iron total', 'serum iron'] },
    { k: 'tibc', n: 'Iron binding capacity (TIBC)', u: 'µg/dL', r: [200, 250, 425, 500], alt: { 'µmol/L': 5.585 }, aka: ['iron binding capacity', 'tibc', 'total iron binding capacity'] },
    { k: 'ageKidney', n: 'Kidney age', u: 'years', r: bioAge },
    { k: 'largeHdlP', n: 'Large HDL-P', u: 'µmol/L', r: hi(4.8, 3) },
    { k: 'largeVldlP', n: 'Large VLDL-P', u: 'nmol/L', r: lo(2.7, 6) },
    { k: 'ldlPattern', n: 'LDL pattern', u: '', opts: [['A', 'ideal'], ['A/B', 'normal'], ['B', 'improve']] },
    { k: 'ldlPeak', n: 'LDL peak size', u: 'Å', r: hi(222.9, 218) },
    { k: 'ldlSize', n: 'LDL size', u: 'nm', r: hi(20.5, 20.2) },
    { k: 'ldl', n: 'LDL-C', u: 'mg/dL', r: lo(99, 129), alt: { 'mmol/L': 38.67 }, aka: ['cholesterol (ldl) (calculated)', 'cholesterol (ldl)', 'ldl (calculated)', 'ldl cholesterol (calculated)', 'ldl cholesterol', 'ldl'] },
    { k: 'ldlP', n: 'LDL-P', u: 'nmol/L', r: lo(1000, 1600), aka: ['ldl particle number'] },
    { k: 'lead', n: 'Lead', u: 'µg/dL', r: lo(3.5, 10), aka: ['lead blood'] },
    { k: 'leptin', n: 'Leptin', u: 'ng/mL', r: bySex([null, 0.5, 10, 20], [null, 2, 25, 40]) },
    { k: 'la', n: 'Linoleic acid', u: '% of fatty acids', r: [15, 18.6, 29.5, 33] },
    { k: 'lipase', n: 'Lipase', u: 'U/L', r: [null, 7, 60, 180] },
    { k: 'lpa', n: 'Lipoprotein (a)', u: 'nmol/L', r: lo(75, 125), alt: { 'mg/dL': 2.15 }, note: 'Mostly genetic', aka: ['lp(a)', 'lipoprotein(a)', 'lpa'] },
    { k: 'ageLiver', n: 'Liver age', u: 'years', r: bioAge },
    { k: 'lpir', n: 'LP-IR score', u: 'score', r: lo(45, 63), aka: ['lpir'] },
    { k: 'ageLung', n: 'Lung age', u: 'years', r: bioAge },
    { k: 'lh', n: 'Luteinizing hormone', u: 'mIU/mL', alt: { 'IU/L': 1 }, r: bySex([null, 1.5, 9.3, 15], [null, 1.9, 12.5, 30]), aka: ['lh'] },
    { k: 'lymphCount', n: 'Lymphocyte count', u: 'cells/µL', alt: { '×10⁹/L': 1000 }, r: [600, 850, 3900, 5000], aka: ['lymphocytes count', 'absolute lymphocytes', 'lymphocytes'] },
    { k: 'magnesium', n: 'Magnesium', u: 'mg/dL', r: [1.4, 1.8, 2.5, 3], alt: { 'mmol/L': 2.431 } },
    { k: 'mch', n: 'MCH', u: 'pg', r: [25, 27, 33, 35] },
    { k: 'mchc', n: 'MCHC', u: 'g/dL', alt: { 'g/L': 0.1 }, r: [30, 32, 36, 37] },
    { k: 'mcv', n: 'MCV', u: 'fL', r: [75, 80, 100, 105] },
    { k: 'medLdlP', n: 'Medium LDL-P', u: 'nmol/L', r: lo(215, 400), aka: ['medium ldl-p'] },
    { k: 'mercury', n: 'Mercury', u: 'µg/L', r: lo(5, 10), aka: ['murcury', 'mercury blood'] },
    { k: 'ageMetabolic', n: 'Metabolic age', u: 'years', r: bioAge },
    { k: 'mp10', n: 'Microplastics (<10 µm)', u: 'particles/mL', r: null, dir: 'lower', note: 'No standard range yet; lower is better' },
    { k: 'mp30', n: 'Microplastics (10–30 µm)', u: 'particles/mL', r: null, dir: 'lower' },
    { k: 'mp70', n: 'Microplastics (30–70 µm)', u: 'particles/mL', r: null, dir: 'lower' },
    { k: 'mpTotal', n: 'Microplastics, total', u: 'particles/mL', r: null, dir: 'lower', aka: ['microplastics total'] },
    { k: 'mma', n: 'MMA (methylmalonic acid)', u: 'nmol/L', r: lo(318, 400), aka: ['mma', 'methylmalonic acid'] },
    { k: 'monoPct', n: 'Monocyte %', u: '%', pair: 'monoCount', r: [1, 2, 11, 15], aka: ['monocytes %', 'monocytes'] },
    { k: 'monoCount', n: 'Monocyte count', u: 'cells/µL', alt: { '×10⁹/L': 1000 }, r: [100, 200, 950, 1300], aka: ['absolute monocytes'] },
    { k: 'mpv', n: 'MPV', u: 'fL', r: [6.5, 7.5, 12.5, 13.5] },
    { k: 'ageMsk', n: 'Musculoskeletal age', u: 'years', r: bioAge },
    { k: 'nad', n: 'NAD+', u: 'µM', r: hi(40, 25), aka: ['nad'] },
    { k: 'neutPct', n: 'Neutrophil %', u: '%', pair: 'neutCount', r: [35, 40, 75, 80], aka: ['neutrophils %', 'neutrophils'] },
    { k: 'neutCount', n: 'Neutrophil count', u: 'cells/µL', alt: { '×10⁹/L': 1000 }, r: [1000, 1500, 7800, 10000], aka: ['absolute neutrophils'] },
    { k: 'nitrite', n: 'Nitrite, urine', u: '', opts: [['Negative', 'ideal'], ['Positive', 'improve']], aka: ['nitrate urine', 'nitrite'] },
    { k: 'nonHdl', n: 'Non-HDL cholesterol', u: 'mg/dL', r: lo(129, 159), alt: { 'mmol/L': 38.67 }, aka: ['non hdl cholesterol'] },
    { k: 'nrbc', n: 'NRBC', u: '%', r: lo(0, 0.5), aka: ['nucleated red blood cells'] },
    { k: 'nrbcAbs', n: 'NRBC (absolute)', u: 'cells/µL', alt: { '×10⁹/L': 1000 }, r: lo(0, 50) },
    { k: 'occultUrine', n: 'Occult blood, urine', u: '', opts: NEG, aka: ['blood urine', 'occult blood'] },
    { k: 'omega3', n: 'Omega-3 total', u: '% of fatty acids', r: hi(6, 4), aka: ['omega-3 total', 'omega 3'] },
    { k: 'omega6', n: 'Omega-6 total', u: '% of fatty acids', r: [20, 26, 40, 45], aka: ['omega-6 total', 'omega 6'] },
    { k: 'o6o3', n: 'Omega-6/omega-3 ratio', u: 'ratio', r: lo(6, 11) },
    { k: 'omegaCheck', n: 'OmegaCheck™', u: '% by wt', r: hi(5.5, 3.8), aka: ['omegacheck', 'omega check'] },
    { k: 'phUrine', n: 'pH, urine', u: '', r: [4.5, 5, 8, 8.5], aka: ['ph'] },
    { k: 'plt', n: 'Platelet count', u: '×10³/µL', alt: { '×10⁹/L': 1 }, r: [100, 140, 400, 500], aka: ['platelet count', 'platelets', 'platelets'] },
    { k: 'potassium', n: 'Potassium', u: 'mmol/L', r: [3.2, 3.5, 5.3, 5.8] },
    { k: 'progesterone', n: 'Progesterone', u: 'ng/mL', r: (c) => (isM(c) ? lo(1, 2) : null), note: 'Women: depends on cycle day', alt: { 'nmol/L': 0.3145 } },
    { k: 'prolactin', n: 'Prolactin', u: 'ng/mL', alt: { 'mIU/L': 0.0472 }, r: bySex([null, 2, 18, 30], [null, 3, 30, 50]) },
    { k: 'protein', n: 'Protein, total', u: 'g/dL', r: [5.5, 6.1, 8.1, 8.8], alt: { 'g/L': 0.1 }, aka: ['protein', 'total protein', 'protein total'] },
    { k: 'proteinUrine', n: 'Protein, urine', u: '', opts: NEG_SCALE },
    { k: 'psaFreePct', n: 'PSA, % free', u: '%', r: (c) => (isF(c) ? null : hi(25, 10)), note: 'Matters when total PSA is raised', aka: ['psa % free', 'percent free psa'] },
    { k: 'psaFree', n: 'PSA, free', u: 'ng/mL', r: null, aka: ['psa free', 'free psa'] },
    { k: 'psa', n: 'PSA, total', u: 'ng/mL', r: (c) => { if (isF(c)) return null; const a = age(c); const n = a < 50 ? 2.5 : a < 60 ? 3.5 : a < 70 ? 4.5 : 6.5; return lo(n, 10); }, aka: ['psa total', 'prostate specific antigen'] },
    { k: 'rbc', n: 'RBC count', u: '×10⁶/µL', alt: { '×10¹²/L': 1 }, r: bySex([3.9, 4.2, 5.8, 6.2], [3.5, 3.8, 5.1, 5.6]), aka: ['red cell count', 'rcc', 'red blood cell count', 'rbc'] },
    { k: 'rbcUrine', n: 'RBC, urine', u: '/HPF', r: lo(2, 10) },
    { k: 'rdw', n: 'RDW', u: '%', r: [10, 11, 14.5, 16] },
    { k: 'rh', n: 'Rh factor', u: '', opts: [['Positive', null], ['Negative', null]], aka: ['rh type'] },
    { k: 'rf', n: 'Rheumatoid factor', u: 'IU/mL', r: lo(14, 30), aka: ['rf'] },
    { k: 'shbg', n: 'SHBG', u: 'nmol/L', r: bySex([7, 10, 50, 70], [10, 17, 124, 150]), aka: ['sex hormone binding globulin'] },
    { k: 'smallLdlP', n: 'Small LDL-P', u: 'nmol/L', r: lo(527, 900) },
    { k: 'sodium', n: 'Sodium', u: 'mmol/L', r: [130, 135, 146, 150] },
    { k: 'sg', n: 'Specific gravity, urine', u: '', r: [null, 1.005, 1.03, 1.035], aka: ['specific gravity'] },
    { k: 'paceAging', n: 'Speed of aging (DunedinPACE)', u: 'years per year', r: lo(1, 1.15), aka: ['speed of aging', 'dunedinpace'] },
    { k: 'symphonyAge', n: 'SymphonyAge', u: 'years', r: bioAge },
    { k: 't4free', n: 'T4, free', u: 'ng/dL', r: [0.6, 0.8, 1.8, 2.2], alt: { 'pmol/L': 0.0777 }, aka: ['free t4', 't4 free', 'ft4'] },
    { k: 'telomere', n: 'Telomere length', u: 'kb', r: null, dir: 'higher', note: 'Lab reports compare it with your age' },
    { k: 'tgab', n: 'TgAb (thyroglobulin antibodies)', u: 'IU/mL', r: lo(1, 4), aka: ['tgab', 'thyroglobulin antibodies'] },
    { k: 'totalT', n: 'Testosterone, total', u: 'ng/dL', r: bySex([200, 300, 1000, 1200], [null, 2, 45, 70]), alt: { 'nmol/L': 28.84 }, aka: ['total testostrone', 'total testosterone', 'testosterone'] },
    { k: 'tpoab', n: 'TPOAb (thyroid peroxidase antibodies)', u: 'IU/mL', r: lo(9, 35), aka: ['tpoab', 'tpo antibodies'] },
    { k: 'tsat', n: 'Transferrin saturation', u: '%', alt: { fraction: 100 }, frac: 'fraction', r: [15, 20, 48, 60], aka: ['% saturation', 'iron saturation'] },
    { k: 'transferrin', n: 'Transferrin', u: 'mg/dL', alt: { 'g/L': 100 }, r: [170, 200, 320, 340], aka: ['transferrin'] },
    { k: 'trichUrine', n: 'Trichomonas, urine', u: '', opts: DETECT },
    { k: 'tg', n: 'Triglycerides', u: 'mg/dL', r: lo(100, 149), alt: { 'mmol/L': 88.57 }, aka: ['triglyceride', 'triglycerides'] },
    { k: 't3free', n: 'T3, free (triiodothyronine)', u: 'pg/mL', r: [2, 2.3, 4.2, 5], alt: { 'pmol/L': 0.651 }, aka: ['free t3', 'triiodothyrine (t3) free', 't3 free', 'ft3'] },
    { k: 'tsh', n: 'TSH', u: 'mIU/L', r: [0.4, 1, 2.5, 4.5], aka: ['tsh', 'thyroid stimulating hormone'] },
    { k: 'uibc', n: 'UIBC', u: 'µg/dL', r: [80, 111, 343, 400], aka: ['unsaturated iron binding capacity'] },
    { k: 'uric', n: 'Uric acid', u: 'mg/dL', r: bySex([2.5, 3.5, 6, 7.2], [2, 2.5, 5, 6]), alt: { 'µmol/L': 0.0168, 'mmol/L': 16.81 }, aka: ['urate', 'uric acid'] },
    { k: 'bacteriaUrine', n: 'Urinary bacteria', u: '', opts: NONE_FEW, aka: ['bacteria urine', 'bacteria'] },
    { k: 'castType', n: 'Urinary cast type', u: '', opts: [['None seen', 'ideal'], ['Hyaline', 'ideal'], ['Granular', 'normal'], ['Waxy', 'improve'], ['RBC', 'improve'], ['WBC', 'improve'], ['Other', 'normal']], aka: ['cast type'] },
    { k: 'casts', n: 'Urinary casts', u: '/LPF', opts: [['None seen', 'ideal'], ['0–2 hyaline', 'ideal'], ['Few', 'normal'], ['Many', 'improve']], aka: ['casts'] },
    { k: 'mucus', n: 'Urinary mucus threads', u: '', opts: [['None seen', 'ideal'], ['Few', 'ideal'], ['Moderate', 'normal'], ['Many', 'normal']], aka: ['mucus threads', 'mucus'] },
    { k: 'urineAppearance', n: 'Urine appearance', u: '', opts: [['Clear', 'ideal'], ['Slightly cloudy', 'normal'], ['Cloudy', 'normal'], ['Turbid', 'improve']], aka: ['appearance'] },
    { k: 'urineColor', n: 'Urine color', u: '', opts: [['Pale yellow', 'ideal'], ['Yellow', 'ideal'], ['Dark yellow', 'normal'], ['Amber', 'normal'], ['Orange', 'normal'], ['Red', 'improve'], ['Brown', 'improve'], ['Other', 'normal']], aka: ['color', 'colour'] },
    { k: 'ketonesUrine', n: 'Urine ketones', u: '', opts: [['Negative', 'ideal'], ['Trace', 'normal'], ['Small', 'normal'], ['Moderate', 'improve'], ['Large', 'improve']], aka: ['ketones'] },
    { k: 'urobilinogen', n: 'Urobilinogen (semi-quantitative)', u: 'mg/dL', r: lo(1, 2), aka: ['urobilinogen'] },
    { k: 'b12', n: 'Vitamin B12', u: 'pg/mL', r: [200, 400, 1100, 1500], alt: { 'pmol/L': 1.355 }, aka: ['b12', 'cobalamin'] },
    { k: 'vitD', n: 'Vitamin D', u: 'ng/mL', r: [30, 40, 60, 100], alt: { 'nmol/L': 0.4006 } },
    { k: 'vitD25', n: 'Vitamin D, 25-hydroxy', u: 'ng/mL', r: [30, 40, 60, 100], alt: { 'nmol/L': 0.4006 }, aka: ['vitamin d 25-hydroxy', '25-oh vitamin d', '25-hydroxyvitamin d'] },
    { k: 'vldlSize', n: 'VLDL size', u: 'nm', r: lo(46.6, 55) },
    { k: 'wbc', n: 'WBC count', u: '×10³/µL', alt: { '×10⁹/L': 1 }, r: [3, 3.8, 10.8, 13], aka: ['white cell count', 'wcc', 'white blood cells', 'white blood cell count', 'wbc'] },
    { k: 'wbcEsterase', n: 'WBC esterase, urine', u: '', opts: NEG_SCALE, aka: ['leukocyte esterase'] },
    { k: 'wbcUrine', n: 'WBC, urine', u: '/HPF', r: lo(5, 10) },
    { k: 'yeastUrine', n: 'Yeast, urine', u: '', opts: [['None seen', 'ideal'], ['Present', 'normal']], aka: ['yeast'] },
    { k: 'syphilis', n: 'Syphilis serology (EIA)', u: '', opts: [['Nonreactive', 'ideal'], ['Equivocal', 'improve'], ['Reactive', 'improve']], aka: ['syphilis eia', 'syphilis serology', 'treponemal antibodies'] },
    { k: 'hiv', n: 'HIV 1 + 2 (antigen/antibody)', u: '', opts: [['Not detected', 'ideal'], ['Detected', 'improve']], aka: ['hiv (1 + 2) ag.ab.', 'hiv (1 + 2) ag ab', 'hiv ag/ab', 'hiv'] },
    { k: 'chlamydia', n: 'Chlamydia (C. trachomatis NAAT)', u: '', opts: [['Not detected', 'ideal'], ['Detected', 'improve']], aka: ['c. trachomatis dna (naat)', 'c. trachomatis', 'chlamydia trachomatis'] },
    { k: 'gonorrhoea', n: 'Gonorrhoea (N. gonorrhoeae NAAT)', u: '', opts: [['Not detected', 'ideal'], ['Detected', 'improve']], aka: ['n. gonorrhoeae dna (naat)', 'n. gonorrhoeae', 'gonorrhea'] },
    { k: 'fungalMicro', n: 'Fungal microscopy', u: '', opts: [['No fungal elements seen', 'ideal'], ['Fungal elements seen', 'improve']], aka: ['fungal microscopy'] },
    { k: 'fungalCulture', n: 'Fungal culture', u: '', opts: [['No pathogenic fungi isolated', 'ideal'], ['Pathogenic fungi isolated', 'improve']], aka: ['fungal culture'] },
    { k: 'spt_soy', n: 'Skin prick test: Soy', u: 'mm wheal', r: [null, null, 2.9, null], note: '3 mm or more suggests allergy (IgE)', aka: ['soyabean'] },
    { k: 'spt_milk', n: 'Skin prick test: Cow’s milk', u: 'mm wheal', r: [null, null, 2.9, null], note: '3 mm or more suggests allergy (IgE)', aka: ['cows milk (whole)'] },
    { k: 'spt_egg', n: 'Skin prick test: Egg white', u: 'mm wheal', r: [null, null, 2.9, null], note: '3 mm or more suggests allergy (IgE)', aka: ['egg white'] },
    { k: 'spt_peanut', n: 'Skin prick test: Peanut', u: 'mm wheal', r: [null, null, 2.9, null], note: '3 mm or more suggests allergy (IgE)', aka: ['peanut'] },
    { k: 'spt_wheat', n: 'Skin prick test: Wheat', u: 'mm wheal', r: [null, null, 2.9, null], note: '3 mm or more suggests allergy (IgE)', aka: ['wheat'] },
    { k: 'spt_shrimp', n: 'Skin prick test: Shrimp', u: 'mm wheal', r: [null, null, 2.9, null], note: '3 mm or more suggests allergy (IgE)', aka: ['shrimp'] },
    { k: 'spt_fish', n: 'Skin prick test: Fish mix', u: 'mm wheal', r: [null, null, 2.9, null], note: '3 mm or more suggests allergy (IgE)', aka: ['fish mix'] },
    { k: 'zinc', n: 'Zinc', u: 'µg/dL', r: [50, 60, 130, 150], alt: { 'µmol/L': 6.54 } },
    { k: 'phenoAge', n: 'PhenoAge', u: 'years', r: bioAge, aka: ['phenoage', 'phenotypic age'] },
  ];

  // Body-weight based strength norms need a weight.
  const xBw = (mHi, mLo, fHi, fLo) => (c) => {
    if (!c.weight || !c.sex) return null;
    const [n, b] = isF(c) ? [fHi, fLo] : [mHi, mLo];
    return hi(Math.round(c.weight * n), Math.round(c.weight * b));
  };
  const FITNESS = [
    { k: 'chairStand', n: 'Chair stand test (30 s)', u: 'reps', r: (c) => { const n = Math.max(12, Math.round(22 - 0.2 * Math.max(0, age(c) - 30))); return hi(n, n - 4); } },
    { k: 'pushups', n: 'Continuous push-ups', u: 'reps', r: (c) => { const a = Math.max(0, age(c) - 25); const n = Math.round(isF(c) ? Math.max(8, 20 - 0.3 * a) : Math.max(10, 29 - 0.45 * a)); return hi(n, Math.round(n / 2)); }, aka: ['continuous pushups', 'pushups', 'push-ups'] },
    { k: 'deadHang', n: 'Dead hang', u: 's', r: (c) => (isF(c) ? hi(45, 20) : hi(60, 30)), aka: ['deadhang', 'dead hang'] },
    { k: 'deadlift', n: 'Deadlift (1-rep max)', u: 'kg', r: xBw(1.5, 1, 1, 0.75), alt: { lb: 0.45359 }, note: 'Judged against body weight (1.5× men, 1× women)' },
    { k: 'bench', n: 'Bench press (1-rep max)', u: 'kg', r: xBw(1, 0.75, 0.6, 0.4), alt: { lb: 0.45359 }, note: 'Judged against body weight (1× men, 0.6× women)', aka: ['bench press'] },
    { k: 'oneLegClosed', n: 'One-leg stand (eyes closed)', u: 's', r: (c) => { const a = age(c); const n = a < 40 ? 9 : a < 50 ? 7 : a < 60 ? 5 : a < 70 ? 3 : 2; return hi(n, Math.max(1, Math.round(n / 2))); }, note: 'Eyes closed, arms crossed; average for your age is Normal', aka: ['one-leg stand', 'oneleg stand', 'one leg stand', 'one-leg stand (eyes open)'] },
    { k: 'reactionApp', n: 'Reaction time (app)', u: 'ms', r: (c) => { const n = Math.round(270 + 1.5 * Math.max(0, age(c) - 30)); return lo(n, n + 70); }, aka: ['reaction time (app)'] },
    { k: 'reactionRuler', n: 'Reaction time (ruler drop)', u: 'cm', r: lo(15, 25), note: 'Distance the ruler falls before you catch it', aka: ['reaction time (ruler)'] },
    { k: 'sitReach', n: 'Sit & reach', u: 'cm past toes', r: (c) => (isF(c) ? hi(5, -5) : hi(0, -10)), note: 'Negative = short of your toes', aka: ['sit and reach'] },
    { k: 'sitRise', n: 'Sit & rise test', u: 'score 0–10', r: hi(8, 6), aka: ['sit and rise', 'sitting-rising test'] },
    { k: 'whtr', n: 'Waist-to-height ratio', u: 'ratio', r: [0.35, 0.4, 0.5, 0.6], note: 'Waist ÷ height, same units' },
    { k: 'squats', n: 'Continuous body squats', u: 'reps', r: (c) => { const a = Math.max(0, age(c) - 25); const n = Math.round(isF(c) ? Math.max(12, 35 - 0.4 * a) : Math.max(15, 40 - 0.4 * a)); return hi(n, Math.round(n / 2)); }, aka: ['continous body squats', 'body squats', 'squats'] },
    { k: 'pullups', n: 'Continuous pull-ups', u: 'reps', r: (c) => { const a = Math.max(0, age(c) - 25); const n = Math.round(isF(c) ? Math.max(1, 3 - 0.05 * a) : Math.max(3, 10 - 0.15 * a)); return hi(n, isF(c) ? 1 : Math.max(1, Math.round(n / 3))); }, aka: ['continous pullups', 'pullups', 'pull-ups'] },
    { k: 'grip', n: 'Grip strength (dominant hand)', u: 'kg', r: (c) => { const a = Math.max(0, age(c) - 35); if (isF(c)) { const n = Math.round(28 - 0.15 * a); return hi(n, Math.max(16, n - 10)); } const n = Math.round(45 - 0.25 * a); return hi(n, Math.max(27, n - 15)); }, alt: { lb: 0.45359 }, aka: ['grip strength (dominant)', 'grip strength'] },
    { k: 'mile', n: 'One-mile run', u: 'min', kind: 'time', r: (c) => { const n = (isF(c) ? 10 : 8.5) + 0.08 * Math.max(0, age(c) - 30); const r = Math.round(n * 4) / 4; return lo(r, r + 3); }, aka: ['one mile run', 'mile run'] },
    { k: 'plank', n: 'Plank hold', u: 's', r: (c) => { const n = Math.round(Math.max(45, 90 - 0.5 * Math.max(0, age(c) - 40))); return hi(n, Math.round(n / 2)); } },
  ];

  const SECTIONS = [
    { id: 'vitals', name: 'Vitals', list: VITALS },
    { id: 'biomarkers', name: 'Biomarkers', list: BIOMARKERS },
    { id: 'fitness', name: 'Fitness', list: FITNESS },
  ];
  const BY_KEY = {};
  SECTIONS.forEach((s) => s.list.forEach((m) => (BY_KEY[m.k] = Object.assign(m, { section: s.id }))));
  const CLASS_NAME = { improve: 'To improve', normal: 'Normal', ideal: 'Ideal' };
  const CLASS_RANK = { improve: 0, normal: 1, ideal: 2 };

  function std() {
    const st = S.getState();
    if (!st.standards || typeof st.standards !== 'object') st.standards = {};
    const s = st.standards;
    if (!s.profile) s.profile = { sex: '', birth: '', age: null };
    if (!Array.isArray(s.results)) s.results = [];
    if (!s.ranges) s.ranges = {};
    // The one-leg stand is done with eyes closed; older results were saved as "eyes open".
    if (s.results.some((r) => r.key === 'oneLegOpen')) {
      const taken = new Set(s.results.filter((r) => r.key === 'oneLegClosed').map((r) => r.date));
      s.results = s.results.filter((r) => r.key !== 'oneLegOpen' || !taken.has(r.date));
      s.results.forEach((r) => r.key === 'oneLegOpen' && (r.key = 'oneLegClosed'));
      if (s.ranges.oneLegOpen && !s.ranges.oneLegClosed) s.ranges.oneLegClosed = s.ranges.oneLegOpen;
      delete s.ranges.oneLegOpen;
    }
    return s;
  }
  function profile() {
    return std().profile;
  }
  function setProfile(p) {
    const pr = profile();
    if ('sex' in p) pr.sex = p.sex === 'm' || p.sex === 'f' ? p.sex : '';
    if ('birth' in p) pr.birth = /^\d{4}-\d{2}-\d{2}$/.test(p.birth || '') ? p.birth : '';
    if ('age' in p) pr.age = p.age === '' || p.age == null || !isFinite(Number(p.age)) ? null : Math.round(Number(p.age));
    S.saveNow();
  }
  function ageOn(date) {
    const p = profile();
    if (p.birth) {
      const b = S.parseKey(p.birth);
      const d = S.parseKey(date || S.todayKey());
      let a = d.getFullYear() - b.getFullYear();
      if (d.getMonth() < b.getMonth() || (d.getMonth() === b.getMonth() && d.getDate() < b.getDate())) a--;
      return a;
    }
    return p.age != null ? p.age : null;
  }

  function results(key) {
    const list = std().results.filter((r) => !key || r.key === key);
    return list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }
  function latest(key, upTo) {
    const list = results(key).filter((r) => !upTo || r.date <= upTo);
    return list.length ? list[list.length - 1] : null;
  }
  function weightOn(date) {
    const w = latest('weight', date);
    return w ? Number(w.v) : null;
  }
  function ctxFor(date) {
    return { age: ageOn(date), sex: profile().sex, weight: weightOn(date) };
  }
  function baseRange(m, ctx) {
    let r = m.r;
    if (typeof r === 'function') r = r(ctx);
    else if (r && !Array.isArray(r)) r = r[ctx.sex] || null;
    return Array.isArray(r) ? r : null;
  }
  function rangeFor(key, date) {
    const m = BY_KEY[key];
    if (!m || m.opts) return null;
    const o = std().ranges[key];
    if (Array.isArray(o) && o.length === 4) return o;
    return baseRange(m, ctxFor(date));
  }
  function isCustom(key) {
    return Array.isArray(std().ranges[key]);
  }
  function setRange(key, r) {
    if (!BY_KEY[key]) throw new Error('Unknown test');
    if (!r) delete std().ranges[key];
    else {
      const c = r.map((x) => (x === '' || x == null || !isFinite(Number(x)) ? null : Number(x)));
      const order = c.filter((x) => x != null);
      for (let i = 1; i < order.length; i++) if (order[i] < order[i - 1]) throw new Error('Limits must go from low to high.');
      std().ranges[key] = c;
    }
    S.saveNow();
  }

  function classify(key, v, date) {
    const c = classifyRange(key, v, date);
    const rec = std().results.find((r) => r.key === key && r.date === date && r.v === v);
    const out = labOut(rec);
    if (out == null) return c;
    // The lab's range is the Normal range: outside it is To improve, inside it
    // is Normal, or Ideal when it is also inside the tighter ideal range.
    if (out) return 'improve';
    return c === 'ideal' ? 'ideal' : 'normal';
  }
  function classifyRange(key, v, date) {
    const m = BY_KEY[key];
    if (!m || v == null || v === '') return null;
    if (m.opts) {
      const o = m.opts.find((x) => x[0] === v);
      return o ? o[1] : null;
    }
    const r = rangeFor(key, date);
    if (!r) return null;
    const x = Number(v);
    if (!isFinite(x)) return null;
    const [a, b, c, d] = r;
    if (a != null && x < a) return 'improve';
    if (d != null && x > d) return 'improve';
    if (b != null && x < b) return 'normal';
    if (c != null && x > c) return 'normal';
    return 'ideal';
  }

  function fmtNum(x) {
    if (x == null || !isFinite(x)) return '–';
    const a = Math.abs(x);
    const d = a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : 3;
    return String(Number(x.toFixed(d)));
  }
  function fmtValue(key, v) {
    const m = BY_KEY[key];
    if (v == null || v === '') return '–';
    if (m && m.opts) return String(v);
    if (m && m.kind === 'time') {
      const mins = Math.floor(v);
      const s = Math.round((v - mins) * 60);
      return `${mins}:${String(s === 60 ? 0 : s).padStart(2, '0')}`;
    }
    const x = fromBase(key, Number(v));
    // Converted numbers (e.g. mg/dL limits shown in mmol/L) keep 3 significant figures.
    return x !== Number(v) && isFinite(x) && x !== 0 ? fmtNum(Number(x.toPrecision(3))) : fmtNum(x);
  }
  function rangeText(key, date) {
    const m = BY_KEY[key];
    if (!m) return '';
    if (m.opts) {
      const ok = m.opts.filter((o) => o[1] === 'ideal').map((o) => o[0]);
      return ok.length ? `Ideal: ${ok.join(', ')}` : 'Recorded only';
    }
    const r = rangeFor(key, date);
    if (!r) return m.dir ? `No standard range · ${m.dir} is better` : 'No standard range';
    const [a, b, c, d] = r;
    const f = (x) => fmtValue(key, x);
    const span = (lo, hi) => (lo != null && hi != null ? `${f(lo)}–${f(hi)}` : hi != null ? `≤ ${f(hi)}` : lo != null ? `≥ ${f(lo)}` : '');
    const ideal = span(b, c);
    let normal = span(a != null ? a : b, d != null ? d : c);
    // A lab range saved with the result is the Normal range for that day.
    const rec = date && std().results.find((x) => x.key === key && x.date === date && x.lab && (x.lab.lo != null || x.lab.hi != null));
    if (rec) normal = `${span(rec.lab.lo, rec.lab.hi)} (lab)`;
    if (!ideal && !normal) return 'No standard range';
    return [ideal ? `Ideal ${ideal}` : '', normal && normal !== ideal ? `Normal ${normal}` : ''].filter(Boolean).join(' · ');
  }

  // Which way is better: 'higher', 'lower', 'middle' or null.
  function betterWay(key, date) {
    const m = BY_KEY[key];
    const r = rangeFor(key, date);
    if (!r) return m && m.dir ? m.dir : null;
    const lowSide = r[0] != null || r[1] != null;
    const highSide = r[2] != null || r[3] != null;
    if (lowSide && highSide) return 'middle';
    if (highSide) return 'lower';
    if (lowSide) return 'higher';
    return null;
  }
  // +1 better, -1 worse, 0 same, null unknown (from prev to cur).
  function change(key, prev, cur) {
    if (!prev || !cur) return null;
    const m = BY_KEY[key];
    const cp = classify(key, prev.v, prev.date);
    const cc = classify(key, cur.v, cur.date);
    if (cp && cc && cp !== cc) return CLASS_RANK[cc] > CLASS_RANK[cp] ? 1 : -1;
    if (cp === 'ideal' && cc === 'ideal') return 0; // small moves inside Ideal aren't news
    if (m.opts) return cp && cc ? 0 : null;
    const a = Number(prev.v);
    const b = Number(cur.v);
    if (!isFinite(a) || !isFinite(b)) return null;
    if (Math.abs(b - a) < 1e-9) return 0;
    const way = betterWay(key, cur.date);
    if (way === 'higher') return b > a ? 1 : -1;
    if (way === 'lower') return b < a ? 1 : -1;
    if (way === 'middle') {
      const r = rangeFor(key, cur.date);
      const mid = (r[1] + r[2]) / 2;
      if (!isFinite(mid)) return null;
      const da = Math.abs(a - mid);
      const db = Math.abs(b - mid);
      return Math.abs(da - db) < 1e-9 ? 0 : db < da ? 1 : -1;
    }
    return null;
  }

  // Unit conversion: entered value in unit u -> value in the metric's own unit.
  function toBase(key, x, u) {
    const m = BY_KEY[key];
    if (!m || !u || u === m.u || !m.alt || !(u in m.alt)) return x;
    const f = m.alt[u];
    return typeof f === 'function' ? f(x) : x * f;
  }
  // Units written many ways: "x 10e9/L" = "×10⁹/L", "umol/L" = "µmol/L", "mU/L" = "mIU/L".
  const SUP = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9' };
  function normUnit(u) {
    return String(u || '')
      .toLowerCase()
      .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (c) => SUP[c])
      .replace(/[µμ]/g, 'u')
      .replace(/\s+/g, '')
      .replace(/10[e^*]?(\d+)/g, '10$1')
      .replace(/^e\+?(\d+)/, '10$1')
      .replace(/^[x×*]/, '')
      .replace(/iu/g, 'u')
      .replace(/^cells\//, '/');
  }
  // The metric's own unit or one of its alternatives that matches u (or null).
  function matchUnit(key, u) {
    const m = BY_KEY[key];
    const n = normUnit(u);
    if (!n) return '';
    if (n === normUnit(m.u)) return m.u;
    return Object.keys(m.alt || {}).find((a) => normUnit(a) === n) || null;
  }
  function knownUnits(key) {
    const m = BY_KEY[key];
    return [m.u].concat(Object.keys(m.alt || {})).filter(Boolean);
  }
  // Results show in the unit you last entered them in (mmol/L stays mmol/L).
  function unitOf(key) {
    const m = BY_KEY[key];
    if (!m || m.opts) return '';
    const withU = std().results.filter((r) => r.key === key).sort((a, b) => (a.date < b.date ? -1 : 1));
    const last = withU[withU.length - 1];
    if (last && last.u && last.u !== 'fraction' && m.alt && typeof m.alt[last.u] === 'number') return last.u;
    return m.u;
  }
  function fromBase(key, x) {
    const m = BY_KEY[key];
    const u = unitOf(key);
    if (x == null || !m || u === m.u) return x;
    return x / m.alt[u];
  }

  /*
   * Read a value the way lab reports print it:
   *   "0.6 x 10e9/L ( 0.0 - 0.5 ) H", "1.11 mmol/L ( > 1.00 )", "<5", "7:45"
   * -> { v, unit, lab: { lo, hi, text } | null, flag: 'H' | 'L' | null }
   * v and lab limits are in the unit written (or unit, when given).
   */
  function parseLab(key, raw, unitHint) {
    const m = BY_KEY[key];
    const s0 = String(raw == null ? '' : raw).trim();
    if (!s0) return null;
    if (m.opts) {
      const o = m.opts.find((x) => x[0].toLowerCase() === s0.toLowerCase()) || m.opts.find((x) => s0.toLowerCase().indexOf(x[0].toLowerCase()) === 0);
      if (!o) throw new Error(`${m.n}: pick one of ${m.opts.map((x) => x[0]).join(', ')}.`);
      return { v: o[0], unit: '', lab: null, flag: null, q: '' };
    }
    let s1 = s0;
    let flag = null;
    // A trailing H / L / * flag, after a space or the closing bracket ("mmol/L" is not a flag).
    const fm = s1.match(/(^|\s|\))\s*(\*?(?:HH|LL|H|L|high|low)\*?|\*)\s*$/i);
    if (fm && /\d|\)/.test(s1.slice(0, fm.index + fm[1].length))) {
      const f = fm[2].replace(/\*/g, '').toUpperCase();
      flag = f.charAt(0) === 'H' ? 'H' : f.charAt(0) === 'L' ? 'L' : null;
      s1 = s1.slice(0, fm.index + fm[1].length);
    }
    let lab = null;
    const rm = s1.match(/[(\[]([^)\]]*)[)\]]\s*$/);
    if (rm) {
      const t = rm[1].trim();
      const num = (x) => Number(String(x).replace(',', '.'));
      let mm;
      if ((mm = t.match(/^(-?\d+(?:[.,]\d+)?)\s*(?:-|–|to)\s*(-?\d+(?:[.,]\d+)?)/i))) lab = { lo: num(mm[1]), hi: num(mm[2]) };
      else if ((mm = t.match(/^(?:<|≤|<=|up to)\s*(-?\d+(?:[.,]\d+)?)/i))) lab = { lo: null, hi: num(mm[1]) };
      else if ((mm = t.match(/^(?:>|≥|>=)\s*(-?\d+(?:[.,]\d+)?)/i))) lab = { lo: num(mm[1]), hi: null };
      if (lab) lab.text = t.replace(/\s+/g, ' ');
      s1 = s1.slice(0, rm.index);
    }
    s1 = s1.trim();
    let v;
    let rest;
    let mm;
    let q = '';
    if (m.kind === 'time' && (mm = s1.match(/^(\d+):(\d{1,2}(?:\.\d+)?)\s*(.*)$/))) {
      v = Number(mm[1]) + Number(mm[2]) / 60;
      rest = mm[3];
    } else if ((mm = s1.match(/^([<>≤≥]=?)?\s*(-?\d+(?:[.,]\d+)?)\s*(.*)$/))) {
      if (mm[1]) q = mm[1].replace('<=', '≤').replace('>=', '≥');
      v = Number(mm[2].replace(',', '.'));
      rest = mm[3];
    } else throw new Error(`${m.n}: “${s0}” doesn't start with a number.`);
    rest = rest.trim();
    let unit = '';
    if (rest && !/^(ratio|score)$/i.test(rest)) {
      unit = matchUnit(key, rest);
      if (unit == null) throw new Error(`${m.n}: unit “${rest}” isn't one this test knows (${knownUnits(key).join(', ')}).`);
    }
    // "Haematocrit 0.43" with no unit is a fraction (L/L), not 0.43 %.
    if (!unit && m.frac && Math.abs(v) <= 1.5) unit = m.frac;
    if (!unit) unit = unitHint && matchUnit(key, unitHint) ? matchUnit(key, unitHint) : m.u;
    return { v, unit, lab, flag, q };
  }
  function parseInput(key, raw) {
    try {
      const p = parseLab(key, raw);
      return p ? p.v : null;
    } catch (e) {
      return BY_KEY[key].opts ? null : NaN;
    }
  }
  function parseInputOld(key, raw) {
    const m = BY_KEY[key];
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return null;
    if (m.opts) {
      const o = m.opts.find((x) => x[0].toLowerCase() === s.toLowerCase());
      return o ? o[0] : null;
    }
    if (m.kind === 'time') {
      const mm = s.match(/^(\d+):(\d{1,2}(?:\.\d+)?)$/);
      if (mm) return Number(mm[1]) + Number(mm[2]) / 60;
    }
    const n = Number(s.replace(',', '.').replace(/^[<>≤≥]\s*/, ''));
    return isFinite(n) ? n : NaN;
  }

  // Save one result; same test on the same date is replaced.
  function addResult(date, key, raw, unitHint) {
    const m = BY_KEY[key];
    if (!m) throw new Error('Unknown test: ' + key);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Pick a date.');
    const p = parseLab(key, raw, unitHint);
    if (!p) return null;
    const unit = p.unit;
    const conv = (x) => (x == null ? null : Math.round(toBase(key, x, unit) * 10000) / 10000);
    const v = typeof p.v === 'number' ? conv(p.v) : p.v;
    const s = std();
    s.results = s.results.filter((r) => !(r.key === key && r.date === date));
    const rec = { id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), date, key, v };
    if (unit && unit !== m.u) rec.u = unit;
    if (p.q) rec.q = p.q; // "< 1", "> 90": the lab only gave a limit
    if (unit && unit !== m.u || p.lab || p.flag) rec.raw = String(raw).trim();
    // The lab's own reference range and flag, kept next to the result.
    if (p.lab || p.flag) rec.lab = Object.assign({ lo: p.lab ? conv(p.lab.lo) : null, hi: p.lab ? conv(p.lab.hi) : null, text: p.lab ? `${p.lab.text}${unit && unit !== 'ratio' ? ' ' + unit : ''}` : '' }, p.flag ? { flag: p.flag } : {});
    s.results.push(rec);
    return rec;
  }
  function saveResults(date, items, notes) {
    let n = 0;
    // Check everything first so one typo doesn't save half the form.
    items.forEach((it) => parseLab(it.key, it.raw, it.unit));
    if (notes && (notes.fasting || (notes.comments || []).length)) {
      const st = std();
      if (!st.notes) st.notes = {};
      // Several panels can share a date: merge, and skip comments already there.
      const cur = st.notes[date] || { fasting: '', comments: [] };
      const have = new Set((cur.comments || []).map((c) => (typeof c === 'string' ? c : c.text)));
      (notes.comments || []).forEach((c) => {
        const t = typeof c === 'string' ? c : c.text;
        if (!have.has(t)) {
          cur.comments.push(c);
          have.add(t);
        }
      });
      if (notes.fasting) cur.fasting = notes.fasting;
      cur.comments = cur.comments.slice(-60);
      st.notes[date] = cur;
    }
    items.forEach((it) => {
      if (addResult(date, it.key, it.raw, it.unit)) n++;
    });
    // BMI from height and weight when it wasn't typed in.
    if (!items.some((i) => i.key === 'bmi' && String(i.raw || '').trim())) {
      const w = latest('weight', date);
      const h = latest('height', date);
      if (w && h && w.date === date && Number(h.v) > 0) {
        addResult(date, 'bmi', String(Math.round((Number(w.v) / Math.pow(Number(h.v) / 100, 2)) * 10) / 10));
        n++;
      }
    }
    S.saveNow();
    return n;
  }
  function deleteResult(id) {
    const s = std();
    s.results = s.results.filter((r) => r.id !== id);
    S.saveNow();
  }
  function notesFor(date) {
    return (std().notes || {})[date] || null;
  }
  // Lab comments that apply to one test on a date (comments with no tests listed apply to all).
  function commentsFor(key, date) {
    const n = notesFor(date);
    return ((n && n.comments) || []).map((c) => (typeof c === 'string' ? { text: c, keys: [] } : c)).filter((c) => !c.keys || !c.keys.length || c.keys.includes(key))
      .map((c) => c.text)
      // The same comment imported twice (different case or punctuation) shows once.
      .filter((t, i, all) => all.findIndex((u) => u.toLowerCase().replace(/[^a-z0-9]/g, '') === t.toLowerCase().replace(/[^a-z0-9]/g, '')) === i);
  }
  // Outside the lab's own range (or flagged H / L by the lab)?
  function labOut(rec) {
    if (!rec || !rec.lab) return null;
    const L = rec.lab;
    if (L.flag) return L.flag;
    const v = Number(rec.v);
    if (L.lo != null && v < L.lo) return 'L';
    if (L.hi != null && v > L.hi) return 'H';
    return '';
  }
  // Range for charts: the lab's range (from the latest result that has one) as Normal,
  // with our ideal limits kept inside it.
  function effectiveRange(key, date) {
    const r = rangeFor(key, date);
    const withLab = std().results.filter((x) => x.key === key && x.lab && (x.lab.lo != null || x.lab.hi != null) && (!date || x.date <= date)).sort((a, b) => (a.date < b.date ? -1 : 1));
    const rec = withLab[withLab.length - 1];
    if (!rec) return r;
    const lo = rec.lab.lo;
    const hi = rec.lab.hi;
    let b = r ? r[1] : null;
    let c = r ? r[2] : null;
    if (lo != null) b = b == null ? lo : Math.max(b, lo);
    if (hi != null) c = c == null ? hi : Math.min(c, hi);
    if (b != null && c != null && b > c) {
      b = lo;
      c = hi;
    }
    return [lo, b, c, hi];
  }

  // A result as text, keeping the lab's "<" / ">" ("< 1", "> 90").
  function fmtRec(rec) {
    return (rec.q ? rec.q + ' ' : '') + fmtValue(rec.key, rec.v);
  }

  /*
   * Import a results file (JSON):
   * { type: 'habit-tracker-health-results', version: 1,
   *   profile: { birth: 'YYYY-MM-DD', sex: 'm'|'f' },         optional, only fills empty fields
   *   panels: [{ date, name, fasting, clinician, clinicianComment, comments: [text],
   *              results: [{ key, name, value }] }] }
   * value is written the way the lab prints it ("1.11 mmol/L ( > 1.00 )").
   * key is optional; without it the name is matched like a pasted report.
   */
  function importResults(text) {
    let data;
    try {
      data = typeof text === 'string' ? JSON.parse(text) : text;
    } catch (e) {
      throw new Error('That file is not a results file (it is not JSON).');
    }
    if (!data || data.type !== 'habit-tracker-health-results' || !Array.isArray(data.panels)) throw new Error('That file is not a Health results file.');
    if (Number(data.version) > 2) throw new Error('That results file is from a newer version of the app. Update the app first.');
    const out = { results: 0, panels: 0, dates: new Set(), skipped: [], profile: [], events: 0 };
    const pr = profile();
    if (data.profile) {
      if (data.profile.birth && !pr.birth && /^\d{4}-\d{2}-\d{2}$/.test(data.profile.birth)) {
        pr.birth = data.profile.birth;
        out.profile.push('birth date');
      }
      if ((data.profile.sex === 'm' || data.profile.sex === 'f') && !pr.sex) {
        pr.sex = data.profile.sex;
        out.profile.push('sex');
      }
    }
    // Check every value first so a bad line doesn't leave half an import.
    const plan = data.panels.map((p) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date || '')) throw new Error(`Panel “${p.name || '?'}” has no valid date.`);
      const items = [];
      (p.results || []).forEach((r) => {
        let key = r.key && BY_KEY[r.key] ? r.key : null;
        let raw = String(r.value == null ? '' : r.value);
        if (!key) {
          const f = parseReport(`${r.name}: ${raw}`).found;
          key = Object.keys(f)[0] || null;
          if (key) raw = f[key].raw;
        } else if (BY_KEY[key].pair) {
          // A % test given a count unit is the count test.
          try {
            parseLab(key, raw);
          } catch (e) {
            key = BY_KEY[key].pair;
          }
        }
        if (!key) return out.skipped.push(`${p.date} ${r.name}: ${raw}`);
        try {
          parseLab(key, raw);
        } catch (e) {
          return out.skipped.push(`${p.date} ${r.name}: ${e.message}`);
        }
        items.push({ key, raw });
      });
      const keys = items.map((i) => i.key);
      const comments = [];
      if (p.clinicianComment) comments.push({ text: `${p.name ? p.name + ' – ' : ''}${p.clinician || 'Clinician'}: ${p.clinicianComment}`, keys });
      (p.comments || []).forEach((c) => c && comments.push({ text: String(c), keys }));
      return { date: p.date, items, notes: { fasting: p.fasting || '', comments } };
    });
    plan.forEach((p) => {
      if (!p.items.length && !p.notes.comments.length) return;
      // Saved one by one so BMI etc. are not worked out twice.
      out.results += saveResults(p.date, p.items, p.notes);
      out.panels++;
      out.dates.add(p.date);
    });
    out.events = addEvents(data.events);
    S.saveNow();
    out.dates = Array.from(out.dates).sort();
    return out;
  }

  /*
   * Health record: visits, referrals, letters, imaging and other entries that
   * aren't a single number. standards.events = [{ id, date, type, title, text, clinician }]
   */
  function events() {
    return (std().events || []).slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  }
  function addEvents(list) {
    const st = std();
    if (!Array.isArray(st.events)) st.events = [];
    const sig = (e) => `${e.date}|${e.title}|${(e.text || '').slice(0, 200)}`;
    const have = new Set(st.events.map(sig));
    let n = 0;
    (list || []).forEach((e) => {
      if (!e || !/^\d{4}-\d{2}-\d{2}$/.test(e.date || '') || !e.title) return;
      const ev = { id: 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), date: e.date, type: String(e.type || 'note'), title: String(e.title).slice(0, 200), text: String(e.text || '').slice(0, 4000), clinician: String(e.clinician || '').slice(0, 120) };
      if (have.has(sig(ev))) return;
      have.add(sig(ev));
      st.events.push(ev);
      n++;
    });
    return n;
  }
  function deleteEvent(id) {
    const st = std();
    st.events = (st.events || []).filter((e) => e.id !== id);
    S.saveNow();
  }

  function testDates() {
    return Array.from(new Set(std().results.map((r) => r.date))).sort();
  }

  // Resting heart rate stats from watch data (Garmin) up to a date.
  function watchHeart(date) {
    const end = date || S.todayKey();
    const vals = (n) => {
      const out = [];
      for (let i = 0; i < n; i++) {
        const h = S.getHealth(S.addDays(end, -i));
        if (h && typeof h.restingHr === 'number' && h.restingHr > 0) out.push(h.restingHr);
      }
      return out;
    };
    const avg = (a) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null);
    const v7 = vals(7);
    const v30 = vals(30);
    const v90 = vals(90);
    if (!v90.length) return null;
    return { rhr7: avg(v7), rhr30: avg(v30), rhr90: avg(v90), rhrMax: Math.max.apply(null, v90), rhrMin: Math.min.apply(null, v90), days: v90.length };
  }

  // Simple reader for pasted lab text: "Glucose 92 mg/dL" per line.
  function norm(s) {
    return String(s).toLowerCase().replace(/[™®]/g, '').replace(/[^a-z0-9µ%+/().,:-]+/g, ' ').trim();
  }
  const NAME_INDEX = [];
  Object.keys(BY_KEY).forEach((k) => {
    const m = BY_KEY[k];
    const names = [m.n].concat(m.aka || []);
    names.forEach((n) => NAME_INDEX.push({ k, n: norm(n) }));
  });
  NAME_INDEX.sort((a, b) => b.n.length - a.n.length);
  /*
   * Read a pasted report, one test per line, e.g. (NZ / AU / UK labs):
   *   Eosinophils 0.6 x 10e9/L ( 0.0 - 0.5 ) H
   *   Cholesterol (HDL):1.11 mmol/L ( > 1.00 )
   *   Fasting status:Non-fasting
   *   Comment:For those at high CVD risk ...
   * -> { found: { key: { raw, unit } }, notes: { fasting, comments }, skipped: [lines] }
   */
  function parseReport(text) {
    const found = {};
    const notes = { fasting: '', comments: [] };
    const skipped = [];
    let lastWasComment = false;
    let sectionKeys = [];
    String(text || '')
      .split(/\r?\n/)
      .forEach((line0) => {
        const line = line0.trim();
        if (!line) return;
        const L = norm(line);
        let mm;
        if ((mm = line.match(/^fasting(?: status)?\s*[:\-]?\s*(.+)$/i))) {
          notes.fasting = mm[1].trim();
          lastWasComment = false;
          return;
        }
        if ((mm = line.match(/^(?:comments?|note|notes)\s*:\s*(.*)$/i))) {
          // A comment belongs to the tests above it in the same section.
          if (mm[1].trim()) notes.comments.push({ text: mm[1].trim(), keys: sectionKeys.slice() });
          lastWasComment = true;
          return;
        }
        const hit = NAME_INDEX.find((x) => L.indexOf(x.n) === 0 && (L.length === x.n.length || !/[a-z0-9]/.test(L[x.n.length])));
        if (!hit) {
          // Section titles ("Liver function:") and comment run-ons aren't tests.
          if (/:\s*$/.test(line) || !/\d/.test(line)) {
            if (lastWasComment && !/:\s*$/.test(line)) notes.comments[notes.comments.length - 1].text += ' ' + line;
            else if (/:\s*$/.test(line)) {
              sectionKeys = [];
              lastWasComment = false;
            }
            return;
          }
          skipped.push(line);
          return;
        }
        lastWasComment = false;
        // Value part: what's after the name and an optional ":" in the original line.
        let key = hit.k;
        const cut = line.toLowerCase().replace(/[™®]/g, '');
        let after = line.slice(Math.min(line.length, hitEnd(cut, hit.n))).replace(/^\s*[:=\-–]?\s*/, '');
        const m = BY_KEY[key];
        if (!m.opts) {
          // "Eosinophils 0.6 x10e9/L" is the count, "Eosinophils 8 %" the percentage.
          try {
            parseLab(key, after);
          } catch (e) {
            if (m.pair) {
              try {
                parseLab(m.pair, after);
                key = m.pair;
              } catch (e2) {
                /* keep the first error */
              }
            }
          }
        }
        if (found[key]) return;
        found[key] = { raw: after.trim(), unit: '' };
        sectionKeys.push(key);
      });
    return { found, notes, skipped };
  }
  // Where the matched name ends in the original line (names were matched on a normalised copy).
  function hitEnd(lower, name) {
    let i = 0;
    let j = 0;
    const n = norm(name);
    while (i < lower.length && j < n.length) {
      const a = norm(lower[i]) || ' ';
      if (a === n[j] || (a === ' ' && n[j] === ' ')) {
        i++;
        j++;
      } else if (a === ' ') i++;
      else if (n[j] === ' ') j++;
      else i++;
    }
    return i;
  }

  window.HealthData = {
    LEVELS,
    FLARES,
    flareDay,
    setFlare,
    clearFlareDay,
    flareInfo,
    flareEpisodes,
    flareWorst,
    MUSCLES,
    REGIONS,
    FEEL,
    gymDay,
    setFeel,
    toggleTrained,
    muscleInfo,
    advise,
    episodes,
    fmtDays,
    SECTIONS,
    BY_KEY,
    CLASS_NAME,
    CLASS_RANK,
    profile,
    setProfile,
    ageOn,
    results,
    latest,
    rangeFor,
    baseRange,
    ctxFor,
    isCustom,
    setRange,
    classify,
    fmtValue,
    fmtNum,
    rangeText,
    betterWay,
    change,
    toBase,
    parseInput,
    parseLab,
    unitOf,
    fromBase,
    knownUnits,
    notesFor,
    fmtRec,
    effectiveRange,
    importResults,
    events,
    deleteEvent,
    commentsFor,
    labOut,
    addResult,
    saveResults,
    deleteResult,
    testDates,
    watchHeart,
    parseReport,
  };
})();
