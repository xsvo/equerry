/*
 * Health page: recovery (muscles, itch, pain) and health standards. Rules and data are in
 * health-data.js; this file draws the page and handles its clicks.
 */
(function () {
  'use strict';
  const S = window.Store;
  const H = window.HealthData;
  const esc = window.Charts.esc;
  const fmtDay = window.Charts.fmtDay;

  const UI_KEY = 'minimal-tracker-ui-health';
  const ui = Object.assign(
    { tab: 'gym', body: 'muscles', date: null, section: 'all', detail: null, entry: false, entrySection: 'vitals', paste: false, draft: null, showMissing: false, compare: null, rangeEdit: false },
    readUi()
  );
  ui.entry = false;
  ui.draft = null;
  ui.date = null;
  let hooks = { render: () => {}, toast: () => {} };

  function readUi() {
    try {
      const v = JSON.parse(localStorage.getItem(UI_KEY) || '{}');
      return { tab: v.tab === 'std' ? 'std' : 'gym', body: ['muscles', 'itch', 'throb'].includes(v.body) ? v.body : 'muscles', section: v.section || 'all', compare: Array.isArray(v.compare) ? v.compare : null };
    } catch (e) {
      return {};
    }
  }
  function keepUi() {
    try {
      localStorage.setItem(UI_KEY, JSON.stringify({ tab: ui.tab, body: ui.body, section: ui.section, compare: ui.compare }));
    } catch (e) {
      /* ignore */
    }
  }
  function init(h) {
    hooks = Object.assign(hooks, h);
  }
  const today = () => S.todayKey();
  const curDate = () => ui.date || today();
  const CLS = H.CLASS_NAME;

  function pill(cls, text) {
    return `<span class="hl-pill hl-${cls || 'none'}">${esc(text || CLS[cls] || 'No range')}</span>`;
  }

  // ---------- page ----------
  function renderPage() {
    let html = '<div class="health-page">';
    html += `<div class="hl-head">
      <div><h2>Health</h2><p class="muted">Recovery (muscles, itch and pain) and occasional health checks. Ranges are general guidance, not medical advice.</p></div>
      <div class="segmented" role="tablist">
        <button class="${ui.tab === 'gym' ? 'on' : ''}" data-action="hl-tab" data-tab="gym" role="tab" aria-selected="${ui.tab === 'gym'}">Recovery</button>
        <button class="${ui.tab === 'std' ? 'on' : ''}" data-action="hl-tab" data-tab="std" role="tab" aria-selected="${ui.tab === 'std'}">Health standards</button>
      </div>
    </div>`;
    html += ui.tab === 'std' ? renderStandards() : renderGym();
    return html + '</div>';
  }

  // ---------- recovery ----------
  const LEVEL_TEXT = { ready: 'Ready', done: 'Trained', rest: 'Rest it', stop: 'Don’t train', reduce: 'Reduce load', slow: 'Slow progression' };

  function renderGym() {
    const date = curDate();
    const isToday = date === today();
    const adv = H.advise(date);
    const label = S.parseKey(date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    let html = `<div class="hl-datebar">
      <button class="icon-btn" data-action="hl-day" data-step="-1" aria-label="Previous day">‹</button>
      <b>${isToday ? 'Today' : esc(label)}</b>${isToday ? `<span class="muted">${esc(label)}</span>` : ''}
      <button class="icon-btn" data-action="hl-day" data-step="1" aria-label="Next day" ${isToday ? 'disabled' : ''}>›</button>
      ${isToday ? '' : '<button class="text-btn" data-action="hl-day" data-step="0">Back to today</button>'}
    </div>`;
    // One tracker at a time: muscle groups, itch or pain, switched with these buttons.
    const views = [['muscles', 'Muscle groups']].concat(H.FLARES.map((f) => [f.id, f.name]));
    html += `<div class="segmented hl-body-switch" role="tablist" aria-label="What to track">${views
      .map(([id, name]) => `<button class="${ui.body === id ? 'on' : ''}" data-action="hl-body" data-body="${id}" role="tab" aria-selected="${ui.body === id}">${esc(name)}</button>`)
      .join('')}</div>`;
    if (ui.body !== 'muscles' && H.FLARES.some((f) => f.id === ui.body)) return html + flareCard(ui.body, date, isToday);
    html += `<section class="card"><div class="card-head"><h3>Advice for ${isToday ? 'today' : 'this day'}</h3>
      <p class="card-sub">From what you trained and how each muscle feels. About 48 hours between hard sessions for the same muscle is the usual guide.</p></div>
      <ul class="hl-tips">${adv.tips.map((t) => `<li class="hl-tip hl-lv-${t.level}">${esc(t.text)}</li>`).join('')}</ul></section>`;

    html += `<section class="card"><div class="card-head card-head-row"><div><h3>Muscle groups</h3>
      <p class="card-sub">Tick what you trained, then mark how each muscle feels on the following days until it is painless again. Click a mark again to clear it.</p></div></div>
      <div class="hl-muscles">`;
    Object.keys(H.REGIONS).forEach((r) => {
      html += `<div class="hl-region">${esc(H.REGIONS[r])}</div>`;
      adv.infos
        .filter((i) => i.region === r)
        .forEach((i) => {
          const day = H.gymDay(date);
          const mark = (day.s || {})[i.id] || null;
          const a = adv.per[i.id];
          const carried = !mark && i.feel ? ` <span class="muted" title="Last mark">(${i.feelFrom === S.addDays(date, -1) ? 'yesterday' : '2 days ago'}: ${esc(H.FEEL[i.feel].toLowerCase())})</span>` : '';
          const rec = i.durations.length ? `Usually ${H.fmtDays(i.typical)}${i.last != null ? ` · last ${H.fmtDays(i.last)}` : ''}` : i.open && i.open.worst && i.openDays != null ? `Recovering ${H.fmtDays(i.openDays)} so far` : '';
          html += `<div class="hl-mrow">
            <div class="hl-mname"><b>${esc(i.name)}</b><span class="muted">${i.lastTrained ? (i.daysSinceTrained === 0 ? 'Trained today' : `Trained ${i.daysSinceTrained === 1 ? 'yesterday' : i.daysSinceTrained + ' days ago'}`) : 'Not trained yet'}${rec ? ' · ' + esc(rec) : ''}</span></div>
            <button class="hl-trained ${i.trainedToday ? 'on' : ''}" data-action="hl-trained" data-m="${i.id}" aria-pressed="${i.trainedToday}">${i.trainedToday ? '✓ Trained' : 'Trained'}</button>
            <div class="segmented small hl-feel" role="group" aria-label="${esc(i.name)} feels">
              ${['ok', 'sore', 'pain'].map((f) => `<button class="${mark === f ? 'on hl-f-' + f : ''}" data-action="hl-feel" data-m="${i.id}" data-f="${f}" aria-pressed="${mark === f}">${H.FEEL[f]}</button>`).join('')}
            </div>
            <div class="hl-madv"><span class="hl-lv hl-lv-${a.level}">${LEVEL_TEXT[a.level]}</span>${carried}<span class="hl-advtext">${esc(a.text)}</span></div>
          </div>`;
        });
    });
    html += '</div></section>';
    html += `<section class="card"><div class="card-head"><h3>Last 4 weeks</h3><p class="card-sub">Each square is a day. Dot = trained.</p></div>
      <div class="chart-wrap">${gymGrid(date)}</div>
      <div class="legend"><span><i class="lg hl-sw-ok"></i>Painless</span><span><i class="lg hl-sw-sore"></i>Bruised</span><span><i class="lg hl-sw-pain"></i>In pain</span><span><i class="lg lg-none"></i>Not marked</span><span><i class="hl-dot-key"></i>Trained</span></div></section>`;
    html += `<section class="card"><div class="card-head"><h3>Recovery time</h3><p class="card-sub">Days from training (or first sore day) until it felt painless. Bar = usual (median), mark = last time.</p></div>${recoveryBars(adv.infos)}</section>`;
    return html;
  }

  // ---------- itch and pain ----------
  function flareCard(kind, date, isToday) {
    const info = H.flareInfo(kind, date);
    const def = info.def;
    let html = `<section class="card hl-flare"><div class="card-head card-head-row"><div><h3>${esc(def.name)}</h3>
      <p class="card-sub">${esc(def.sub)} Mark each place every day it bothers you, and <b>None</b> once it's gone: that ends the flare and times it. Click a mark again to clear it.</p></div>
      <button class="small-btn" data-action="hl-flare-clear" data-kind="${kind}">All None ${isToday ? 'today' : 'this day'}</button></div>
      <ul class="hl-tips">${info.tips.map((t) => `<li class="hl-tip hl-lv-${t.level}">${esc(t.text)}</li>`).join('')}</ul>
      <div class="hl-flare-rows">`;
    info.locs.forEach((l) => {
      const carried = l.mark == null && l.level != null ? ` <span class="muted">(${l.from === S.addDays(date, -1) ? 'yesterday' : '2 days ago'}: ${esc(H.LEVELS[l.level].toLowerCase())})</span>` : '';
      const facts = [];
      if (l.open) facts.push(`Flare day ${l.openDays}`);
      if (l.durations.length) facts.push(`usually ${H.fmtDays(l.typical)}${l.last != null ? ` · last ${H.fmtDays(l.last)}` : ''}`);
      if (l.recent) facts.push(`${l.recent} flare${l.recent === 1 ? '' : 's'} in 90 days`);
      html += `<div class="hl-frow"><div class="hl-mname"><b>${esc(l.name)}</b><span class="muted">${esc(facts.join(' · ')) || 'Nothing marked yet'}${carried}</span></div>
        <div class="segmented small hl-levels" role="group" aria-label="${esc(def.name)}: ${esc(l.name)}">
          ${H.LEVELS.map((n, i) => `<button class="${l.mark === i ? 'on hl-l' + i : ''}" data-action="hl-flare" data-kind="${kind}" data-loc="${l.id}" data-v="${i}" aria-pressed="${l.mark === i}">${n}</button>`).join('')}
        </div></div>`;
    });
    html += '</div>';
    html += `<div class="chart-wrap">${flareGrid(kind, date)}</div>
      <div class="legend"><span><i class="lg hl-sw-l0"></i>None</span><span><i class="lg hl-sw-l1"></i>Subtle</span><span><i class="lg hl-sw-l2"></i>Annoying</span><span><i class="lg hl-sw-l3"></i>Intense</span><span><i class="lg lg-none"></i>Not marked</span></div>`;
    const withFlares = info.locs.filter((l) => l.durations.length);
    if (withFlares.length) {
      const max = Math.max(3, ...withFlares.map((l) => Math.max(l.typical, l.last || 0)));
      html += `<h4 class="hl-subhead">How long flares last</h4><div class="hl-bars">${withFlares
        .map((l) => `<div class="hl-bar-row"><span>${esc(l.name)}</span><div class="hl-bar-track"><div class="hl-bar" style="width:${(l.typical / max) * 100}%"></div>${l.last != null ? `<i class="hl-bar-last" style="left:${(l.last / max) * 100}%" title="Last: ${H.fmtDays(l.last)}"></i>` : ''}</div><b>${H.fmtDays(l.typical)}</b><span class="muted">${l.durations.length}×</span></div>`)
        .join('')}</div>`;
    }
    html += `<p class="hint">Compare it with sleep, food, weather, stress and more on Graphs: “${esc(def.name)} (worst)” and each place are chips there once marked.</p>`;
    return html + '</section>';
  }

  function flareGrid(kind, date) {
    const def = H.FLARES.find((f) => f.id === kind);
    const n = 28;
    const keys = [];
    for (let i = n - 1; i >= 0; i--) keys.push(S.addDays(date, -i));
    const lw = 130;
    const cw = 18;
    const ch = 16;
    const gap = 3;
    const w = lw + n * (cw + gap);
    const h = 22 + def.locs.length * (ch + gap);
    let s = `<svg class="chart hl-grid" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(def.name)} over the last 4 weeks">`;
    keys.forEach((k, j) => {
      const d = S.parseKey(k);
      if (j % 7 === 0 || j === n - 1) s += `<text class="tick" x="${lw + j * (cw + gap) + cw / 2}" y="12" text-anchor="middle">${d.getDate()}/${d.getMonth() + 1}</text>`;
    });
    def.locs.forEach(([loc, name], i) => {
      const y = 20 + i * (ch + gap);
      s += `<text class="row-label" x="0" y="${y + ch / 2 + 4}">${esc(name)}</text>`;
      keys.forEach((k, j) => {
        const v = H.flareDay(kind, k)[loc];
        s += `<rect class="hl-cell ${v != null ? 'hl-cl-' + v : ''}" x="${lw + j * (cw + gap)}" y="${y}" width="${cw}" height="${ch}" rx="3"><title>${esc(name)} · ${fmtDay(k)}: ${v != null ? H.LEVELS[v] : 'not marked'}</title></rect>`;
      });
    });
    return s + '</svg>';
  }

  function gymGrid(date) {
    const n = 28;
    const keys = [];
    for (let i = n - 1; i >= 0; i--) keys.push(S.addDays(date, -i));
    const lw = 150;
    const cw = 18;
    const ch = 18;
    const gap = 3;
    const w = lw + n * (cw + gap);
    const h = 22 + H.MUSCLES.length * (ch + gap);
    let s = `<svg class="chart hl-grid" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Muscle soreness over the last 4 weeks">`;
    keys.forEach((k, j) => {
      const d = S.parseKey(k);
      if (j % 7 === 0 || j === n - 1) s += `<text class="tick" x="${lw + j * (cw + gap) + cw / 2}" y="12" text-anchor="middle">${d.getDate()}/${d.getMonth() + 1}</text>`;
    });
    H.MUSCLES.forEach((m, i) => {
      const y = 20 + i * (ch + gap);
      s += `<text class="row-label" x="0" y="${y + ch / 2 + 4}">${esc(m.name)}</text>`;
      keys.forEach((k, j) => {
        const day = H.gymDay(k);
        const f = (day.s || {})[m.id];
        const x = lw + j * (cw + gap);
        s += `<rect class="hl-cell hl-c-${f || 'none'}" x="${x}" y="${y}" width="${cw}" height="${ch}" rx="3"><title>${esc(m.name)} · ${fmtDay(k)}: ${f ? H.FEEL[f] : 'not marked'}${(day.t || []).includes(m.id) ? ' · trained' : ''}</title></rect>`;
        if ((day.t || []).includes(m.id)) s += `<circle class="hl-tdot" cx="${x + cw / 2}" cy="${y + ch / 2}" r="3.5" pointer-events="none"/>`;
      });
    });
    return s + '</svg>';
  }

  function recoveryBars(infos) {
    const rows = infos.filter((i) => i.durations.length);
    if (!rows.length) return '<p class="empty">No full recoveries recorded yet. Tick “Trained”, then mark the muscle each day until it is painless.</p>';
    const max = Math.max(3, ...rows.map((r) => Math.max(r.typical, r.last || 0)));
    return `<div class="hl-bars">${rows
      .map(
        (r) => `<div class="hl-bar-row"><span>${esc(r.name)}</span>
        <div class="hl-bar-track"><div class="hl-bar" style="width:${(r.typical / max) * 100}%"></div>${r.last != null ? `<i class="hl-bar-last" style="left:${(r.last / max) * 100}%" title="Last: ${H.fmtDays(r.last)}"></i>` : ''}</div>
        <b>${H.fmtDays(r.typical)}</b><span class="muted">${r.durations.length}×</span></div>`
      )
      .join('')}</div>`;
  }

  // ---------- health standards ----------
  function renderStandards() {
    const p = H.profile();
    const age = H.ageOn(today());
    const w = H.latest('weight');
    let html = `<section class="card hl-profile"><form class="hl-profile-form settings-form" data-form="hl-profile">
      <label class="field"><span>Sex (for ranges)</span><select name="sex"><option value="">Not set</option><option value="m" ${p.sex === 'm' ? 'selected' : ''}>Male</option><option value="f" ${p.sex === 'f' ? 'selected' : ''}>Female</option></select></label>
      <label class="field"><span>Birth date</span><input type="date" name="birth" value="${esc(p.birth || '')}"></label>
      <label class="field"><span>or age</span><input type="number" name="age" min="1" max="120" value="${p.birth ? '' : p.age != null ? p.age : ''}" ${p.birth ? 'disabled placeholder="' + (age != null ? age : '') + '"' : ''}></label>
      <div class="hl-profile-facts"><span>Age <b>${age != null ? age : '–'}</b></span><span>Weight <b>${w ? H.fmtValue('weight', w.v) + ' kg' : '–'}</b></span></div>
      <button class="secondary-btn" type="submit">Save</button>
    </form>${!p.sex || age == null ? '<p class="hint">Set sex and age: many ranges (hormones, blood counts, fitness tests) depend on them.</p>' : ''}</section>`;

    html += summaryCard();
    html += `<div class="hl-toolbar">
      <div class="segmented">${[['all', 'All'], ['vitals', 'Vitals'], ['biomarkers', 'Biomarkers'], ['fitness', 'Fitness']].map(([id, n]) => `<button class="${ui.section === id ? 'on' : ''}" data-action="hl-section" data-s="${id}">${n}</button>`).join('')}</div>
      <div class="button-row"><label class="secondary-btn hl-import-btn" title="Import a Health results file (.json)">Import results file<input type="file" accept=".json,application/json" data-hl-import hidden></label><button class="primary-btn" data-action="hl-entry">${ui.entry ? 'Close results form' : 'Add results'}</button></div>
    </div>`;
    if (ui.entry) html += entryCard();
    if (ui.detail) html += detailCard(ui.detail);
    html += classLists();
    html += progressCard();
    html += recordCard();
    html += `<p class="footnote">Default ranges are typical adult values. Results show in the units you enter them in. Labs differ, and ranges cannot judge your health: talk to a doctor about anything marked To improve. <b>Normal</b> is the usual range for people (the lab's own range when you paste it in); <b>Ideal</b> is a tighter range for best function. Click any test to change its ranges.</p>`;
    return html;
  }

  function inSection(m) {
    return ui.section === 'all' || m.section === ui.section;
  }

  function summaryCard() {
    const dates = H.testDates();
    if (!dates.length) {
      return `<section class="card"><div class="card-head"><h3>No results yet</h3><p class="card-sub">Add results from a check-up, blood test or fitness test day. You don't need all of them: add what you have, every month or few months, and the page shows what moved.</p></div></section>`;
    }
    const last = dates[dates.length - 1];
    let html = '<section class="card"><div class="hl-summary">';
    H.SECTIONS.forEach((sec) => {
      const counts = { improve: 0, normal: 0, ideal: 0, none: 0 };
      let better = 0;
      let worse = 0;
      let recorded = 0;
      sec.list.forEach((m) => {
        const all = H.results(m.k);
        if (!all.length) return;
        recorded++;
        const cur = all[all.length - 1];
        const c = H.classify(m.k, cur.v, cur.date);
        counts[c || 'none']++;
        if (all.length > 1) {
          const ch = H.change(m.k, all[all.length - 2], cur);
          if (ch > 0) better++;
          else if (ch < 0) worse++;
        }
      });
      const total = counts.improve + counts.normal + counts.ideal;
      html += `<div class="hl-sum"><div class="hl-sum-head"><b>${sec.name}</b><span class="muted">${recorded} of ${sec.list.length} recorded</span></div>
        ${total ? `<div class="hl-stack">${['improve', 'normal', 'ideal'].map((c) => (counts[c] ? `<i class="hl-st-${c}" style="flex:${counts[c]}" title="${CLS[c]}: ${counts[c]}"></i>` : '')).join('')}</div>` : '<div class="hl-stack"></div>'}
        <div class="hl-sum-counts">${['improve', 'normal', 'ideal'].map((c) => `<span>${pill(c)} <b>${counts[c]}</b></span>`).join('')}${counts.none ? `<span class="muted">${counts.none} without range</span>` : ''}</div>
        ${better || worse ? `<p class="hl-sum-change"><span class="hl-up">▲ ${better} better</span> <span class="hl-down">▼ ${worse} worse</span> <span class="muted">since the reading before</span></p>` : ''}
      </div>`;
    });
    html += `</div><p class="card-sub">Latest results ${esc(fmtDay(last, { day: 'numeric', month: 'short', year: 'numeric' }))} · ${dates.length} test date${dates.length === 1 ? '' : 's'}</p></section>`;
    return html;
  }

  function classLists() {
    const groups = { improve: [], normal: [], ideal: [], none: [] };
    const missing = [];
    H.SECTIONS.forEach((sec) =>
      sec.list.forEach((m) => {
        if (!inSection(m)) return;
        const all = H.results(m.k);
        if (!all.length) return missing.push(m);
        const cur = all[all.length - 1];
        const c = H.classify(m.k, cur.v, cur.date);
        groups[c || 'none'].push({ m, all, cur, c });
      })
    );
    const col = (c, title, list) => `<section class="card hl-col hl-col-${c}"><div class="card-head"><h3>${pill(c, title)} <span class="count">${list.length}</span></h3></div>
      ${list.length ? `<ul class="hl-list">${list.map(rowHtml).join('')}</ul>` : '<p class="empty">Nothing here.</p>'}</section>`;
    let html = '<div class="hl-cols">';
    html += col('improve', 'To improve', groups.improve);
    html += col('normal', 'Normal', groups.normal);
    html += col('ideal', 'Ideal', groups.ideal);
    html += '</div>';
    if (groups.none.length) html += `<section class="card"><div class="card-head"><h3>Recorded, no range</h3><p class="card-sub">Click one to set your own range.</p></div><ul class="hl-list hl-list-wide">${groups.none.map(rowHtml).join('')}</ul></section>`;
    if (missing.length) {
      html += `<section class="card"><button class="fold" data-action="hl-missing" aria-expanded="${ui.showMissing}">${ui.showMissing ? '▾' : '▸'} Not recorded yet (${missing.length})</button>
        ${ui.showMissing ? `<div class="hl-missing">${missing.map((m) => `<button class="chip" data-action="hl-add-one" data-k="${m.k}">${esc(m.n)}</button>`).join('')}</div>` : ''}</section>`;
    }
    return html;
  }

  function rowHtml(g) {
    const { m, all, cur } = g;
    const prev = all.length > 1 ? all[all.length - 2] : null;
    const ch = H.change(m.k, prev, cur);
    const arrow = ch == null ? '' : ch > 0 ? '<span class="hl-up" title="Better than last time">▲</span>' : ch < 0 ? '<span class="hl-down" title="Worse than last time">▼</span>' : '<span class="muted" title="Same as last time">=</span>';
    return `<li><button class="hl-row ${ui.detail === m.k ? 'on' : ''}" data-action="hl-detail" data-k="${m.k}">
      <span class="hl-row-name">${esc(m.n)}<small>${esc(H.rangeText(m.k, cur.date))}</small></span>
      ${all.length > 1 && !m.opts ? spark(m.k, all) : ''}
      <span class="hl-row-val"><b>${esc(H.fmtRec(cur))}</b> <small>${esc(H.unitOf(m.k))}</small>${labTag(cur)} ${arrow}<small class="muted">${esc(fmtDay(cur.date, { day: 'numeric', month: 'short', year: '2-digit' }))}</small></span>
    </button></li>`;
  }

  // The lab's H / L flag (or outside its range) as a small tag.
  function labTag(rec) {
    const out = H.labOut(rec);
    return out ? ` <span class="hl-flag" title="Outside the lab's range${rec.lab.text ? ' (' + esc(rec.lab.text) + ')' : ''}">${out}</span>` : '';
  }

  function spark(key, all) {
    const pts = all.slice(-8).map((r) => ({ v: Number(r.v), c: H.classify(key, r.v, r.date) }));
    const vals = pts.map((p) => p.v);
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    if (hi === lo) {
      hi += 1;
      lo -= 1;
    }
    const w = 64;
    const h = 20;
    const x = (i) => 3 + (i * (w - 6)) / Math.max(1, pts.length - 1);
    const y = (v) => h - 3 - ((v - lo) / (hi - lo)) * (h - 6);
    return `<svg class="hl-spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><polyline points="${pts.map((p, i) => `${x(i)},${y(p.v)}`).join(' ')}" fill="none" stroke="var(--axis)" stroke-width="1.5"/>${pts.map((p, i) => `<circle class="hl-pt-${p.c || 'none'}" cx="${x(i)}" cy="${y(p.v)}" r="2.3"/>`).join('')}</svg>`;
  }

  // ---------- one test: chart, history, range ----------
  function detailCard(key) {
    const m = H.BY_KEY[key];
    if (!m) return '';
    const all = H.results(key);
    const r = H.rangeFor(key, today());
    let html = `<section class="card hl-detail"><div class="card-head card-head-row"><div><h3>${esc(m.n)}</h3>
      <p class="card-sub">${esc([H.unitOf(key), H.rangeText(key, today()), m.note || ''].filter(Boolean).join(' · '))}${H.isCustom(key) ? ' · <b>your range</b>' : ''}</p></div>
      <div class="button-row"><button class="small-btn" data-action="hl-add-one" data-k="${key}">Add a result</button><button class="icon-btn" data-action="hl-detail" data-k="" aria-label="Close">✕</button></div></div>`;
    if (all.length && !m.opts) html += `<div class="chart-wrap">${detailChart(key, all)}</div>`;
    if (all.length) {
      html += `<table class="data-table hl-hist"><thead><tr><th>Date</th><th>Value</th><th>Lab range</th><th>Class</th><th>Change</th><th></th></tr></thead><tbody>${all
        .slice()
        .reverse()
        .map((rec, i, arr) => {
          const prev = arr[i + 1];
          const c = H.classify(key, rec.v, rec.date);
          const ch = H.change(key, prev, rec);
          let diff = '';
          if (prev && !m.opts) {
            const d = Number(rec.v) - Number(prev.v);
            diff = `${d > 0 ? '+' : ''}${H.fmtValue(key, d)}`;
            if (m.kind === 'time') diff = `${d > 0 ? '+' : '−'}${H.fmtValue(key, Math.abs(d))}`;
          }
          const nt = H.notesFor(rec.date);
          return `<tr><td>${esc(fmtDay(rec.date, { day: 'numeric', month: 'short', year: 'numeric' }))}${nt && nt.fasting ? `<br><small class="muted">${esc(nt.fasting)}</small>` : ''}</td><td><b>${esc(H.fmtRec(rec))}</b> ${esc(H.unitOf(key))}${labTag(rec)}${rec.raw ? `<br><small class="muted" title="As entered">${esc(rec.raw)}</small>` : ''}</td><td class="muted">${rec.lab && rec.lab.text ? esc(rec.lab.text) : ''}</td><td>${pill(c)}</td>
            <td>${ch == null ? '' : `<span class="${ch > 0 ? 'hl-up' : ch < 0 ? 'hl-down' : 'muted'}">${ch > 0 ? '▲ better' : ch < 0 ? '▼ worse' : '= same'}</span>`} <span class="muted">${esc(diff)}</span></td>
            <td><button class="text-btn danger" data-action="hl-del" data-id="${rec.id}" aria-label="Delete this result">Delete</button></td></tr>`;
        })
        .join('')}</tbody></table>`;
      const notes = Array.from(new Set(all.map((r) => r.date)))
        .map((d) => ({ d, c: H.commentsFor(key, d) }))
        .filter((x) => x.c.length);
      if (notes.length) html += `<div class="hl-notes">${notes.map((x) => `<p><b>Comment, ${esc(fmtDay(x.d, { day: 'numeric', month: 'short', year: 'numeric' }))}:</b> ${esc(x.c.join(' '))}</p>`).join('')}</div>`;
    } else html += '<p class="empty">No results yet.</p>';
    if (!m.opts) {
      const base = H.baseRange(m, H.ctxFor(today()));
      const cur = r || [null, null, null, null];
      const f = (x) => (x == null ? '' : m.kind === 'time' ? H.fmtValue(key, x) : Number(H.fromBase(key, x).toPrecision(4)));
      html += `<button class="fold" data-action="hl-range" aria-expanded="${ui.rangeEdit}">${ui.rangeEdit ? '▾' : '▸'} Change range</button>`;
      if (ui.rangeEdit)
        html += `<form class="hl-range-form settings-form" data-form="hl-range" data-k="${key}">
        <label class="field"><span>Normal from</span><input name="a" inputmode="decimal" value="${esc(f(cur[0]))}"></label>
        <label class="field"><span>Ideal from</span><input name="b" inputmode="decimal" value="${esc(f(cur[1]))}"></label>
        <label class="field"><span>Ideal up to</span><input name="c" inputmode="decimal" value="${esc(f(cur[2]))}"></label>
        <label class="field"><span>Normal up to</span><input name="d" inputmode="decimal" value="${esc(f(cur[3]))}"></label>
        <div class="button-row"><button class="secondary-btn" type="submit">Save range</button>${H.isCustom(key) ? `<button class="text-btn" type="button" data-action="hl-range-reset" data-k="${key}">Back to default${base ? ` (${base.map((x) => (x == null ? '–' : f(x))).join(' / ')})` : ''}</button>` : ''}</div>
        <p class="hint">In ${esc(H.unitOf(key) || 'the test\'s unit')}. Inside the ideal limits = Ideal, inside the normal limits = Normal, outside = To improve. Leave a box empty for no limit. A lab range pasted with a result counts as Normal for that result.</p>
      </form>`;
    }
    return html + '</section>';
  }

  function detailChart(key, all) {
    const W = 720;
    const Hh = 220;
    const L = 48;
    const R = 16;
    const T = 14;
    const B = 28;
    const r = H.effectiveRange(key, today());
    const vals = all.map((x) => Number(x.v));
    const lim = (r || []).filter((x) => x != null);
    let lo = Math.min(...vals, ...lim);
    let hi = Math.max(...vals, ...lim);
    const pad = (hi - lo) * 0.12 || Math.abs(hi) * 0.1 || 1;
    lo -= pad;
    hi += pad;
    const t0 = S.parseKey(all[0].date).getTime();
    const t1 = S.parseKey(all[all.length - 1].date).getTime();
    const span = Math.max(1, t1 - t0);
    const x = (d) => (all.length === 1 ? (L + W - R) / 2 : L + ((S.parseKey(d).getTime() - t0) / span) * (W - L - R));
    const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (Hh - T - B);
    const clampY = (v) => Math.max(T, Math.min(Hh - B, y(v)));
    let s = `<svg class="chart hl-detail-chart" viewBox="0 0 ${W} ${Hh}" width="${W}" height="${Hh}" role="img" aria-label="${esc(H.BY_KEY[key].n)} over time">`;
    if (r) {
      const [a, b, c, d] = r;
      const band = (from, to, cls) => {
        const y1 = clampY(to == null ? hi : to);
        const y2 = clampY(from == null ? lo : from);
        if (y2 - y1 > 0.5) s += `<rect class="${cls}" x="${L}" y="${y1}" width="${W - L - R}" height="${y2 - y1}"/>`;
      };
      band(null, a != null ? a : b, a != null ? 'hl-band-improve' : 'hl-band-normal');
      if (a != null && b != null) band(a, b, 'hl-band-normal');
      if (b != null || c != null) band(b, c, 'hl-band-ideal');
      if (c != null && d != null) band(c, d, 'hl-band-normal');
      if (c != null || d != null) band(d != null ? d : c, null, d != null ? 'hl-band-improve' : 'hl-band-normal');
      if (b == null && c == null) {
        /* only outer limits: nothing marked ideal */
      }
    }
    for (let i = 0; i <= 4; i++) {
      const v = lo + ((hi - lo) * i) / 4;
      s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="tick" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${esc(H.fmtValue(key, v))}</text>`;
    }
    if (all.length > 1) s += `<polyline class="hl-line" points="${all.map((p) => `${x(p.date)},${y(Number(p.v))}`).join(' ')}"/>`;
    all.forEach((p, i) => {
      const c = H.classify(key, p.v, p.date);
      s += `<circle class="hl-pt-${c || 'none'}" cx="${x(p.date)}" cy="${y(Number(p.v))}" r="5"><title>${esc(fmtDay(p.date))}: ${esc(H.fmtValue(key, p.v))}</title></circle>`;
      if (all.length <= 12 || i === all.length - 1) s += `<text class="value-label" x="${x(p.date)}" y="${y(Number(p.v)) - 9}" text-anchor="middle">${esc(H.fmtValue(key, p.v))}</text>`;
      if (all.length <= 8 || i === 0 || i === all.length - 1) s += `<text class="tick" x="${x(p.date)}" y="${Hh - 8}" text-anchor="middle">${esc(fmtDay(p.date, { month: 'short', year: '2-digit' }))}</text>`;
    });
    return s + '</svg>';
  }

  // ---------- progress over time ----------
  function progressCard() {
    const dates = H.testDates();
    if (dates.length < 1) return '';
    const keys = [];
    // Only tests with a number: yes/no results (STI, fungal) and skin prick allergy tests are left out.
    const yesNo = (m) => m.opts || /^spt_/.test(m.k);
    H.SECTIONS.forEach((sec) => sec.list.forEach((m) => inSection(m) && !yesNo(m) && H.results(m.k).length && keys.push(m.k)));
    if (!keys.length) return '';
    const used = new Set(keys.flatMap((k) => H.results(k).map((r) => r.date)));
    const cols = dates.filter((d) => used.has(d)).slice(-12);
    let html = `<section class="card"><div class="card-head"><h3>Progress over time</h3><p class="card-sub">Each column is a test date, each square the class of that result. Read across a row to see a test move between To improve, Normal and Ideal.</p></div>`;
    html += `<div class="chart-wrap"><table class="hl-prog"><thead><tr><th></th>${cols.map((d) => `<th>${esc(fmtDay(d, { day: 'numeric', month: 'short' }))}<br><span class="muted">${S.parseKey(d).getFullYear()}</span></th>`).join('')}</tr></thead><tbody>`;
    keys.forEach((k) => {
      const m = H.BY_KEY[k];
      const byDate = {};
      H.results(k).forEach((r) => (byDate[r.date] = r));
      html += `<tr><th><button class="link-btn" data-action="hl-detail" data-k="${k}">${esc(m.n)}</button></th>${cols
        .map((d) => {
          const r = byDate[d];
          if (!r) return '<td></td>';
          const c = H.classify(k, r.v, r.date);
          return `<td><span class="hl-sq hl-sq-${c || 'none'}" title="${esc(m.n)} ${esc(H.fmtRec(r))} ${esc(H.unitOf(k))} · ${CLS[c] || 'No range'}">${esc(H.fmtRec(r))}</span></td>`;
        })
        .join('')}</tr>`;
    });
    html += '</tbody></table></div>';
    html += compareChart(keys);
    return html + '</section>';
  }

  // Visits, referrals, letters and imaging from imported records.
  const EVENT_TYPE = { visit: 'Visit', referral: 'Referral', letter: 'Letter', imaging: 'Imaging', test: 'Test', note: 'Note' };
  function recordCard() {
    const list = H.events();
    if (!list.length) return '';
    const shown = ui.allEvents ? list : list.slice(0, 8);
    return `<section class="card"><div class="card-head"><h3>Health record</h3><p class="card-sub">Visits, referrals, letters and imaging from imported records, newest first.</p></div>
      <ul class="hl-events">${shown
        .map((e) => `<li><details><summary><span class="hl-ev-date">${esc(fmtDay(e.date, { day: 'numeric', month: 'short', year: 'numeric' }))}</span><span class="hl-ev-type">${esc(EVENT_TYPE[e.type] || 'Note')}</span><b>${esc(e.title)}</b>${e.clinician ? `<span class="muted"> · ${esc(e.clinician)}</span>` : ''}</summary>
          ${e.text ? `<div class="hl-ev-text">${esc(e.text).replace(/\n/g, '<br>')}</div>` : ''}<button class="text-btn danger" data-action="hl-ev-del" data-id="${e.id}">Delete</button></details></li>`)
        .join('')}</ul>
      ${list.length > 8 ? `<button class="text-btn" data-action="hl-ev-all">${ui.allEvents ? 'Show fewer' : `Show all ${list.length}`}</button>` : ''}</section>`;
  }

  // Compare tests in different units: % change since each one's first reading.
  function compareChart(keys) {
    const numeric = keys.filter((k) => !H.BY_KEY[k].opts && H.results(k).length > 1);
    if (!numeric.length) return '<p class="card-sub">Once a test has two or more results, you can compare how tests moved together here.</p>';
    let sel = (ui.compare || []).filter((k) => numeric.includes(k));
    if (!ui.compare) sel = numeric.slice().sort((a, b) => H.results(b).length - H.results(a).length).slice(0, 4);
    const colors = (i) => (i < 8 ? `var(--series-${i + 1})` : `hsl(${(i * 137.5) % 360} 60% 50%)`);
    let html = `<div class="card-head" style="margin-top:20px"><h3>Compare tests</h3><p class="card-sub">Change since each test's first result, in %, so tests in different units fit on one chart.</p></div>
      <div class="chip-row">${numeric.map((k) => { const i = sel.indexOf(k); return `<button class="chip ${i >= 0 ? 'on' : ''}" data-action="hl-cmp" data-k="${k}" aria-pressed="${i >= 0}">${i >= 0 ? `<i class="dot" style="background:${colors(i)}"></i>` : ''}${esc(H.BY_KEY[k].n)}</button>`; }).join('')}</div>`;
    if (!sel.length) return html + '<p class="empty">Pick tests above.</p>';
    const series = sel.map((k) => {
      const all = H.results(k);
      const base = Number(all[0].v);
      return { k, pts: all.map((r) => ({ d: r.date, p: base ? ((Number(r.v) - base) / Math.abs(base)) * 100 : 0, v: r.v })) };
    });
    const W = 720;
    const Hh = 240;
    const L = 48;
    const R = 150;
    const T = 14;
    const B = 28;
    const allPts = series.flatMap((s) => s.pts);
    const ds = allPts.map((p) => S.parseKey(p.d).getTime());
    const t0 = Math.min(...ds);
    const t1 = Math.max(...ds);
    let lo = Math.min(0, ...allPts.map((p) => p.p));
    let hi = Math.max(0, ...allPts.map((p) => p.p));
    if (hi - lo < 10) {
      hi += 5;
      lo -= 5;
    }
    const x = (d) => (t1 === t0 ? (L + W - R) / 2 : L + ((S.parseKey(d).getTime() - t0) / (t1 - t0)) * (W - L - R));
    const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (Hh - T - B);
    let s = `<div class="chart-wrap"><svg class="chart" viewBox="0 0 ${W} ${Hh}" width="${W}" height="${Hh}" role="img" aria-label="Change since first result">`;
    for (let i = 0; i <= 4; i++) {
      const v = lo + ((hi - lo) * i) / 4;
      s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="tick" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${Math.round(v)}%</text>`;
    }
    s += `<line class="axis" x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}"/>`;
    const labels = [];
    series.forEach((se, i) => {
      const c = colors(i);
      s += `<polyline fill="none" stroke="${c}" stroke-width="2" points="${se.pts.map((p) => `${x(p.d)},${y(p.p)}`).join(' ')}"/>`;
      se.pts.forEach((p) => (s += `<circle cx="${x(p.d)}" cy="${y(p.p)}" r="3.5" fill="${c}"><title>${esc(H.BY_KEY[se.k].n)} ${esc(fmtDay(p.d))}: ${esc(H.fmtValue(se.k, p.v))} (${p.p >= 0 ? '+' : ''}${Math.round(p.p)}%)</title></circle>`));
      const last = se.pts[se.pts.length - 1];
      labels.push({ y: y(last.p), c, t: H.BY_KEY[se.k].n, x: x(last.d) });
    });
    labels.sort((a, b) => a.y - b.y);
    for (let i = 1; i < labels.length; i++) if (labels[i].y - labels[i - 1].y < 13) labels[i].y = labels[i - 1].y + 13;
    labels.forEach((l) => (s += `<text class="direct-label" x="${W - R + 8}" y="${l.y + 4}" fill="${l.c}">${esc(l.t.length > 22 ? l.t.slice(0, 21) + '…' : l.t)}</text>`));
    const dts = Array.from(new Set(allPts.map((p) => p.d))).sort();
    dts.forEach((d, i) => {
      if (dts.length <= 8 || i === 0 || i === dts.length - 1) s += `<text class="tick" x="${x(d)}" y="${Hh - 8}" text-anchor="middle">${esc(fmtDay(d, { month: 'short', year: '2-digit' }))}</text>`;
    });
    return html + s + '</svg></div>';
  }

  // ---------- results form ----------
  function newDraft() {
    return { date: today(), values: {}, search: '' };
  }
  function entryCard() {
    const d = ui.draft || (ui.draft = newDraft());
    const sec = ui.entrySection;
    const watch = H.watchHeart(today());
    const list = H.SECTIONS.find((s) => s.id === sec).list;
    let html = `<section class="card hl-entry"><form data-form="hl-results" class="hl-results-form settings-form">
      <div class="card-head card-head-row"><div><h3>Add results</h3><p class="card-sub">Fill in only what you have. A test already saved on the same date is replaced.</p></div>
        <label class="field hl-entry-date"><span>Test date</span><input type="date" name="date" value="${esc(d.date)}" max="${today()}" data-hl-draft="date" required></label></div>
      <div class="hl-entry-bar">
        <div class="segmented">${H.SECTIONS.map((s) => {
          const n = s.list.filter((m) => d.values[m.k] && String(d.values[m.k].raw || '').trim()).length;
          return `<button type="button" class="${sec === s.id ? 'on' : ''}" data-action="hl-entry-sec" data-s="${s.id}">${s.name}${n ? ` · ${n}` : ''}</button>`;
        }).join('')}</div>
        <input type="search" class="hl-search" placeholder="Find a test…" value="${esc(d.search || '')}" data-hl-search aria-label="Find a test">
        ${sec === 'vitals' && watch ? `<button type="button" class="small-btn" data-action="hl-watch">Fill resting heart rate from watch (${watch.days} days)</button>` : ''}
        <button type="button" class="small-btn" data-action="hl-paste">${ui.paste ? 'Hide paste box' : 'Paste a lab report'}</button>
      </div>`;
    if (ui.paste) {
      html += `<div class="hl-paste"><textarea rows="5" data-hl-paste placeholder="Paste the report as the lab prints it, e.g.&#10;Cholesterol (HDL):1.11 mmol/L ( > 1.00 )&#10;Eosinophils 0.6 x 10e9/L ( 0.0 - 0.5 ) H&#10;Fasting status:Non-fasting&#10;Units, the lab's range, H / L flags, fasting status and comments are all kept.">${esc(d.paste || '')}</textarea>
        <button type="button" class="secondary-btn" data-action="hl-read-paste">Fill the form from this</button>
        ${d.notes && (d.notes.fasting || d.notes.comments.length) ? `<p class="hint">Kept with these results: ${esc([d.notes.fasting, d.notes.comments.length ? `${d.notes.comments.length} comment${d.notes.comments.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · '))}</p>` : ''}
        ${(d.skipped || []).length ? `<p class="hint overdue">Not matched to a test (add them by hand if needed): ${esc(d.skipped.join(' · '))}</p>` : ''}</div>`;
    }
    html += `<div class="hl-entry-rows">`;
    list.forEach((m) => {
      const cur = d.values[m.k] || {};
      const last = H.latest(m.k);
      const hidden = d.search && !m.n.toLowerCase().includes(d.search.toLowerCase()) ? ' style="display:none"' : '';
      let input;
      if (m.opts) {
        input = `<select data-hl-val="${m.k}"><option value=""></option>${m.opts.map((o) => `<option ${cur.raw === o[0] ? 'selected' : ''}>${esc(o[0])}</option>`).join('')}</select>`;
      } else {
        input = `<input data-hl-val="${m.k}" inputmode="decimal" value="${esc(cur.raw || '')}" placeholder="${m.kind === 'time' ? 'm:ss' : ''}" title="A number, or the line as the lab prints it, e.g. 0.6 x10e9/L ( 0.0 - 0.5 ) H" autocomplete="off">`;
      }
      const selU = cur.unit || H.unitOf(m.k);
      const units = m.alt ? `<select data-hl-unit="${m.k}" aria-label="Unit">${[m.u].concat(Object.keys(m.alt)).map((u) => `<option ${selU === u ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select>` : `<span class="hl-unit">${esc(m.opts ? '' : m.u)}</span>`;
      html += `<label class="hl-entry-row${cur.raw ? ' filled' : ''}" data-name="${esc(m.n.toLowerCase())}"${hidden}>
        <span class="hl-entry-name">${esc(m.n)}<small>${esc(H.rangeText(m.k, d.date))}${last ? ` · last ${esc(H.fmtValue(m.k, last.v))} (${esc(fmtDay(last.date, { month: 'short', year: '2-digit' }))})` : ''}</small></span>
        ${input}${units}</label>`;
    });
    html += `</div>
      ${sec === 'vitals' ? '<p class="hint">BMI is worked out from height and weight when you leave it empty.</p>' : ''}
      <div class="button-row end"><button type="button" class="text-btn" data-action="hl-entry">Cancel</button><button class="primary-btn" type="submit">Save results</button></div>
    </form></section>`;
    return html;
  }

  function draftCount() {
    const d = ui.draft;
    if (!d) return 0;
    return Object.keys(d.values).filter((k) => String(d.values[k].raw || '').trim()).length;
  }

  // ---------- events ----------
  function handleAction(action, el) {
    switch (action) {
      case 'hl-tab':
        ui.tab = el.dataset.tab === 'std' ? 'std' : 'gym';
        keepUi();
        hooks.render();
        return true;
      case 'hl-body':
        ui.body = el.dataset.body || 'muscles';
        keepUi();
        hooks.render();
        return true;
      case 'hl-day': {
        const step = Number(el.dataset.step);
        if (!step) ui.date = null;
        else {
          const n = S.addDays(curDate(), step);
          ui.date = n >= today() ? null : n;
        }
        hooks.render();
        return true;
      }
      case 'hl-feel':
        H.setFeel(curDate(), el.dataset.m, el.dataset.f);
        return true;
      case 'hl-flare':
        H.setFlare(el.dataset.kind, curDate(), el.dataset.loc, el.dataset.v);
        return true;
      case 'hl-flare-clear':
        H.clearFlareDay(el.dataset.kind, curDate());
        return true;
      case 'hl-trained':
        H.toggleTrained(curDate(), el.dataset.m);
        return true;
      case 'hl-section':
        ui.section = el.dataset.s;
        keepUi();
        hooks.render();
        return true;
      case 'hl-entry':
        if (ui.entry && draftCount() && !confirm('Close the form without saving what you typed?')) return true;
        ui.entry = !ui.entry;
        ui.draft = null;
        ui.paste = false;
        if (ui.entry && ui.section !== 'all') ui.entrySection = ui.section;
        hooks.render();
        return true;
      case 'hl-entry-sec':
        ui.entrySection = el.dataset.s;
        hooks.render();
        return true;
      case 'hl-add-one': {
        const m = H.BY_KEY[el.dataset.k];
        if (!m) return true;
        ui.entry = true;
        ui.entrySection = m.section;
        ui.draft = ui.draft || newDraft();
        ui.draft.search = m.n;
        hooks.render();
        setTimeout(() => {
          const inp = document.querySelector(`[data-hl-val="${m.k}"]`);
          if (inp) {
            inp.scrollIntoView({ block: 'center', behavior: 'smooth' });
            inp.focus();
          }
        }, 30);
        return true;
      }
      case 'hl-watch': {
        const w = H.watchHeart(today());
        if (!w) return true;
        const d = ui.draft || (ui.draft = newDraft());
        ['rhr7', 'rhr30', 'rhr90', 'rhrMax', 'rhrMin'].forEach((k) => w[k] != null && (d.values[k] = { raw: String(w[k]) }));
        const age = H.ageOn(d.date);
        if (age != null && w.rhr7 != null && !(d.values.hrReserve && d.values.hrReserve.raw)) d.values.hrReserve = { raw: String(Math.round(208 - 0.7 * age - w.rhr7)) };
        hooks.render();
        hooks.toast(`Filled from ${w.days} days of watch data. Heart rate reserve uses max HR ≈ 208 − 0.7 × age.`, 5000);
        return true;
      }
      case 'hl-paste':
        ui.paste = !ui.paste;
        hooks.render();
        return true;
      case 'hl-read-paste': {
        const d = ui.draft || (ui.draft = newDraft());
        const box = document.querySelector('[data-hl-paste]');
        d.paste = box ? box.value : d.paste;
        const res = H.parseReport(d.paste);
        const found = res.found;
        const keys = Object.keys(found);
        keys.forEach((k) => (d.values[k] = { raw: found[k].raw }));
        if (res.notes.fasting || res.notes.comments.length) d.notes = res.notes;
        if (keys.length) {
          const bySec = {};
          keys.forEach((k) => (bySec[H.BY_KEY[k].section] = (bySec[H.BY_KEY[k].section] || 0) + 1));
          ui.entrySection = Object.keys(bySec).sort((a, b) => bySec[b] - bySec[a])[0];
          d.search = '';
        }
        hooks.render();
        d.skipped = res.skipped;
        hooks.toast(keys.length ? `Matched ${keys.length} test${keys.length === 1 ? '' : 's'}${res.notes.fasting ? ` (${res.notes.fasting.toLowerCase()})` : ''}. Check them, then Save.` : 'No test names recognised. Try one test per line, name first.', 6000);
        return true;
      }
      case 'hl-detail':
        ui.detail = el.dataset.k || null;
        ui.rangeEdit = false;
        hooks.render();
        if (ui.detail)
          setTimeout(() => {
            const c = document.querySelector('.hl-detail');
            if (c) c.scrollIntoView({ block: 'start', behavior: 'smooth' });
          }, 30);
        return true;
      case 'hl-del':
        if (!confirm('Delete this result?')) return true;
        H.deleteResult(el.dataset.id);
        return true;
      case 'hl-range':
        ui.rangeEdit = !ui.rangeEdit;
        hooks.render();
        return true;
      case 'hl-range-reset':
        H.setRange(el.dataset.k, null);
        hooks.toast('Back to the default range.');
        return true;
      case 'hl-ev-all':
        ui.allEvents = !ui.allEvents;
        hooks.render();
        return true;
      case 'hl-ev-del':
        if (!confirm('Delete this record entry?')) return true;
        H.deleteEvent(el.dataset.id);
        return true;
      case 'hl-missing':
        ui.showMissing = !ui.showMissing;
        hooks.render();
        return true;
      case 'hl-cmp': {
        const k = el.dataset.k;
        const cur = ui.compare || Array.from(document.querySelectorAll('[data-action="hl-cmp"].on')).map((b) => b.dataset.k);
        ui.compare = cur.includes(k) ? cur.filter((x) => x !== k) : cur.concat([k]);
        keepUi();
        hooks.render();
        return true;
      }
    }
    return false;
  }

  function handleSubmit(form) {
    const kind = form.dataset.form;
    try {
      if (kind === 'hl-profile') {
        H.setProfile({ sex: form.sex.value, birth: form.birth.value, age: form.age.disabled ? H.profile().age : form.age.value });
        hooks.toast('Saved. Ranges now use your age and sex.');
      } else if (kind === 'hl-range') {
        const m = H.BY_KEY[form.dataset.k];
        const vals = ['a', 'b', 'c', 'd'].map((n) => {
          const raw = form[n].value.trim();
          if (!raw) return null;
          const v = H.parseInput(m.k, raw);
          if (typeof v !== 'number' || !isFinite(v)) throw new Error(`“${raw}” is not a number.`);
          return H.toBase(m.k, v, H.unitOf(m.k));
        });
        H.setRange(m.k, vals);
        ui.rangeEdit = false;
        hooks.toast(`Saved your range for ${m.n}.`);
      } else if (kind === 'hl-results') {
        const d = ui.draft || newDraft();
        d.date = form.date.value;
        const items = Object.keys(d.values)
          .filter((k) => String(d.values[k].raw || '').trim())
          .map((k) => ({ key: k, raw: d.values[k].raw, unit: d.values[k].unit || H.unitOf(k) }));
        if (!items.length) {
          hooks.toast('Nothing filled in yet.');
          return;
        }
        const n = H.saveResults(d.date, items, d.notes);
        ui.entry = false;
        ui.draft = null;
        ui.paste = false;
        hooks.toast(`Saved ${n} result${n === 1 ? '' : 's'} for ${fmtDay(d.date, { day: 'numeric', month: 'short', year: 'numeric' })}.`);
      }
    } catch (e) {
      hooks.toast(e.message, 6000);
    }
  }

  // Keep what's typed in the results form across re-renders.
  document.addEventListener('input', (ev) => {
    const t = ev.target;
    if (!t.closest || !t.closest('.health-page')) return;
    const d = ui.draft;
    if (t.matches('[data-hl-search]')) {
      if (d) d.search = t.value;
      const q = t.value.trim().toLowerCase();
      document.querySelectorAll('.hl-entry-row').forEach((row) => (row.style.display = !q || row.dataset.name.includes(q) ? '' : 'none'));
      return;
    }
    if (!d) return;
    if (t.matches('[data-hl-val]')) {
      const k = t.dataset.hlVal;
      d.values[k] = Object.assign(d.values[k] || {}, { raw: t.value });
      const row = t.closest('.hl-entry-row');
      if (row) row.classList.toggle('filled', !!t.value.trim());
    } else if (t.matches('[data-hl-unit]')) {
      const k = t.dataset.hlUnit;
      d.values[k] = Object.assign(d.values[k] || {}, { unit: t.value });
    } else if (t.matches('[data-hl-draft="date"]')) d.date = t.value;
    else if (t.matches('[data-hl-paste]')) d.paste = t.value;
  });
  document.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t.matches && t.matches('[data-hl-import]')) {
      const file = t.files && t.files[0];
      t.value = '';
      if (!file) return;
      file.text().then((txt) => {
        try {
          const r = H.importResults(txt);
          ui.tab = 'std';
          hooks.render();
          const span = r.dates.length ? `${fmtDay(r.dates[0], { month: 'short', year: 'numeric' })} – ${fmtDay(r.dates[r.dates.length - 1], { month: 'short', year: 'numeric' })}` : '';
          hooks.toast(`Imported ${r.results} result${r.results === 1 ? '' : 's'} from ${r.panels} panel${r.panels === 1 ? '' : 's'} on ${r.dates.length} date${r.dates.length === 1 ? '' : 's'}${span ? ' (' + span + ')' : ''}.${r.events ? ` Added ${r.events} record entr${r.events === 1 ? 'y' : 'ies'}.` : ''}${r.profile.length ? ' Filled in your ' + r.profile.join(' and ') + '.' : ''}${r.skipped.length ? ` Skipped ${r.skipped.length}: ${r.skipped.slice(0, 3).join('; ')}` : ''}`, 9000);
        } catch (e) {
          hooks.toast(e.message, 8000);
        }
      });
      return;
    }
    if (!t.closest || !t.closest('.health-page') || !ui.draft) return;
    if (t.matches('select[data-hl-val]')) {
      ui.draft.values[t.dataset.hlVal] = Object.assign(ui.draft.values[t.dataset.hlVal] || {}, { raw: t.value });
      const row = t.closest('.hl-entry-row');
      if (row) row.classList.toggle('filled', !!t.value);
    } else if (t.matches('[data-hl-unit]')) ui.draft.values[t.dataset.hlUnit] = Object.assign(ui.draft.values[t.dataset.hlUnit] || {}, { unit: t.value });
  });

  // True while the person is typing on this page, so background refreshes can wait.
  function isBusy() {
    const a = document.activeElement;
    return !!(ui.entry && draftCount()) || !!(a && a.closest && a.closest('.health-page') && a.matches('input, textarea, select'));
  }

  window.Health = { init, renderPage, handleAction, handleSubmit, isBusy };
})();
