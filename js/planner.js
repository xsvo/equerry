/*
 * Planner: which tasks belong on a day, and a simple non-AI placer that
 * fits them into free time by priority. The AI uses the same helpers to
 * describe the day, and can do something smarter.
 */
(function () {
  'use strict';
  const S = window.Store;
  const BUFFER = 10; // minutes between blocks

  // Tasks that could go on this day's plan, most important first.
  function candidates(date) {
    const list = S.listTasks().filter((t) => {
      if (t.type === 'daily') return S.isDue(t, date) && S.dayStatus(t, date).status !== 'success';
      if (t.type === 'todo') return !t.savingsPot && !t.done && !S.isTodoLocked(t.id) && (!t.due || t.due >= date || date === S.todayKey());
      return false;
    });
    return list.sort((a, b) => {
      const p = S.byPriority(a, b);
      if (p) return p;
      // overdue / due-soon to-dos first, then fixed-time items
      const da = a.due || '9999', db = b.due || '9999';
      if (da !== db) return da.localeCompare(db);
      return (a.schedule.time || '99').localeCompare(b.schedule.time || '99');
    });
  }

  function lengthOf(t) {
    if (t.schedule.durationMin) return t.schedule.durationMin;
    if (t.measure.time && t.measure.timeTarget) return t.measure.timeTarget;
    return 30;
  }

  // Counted things like "8 glasses of water" don't need a slot of their own,
  // unless they have a usual time or length.
  function needsTime(t) {
    return !(t.measure.kind === 'quantity' && !t.schedule.durationMin && !t.schedule.time);
  }

  // Free gaps between dayStart and dayEnd, after removing busy intervals.
  function freeGaps(date, busy) {
    const st = S.getState().settings;
    let from = S.toMin(st.dayStart || '07:00');
    const to = S.toMin(st.dayEnd || '22:00');
    if (date === S.todayKey()) {
      const now = new Date();
      from = Math.max(from, Math.ceil((now.getHours() * 60 + now.getMinutes()) / 5) * 5);
    }
    const iv = busy
      .map((b) => [S.toMin(b.start) - BUFFER, S.toMin(b.end) + BUFFER])
      .sort((a, b) => a[0] - b[0]);
    const gaps = [];
    let cur = from;
    iv.forEach(([s, e]) => {
      if (s > cur) gaps.push([cur, Math.min(s, to)]);
      cur = Math.max(cur, e);
    });
    if (cur < to) gaps.push([cur, to]);
    return gaps.filter(([s, e]) => e - s >= 10);
  }

  // Outdoor tasks (by words in the title or place) prefer dry daylight hours
  // when there is a forecast (js/env.js). Fixed-time ones stay where they are.
  const OUTDOOR = /\b(run|running|jog|walk|hike|hiking|cycle|cycling|bike|garden|gardening|mow|lawn|swim|surf|fly|flying|glid\w*|drone|kite|outside|outdoors?|park|beach|forage|foraging|picnic)\b/i;
  function isOutdoor(t) {
    if (t.where === 'out') return true;
    if (t.where === 'in') return false;
    return OUTDOOR.test(t.title + ' ' + (t.schedule.location || ''));
  }
  // The indoor task to do instead when it rains: the one picked on the task,
  // else nothing.
  function rainBackup(t) {
    const b = t.rainBackupId ? S.getTask(t.rainBackupId) : null;
    return b && !b.archived && !(b.type === 'todo' && (b.done || S.isTodoLocked(b.id))) ? b : null;
  }
  // Is the whole free day wet (there is a forecast, and no dry slot fits)?
  function noDrySlot(date, busy, len) {
    if (!window.Env || !Env.badHours || !Env.badHours(date)) return false;
    return !freeGaps(date, busy).some((g) => dryStart(date, g, len) != null);
  }
  function dryStart(date, gap, len) {
    if (!window.Env || !Env.badHours) return null;
    const bad = Env.badHours(date);
    if (!bad) return null;
    for (let st = gap[0]; st + len <= gap[1]; st += 15) {
      let ok = true;
      for (let h = Math.floor(st / 60); h * 60 < st + len; h++) if (bad.has(h)) ok = false;
      if (ok) return st;
    }
    return null;
  }

  function overlaps(a, b) {
    return S.toMin(a.start) < S.toMin(b.end) && S.toMin(b.start) < S.toMin(a.end);
  }

  /*
   * Keep what is already planned, then place unplanned candidates:
   * fixed-time tasks at their time when that's free, everything else into
   * the first gap that fits, highest priority first.
   */
  function autoPlace(date, calendarBusy) {
    const existing = S.getPlan(date);
    const planned = new Set(existing.map((b) => b.taskId));
    const busy = calendarBusy.map((e) => ({ start: e.start, end: e.end })).concat(existing);
    const blocks = existing.slice();
    const skipped = [];
    const swapped = [];
    const list = candidates(date).filter((t) => !planned.has(t.id) && needsTime(t));
    // Wet day: an outdoor task with an indoor backup gives its turn to the backup.
    const seen = new Set();
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      const b = isOutdoor(t) && !t.schedule.time ? rainBackup(t) : null;
      if (!b || !noDrySlot(date, busy, lengthOf(t))) continue;
      swapped.push({ from: t, to: b });
      list.splice(i, 1, ...(planned.has(b.id) || list.includes(b) || S.dayStatus(b, date).status === 'success' ? [] : [b]));
      i--;
    }
    list.forEach((t) => {
        const len = lengthOf(t);
        let placed = null;
        if (t.schedule.time) {
          const b = { start: t.schedule.time, end: S.fromMin(S.toMin(t.schedule.time) + len) };
          if (!busy.some((x) => overlaps(x, b))) placed = b;
        }
        if (!placed && isOutdoor(t)) {
          for (const gap of freeGaps(date, busy)) {
            const st = dryStart(date, gap, len);
            if (st != null) {
              placed = { start: S.fromMin(st), end: S.fromMin(st + len) };
              break;
            }
          }
        }
        if (!placed) {
          const gap = freeGaps(date, busy).find(([s, e]) => e - s >= len);
          if (gap) placed = { start: S.fromMin(gap[0]), end: S.fromMin(gap[0] + len) };
        }
        if (placed) {
          const b = Object.assign(placed, { taskId: t.id, location: t.schedule.location || '' });
          blocks.push(b);
          busy.push(b);
        } else skipped.push(t);
      });
    S.setPlan(date, blocks);
    return { placed: blocks.length - existing.length, skipped, swapped };
  }

  window.Planner = { rainBackup, noDrySlot, isOutdoor, candidates, lengthOf, needsTime, freeGaps, autoPlace, overlaps };
})();
