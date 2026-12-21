/*
 * Charts: small hand-written SVG charts (no libraries, works offline).
 * Colors come from CSS custom properties so light/dark mode just works.
 * Every mark carries a data-tip attribute; app.js shows it as a tooltip.
 */
(function () {
  'use strict';
  const S = window.Store;

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtDay = (k, o) => S.parseKey(k).toLocaleDateString(undefined, o || { weekday: 'short', day: 'numeric', month: 'short' });
  const pct = (v) => (v == null ? '–' : Math.round(v * 100) + '%');
  const num = (v) => (v == null ? '–' : Math.round(v * 10) / 10);
  const svgOpen = (w, h, label) => `<svg class="chart" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(label)}">`;
  // 45 -> "45 min", 80 -> "1 h 20 min", 120 -> "2 h"
  const fmtMin = (m) => {
    m = Math.round(m || 0);
    if (m < 60) return m + ' min';
    const h = Math.floor(m / 60), r = m % 60;
    return r ? `${h} h ${r} min` : `${h} h`;
  };
  const unitOf = (t) => (t.measure && t.measure.kind !== 'none' ? t.measure.unit || '' : '');

  function dayTickLabel(k, n) {
    const d = S.parseKey(k);
    if (n <= 7) return d.toLocaleDateString(undefined, { weekday: 'short' });
    return String(d.getDate());
  }

  const STATUS_TEXT = {
    success: 'Done',
    fail: 'Missed',
    partial: 'Partly done',
    pending: 'Not yet',
    'not-due': 'Not scheduled',
    off: 'Not ticked',
    none: 'No data',
  };

  // Mood helpers: level 1..5 -> color token and name.
  const moodFill = (lvl) => `var(--mood-${lvl})`;
  const moodLabel = (lvl) => S.moodName(lvl);
  // Thin strip with each day's mood color, under a time axis.
  function moodStrip(keys, xOf, slotW, y, h, minX, maxX) {
    let out = '';
    keys.forEach((k, i) => {
      const lvl = S.getMood(k);
      let x = xOf(i) - slotW / 2, x2 = x + slotW;
      if (minX != null) x = Math.max(minX, x);
      if (maxX != null) x2 = Math.min(maxX, x2);
      out += `<rect class="${lvl ? '' : 'mood-empty'}" x="${x + 0.5}" y="${y}" width="${Math.max(1, x2 - x - 1)}" height="${h}" rx="2" ${lvl ? `style="fill:${moodFill(lvl)}"` : ''} data-tip="${esc(`Mood · ${fmtDay(k)} · ${lvl ? moodLabel(lvl) : 'not set'}`)}"/>`;
    });
    return out;
  }

  // ---------- 1. Day-by-day grid (tasks x days) ----------
  function dayGrid(tasks, keys, width) {
    const labelW = 170, rowH = 30, top = 24, gap = 3;
    const cellW = Math.max(14, (width - labelW) / keys.length);
    const w = labelW + cellW * keys.length;
    const h = top + rowH * tasks.length + 4;
    let out = svgOpen(w, h, 'Day by day grid');
    keys.forEach((k, i) => {
      const x = labelW + i * cellW + cellW / 2;
      const isToday = k === S.todayKey();
      out += `<text class="tick${isToday ? ' tick-strong' : ''}" x="${x}" y="14" text-anchor="middle">${esc(dayTickLabel(k, keys.length))}</text>`;
    });
    tasks.forEach((t, r) => {
      const y = top + r * rowH;
      out += `<rect x="0" y="${y + 9}" width="8" height="8" rx="2" fill="${t._color}"/>`;
      out += `<text class="row-label" x="14" y="${y + 17}">${esc(trim(t.title, 22))}</text>`;
      keys.forEach((k, i) => {
        const info = window.Stats.dayInfo(t, k);
        const x = labelW + i * cellW + gap / 2;
        const cw = cellW - gap, ch = rowH - gap - 4;
        if (t.type === 'mood') {
          const lvl = info.mood;
          out += `<g data-tip="${esc(`Mood · ${fmtDay(k)} · ${lvl ? moodLabel(lvl) : 'not set'}`)}"><rect class="${lvl ? 'cell' : 'cell cell-none'}" x="${x}" y="${y + 2}" width="${cw}" height="${ch}" rx="4" ${lvl ? `style="fill:${moodFill(lvl)}"` : ''}/>`;
          if (lvl && cw >= 12) out += `<text class="cell-glyph mood-glyph" x="${x + cw / 2}" y="${y + 2 + ch / 2 + 4}" text-anchor="middle">${lvl}</text>`;
          out += '</g>';
          return;
        }
        if (t.type === 'health' || t.type === 'longevity') {
          out += healthCell(t, k, info, x, y, cw, ch);
          return;
        }
        const unit = unitOf(t);
        let tip = `${t.title} · ${fmtDay(k)} · ${t.type === 'todo-all' ? info.count + ' completed' : STATUS_TEXT[info.status] || ''}`;
        if (info.minutes !== undefined && t.type !== 'todo-all') {
          // Real tasks: show the amount and the time separately.
          if (info.amount && S.tracksAmount(t)) tip += ` · ${num(info.amount)} ${S.amountUnit(t)}`;
          if (info.minutes) tip += ` · ${fmtMin(info.minutes)}`;
        } else if (info.value && t.type !== 'todo-all') tip += ` · ${num(info.value)} ${unit}`;
        let cls = 'cell cell-' + info.status, glyph = '';
        if (t.type === 'todo-all' && info.count) glyph = String(info.count);
        else if (info.status === 'success') glyph = '✓';
        else if (info.status === 'fail') glyph = '✕';
        else if (info.status === 'partial') glyph = Math.round((info.fraction || 0) * 100) + '';
        out += `<g data-tip="${esc(tip)}"><rect class="${cls}" x="${x}" y="${y + 2}" width="${cw}" height="${ch}" rx="4"/>`;
        if (glyph && cw >= 12) out += `<text class="cell-glyph cell-glyph-${info.status}" x="${x + cw / 2}" y="${y + 2 + ch / 2 + 4}" text-anchor="middle">${glyph}</text>`;
        out += `</g>`;
      });
    });
    return out + '</svg>';
  }

  // Watch numbers in the grid: shade by how close to the target, value inside.
  function healthCell(t, k, info, x, y, cw, ch) {
    if (info.status === 'none') return `<g data-tip="${esc(`${t.title} · ${fmtDay(k)} · no data`)}"><rect class="cell cell-none" x="${x}" y="${y + 2}" width="${cw}" height="${ch}" rx="4"/></g>`;
    let tip;
    if (t.type === 'longevity') tip = longevityTip(k, info.longevity);
    else if (info.tip) tip = `${t.title} · ${fmtDay(k)} · ${info.tip}`;
    else tip = `${t.title} · ${fmtDay(k)} · ${info.glyph}${t.measure.unit ? ' ' + t.measure.unit : ''}`;
    const full = info.status === 'success';
    const a = Math.round(18 + 82 * Math.max(0, Math.min(1, info.fraction || 0)));
    const base = t.type === 'longevity' ? 'var(--good)' : t._color;
    const style = full ? '' : `style="fill:color-mix(in oklab, ${base} ${a}%, var(--surface-2))"`;
    let out = `<g data-tip="${esc(tip)}"><rect class="cell${full ? ' cell-success' : ''}" x="${x}" y="${y + 2}" width="${cw}" height="${ch}" rx="4" ${style}/>`;
    if (cw >= 16) out += `<text class="cell-glyph ${full ? 'cell-glyph-success' : 'cell-glyph-metric'}${(info.fraction || 0) > 0.55 && !full ? ' on-dark' : ''}" x="${x + cw / 2}" y="${y + 2 + ch / 2 + 4}" text-anchor="middle">${esc(info.glyph)}</text>`;
    return out + '</g>';
  }

  function longevityTip(k, L) {
    if (!L) return `Longevity · ${fmtDay(k)} · no data`;
    const t = L.targets, v = L.values;
    const line = (name, val, target, unit, part) => `${name}: ${val == null ? 'no data' : num(val) + (unit ? ' ' + unit : '')} / ${num(target)}${unit ? ' ' + unit : ''} (${Math.round(part * 100)}%)`;
    return [
      `Longevity · ${fmtDay(k)} · ${L.pct}%${L.complete ? ' ✓' : ''}`,
      line('Active calories', v.kcal == null ? null : Math.round(v.kcal), t.kcal, 'kcal', L.parts.kcal),
      line('Steps', v.steps == null ? null : Math.round(v.steps), t.steps, '', L.parts.steps),
      line('Hours slept', v.sleepH == null ? null : Math.round(v.sleepH * 10) / 10, t.sleepH, 'h', L.parts.sleep),
    ].join('\n');
  }

  /*
   * Watch charts (Garmin). One flexible bar chart:
   *   bars: value per day (null = no data), target: dashed line,
   *   range: [low, high] per day drawn as a floating bar instead,
   *   line: 0-100 values drawn as dots + line on a right-hand axis,
   *   checks: true per day puts a tick above the bar.
   */
  function healthChart(spec) {
    const keys = spec.keys;
    const w = spec.width, h = spec.height || 170;
    const left = 40, right = spec.line ? 34 : 10, top = spec.checks ? 18 : 10, bottom = 22;
    const plotW = w - left - right, plotH = h - top - bottom;
    const vals = spec.range ? spec.range.map((r) => (r ? r[1] : null)) : spec.bars;
    const max = spec.max || niceCeil(Math.max(1, spec.target || 0, ...vals.filter((v) => v != null)));
    const slot = plotW / keys.length;
    const bw = Math.max(2, Math.min(spec.range ? 14 : 26, slot - 3));
    const yOf = (v) => top + plotH - (Math.max(0, Math.min(v, max)) / max) * plotH;
    let out = svgOpen(w, h, spec.label || 'Chart');
    [0, max / 2, max].forEach((g) => {
      out += `<line class="${g === 0 ? 'axis' : 'grid'}" x1="${left}" x2="${left + plotW}" y1="${yOf(g)}" y2="${yOf(g)}"/>`;
      out += `<text class="tick" x="${left - 6}" y="${yOf(g) + 4}" text-anchor="end">${esc(spec.tickFmt ? spec.tickFmt(g) : num(g))}</text>`;
    });
    if (spec.line) {
      [0, 50, 100].forEach((g) => (out += `<text class="tick tick-line" x="${left + plotW + 6}" y="${top + plotH - (g / 100) * plotH + 4}">${g}</text>`));
    }
    keys.forEach((k, i) => {
      const cx = left + i * slot + slot / 2, x = cx - bw / 2;
      const tip = spec.tips[i];
      out += `<g data-tip="${esc(tip)}"><rect x="${left + i * slot}" y="${top - (spec.checks ? 16 : 0)}" width="${slot}" height="${plotH + (spec.checks ? 16 : 0)}" fill="transparent"/>`;
      if (spec.range) {
        const r = spec.range[i];
        if (r && r[1] != null) {
          const lo = r[0] == null ? r[1] : r[0];
          const y1 = yOf(r[1]), y2 = yOf(lo);
          out += `<rect x="${x}" y="${y1}" width="${bw}" height="${Math.max(3, y2 - y1)}" rx="${Math.min(4, bw / 2)}" fill="${spec.color}"/>`;
        }
      } else {
        const v = spec.bars[i];
        if (v != null && v > 0) {
          const bh = Math.max(2, (Math.min(v, max) / max) * plotH);
          const fill = spec.barColor ? spec.barColor(i) : spec.color;
          out += `<path d="${roundedTop(x, top + plotH - bh, bw, bh, Math.min(4, bw / 2))}" fill="${fill}"/>`;
        }
      }
      if (spec.checks && spec.checks[i]) out += `<text class="check-mark" x="${cx}" y="${Math.max(12, (spec.bars ? yOf(spec.bars[i] || 0) : top) - 4)}" text-anchor="middle">✓</text>`;
      out += '</g>';
      const step = keys.length > 10 ? 7 : 1;
      if (i % step === 0 || (keys.length > 10 && i === keys.length - 1 && (keys.length - 1) % 7 > 2)) out += `<text class="tick" x="${cx}" y="${h - 6}" text-anchor="middle">${esc(dayTickLabel(k, keys.length))}</text>`;
    });
    if (spec.target) {
      const y = yOf(spec.target);
      out += `<line class="target-line" x1="${left}" x2="${left + plotW}" y1="${y}" y2="${y}"/>`;
    }
    if (spec.line) {
      const yl = (v) => top + plotH - (Math.max(0, Math.min(100, v)) / 100) * plotH;
      let d = '', pen = false;
      spec.line.forEach((v, i) => {
        const cx = left + i * slot + slot / 2;
        if (v == null) return (pen = false);
        d += `${pen ? 'L' : 'M'}${cx.toFixed(1)},${yl(v).toFixed(1)}`;
        pen = true;
      });
      out += `<path class="line line-thin" d="${d}" stroke="${spec.lineColor}"/>`;
      spec.line.forEach((v, i) => {
        if (v == null) return;
        out += `<circle cx="${left + i * slot + slot / 2}" cy="${yl(v)}" r="3" fill="${spec.lineColor}" class="line-dot"/>`;
      });
    }
    return out + '</svg>';
  }

  // ---------- 2. Success-rate bars with previous-period comparison ----------
  function rateBars(rows, width, prevName) {
    // rows: [{ task, now: summary, prev: summary }]
    const labelW = 170, valueW = 170, rowH = 34, top = 8;
    const plotW = Math.max(120, width - labelW - valueW);
    const w = labelW + plotW + valueW;
    const h = top + rowH * rows.length + 22;
    let out = svgOpen(w, h, 'Success rate by habit');
    [0, 0.25, 0.5, 0.75, 1].forEach((g) => {
      const x = labelW + g * plotW;
      out += `<line class="grid" x1="${x}" x2="${x}" y1="${top}" y2="${h - 18}"/>`;
      out += `<text class="tick" x="${x}" y="${h - 4}" text-anchor="middle">${g * 100}%</text>`;
    });
    rows.forEach((row, i) => {
      const y = top + i * rowH;
      const t = row.task;
      out += `<text class="row-label" x="0" y="${y + 21}">${esc(trim(t.title, 22))}</text>`;
      if (row.now.rate == null) {
        out += `<text class="muted-text" x="${labelW + 6}" y="${y + 21}">No scored days yet</text>`;
        return;
      }
      const bw = Math.max(4, row.now.rate * plotW);
      const what = t.optional ? `ticked on ${row.now.success} of ${row.now.scoredDays} days` : `${pct(row.now.rate)} over ${row.now.scoredDays} day${row.now.scoredDays === 1 ? '' : 's'}`;
      const tip = `${t.title} · ${what}` + (row.prev.rate != null ? ` · ${prevName}: ${pct(row.prev.rate)}` : '');
      out += `<g data-tip="${esc(tip)}"><rect x="${labelW}" y="${y + 6}" width="${plotW}" height="22" fill="transparent"/>`;
      out += `<path d="${roundedRight(labelW, y + 10, bw, 14, 4)}" fill="${t._color}"/></g>`;
      if (row.prev.rate != null) {
        const px = labelW + row.prev.rate * plotW;
        out += `<line class="prev-mark" x1="${px}" x2="${px}" y1="${y + 6}" y2="${y + 28}" data-tip="${esc(prevName + ': ' + pct(row.prev.rate))}"/>`;
      }
      out += `<text class="value-label" x="${labelW + plotW + 10}" y="${y + 21}">${pct(row.now.rate)}</text>`;
      if (row.prev.rate != null) {
        const diff = Math.round((row.now.rate - row.prev.rate) * 100);
        const sign = diff > 0 ? '▲ +' : diff < 0 ? '▼ ' : '';
        out += `<text class="muted-text" x="${labelW + plotW + 52}" y="${y + 21}">${diff === 0 ? 'same as' : sign + diff + ' pts vs'} ${esc(prevName)}</text>`;
      }
    });
    return out + '</svg>';
  }

  // ---------- 3. Trend lines (rolling 7-day success rate, one shared % axis) ----------
  function trendLines(tasks, keys, seriesById, width, opts) {
    opts = opts || {};
    const strip = opts.mood ? 14 : 0;
    // Taller when there are many lines, so they stay readable.
    const left = 44, right = 150, top = 12, bottom = 26 + strip, h = Math.min(440, 240 + Math.max(0, tasks.length - 6) * 12) + strip;
    const plotW = Math.max(200, width - left - right);
    const plotH = h - top - bottom;
    const w = left + plotW + right;
    const xOf = (i) => left + (keys.length === 1 ? plotW / 2 : (i / (keys.length - 1)) * plotW);
    const yOf = (v) => top + (1 - v) * plotH;
    let out = svgOpen(w, h, 'Success rate trend');
    [0, 0.5, 1].forEach((g) => {
      out += `<line class="${g === 0 ? 'axis' : 'grid'}" x1="${left}" x2="${left + plotW}" y1="${yOf(g)}" y2="${yOf(g)}"/>`;
      out += `<text class="tick" x="${left - 8}" y="${yOf(g) + 4}" text-anchor="end">${g * 100}%</text>`;
    });
    const step = keys.length > 10 ? Math.ceil(keys.length / 8) : 1;
    keys.forEach((k, i) => {
      if (i % step === 0 || i === keys.length - 1) out += `<text class="tick" x="${xOf(i)}" y="${h - 6}" text-anchor="middle">${esc(dayTickLabel(k, keys.length))}</text>`;
    });
    if (strip) {
      const slotW = keys.length > 1 ? plotW / (keys.length - 1) : plotW;
      const sw = Math.min(slotW, 40);
      out += `<text class="tick" x="${left - 6}" y="${top + plotH + 15}" text-anchor="end">Mood</text>`;
      out += moodStrip(keys, xOf, sw, top + plotH + 6, 10, left, left + plotW);
    }
    const labels = [];
    tasks.forEach((t) => {
      const vals = seriesById[t.id];
      let d = '', pen = false, last = null;
      vals.forEach((v, i) => {
        if (v == null) {
          pen = false;
          return;
        }
        d += `${pen ? 'L' : 'M'}${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`;
        pen = true;
        last = i;
      });
      out += `<path class="line${t.type === 'mood' ? ' line-mood' : ''}" d="${d}" stroke="${t._color}"/>`;
      if (last != null) {
        out += `<circle class="end-dot" cx="${xOf(last)}" cy="${yOf(vals[last])}" r="4" fill="${t._color}"/>`;
        labels.push({ y: yOf(vals[last]), x: xOf(last), text: trim(t.title, 20), color: t._color });
      }
    });
    if (tasks.length <= 4) {
      // Direct labels at line ends, nudged apart so they don't overlap.
      labels.sort((a, b) => a.y - b.y);
      for (let i = 1; i < labels.length; i++) if (labels[i].y - labels[i - 1].y < 14) labels[i].y = labels[i - 1].y + 14;
      labels.forEach((l) => (out += `<text class="direct-label" x="${left + plotW + 10}" y="${l.y + 4}">${esc(l.text)}</text>`));
    }
    // Hover layer: crosshair + tooltip with every series' value for that day.
    out += `<line class="crosshair" x1="0" x2="0" y1="${top}" y2="${top + plotH}" style="display:none"/>`;
    keys.forEach((k, i) => {
      const x0 = i === 0 ? left : (xOf(i - 1) + xOf(i)) / 2;
      const x1 = i === keys.length - 1 ? left + plotW : (xOf(i) + xOf(i + 1)) / 2;
      const lines = tasks.map((t) => {
        const v = seriesById[t.id][i];
        if (t.type === 'mood') return `Mood: ${v == null ? '–' : `${num(1 + v * 4)} of 5 (${moodLabel(Math.round(1 + v * 4))})`}`;
        return `${t.title}: ${pct(v)}`;
      });
      const today = opts.mood && S.getMood(k) ? `\nMood that day: ${moodLabel(S.getMood(k))}` : '';
      out += `<rect class="hover-band" x="${x0}" y="${top}" width="${Math.max(1, x1 - x0)}" height="${plotH}" data-x="${xOf(i)}" data-tip="${esc(fmtDay(k) + ' (last 7 days)\n' + lines.join('\n') + today)}"/>`;
    });
    return out + '</svg>';
  }

  // ---------- 4. Small multiples: count or measured value per day ----------
  function miniBars(task, keys, values, opts) {
    const strip = opts.mood ? 9 : 0;
    const w = 300, h = 150 + strip, left = 34, right = 8, top = 10, bottom = 22 + strip;
    const plotW = w - left - right, plotH = h - top - bottom;
    const target = opts.target !== undefined ? opts.target || null : opts.metric === 'value' && task.measure && task.measure.target ? task.measure.target : null;
    const max = Math.max(1, target || 0, ...values.filter((v) => v != null));
    const niceMax = niceCeil(max);
    const slot = plotW / keys.length;
    const bw = Math.max(2, Math.min(28, slot - 2));
    let out = svgOpen(w, h, task.title);
    [0, niceMax / 2, niceMax].forEach((g) => {
      const y = top + plotH - (g / niceMax) * plotH;
      out += `<line class="${g === 0 ? 'axis' : 'grid'}" x1="${left}" x2="${w - right}" y1="${y}" y2="${y}"/>`;
      out += `<text class="tick" x="${left - 6}" y="${y + 4}" text-anchor="end">${num(g)}</text>`;
    });
    keys.forEach((k, i) => {
      const v = values[i];
      const x = left + i * slot + (slot - bw) / 2;
      if (v != null && v > 0) {
        const bh = Math.max(2, (v / niceMax) * plotH);
        out += `<g data-tip="${esc(`${task.title} · ${fmtDay(k)} · ${num(v)} ${opts.unit}`)}"><rect x="${left + i * slot}" y="${top}" width="${slot}" height="${plotH}" fill="transparent"/><path d="${roundedTop(x, top + plotH - bh, bw, bh, Math.min(4, bw / 2))}" fill="${task._color}"/></g>`;
      } else {
        out += `<rect x="${left + i * slot}" y="${top}" width="${slot}" height="${plotH}" fill="transparent" data-tip="${esc(`${task.title} · ${fmtDay(k)} · ${v == null ? 'no data' : '0 ' + opts.unit}`)}"/>`;
      }
      const step = keys.length > 10 ? 7 : 1;
      if (i % step === 0) out += `<text class="tick" x="${left + i * slot + slot / 2}" y="${h - 6}" text-anchor="middle">${esc(dayTickLabel(k, keys.length))}</text>`;
    });
    if (strip) out += moodStrip(keys, (i) => left + i * slot + slot / 2, slot, top + plotH + 3, 6);
    if (target) {
      const y = top + plotH - (target / niceMax) * plotH;
      out += `<line class="target-line" x1="${left}" x2="${w - right}" y1="${y}" y2="${y}"/>`;
    }
    return out + '</svg>';
  }

  // ---------- Time spent: minutes per day, stacked by task or area ----------
  // groups: [{ title, _color, values: [minutes per key] }]
  function stackedBars(keys, groups, width, opts) {
    opts = opts || {};
    const strip = opts.mood ? 9 : 0;
    const w = width, h = 220 + strip, left = 52, right = 10, top = 12, bottom = 24 + strip;
    const plotW = w - left - right, plotH = h - top - bottom;
    const totals = keys.map((_, i) => groups.reduce((s, g) => s + (g.values[i] || 0), 0));
    const max = Math.max(10, ...totals);
    // Ticks on whole hours once days get long, otherwise on round minutes.
    const niceMax = max >= 120 ? Math.ceil(max / 60 / (max >= 600 ? 2 : 1)) * 60 * (max >= 600 ? 2 : 1) : niceCeil(max);
    const slot = plotW / keys.length;
    const bw = Math.max(3, Math.min(34, slot - 3));
    let out = svgOpen(w, h, 'Time spent per day');
    [0, niceMax / 2, niceMax].forEach((g) => {
      const y = top + plotH - (g / niceMax) * plotH;
      out += `<line class="${g === 0 ? 'axis' : 'grid'}" x1="${left}" x2="${w - right}" y1="${y}" y2="${y}"/>`;
      out += `<text class="tick" x="${left - 6}" y="${y + 4}" text-anchor="end">${g === 0 ? '0' : g % 60 === 0 && niceMax >= 120 ? g / 60 + ' h' : num(g) + 'm'}</text>`;
    });
    keys.forEach((k, i) => {
      const x = left + i * slot + (slot - bw) / 2;
      const total = totals[i];
      const lines = groups.filter((g) => g.values[i]).sort((a, b) => b.values[i] - a.values[i]).map((g) => `${g.title}: ${fmtMin(g.values[i])}`);
      const dayTip = `${fmtDay(k)} · ${total ? fmtMin(total) + ' logged' : 'no time logged'}${lines.length ? '\n' + lines.join('\n') : ''}`;
      out += `<rect x="${left + i * slot}" y="${top}" width="${slot}" height="${plotH}" fill="transparent" data-tip="${esc(dayTip)}"/>`;
      let y = top + plotH;
      const segs = groups.filter((g) => g.values[i] > 0);
      segs.forEach((g, j) => {
        const bh = (g.values[i] / niceMax) * plotH;
        y -= bh;
        const tip = `${g.title} · ${fmtDay(k)} · ${fmtMin(g.values[i])}${segs.length > 1 ? ` (of ${fmtMin(total)} that day)` : ''}`;
        const d = j === segs.length - 1 ? roundedTop(x, y, bw, bh, Math.min(4, bw / 2)) : `M${x},${y + bh}V${y}H${x + bw}V${y + bh}Z`;
        out += `<path class="stack-seg" d="${d}" fill="${g._color}" data-tip="${esc(tip)}"/>`;
      });
      const step = keys.length > 10 ? 7 : 1;
      if (i % step === 0) out += `<text class="tick" x="${left + i * slot + slot / 2}" y="${h - 6}" text-anchor="middle">${esc(dayTickLabel(k, keys.length))}</text>`;
    });
    if (strip) out += moodStrip(keys, (i) => left + i * slot + slot / 2, slot, top + plotH + 3, 6);
    return out + '</svg>';
  }

  // ---------- 5. Correlation matrix ----------
  function corrMatrix(tasks, cells, width, lag) {
    const n = tasks.length;
    const labelW = 160;
    const cell = Math.max(n > 12 ? 38 : 44, Math.min(78, (width - labelW) / n));
    const headH = 70;
    const w = labelW + cell * n;
    const h = headH + cell * n;
    let out = svgOpen(w, h, 'Correlation matrix');
    tasks.forEach((t, j) => {
      const x = labelW + j * cell + cell / 2;
      out += `<text class="row-label" transform="translate(${x + 4},${headH - 8}) rotate(-35)">${esc(trim(t.title, 16))}</text>`;
    });
    tasks.forEach((a, i) => {
      const y = headH + i * cell;
      out += `<text class="row-label" x="0" y="${y + cell / 2 + 4}">${esc(trim(a.title, 20))}</text>`;
      tasks.forEach((b, j) => {
        const x = labelW + j * cell;
        const c = cells[i][j];
        if (i === j && !lag) {
          out += `<rect class="corr-self" x="${x + 1}" y="${y + 1}" width="${cell - 2}" height="${cell - 2}" rx="4"/>`;
          return;
        }
        const r = c.r;
        const fill = r == null ? 'var(--corr-mid)' : corrColor(r);
        const lagText = lag ? `${a.title} today → ${b.title} tomorrow` : `${a.title} & ${b.title}, same day`;
        const tip = r == null ? `${lagText}\nNot enough data (${c.n} shared days)` : `${lagText}\nr = ${r.toFixed(2)} (${window.Stats.strength(r)}), ${c.n} days`;
        out += `<g data-tip="${esc(tip)}"><rect x="${x + 1}" y="${y + 1}" width="${cell - 2}" height="${cell - 2}" rx="4" style="fill:${fill}"/>`;
        out += `<text class="corr-text${r != null && Math.abs(r) >= 0.5 ? ' corr-text-strong' : ''}" x="${x + cell / 2}" y="${y + cell / 2 + 4}" text-anchor="middle">${r == null ? '–' : r.toFixed(2)}</text></g>`;
      });
    });
    return out + '</svg>';
  }

  // Diverging scale: red (negative) <- gray -> blue (positive).
  function corrColor(r) {
    const a = Math.min(1, Math.abs(r));
    const pole = r >= 0 ? 'var(--corr-pos)' : 'var(--corr-neg)';
    return `color-mix(in oklab, ${pole} ${Math.round(a * 100)}%, var(--corr-mid))`;
  }

  // ---------- helpers ----------
  function trim(s, n) {
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }
  function niceCeil(v) {
    if (v <= 1) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }
  function roundedTop(x, y, w, h, r) {
    r = Math.min(r, h, w / 2);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }
  function roundedRight(x, y, w, h, r) {
    r = Math.min(r, w, h / 2);
    return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
  }

  // ---------- Effort by area: a wheel with one spoke per area ----------
  // rows/prevRows from Stats.areaEffort (built-in areas only).
  // lens 'rate': spoke length = share of scheduled dailies done.
  // lens 'share': spoke length = share of everything done, scaled so the
  // busiest area reaches the outer ring.
  function areaWheel(rows, prevRows, lens, size, prevName) {
    const padX = 110, padY = 56, R = size / 2 - padY, W = size + 2 * (padX - padY), cx = W / 2, cy = size / 2;
    const n = rows.length;
    const totalNow = rows.reduce((s, r) => s + r.done, 0) || 0;
    const totalPrev = prevRows.reduce((s, r) => s + r.done, 0) || 0;
    const valOf = (r, total) => (lens === 'rate' ? r.rate : total ? r.done / total : r.count ? 0 : null);
    const now = rows.map((r) => valOf(r, totalNow));
    const prev = prevRows.map((r) => valOf(r, totalPrev));
    let outer = 1;
    if (lens === 'share') {
      const mx = Math.max(0.05, ...now.filter((v) => v != null), ...prev.filter((v) => v != null));
      outer = Math.min(1, Math.ceil(mx * 10) / 10);
    }
    const ang = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
    const pt = (i, v) => [cx + Math.cos(ang(i)) * R * Math.min(1, (v || 0) / outer), cy + Math.sin(ang(i)) * R * Math.min(1, (v || 0) / outer)];
    let out = svgOpen(W, size, lens === 'rate' ? 'Share of scheduled dailies done, by area' : 'Share of effort by area');
    [0.25, 0.5, 0.75, 1].forEach((g) => {
      const ring = rows.map((_, i) => pt(i, g * outer).map((v) => v.toFixed(1)).join(',')).join(' ');
      out += `<polygon class="wheel-ring" points="${ring}"/>`;
      // Ring labels sit between the first two spokes, clear of the dots.
      const a = -Math.PI / 2 + Math.PI / n;
      if (g === 0.5 || g === 1) out += `<text class="tick wheel-tick" x="${(cx + Math.cos(a) * R * g + 3).toFixed(1)}" y="${(cy + Math.sin(a) * R * g - 3).toFixed(1)}">${Math.round(g * outer * 100)}%</text>`;
    });
    rows.forEach((r, i) => {
      const [x, y] = pt(i, outer);
      out += `<line class="wheel-spoke" x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}"/>`;
      const lx = cx + Math.cos(ang(i)) * (R + 16), ly = cy + Math.sin(ang(i)) * (R + 16);
      const anchor = Math.abs(lx - cx) < 8 ? 'middle' : lx > cx ? 'start' : 'end';
      const dy = ly < cy - R * 0.7 ? -2 : ly > cy + R * 0.7 ? 12 : 4;
      const empty = !r.count || (lens === 'rate' && r.rate == null);
      out += `<text class="wheel-label${empty ? ' wheel-label-empty' : ''}" x="${lx.toFixed(1)}" y="${(ly + dy).toFixed(1)}" text-anchor="${anchor}"><tspan style="fill:${r.info.color}">●</tspan> ${esc(r.info.name)}</text>`;
      const v = now[i];
      const sub = !r.count ? 'no dailies yet' : v == null ? (lens === 'rate' ? 'only optional items' : '–') : pct(v);
      out += `<text class="wheel-sub" x="${lx.toFixed(1)}" y="${(ly + dy + 14).toFixed(1)}" text-anchor="${anchor}">${esc(sub)}</text>`;
    });
    const poly = (vals) => vals.map((v, i) => pt(i, v).map((c) => c.toFixed(1)).join(',')).join(' ');
    if (prev.some((v) => v != null)) out += `<polygon class="wheel-prev" points="${poly(prev)}"><title>${esc(prevName)}</title></polygon>`;
    out += `<polygon class="wheel-now" points="${poly(now)}"/>`;
    rows.forEach((r, i) => {
      const v = now[i];
      if (v == null) return;
      const [x, y] = pt(i, v);
      const p = prev[i];
      const tip = `${r.info.name} · ${lens === 'rate' ? pct(r.rate) + ' of scheduled dailies done' : pct(v) + ' of everything done'} · ${num(r.done)} done${r.minutes ? ` · ${Math.round(r.minutes)} min logged` : ''}${p != null ? ` · ${prevName}: ${pct(p)}` : ''}`;
      out += `<circle class="wheel-dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" style="fill:${r.info.color}" data-tip="${esc(tip)}"/>`;
    });
    return out + '</svg>';
  }

  window.Charts = { areaWheel, stackedBars, fmtMin, dayGrid, rateBars, trendLines, miniBars, corrMatrix, healthChart, longevityTip, esc, pct, num, fmtDay, moodFill };
})();
