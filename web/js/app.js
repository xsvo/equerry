/*
 * App: renders the screens and wires up clicks. All data changes go
 * through Store; this file only draws and listens.
 */
(function () {
  'use strict';
  const S = window.Store;
  const St = window.Stats;
  const C = window.Charts;
  const esc = C.esc;
  const $ = (sel, root) => (root || document).querySelector(sel);

  const COLUMNS = [
    { type: 'daily', title: 'Dailies', add: 'Add a daily (e.g. Work: Inbox zero)', empty: 'Things to do on set days, grouped by area. Start with an area name, like “Fitness: Stretch”, or pick the area when you edit it.' },
    { type: 'todo', title: 'To-dos', add: 'Add a to-do (A > B for steps)', empty: 'One-off tasks. Type “A > B > C” to add steps that unlock one after another.' },
    { type: 'reward', title: 'Rewards', add: 'Add a reward', empty: 'Treats you allow yourself. Claiming one logs it.' },
  ];
  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  // Series colors: 8 tuned ones, then generated hues so any number of
  // items can be compared at once.
  const BASE_COLORS = 8;
  function slotColor(i) {
    if (i < BASE_COLORS) return `var(--series-${i + 1})`;
    const hue = Math.round((i * 137.508 + 20) % 360);
    return `hsl(${hue} 62% 52%)`;
  }

  const ui = {
    view: readPref('view', 'board'),
    date: S.todayKey(),
    showDoneTodos: false,
    showLockedTodos: readPref('showLocked', true),
    showNotDue: false,
    foldedAreas: readPref('foldedAreas', []),
    trajRange: readPref('trajRange', 6),
    showOptional: readPref('showOptional', false),
    focusType: null,
    stats: {
      range: readPref('range', 'week'),
      anchor: S.todayKey(),
      amountMetric: 'value',
      areaLens: readPref('areaLens', 'rate'),
      timeBy: readPref('timeBy', 'task'),
      selected: readPref('selected', null),
      slots: readPref('slots', {}),
      corrWindow: 'period',
      lag: 0,
    },
    plan: { loading: {}, gcalError: '', syncing: false, flash: '' },
    ai: { log: [], draft: '' },
  };

  function readPref(k, d) {
    try {
      const v = localStorage.getItem('minimal-tracker-ui-' + k);
      return v == null ? d : JSON.parse(v);
    } catch (e) {
      return d;
    }
  }
  function writePref(k, v) {
    try {
      localStorage.setItem('minimal-tracker-ui-' + k, JSON.stringify(v));
    } catch (e) {
      /* ignore */
    }
  }

  // ---------- theme ----------
  function applyTheme() {
    // The phone starts dark; Appearance can still change it.
    if (window.HT_PHONE && !localStorage.getItem('equerry-phone-theme')) {
      localStorage.setItem('equerry-phone-theme', '1');
      if ((S.getState().settings.theme || 'auto') === 'auto') S.getState().settings.theme = 'dark';
    }
    const t = S.getState().settings.theme || 'auto';
    if (t === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', t);
  }

  // ---------- top-level render ----------
  const PHONE_VIEWS = ['board', 'stats', 'diary', 'health', 'money', 'contacts', 'data'];
  function render() {
    applyTheme();
    if (window.HT_PHONE && !PHONE_VIEWS.includes(ui.view)) ui.view = 'board';
    const navView = ui.view === 'stats' ? 'board' : ui.view;
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === navView));
    const main = $('#main');
    // Keep a half-typed AI request across re-renders.
    const draft = $('.ai-form textarea');
    if (draft) ui.ai.draft = draft.value;
    if (ui.view === 'stats') main.innerHTML = todayTabs() + renderStats();
    else if (ui.view === 'plan') main.innerHTML = renderPlan();
    else if (ui.view === 'data') main.innerHTML = renderData();
    else if (ui.view === 'outside') main.innerHTML = Outside.renderPage();
    else if (ui.view === 'health') main.innerHTML = Health.renderPage();
    else if (ui.view === 'diary') main.innerHTML = Diary.renderPage();
    else if (ui.view === 'food') main.innerHTML = Food.renderPage();
    else if (ui.view === 'money') main.innerHTML = Money.renderPage();
    else if (ui.view === 'reader') main.innerHTML = Reader.renderPage();
    else if (ui.view === 'library' && window.Library) main.innerHTML = Library.renderPage();
    else if (ui.view === 'contacts' && window.Contacts) main.innerHTML = Contacts.renderPage();
    else if (ui.view === 'cards' && window.Cards) main.innerHTML = Cards.renderPage();
    else main.innerHTML = todayTabs() + renderBoard();
    if (ui.focusType) {
      const input = $(`.quick-add[data-type="${ui.focusType}"] input`);
      if (input) input.focus();
      ui.focusType = null;
    }
    updateTimers();
  }

  // Today holds two pages: the board and the graphs.
  function todayTabs() {
    const g = ui.view === 'stats';
    return `<div class="segmented today-tabs" role="tablist" aria-label="Today">
      <button class="${g ? '' : 'on'}" data-action="nav" data-view="board" role="tab" aria-selected="${!g}">Today</button>
      <button class="${g ? 'on' : ''}" data-action="nav" data-view="stats" role="tab" aria-selected="${g}">Graphs</button>
    </div>`;
  }

  // ---------- board ----------
  function renderBoard() {
    const today = S.todayKey();
    const isToday = ui.date === today;
    const future = ui.date > today;
    const dateLabel = S.parseKey(ui.date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    let html = `${lifespanStrip()}${trajectoryChart()}<div class="board-head">
      <div class="date-nav">
        <button class="icon-btn" data-action="day-prev" title="Previous day" aria-label="Previous day">‹</button>
        <div class="date-label"><span class="date-main">${isToday ? 'Today' : esc(dateLabel)}</span>${isToday ? `<span class="date-sub">${esc(dateLabel)}</span>` : ''}</div>
        <button class="icon-btn" data-action="day-next" title="Next day" aria-label="Next day">›</button>
        ${isToday ? '' : '<button class="text-btn" data-action="day-today">Back to today</button>'}
      </div>
      ${Body.partBar(ui.date, future)}
      ${moodPicker(future)}
      ${Body.todayStrip(ui.date, future)}
      ${longevityStrip(future)}
      ${Outside.todayStrip(ui.date)}
      ${future ? '<p class="hint">This day is in the future, so logging is turned off.</p>' : !isToday ? '<p class="hint">You are logging for a past day.</p>' : ''}
    </div>
    <div class="columns">`;
    COLUMNS.forEach((col) => {
      const tasks = S.listTasks({ type: col.type });
      html += `<section class="column" data-type="${col.type}">
        <header class="column-head"><h2>${col.title}</h2><span class="count">${countLabel(col.type, tasks)}</span></header>
        <form class="quick-add" data-type="${col.type}"><input type="text" placeholder="${col.add}" aria-label="${col.add}"><button type="submit" class="icon-btn" aria-label="Add">+</button></form>
        <div class="task-list">${renderColumnTasks(col, tasks, future)}</div>
      </section>`;
    });
    return html + '</div>';
  }

  // One mood per part of the day (part bar above). Click the picked one again to clear it.
  function moodPicker(future) {
    return Body.levelPicker('mood', ui.date, future, { label: 'Mood', names: S.MOODS, token: 'mood', action: 'mood' });
  }

  function countLabel(type, tasks) {
    if (type === 'daily') {
      const due = tasks.filter((t) => S.isDue(t, ui.date));
      const done = due.filter((t) => S.dayStatus(t, ui.date).status === 'success').length;
      const opt = tasks.filter((t) => t.optional && S.dayStatus(t, ui.date).status === 'success').length;
      return [due.length ? `${done}/${due.length}` : '', opt ? `+${opt} optional` : ''].filter(Boolean).join(' · ');
    }
    if (type === 'todo') {
      const open = tasks.filter((t) => !t.done && !S.isTodoLocked(t.id)).length;
      const locked = tasks.filter((t) => !t.done && S.isTodoLocked(t.id)).length;
      return [open ? `${open} open` : '', locked ? `${locked} locked` : ''].filter(Boolean).join(' · ');
    }
    return '';
  }

  // Scheduled dailies, one section per area (Research, Work, ... then Other).
  // Areas with nothing due on this day are left out; their dailies are in
  // the "not scheduled" fold at the bottom.
  function scheduledDailies(tasks, future) {
    const due = tasks.filter((t) => S.isDue(t, ui.date));
    const notDue = tasks.filter((t) => !S.isDue(t, ui.date));
    due.sort((a, b) => (a.schedule.time || '99').localeCompare(b.schedule.time || '99') || S.byPriority(a, b));
    const folded = ui.foldedAreas;
    let h = '';
    St.AREA_IDS.forEach((cat) => {
      const list = due.filter((t) => (t.category || '') === cat);
      if (!list.length) return;
      const info = S.categoryInfo(cat);
      const key = cat || 'other';
      const isFolded = folded.includes(key);
      const done = list.filter((t) => S.dayStatus(t, ui.date).status === 'success').length;
      h += `<div class="area-group${isFolded ? ' folded' : ''}" data-area="${key}">
        <div class="area-head">
          <button class="area-toggle" data-action="toggle-area" data-area="${key}" aria-expanded="${!isFolded}"><span class="area-caret" aria-hidden="true">${isFolded ? '▸' : '▾'}</span><span class="area-dot" style="background:${info.color}"></span><span class="area-name">${esc(info.name)}</span></button>
          ${Body.areaTimer(cat, ui.date, future)}
          <span class="area-count${done === list.length ? ' all-done' : ''}">${done}/${list.length}</span>
          <button class="icon-btn area-add" data-action="add-in-area" data-area="${cat}" title="Add a daily to ${esc(info.name)}" aria-label="Add a daily to ${esc(info.name)}">+</button>
        </div>
        ${isFolded ? '' : `<div class="area-list">${list.map((t) => taskRow(t, future)).join('')}</div>`}
      </div>`;
    });
    if (!h) h = '<p class="empty">Nothing scheduled for this day.</p>';
    if (notDue.length) {
      h += `<button class="text-btn fold" data-action="toggle-notdue">${ui.showNotDue ? 'Hide' : 'Show'} ${notDue.length} not scheduled</button>`;
      if (ui.showNotDue) h += `<div class="dim">${notDue.map((t) => taskRow(t, future, true)).join('')}</div>`;
    }
    return h;
  }

  function renderColumnTasks(col, tasks, future) {
    if (col.type === 'daily') {
      const optional = tasks.filter((t) => t.optional);
      tasks = tasks.filter((t) => !t.optional);
      let h = tasks.length ? scheduledDailies(tasks, future) : `<p class="empty">${col.empty}</p>`;
      // Optional: situational things, ticked when they happen. Never "missed".
      // Folded under "Show more" by default; the head shows how many are ticked.
      const ticked = optional.filter((t) => S.dayStatus(t, ui.date).status === 'success').length;
      const open = ui.showOptional;
      h += `<div class="optional-section${open ? '' : ' folded'}">
        <button class="optional-head optional-toggle" data-action="toggle-optional" aria-expanded="${open}"><span class="area-caret" aria-hidden="true">${open ? '▾' : '▸'}</span><h3>Optional</h3><span class="count">${[optional.length ? `${optional.length} item${optional.length === 1 ? '' : 's'}` : '', ticked ? ticked + ' ticked' : ''].filter(Boolean).join(' · ')}</span><span class="optional-more">${open ? 'Show less' : 'Show more'}</span></button>
        ${open ? `<p class="optional-sub">Situational, not every day. Tick when it happens; it feeds the graphs and never counts as missed.</p>
        <div class="task-list">${optional.map((t) => taskRow(t, future)).join('')}</div>
        <form class="quick-add" data-type="daily" data-optional="1"><input type="text" placeholder="Add an optional item (e.g. Taken caffeine)" aria-label="Add an optional item"><button type="submit" class="icon-btn" aria-label="Add">+</button></form>` : ''}
      </div>`;
      return h;
    }
    if (!tasks.length) return `<p class="empty">${col.empty}</p>`;
    if (col.type === 'todo') {
      const open = tasks.filter((t) => !t.done && !S.isTodoLocked(t.id)).sort((a, b) => S.byPriority(a, b) || (a.due || '9999').localeCompare(b.due || '9999'));
      // Locked steps go below, in chain order (fewest steps in front first).
      const depth = new Map();
      const locked = tasks.filter((t) => !t.done && S.isTodoLocked(t.id));
      locked.forEach((t) => depth.set(t.id, S.chainDepth(t.id)));
      locked.sort((a, b) => depth.get(a.id) - depth.get(b.id) || a.order - b.order);
      const done = tasks.filter((t) => t.done).sort((a, b) => (b.doneAt || '').localeCompare(a.doneAt || ''));
      let h = open.map((t) => taskRow(t, future)).join('') || `<p class="empty">${locked.length ? 'Nothing unlocked right now.' : 'All clear.'}</p>`;
      if (locked.length) {
        h += `<button class="text-btn fold" data-action="toggle-locked">${ui.showLockedTodos ? 'Hide' : 'Show'} ${locked.length} locked</button>`;
        if (ui.showLockedTodos) h += `<div class="locked-list">${locked.map((t) => taskRow(t, future)).join('')}</div>`;
      }
      if (done.length) {
        h += `<button class="text-btn fold" data-action="toggle-done">${ui.showDoneTodos ? 'Hide' : 'Show'} ${done.length} completed</button>`;
        if (ui.showDoneTodos) h += `<div class="dim">${done.map((t) => taskRow(t, future)).join('')}</div>`;
      }
      return h;
    }
    return tasks.map((t) => taskRow(t, future)).join('');
  }

  function areaChip(t) {
    const info = S.categoryInfo(t.category || '');
    return `<span class="area-chip"><i style="background:${info.color}"></i>${esc(info.name)}</span>`;
  }

  // "6/10 min · 20/36 reps" for a daily with targets, "30 min · 30 pages" logged on a reward.
  function measureText(t, info, quiet) {
    const m = t.measure;
    if (!m || m.kind === 'none') return '';
    const parts = [];
    if (m.time) {
      if (m.timeTarget) parts.push(`${fmtNum(info.minutes)}/${fmtNum(m.timeTarget)} min`);
      else if (info.minutes) parts.push(C.fmtMin(info.minutes));
    }
    if (m.amount) {
      const unit = esc(m.unit || '');
      if (m.amountTarget) parts.push(`${fmtNum(info.amount)}/${fmtNum(m.amountTarget)} ${unit}`);
      else if (info.amount) parts.push(`${fmtNum(info.amount)} ${unit}`);
    }
    if (!parts.length && !quiet) parts.push(m.time && m.amount ? `time + ${esc(m.unit || 'amount')}` : m.time ? 'timed' : m.unit ? `in ${esc(m.unit)}` : '');
    return parts.filter(Boolean).join(' · ');
  }
  const fmtNum = (v) => (v == null ? 0 : Math.round(v * 10) / 10);

  function timerBtn(t, disabled) {
    if (!S.tracksTime(t)) return '';
    const running = S.timerStart(t.id);
    return `<button class="timer-btn${running ? ' running' : ''}" data-action="timer" data-id="${t.id}" ${disabled ? 'disabled' : ''} title="${running ? 'Stop timer and log time' : 'Start a timer'}">${running ? `<span class="timer-elapsed" data-start="${running}">0:00</span> ■` : '⏱'}</button>`;
  }

  // "Morning" chip on a ticked daily: when it was done. Click to change it.
  function partChip(t, disabled) {
    const parts = S.entryParts(t.id, ui.date);
    const label = parts.length ? parts.map((p) => S.partName(p)).join(' + ') : 'When?';
    return `<button class="part-chip${parts.length ? '' : ' empty'}" data-action="entry-part" data-id="${t.id}" ${disabled ? 'disabled' : ''} title="Part of the day you did it. Click to change (morning, midday, evening).">${esc(label)}</button>`;
  }

  // How far a daily has climbed from missed days, as of the day on screen.
  function missLvl(t) {
    const today = S.todayKey();
    return S.missLevel(t, ui.date < today ? ui.date : today);
  }

  function taskRow(t, disabled, showArea) {
    if (t.type === 'reward' && S.isRewardHidden(t.id, ui.date)) return '<div class="task task-reward is-blank" aria-hidden="true"></div>';
    const info = S.dayStatus(t, ui.date);
    const dis = disabled ? 'disabled' : '';
    const meta = [];
    if (t.type === 'daily' && (showArea || t.optional)) meta.push(areaChip(t));
    if (t.priority === 'high' && t.type !== 'reward') meta.push('<span class="prio-flag">High</span>');
    const planned = S.getPlan(ui.date).find((b) => b.taskId === t.id);
    if (planned) meta.push(`<span title="On the day plan">${planned.start}</span>`);
    else if (t.schedule.time) meta.push(t.schedule.time);
    if (t.schedule.location) meta.push(esc(t.schedule.location));

    if (t.type === 'daily' && info.plus > 0) meta.push(partChip(t, disabled));
    if (t.type === 'daily' && t.optional) {
      const mt = measureText(t, info);
      if (mt) meta.push(mt);
      const done = info.status === 'success';
      return `<div class="task task-daily task-optional ${done ? 'is-done' : ''}" data-id="${t.id}">
        <button class="check ${done ? 'checked' : ''}" data-action="daily-check" data-id="${t.id}" ${dis} aria-label="${done ? 'Untick' : 'Tick'}">${done ? '✓' : ''}</button>
        <div class="task-body" data-action="edit" data-id="${t.id}">${titleBlock(t, meta)}</div>
        ${done && needsValue(t) && !disabled ? `<button class="small-btn" data-action="log-more" data-id="${t.id}" title="Log more">+ log</button>` : ''}
        ${linkBtn(t)}
        ${timerBtn(t, disabled)}
      </div>`;
    }

    if (t.type === 'daily') {
      const mt = measureText(t, info);
      if (mt) meta.push(mt);
      const done = info.status === 'success';
      const partial = info.status === 'partial';
      const frac = info.fraction != null ? info.fraction : done ? 1 : 0;
      const hasTarget = !!(t.measure.timeTarget || t.measure.amountTarget);
      const canAddMore = needsValue(t) && !disabled && (!done || !hasTarget);
      const miss = missLvl(t);
      return `<div class="task task-daily ${done ? 'is-done' : ''}${miss ? ' miss-' + miss : ''}" data-id="${t.id}">
        <button class="check ${done ? 'checked' : ''} ${partial ? 'partial' : ''}" style="--frac:${frac}" ${miss ? `title="Missed a lot lately (${miss}/${S.MISS_MAX})"` : ''} data-action="daily-check" data-id="${t.id}" ${dis} aria-label="${done ? 'Mark not done' : 'Mark done'}">${done ? '✓' : ''}</button>
        <div class="task-body" data-action="edit" data-id="${t.id}">${titleBlock(t, meta)}</div>
        ${canAddMore ? `<button class="small-btn" data-action="log-more" data-id="${t.id}" title="Log more time or amount">+ log</button>` : ''}
        ${linkBtn(t)}
        ${timerBtn(t, disabled)}
      </div>`;
    }

    if (t.type === 'todo') {
      if (t.due) {
        const overdue = !t.done && t.due < S.todayKey();
        meta.unshift(`<span class="${overdue ? 'overdue' : ''}">${overdue ? 'Overdue · ' : 'Due '}${esc(C.fmtDay(t.due))}</span>`);
      }
      if (t.done && t.doneAt) meta.unshift(`Done ${esc(C.fmtDay(t.doneAt))}`);
      const all = S.entriesFor(t.id).filter((e) => e.outcome === 'success');
      const mt = measureText(t, { minutes: all.reduce((s, e) => s + (e.minutes || 0), 0), amount: all.reduce((s, e) => s + (e.amount || 0), 0) }, true);
      if (mt) meta.push(mt);
      const wager = t.wagerRewardId ? S.getTask(t.wagerRewardId) : null;
      if (t.money && window.Money) meta.push(Money.todoTag(t));
      if (wager && !wager.archived) meta.push(`<span class="wager-tag" title="Reward wagered on this to-do">${t.done ? 'Unlocked' : 'Unlocks'} “${esc(wager.title)}”</span>`);
      const blockers = t.done ? [] : S.blockersOf(t.id);
      if (blockers.length) {
        meta.unshift(`<span class="chain-tag">After ${blockers.map((b) => `“${esc(b.title)}”`).join(' + ')}</span>`);
        return `<div class="task task-todo is-locked" data-id="${t.id}">
        <button class="check lock" data-action="todo-locked" data-id="${t.id}" aria-disabled="true" aria-label="Locked" title="Locked until ${esc(blockers.map((b) => b.title).join(' and '))} ${blockers.length > 1 ? 'are' : 'is'} done">${LOCK_SVG}</button>
        <div class="task-body" data-action="edit" data-id="${t.id}">${titleBlock(t, meta)}</div>
      </div>`;
      }
      const next = t.done ? [] : S.dependentsOf(t.id).filter((d) => !d.done && !d.archived);
      if (next.length) meta.push(`<span class="chain-tag" title="Doing this unlocks ${esc(next.map((d) => d.title).join(', '))}">Unlocks ${next.length === 1 ? `“${esc(next[0].title)}”` : next.length + ' to-dos'}</span>`);
      return `<div class="task task-todo ${t.done ? 'is-done' : ''}" data-id="${t.id}">
        <button class="check ${t.done ? 'checked' : ''}" data-action="todo-check" data-id="${t.id}" ${dis} aria-label="${t.done ? 'Mark not done' : 'Mark done'}">${t.done ? '✓' : ''}</button>
        <div class="task-body" data-action="edit" data-id="${t.id}">${titleBlock(t, meta)}</div>
        ${t.done ? '' : timerBtn(t, disabled)}
      </div>`;
    }

    // reward
    const weekKeys = St.periodKeys('week', ui.date);
    const claimed = S.getState().entries.filter((e) => e.taskId === t.id && weekKeys.includes(e.date)).length;
    if (claimed) meta.push(`Claimed ${claimed}× in the last 7 days`);
    const loggedToday = info.plus ? measureText(t, info, true) : '';
    if (loggedToday) meta.push(`${loggedToday} ${ui.date === S.todayKey() ? 'today' : 'this day'}`);
    if (info.plus) meta.push(`<button class="link-btn" data-action="undo" data-id="${t.id}" ${dis}>undo</button>`);
    const locks = S.lockingTodos(t.id);
    if (locks.length) {
      const names = locks.map((x) => `“${x.title}”`).join(', ');
      const label = locks.length === 1 ? `Complete “${esc(locks[0].title)}” first` : `Complete ${locks.length} to-dos first`;
      return `<div class="task task-reward is-locked" data-id="${t.id}">
        <div class="task-body" data-action="edit" data-id="${t.id}">${titleBlock(t, meta)}</div>
        <button class="small-btn locked-btn" data-action="locked" data-id="${t.id}" aria-disabled="true" title="Locked until ${esc(names)} ${locks.length > 1 ? 'are' : 'is'} done">${label}</button>
      </div>`;
    }
    return `<div class="task task-reward" data-id="${t.id}">
      <div class="task-body" data-action="edit" data-id="${t.id}">${titleBlock(t, meta)}</div>
      ${timerBtn(t, disabled)}
      <button class="small-btn" data-action="claim" data-id="${t.id}" ${dis}>Claim</button>
    </div>`;
  }

  // Daily's own link: a button on its row. Web pages show their site name.
  function linkBtn(t) {
    if (!t.link) return '';
    let name = 'Open';
    if (/^https?:/i.test(t.link)) {
      try {
        name = new URL(t.link).hostname.replace(/^www\./, '');
      } catch (e) {}
    }
    return `<button type="button" class="small-btn link-open" data-action="open-link" data-id="${t.id}" title="${esc(t.link)}">${esc(name)} ↗</button>`;
  }

  // http(s) opens normally. Other links (chrome-extension://, brave://…) can't be
  // opened from a web page, so the Equerry helper extension opens them in a new tab;
  // without it the link is copied for pasting into the address bar.
  function openLink(url) {
    if (/^https?:/i.test(url)) return window.open(url, '_blank', 'noopener');
    const copy = () =>
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject())
        .then(() => toast('Link copied. Paste it into the address bar.', 5000))
        .catch(() => prompt('Copy this link into the address bar:', url));
    if (document.documentElement.dataset.htDmPane !== '1') return copy();
    let answered = false;
    const onMsg = (ev) => {
      if (ev.source !== window || !ev.data || !ev.data.htOpenUrlResult) return;
      answered = true;
      window.removeEventListener('message', onMsg);
      if (!ev.data.htOpenUrlResult.ok) copy();
    };
    window.addEventListener('message', onMsg);
    window.postMessage({ htOpenUrl: url }, location.origin);
    setTimeout(() => {
      if (answered) return;
      window.removeEventListener('message', onMsg);
      copy();
    }, 1500);
  }

  const LOCK_SVG = '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.5" fill="currentColor"/><path d="M5 7V5a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';

  function titleBlock(t, meta) {
    return `<div class="task-title">${esc(t.title)}</div>
      ${t.notes ? `<div class="task-notes">${esc(t.notes)}</div>` : ''}
      ${meta.length ? `<div class="task-meta">${meta.join('<span class="sep">·</span>')}</div>` : ''}`;
  }

  // ---------- stats ----------
  function statTasks() {
    // Scheduled dailies first, then optional ones, then rewards.
    const daily = S.listTasks({ type: 'daily' });
    const list = (St.hasMood() ? [St.moodPseudoTask()] : [])
      .concat(St.bodyTasks(), St.healthTasks(), St.envTasks(), daily.filter((t) => !t.optional), daily.filter((t) => t.optional), St.areaTasks(), S.listTasks({ type: 'reward' }));
    if (S.listTasks({ type: 'todo', includeArchived: true }).length) list.push(St.todosPseudoTask());
    return list;
  }

  // Each selected task keeps its color slot until it is deselected,
  // so colors never repaint when the selection changes.
  function ensureSlots(selected) {
    const slots = ui.stats.slots;
    Object.keys(slots).forEach((id) => {
      if (!selected.includes(id)) delete slots[id];
    });
    selected.forEach((id) => {
      if (slots[id] == null) {
        const used = new Set(Object.values(slots));
        let i = 0;
        while (used.has(i)) i++;
        slots[id] = i;
      }
    });
    writePref('slots', slots);
  }

  function renderStats() {
    const all = statTasks();
    if (!all.length) {
      return `<div class="empty-state"><h2>No data yet</h2><p>Add some dailies and tick them off for a few days. Or load sample data to see how the graphs work.</p><button class="primary-btn" data-action="load-sample">Load sample data</button></div>`;
    }
    const st = ui.stats;
    const ids = new Set(all.map((t) => t.id));
    let selected = (st.selected || []).filter((id) => ids.has(id));
    // Default: mood plus every daily (scheduled and optional), no limit.
    if (!st.selected) selected = all.filter((t) => t.type === 'daily' || t.type === 'mood' || t.id === St.ENERGY_ID || t.id === St.LONGEVITY_ID || t.id === '__h_sleepScore').map((t) => t.id);
    // First time watch data shows up, put longevity and sleep score in the comparison.
    if (st.selected && S.hasHealth() && !readPref('healthAdded', false)) {
      [St.LONGEVITY_ID, '__h_sleepScore'].forEach((id) => !selected.includes(id) && selected.push(id));
      writePref('healthAdded', true);
      writePref('selected', selected);
    }
    st.selected = selected;
    ensureSlots(selected);
    // Keep the order of the chip row, so mood sits on top.
    const tasks = all.filter((t) => selected.includes(t.id)).map((t) => Object.assign({}, t, { _color: t.type === 'mood' ? 'var(--mood-line)' : slotColor(st.slots[t.id]) }));
    const moodOn = selected.includes(St.MOOD_ID);

    const keys = St.periodKeys(st.range, st.anchor);
    const prevKeys = St.periodKeys(st.range, St.shiftAnchor(st.range, st.anchor, -1));
    const prevName = st.range === 'month' ? 'previous 30 days' : 'previous 7 days';
    const label = St.periodLabel(st.range, keys);
    const atLatest = keys[keys.length - 1] >= S.todayKey();

    let html = `<div class="stats-head">
      <div class="segmented" role="group" aria-label="Range">
        <button class="${st.range === 'week' ? 'on' : ''}" data-action="range" data-range="week">Week</button>
        <button class="${st.range === 'month' ? 'on' : ''}" data-action="range" data-range="month">Month</button>
      </div>
      <div class="date-nav">
        <button class="icon-btn" data-action="period-prev" aria-label="Previous period">‹</button>
        <div class="date-label"><span class="date-main">${esc(label)}</span></div>
        <button class="icon-btn" data-action="period-next" aria-label="Next period" ${atLatest ? 'disabled' : ''}>›</button>
        ${atLatest ? '' : '<button class="text-btn" data-action="period-today">Back to now</button>'}
      </div>
    </div>
    <div class="chip-row" aria-label="Choose what to compare">
      <span class="chip-label">Compare</span>
      ${all
        .map((t) => {
          const on = selected.includes(t.id);
          const color = on ? (t.type === 'mood' ? 'var(--mood-line)' : slotColor(st.slots[t.id])) : 'transparent';
          const kind = t.optional ? ' <span class="chip-kind">optional</span>' : t.type === 'area' ? ' <span class="chip-kind">area</span>' : t.env ? ' <span class="chip-kind">outside</span>' : t.chip ? ` <span class="chip-kind">${esc(t.chip)}</span>` : t.body ? ' <span class="chip-kind">body</span>' : '';
          return `<button class="chip ${on ? 'on' : ''}${t.type === 'mood' ? ' chip-mood' : ''}" data-action="toggle-task" data-id="${t.id}"><span class="dot" style="background:${color}"></span>${esc(t.title)}${kind}</button>`;
        })
        .join('')}
      <span class="chip-tools"><button class="text-btn" data-action="select-all">All</button><button class="text-btn" data-action="select-none">None</button></span>
    </div>`;

    if (!tasks.length) return html + '<p class="empty">Pick one or more items above to compare them.</p>';

    const width = Math.max(560, Math.min(1180, ($('#main').clientWidth || 1100) - 64));

    // 0. Longevity score and watch data (Garmin)
    html += renderHealthCards(keys, prevKeys, prevName, width);

    // 0b. Effort by area (all dailies, whatever is selected above)
    html += renderAreaCard(keys, prevKeys, prevName, label);

    // 0c. Time spent, by task or by area
    html += renderTimeCard(tasks, keys, prevKeys, prevName, label, width, moodOn);

    // 0d. Mood, energy and dailies by part of the day
    html += Body.dayPartsCard(keys, tasks, label);

    // 0e. Mood on days you saw each person
    if (window.Links) html += Links.peopleMoodCard(keys, label);

    // 1. Success rate
    const rows = tasks.filter((t) => t.type !== 'mood' && t.type !== 'health').map((t) => ({ task: t, now: St.summary(t, keys), prev: St.summary(t, prevKeys) }));
    if (rows.length)
      html += `<section class="card">
      <header class="card-head"><h3>How often it went well</h3><p class="card-sub">Share of tracked days that went well, ${esc(label)} (for optional items: share of days ticked; for Longevity: the average day score). The thin line marks ${prevName}.</p></header>
      <div class="chart-wrap">${C.rateBars(rows, width, prevName)}</div>
      <details class="table-view"><summary>Show as table</summary>${summaryTable(rows, prevName)}</details>
    </section>`;

    // 2. Day by day
    html += `<section class="card">
      <header class="card-head"><h3>Day by day</h3><p class="card-sub">Line up the rows to spot days where things go well or badly together.</p></header>
      <div class="chart-wrap">${C.dayGrid(tasks, keys, width)}</div>
      <div class="legend"><span><i class="lg lg-success">✓</i>Done</span><span><i class="lg lg-partial"></i>Partly done (% of target)</span><span><i class="lg lg-fail">✕</i>Missed</span><span><i class="lg lg-off"></i>Optional, not ticked</span><span><i class="lg lg-not-due"></i>Not scheduled</span><span><i class="lg lg-none"></i>No data</span>${tasks.some((t) => t.type === 'health' || t.type === 'longevity') ? '<span><i class="lg lg-metric"></i>Watch and outside data: darker = higher</span>' : ''}</div>
      ${moodOn ? moodLegend() : ''}
    </section>`;

    // 3. Trend
    const scored = tasks.filter((t) => t.type !== 'todo-all' && t.type !== 'reward' && t.type !== 'health');
    if (scored.length) {
      const seriesById = {};
      scored.forEach((t) => (seriesById[t.id] = St.rolling(t, keys, 7)));
      html += `<section class="card">
        <header class="card-head"><h3>Trend</h3><p class="card-sub">Rolling 7-day success rate, so you can see what is rising or slipping.${moodOn ? ' The dashed line is your 7-day average mood (0% = Depressed, 100% = Euphoric); the strip underneath is each day’s mood.' : ''}</p></header>
        ${legend(scored)}
        <div class="chart-wrap">${C.trendLines(scored, keys, seriesById, width, { mood: moodOn })}</div>
      </section>`;
    }

    // 4. Amounts
    const metric = st.amountMetric;
    const measured = tasks.filter((t) => t.type !== 'mood' && t.type !== 'health' && t.type !== 'longevity' && (metric === 'count' || (t.measure && t.measure.kind !== 'none')));
    html += `<section class="card">
      <header class="card-head card-head-row"><div><h3>Amounts</h3><p class="card-sub">${metric === 'value' ? 'Time and measurements you logged, each on its own scale.' : 'How many times each was logged per day.'}${moodOn ? ' The strip under each chart is that day’s mood.' : ''}</p></div>
        <div class="segmented small" role="group" aria-label="Amount metric">
          <button class="${metric === 'value' ? 'on' : ''}" data-action="amount-metric" data-metric="value">Time &amp; measurements</button>
          <button class="${metric === 'count' ? 'on' : ''}" data-action="amount-metric" data-metric="count">Times logged</button>
        </div></header>`;
    // A task that logs both time and an amount gets one chart for each.
    const views = [];
    measured.forEach((t) => {
      if (metric === 'count') return views.push({ t, metric: 'count', unit: 'times', target: null });
      if (S.tracksAmount(t)) views.push({ t, metric: 'amount', unit: t.measure.unit || '', target: t.measure.amountTarget, both: S.tracksTime(t) });
      if (S.tracksTime(t)) views.push({ t, metric: 'minutes', unit: 'min', target: t.measure.timeTarget, both: S.tracksAmount(t) });
    });
    if (!views.length) html += `<p class="empty">None of the selected items track time or an amount. Edit a daily or reward and tick Time or Amount under “Track each time”.</p>`;
    else {
      html += '<div class="multiples">';
      views.forEach((v) => {
        const t = v.t;
        const values = St.series(t, keys, v.metric);
        const prevValues = St.series(t, prevKeys, v.metric);
        const total = values.reduce((s, x) => s + (x || 0), 0);
        const prevTotal = prevValues.reduce((s, x) => s + (x || 0), 0);
        const show = (n) => (v.metric === 'minutes' ? C.fmtMin(n) : `${fmtNum(n)} ${esc(v.unit)}`);
        const what = v.both ? ` <span class="muted">${v.metric === 'minutes' ? 'time' : esc(v.unit || 'amount')}</span>` : '';
        html += `<div class="multiple"><div class="multiple-head"><span class="dot" style="background:${t._color}"></span><strong>${esc(t.title)}</strong>${what}</div>
          <div class="multiple-sub">${show(total)} total <span class="muted">· ${show(prevTotal)} ${prevName}${v.target ? ` · line = daily target (${fmtNum(v.target)})` : ''}</span></div>
          ${C.miniBars(t, keys, values, { metric: v.metric, unit: v.unit, target: v.target, mood: moodOn })}</div>`;
      });
      html += '</div>';
    }
    html += '</section>';

    // 5. Correlation
    html += renderCorrelation(tasks, keys, width);
    return html;
  }

  // ---------- time spent ----------
  // By task: every daily, to-do and reward with time logged (picked items keep their chip colour).
  // By area: all dailies grouped by area, plus To-dos and Rewards.
  function renderTimeCard(selectedTasks, keys, prevKeys, prevName, label, width, moodOn) {
    const by = ui.stats.timeBy === 'area' ? 'area' : 'task';
    const real = (t) => t.type === 'daily' || t.type === 'todo' || t.type === 'reward';
    let pool = null;
    const colorOf = {};
    if (by === 'task') {
      selectedTasks.filter(real).forEach((t) => (colorOf[t.id] = t._color));
      pool = S.listTasks({ includeArchived: true }).filter(real);
      // Unpicked items get colours after the ones the chips use.
      let extra = Math.max(BASE_COLORS, ...Object.values(ui.stats.slots).map((x) => x + 1));
      pool.forEach((t) => colorOf[t.id] || (colorOf[t.id] = slotColor(extra++)));
    }
    const NEUTRAL = { __time_todos: 'var(--text-2)', __time_rewards: 'var(--mood-4)' };
    const paint = (g) => Object.assign(g, { _color: g.color || colorOf[g.id] || NEUTRAL[g.id] || 'var(--muted)' });
    const now = St.timeSpent(keys, by, pool).map(paint);
    const prev = St.timeSpent(prevKeys, by, pool);
    const prevTotalOf = (id) => (prev.find((g) => g.id === id) || { total: 0 }).total;
    const total = now.reduce((s, g) => s + g.total, 0);
    const totalPrev = prev.reduce((s, g) => s + g.total, 0);
    const shown = now.filter((g) => g.total || prevTotalOf(g.id)).sort((a, b) => b.total - a.total || prevTotalOf(b.id) - prevTotalOf(a.id));
    const noTime = now.filter((g) => !g.total && !prevTotalOf(g.id));

    let body;
    if (!shown.length) {
      body = `<p class="empty">No time logged ${esc(label)}. Edit a daily or reward, tick <strong>Time</strong> under “Track each time”, then log minutes when you tick it (or use the ⏱ timer).</p>`;
    } else {
      const max = Math.max(1, ...shown.map((g) => g.total));
      const rows = shown
        .map((g) => {
          const p = prevTotalOf(g.id);
          let delta = '';
          if (p || g.total) {
            const d = Math.round(g.total - p);
            delta = !p ? '<span class="muted">new</span>' : d === 0 ? '<span class="muted">±0</span>' : `<span class="${d > 0 ? 'delta-up' : 'delta-down'}" title="vs ${esc(prevName)}">${d > 0 ? '▲ +' : '▼ −'}${esc(C.fmtMin(Math.abs(d)))}</span>`;
          }
          const bits = [];
          if (g.total) bits.push(`${C.pct(total ? g.total / total : 0)} of all time logged`, `${g.days} day${g.days === 1 ? '' : 's'}, about ${C.fmtMin(g.total / Math.max(1, g.days))} a time`);
          else bits.push('nothing this period');
          bits.push(`${C.fmtMin(p)} ${esc(prevName)}`);
          if (by === 'area' && g.tasks.length) bits.push(esc(Array.from(new Set(g.tasks)).join(', ')));
          return `<li class="area-row time-row"><span class="area-dot" style="background:${g._color}"></span><span class="area-row-name" title="${esc(g.title)}">${esc(g.title)}</span>
            <span class="area-bar"><i style="width:${Math.max(g.total ? 2 : 0, Math.round((g.total / max) * 100))}%;background:${g._color}"></i></span>
            <span class="area-row-val">${esc(C.fmtMin(g.total))}</span><span class="area-row-delta">${delta}</span>
            <span class="area-row-sub">${bits.join(' · ')}</span></li>`;
        })
        .join('');
      const top = shown[0];
      const notes = [`<strong>Total:</strong> ${esc(C.fmtMin(total))} logged <span class="muted">(${esc(C.fmtMin(totalPrev))} ${esc(prevName)})</span>`];
      if (top && top.total) notes.push(`<strong>Most time:</strong> ${esc(top.title)}, ${esc(C.fmtMin(top.total))} (${C.pct(top.total / total)})`);
      const grew = shown.map((g) => ({ g, d: g.total - prevTotalOf(g.id) })).filter((x) => prevTotalOf(x.g.id) && x.d > 0).sort((a, b) => b.d - a.d)[0];
      const fell = shown.map((g) => ({ g, d: g.total - prevTotalOf(g.id) })).filter((x) => x.d < 0).sort((a, b) => a.d - b.d)[0];
      if (grew) notes.push(`<strong>Up:</strong> ${esc(grew.g.title)}, +${esc(C.fmtMin(grew.d))}`);
      if (fell) notes.push(`<strong>Down:</strong> ${esc(fell.g.title)}, −${esc(C.fmtMin(-fell.d))}`);
      body = `<ul class="area-notes">${notes.map((n) => `<li>${n}</li>`).join('')}</ul>
        <div class="chart-wrap">${C.stackedBars(keys, shown.filter((g) => g.total), width, { mood: moodOn })}</div>
        <ul class="area-rows time-rows">${rows}</ul>
        ${by === 'task' && noTime.length ? `<p class="muted time-foot">Track time but nothing logged yet: ${esc(noTime.map((g) => g.title).join(', '))}.</p>` : ''}`;
    }
    return `<section class="card time-card">
      <header class="card-head card-head-row"><div><h3>Time spent</h3><p class="card-sub">Minutes you logged, ${esc(label)}. ${by === 'task' ? 'Every daily, to-do and reward you logged time on, plus area timers.' : 'Dailies grouped by area, plus to-dos and rewards. On a day with an area timer, the area counts whichever is more: the area timer or its dailies’ own time (so running both is not counted twice).'} Hover a bar for that day’s split.</p></div>
        <div class="segmented small" role="group" aria-label="Group time by">
          <button class="${by === 'task' ? 'on' : ''}" data-action="time-by" data-by="task">By task</button>
          <button class="${by === 'area' ? 'on' : ''}" data-action="time-by" data-by="area">By area</button>
        </div></header>
      ${body}
    </section>`;
  }

  // ---------- effort by area ----------
  function renderAreaCard(keys, prevKeys, prevName, label) {
    if (!S.listTasks({ type: 'daily' }).length) return '';
    const lens = ui.stats.areaLens;
    const all = St.areaEffort(keys), allPrev = St.areaEffort(prevKeys);
    const rows = all.filter((r) => r.cat), prevRows = allPrev.filter((r) => r.cat);
    const other = all.find((r) => !r.cat);
    const total = all.reduce((s, r) => s + r.done, 0);
    const totalPrev = allPrev.reduce((s, r) => s + r.done, 0);
    const share = (r, t) => (t ? r.done / t : 0);
    const prevOf = (cat) => allPrev.find((r) => r.cat === cat);
    const maxShare = Math.max(0.01, ...all.map((r) => share(r, total)));

    // Plain-language read-out.
    const tracked = all.filter((r) => r.count);
    const untracked = rows.filter((r) => !r.count).map((r) => r.info.name);
    const notes = [];
    if (total) {
      const top = tracked.slice().sort((a, b) => b.done - a.done)[0];
      notes.push(`<strong>Most effort:</strong> ${esc(top.info.name)} (${C.pct(share(top, total))} of everything you got done)`);
    }
    const rated = tracked.filter((r) => r.rate != null);
    if (rated.length > 1) {
      const low = rated.slice().sort((a, b) => a.rate - b.rate)[0];
      if (low.rate < 0.75) notes.push(`<strong>Needs attention:</strong> ${esc(low.info.name)}, only ${C.pct(low.rate)} of its scheduled dailies done`);
    }
    const slipping = rated.map((r) => ({ r, p: prevOf(r.cat) })).filter((x) => x.p && x.p.rate != null && x.r.rate - x.p.rate <= -0.1).sort((a, b) => a.r.rate - a.p.rate - (b.r.rate - b.p.rate))[0];
    if (slipping) notes.push(`<strong>Slipping:</strong> ${esc(slipping.r.info.name)}, down ${Math.round((slipping.p.rate - slipping.r.rate) * 100)} pts on the ${esc(prevName)}`);
    if (untracked.length) notes.push(`<strong>Nothing tracked yet:</strong> ${esc(untracked.join(', '))}`);

    const listRows = all
      .filter((r) => r.count || r.cat)
      .sort((a, b) => {
        const v = (r) => (!r.count ? -2 : lens === 'rate' ? (r.rate == null ? -1 : r.rate) : share(r, total));
        return v(b) - v(a) || b.done - a.done;
      })
      .map((r) => {
        if (!r.count)
          return `<li class="area-row area-row-empty"><span class="area-dot" style="background:${r.info.color}"></span><span class="area-row-name">${esc(r.info.name)}</span><span class="muted">no dailies yet</span><button class="text-btn" data-action="add-in-area" data-area="${r.cat}">Add one</button></li>`;
        const sh = share(r, total), p = prevOf(r.cat);
        const pSh = p ? share(p, totalPrev) : null;
        const main = lens === 'rate' ? r.rate : sh;
        const prevMain = lens === 'rate' ? p && p.rate : pSh;
        let delta = '';
        if (main != null && prevMain != null) {
          const d = Math.round((main - prevMain) * 100);
          delta = d === 0 ? '<span class="muted">±0</span>' : `<span class="${d > 0 ? 'delta-up' : 'delta-down'}">${d > 0 ? '▲ +' : '▼ '}${d}</span>`;
        }
        const bits = [r.rate != null ? `${C.pct(r.rate)} of scheduled done` : 'optional items only', `${fmtNum(r.done)} done`];
        if (r.optTicks) bits.push(`${r.optTicks} optional ticks`);
        if (r.minutes) bits.push(`${Math.round(r.minutes)} min`);
        return `<li class="area-row"><span class="area-dot" style="background:${r.info.color}"></span><span class="area-row-name">${esc(r.info.name)}</span>
          <span class="area-bar" title="${C.pct(sh)} of everything done"><i style="width:${Math.max(2, Math.round(((main || 0) / (lens === 'rate' ? 1 : maxShare)) * 100))}%;background:${r.info.color}"></i></span>
          <span class="area-row-val">${C.pct(main)}</span><span class="area-row-delta">${delta}</span>
          <span class="area-row-sub">${bits.join(' · ')}</span></li>`;
      })
      .join('');

    return `<section class="card area-card">
      <header class="card-head card-head-row"><div><h3>Effort by area</h3><p class="card-sub">Where your effort went, ${esc(label)}. ${lens === 'rate' ? 'Each spoke is the share of that area’s scheduled dailies you got done (partly done counts partly).' : 'Each spoke is that area’s share of everything you got done, optional ticks included; the busiest area reaches the edge.'} The dashed shape is the ${esc(prevName)}. A small or dented spoke is an area that is getting too little.</p></div>
        <div class="segmented small" role="group" aria-label="Measure">
          <button class="${lens === 'rate' ? 'on' : ''}" data-action="area-lens" data-lens="rate">Done rate</button>
          <button class="${lens === 'share' ? 'on' : ''}" data-action="area-lens" data-lens="share">Share of effort</button>
        </div></header>
      ${notes.length ? `<ul class="area-notes">${notes.map((n) => `<li>${n}</li>`).join('')}</ul>` : ''}
      <div class="area-layout">
        <div class="chart-wrap area-wheel">${C.areaWheel(rows, prevRows, lens, 400, prevName)}</div>
        <ul class="area-rows">${listRows}</ul>
      </div>
    </section>`;
  }

  // ---------- watch data (Garmin) + longevity ----------
  const HC = { longevity: 'var(--good)', kcal: 'var(--series-2)', steps: 'var(--series-1)', sleep: 'var(--series-7)', bb: 'var(--series-3)', exercise: 'var(--series-4)' };

  function healthEmptyCard() {
    return `<section class="card health-empty"><header class="card-head"><h3>Longevity and watch data</h3><p class="card-sub">Connect Garmin, or import a Garmin export, to see sleep score, Body Battery and exercise here, plus a daily longevity score (active calories, steps and sleep).</p></header>
      <div class="button-row"><button class="secondary-btn" data-action="nav" data-view="data" data-scroll="garmin">Set up Garmin</button><button class="text-btn" data-action="health-edit">Type in today’s numbers</button></div></section>`;
  }

  function renderHealthCards(keys, prevKeys, prevName, width) {
    if (!S.hasHealth()) return readPref('hideHealthHint', false) ? '' : healthEmptyCard();
    const Ls = keys.map((k) => (k > S.todayKey() ? null : S.longevity(k)));
    const prevLs = prevKeys.map((k) => S.longevity(k));
    const tg = S.longevityTargets();
    const scored = Ls.filter(Boolean), prevScored = prevLs.filter(Boolean);
    const avg = (arr) => (arr.length ? Math.round(arr.reduce((s, L) => s + L.pct, 0) / arr.length) : null);
    const ticks = scored.filter((L) => L.complete).length;
    const now = avg(scored), prev = avg(prevScored);
    const diff = now != null && prev != null ? now - prev : null;
    const full = width;
    const half = Math.max(300, Math.floor((width - 16) / 2));
    const third = Math.max(280, Math.floor((width - 32) / 3));
    const H = (k) => S.getHealth(k) || {};
    const dayTip = (k, extra) => `${C.fmtDay(k)}\n${extra}`;
    const fmt = (v, d) => (v == null ? '–' : fmtNum(Math.round(v * (d || 1)) / (d || 1)));

    let html = `<section class="card longevity-card">
      <header class="card-head card-head-row"><div><h3>Longevity</h3><p class="card-sub">Each day: active calories out of ${fmtNum(tg.kcal)}, steps out of ${fmtNum(tg.steps)} and hours slept out of ${fmtNum(tg.sleepH)}. Each part counts up to 100%, then the three are averaged. A day at 100% gets a tick.</p></div>
        <div class="stat-pair"><div><strong>${ticks}</strong><span>of ${scored.length} days ticked</span></div><div><strong>${now == null ? '–' : now + '%'}</strong><span>average${diff != null ? ` · ${diff > 0 ? '▲ +' : diff < 0 ? '▼ ' : ''}${diff === 0 ? 'same as' : diff + ' pts vs'} ${esc(prevName)}` : ''}</span></div></div>
      </header>
      <div class="chart-wrap">${C.healthChart({
        keys, width: full, height: 190, max: 100, label: 'Longevity score per day', checks: Ls.map((L) => !!(L && L.complete)), tickFmt: (g) => g + '%',
        bars: Ls.map((L) => (L ? Math.max(1, L.pct) : null)), color: HC.longevity,
        barColor: (i) => (Ls[i] && Ls[i].complete ? 'var(--good)' : 'color-mix(in oklab, var(--good) 45%, var(--surface-2))'),
        tips: keys.map((k, i) => C.longevityTip(k, Ls[i])),
      })}</div>
      <div class="multiples health-parts">
        ${[
          ['kcal', 'Active calories', 'kcal', tg.kcal, (k) => H(k).activeKcal],
          ['steps', 'Steps', '', tg.steps, (k) => H(k).steps],
          ['sleep', 'Hours slept', 'h', tg.sleepH, (k) => (H(k).sleepSec != null ? H(k).sleepSec / 3600 : null)],
        ]
          .map(([key, title, unit, target, get]) => {
            const vals = keys.map((k) => (k > S.todayKey() ? null : get(k)));
            const have = vals.filter((v) => v != null);
            const met = have.filter((v) => v >= target).length;
            const mean = have.length ? have.reduce((a, b) => a + b, 0) / have.length : null;
            return `<div class="multiple"><div class="multiple-head"><span class="dot" style="background:${HC[key]}"></span><strong>${title}</strong></div>
              <div class="multiple-sub">average ${fmt(mean, key === 'sleep' ? 10 : 1)}${unit ? ' ' + unit : ''} · target met ${met} of ${have.length} days <span class="muted">· line = ${fmtNum(target)}${unit ? ' ' + unit : ''}</span></div>
              ${C.healthChart({ keys, width: third, height: 140, label: title, bars: vals, target, color: HC[key], tips: keys.map((k, i) => dayTip(k, vals[i] == null ? 'no data' : `${title}: ${fmt(vals[i], key === 'sleep' ? 10 : 1)}${unit ? ' ' + unit : ''} of ${fmtNum(target)}`)) })}</div>`;
          })
          .join('')}
      </div>
    </section>`;

    // Sleep score, Body Battery, exercise
    const sleepScores = keys.map((k) => (H(k).sleepScore != null ? H(k).sleepScore : null));
    const sleepTips = keys.map((k) => {
      const h = H(k);
      if (h.sleepScore == null && h.sleepSec == null) return dayTip(k, 'no sleep data');
      const parts = [`Sleep score: ${fmt(h.sleepScore)}`];
      if (h.sleepSec != null) parts.push(`Slept ${fmtHours(h.sleepSec)}`);
      if (h.deepSec != null) parts.push(`Deep ${fmtHours(h.deepSec)}${h.remSec != null ? ` · REM ${fmtHours(h.remSec)}` : ''}`);
      return dayTip(k, parts.join('\n'));
    });
    const bbRange = keys.map((k) => (H(k).bbHigh != null ? [H(k).bbLow, H(k).bbHigh] : null));
    const bbTips = keys.map((k) => {
      const h = H(k);
      if (h.bbHigh == null) return dayTip(k, 'no Body Battery data');
      return dayTip(k, `Body Battery: high ${h.bbHigh}${h.bbLow != null ? `, low ${h.bbLow}` : ''}${h.bbCharged != null ? `\nCharged +${h.bbCharged}, drained −${h.bbDrained || 0}` : ''}`);
    });
    const exTarget = Number(S.getState().settings.exerciseTarget) || 30;
    const ex = keys.map((k) => (k > S.todayKey() ? null : S.exerciseMin(S.getHealth(k))));
    const exTips = keys.map((k, i) => {
      const h = H(k);
      const acts = (h.activities || []).map((a) => `• ${a.name || a.type}${a.start ? ' at ' + a.start : ''}: ${a.min} min${a.kcal ? ', ' + a.kcal + ' kcal' : ''}`);
      if (ex[i] == null && !acts.length) return dayTip(k, 'no exercise data');
      return dayTip(k, `Intensity minutes: ${fmt(ex[i])}${h.vigMin ? ` (${h.vigMin} vigorous, counted twice)` : ''}${acts.length ? '\n' + acts.join('\n') : ''}`);
    });
    const actCount = keys.reduce((n, k) => n + (H(k).activities || []).length, 0);
    const mean = (arr) => {
      const a = arr.filter((v) => v != null);
      return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
    };
    const st = S.getState().settings;
    html += `<section class="card">
      <header class="card-head card-head-row"><div><h3>Sleep, Body Battery and exercise</h3><p class="card-sub">From your Garmin watch${st.garminLastSync ? `, last synced ${esc(new Date(st.garminLastSync).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}` : ''}. Sleep counts for the day you wake up. Pick these on the chips above to see them next to your dailies in the grid and the “Do they move together?” check.</p></div>
      ${window.Garmin && Garmin.state() === 'connected' ? `<button class="secondary-btn" data-action="garmin-sync" ${Garmin.syncing() ? 'disabled' : ''}>${Garmin.syncing() ? 'Syncing…' : 'Sync now'}</button>` : ''}</header>
      <div class="multiples health-wide">
        <div class="multiple"><div class="multiple-head"><span class="dot" style="background:${HC.sleep}"></span><strong>Sleep score</strong></div>
          <div class="multiple-sub">average ${fmt(mean(sleepScores))} of 100 · bars = score</div>
          ${C.healthChart({ keys, width: third, height: 150, max: 100, label: 'Sleep score', bars: sleepScores, color: HC.sleep, barColor: (i) => sleepColor(sleepScores[i]), tips: sleepTips })}
          <div class="legend small"><span><i class="lg" style="background:${sleepColor(95)}"></i>90+ excellent</span><span><i class="lg" style="background:${sleepColor(85)}"></i>80+ good</span><span><i class="lg" style="background:${sleepColor(70)}"></i>60+ fair</span><span><i class="lg" style="background:${sleepColor(40)}"></i>poor</span></div></div>
        <div class="multiple"><div class="multiple-head"><span class="dot" style="background:${HC.bb}"></span><strong>Body Battery</strong></div>
          <div class="multiple-sub">average high ${fmt(mean(bbRange.map((r) => (r ? r[1] : null))))} · bar runs from the day’s low to its high</div>
          ${C.healthChart({ keys, width: third, height: 150, max: 100, label: 'Body Battery', range: bbRange, color: HC.bb, tips: bbTips })}</div>
        <div class="multiple"><div class="multiple-head"><span class="dot" style="background:${HC.exercise}"></span><strong>Exercise</strong></div>
          <div class="multiple-sub">${fmt(ex.reduce((a, v) => a + (v || 0), 0))} intensity minutes · ${actCount} workout${actCount === 1 ? '' : 's'} <span class="muted">· line = ${exTarget} min a day</span></div>
          ${C.healthChart({ keys, width: third, height: 150, label: 'Exercise minutes', bars: ex, target: exTarget, color: HC.exercise, tips: exTips })}</div>
      </div>
    </section>`;
    return html;
  }

  function sleepColor(v) {
    if (v == null) return 'var(--none-cell)';
    if (v >= 90) return 'var(--series-7)';
    if (v >= 80) return 'color-mix(in oklab, var(--series-7) 72%, var(--surface-2))';
    if (v >= 60) return 'color-mix(in oklab, var(--series-7) 45%, var(--surface-2))';
    return 'color-mix(in oklab, var(--series-8) 55%, var(--surface-2))';
  }
  function fmtHours(sec) {
    const m = Math.round(sec / 60);
    return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
  }

  // Today's longevity line on the board, under the mood picker.
  function longevityStrip(future) {
    if (future) return '';
    const L = S.longevity(ui.date);
    const h = S.getHealth(ui.date);
    const tg = S.longevityTargets();
    const gs = window.Garmin ? Garmin.state() : 'needs-localhost';
    if (!L && !S.hasHealth() && readPref('hideHealthHint', false)) return '';
    const part = (label, val, target, unit, frac) =>
      `<span class="lg-part${frac >= 1 ? ' met' : ''}" title="${Math.round((frac || 0) * 100)}% of target"><span class="lg-bar"><i style="width:${Math.round((frac || 0) * 100)}%"></i></span>${label} <b>${val}</b>/${target}${unit}</span>`;
    const sync =
      gs === 'connected'
        ? `<button class="text-btn" data-action="garmin-sync" ${Garmin.syncing() ? 'disabled' : ''}>${Garmin.syncing() ? 'Syncing…' : 'Sync Garmin'}</button>`
        : S.hasHealth()
          ? ''
          : '<button class="text-btn" data-action="nav" data-view="data" data-scroll="garmin">Connect Garmin</button>';
    if (!L)
      return `<div class="longevity-strip empty"><span class="mood-label">Longevity</span><span class="muted">No watch data for this day yet.</span>${sync}<button class="text-btn" data-action="health-edit">Type in</button></div>`;
    const v = L.values;
    const k = (x) => (x == null ? '–' : x >= 1000 ? (Math.round(x / 100) / 10).toString() + 'k' : String(Math.round(x)));
    return `<div class="longevity-strip${L.complete ? ' complete' : ''}">
      <span class="mood-label">Longevity</span>
      <span class="lg-score" data-tip="${esc(C.longevityTip(ui.date, L))}">${L.complete ? '<span class="lg-tick">✓</span>' : ''}${L.pct}%</span>
      ${part('Active cal', v.kcal == null ? '–' : Math.round(v.kcal), fmtNum(tg.kcal), '', L.parts.kcal)}
      ${part('Steps', k(v.steps), k(tg.steps), '', L.parts.steps)}
      ${part('Sleep', v.sleepH == null ? '–' : Math.round(v.sleepH * 10) / 10, tg.sleepH, ' h', L.parts.sleep)}
      ${h && h.sleepScore != null ? `<span class="lg-extra">Sleep score <b>${h.sleepScore}</b></span>` : ''}
      ${h && h.bbHigh != null ? `<span class="lg-extra">Body Battery <b>${h.bbHigh}</b>${h.bbLow != null ? `→${h.bbLow}` : ''}</span>` : ''}
      ${sync}<button class="text-btn" data-action="health-edit">Edit</button>
    </div>`;
  }

  // ---------- lifespan strip (top of Today) ----------
  // Life expectancy at birth, men / women (UN WPP 2024, 2023 estimates).
  const LIFE_EXP = {
    '': [70.8, 76.0], NZ: [80.5, 84.0], AU: [81.3, 85.4], GB: [79.0, 82.9], IE: [80.6, 84.4], US: [75.8, 81.1], CA: [79.5, 84.0],
    DE: [78.6, 83.3], FR: [80.0, 85.7], NL: [80.5, 83.6], ES: [81.1, 86.3], IT: [81.5, 85.6], PT: [79.0, 84.7], SE: [81.7, 84.8],
    NO: [81.6, 84.7], DK: [80.0, 83.6], FI: [79.0, 84.3], CH: [82.2, 85.8], AT: [79.5, 84.2], BE: [79.9, 84.0], PL: [74.7, 82.0],
    JP: [81.1, 87.1], KR: [80.6, 86.4], CN: [75.0, 80.9], TW: [77.5, 84.3], SG: [81.5, 85.9], HK: [83.2, 88.1], IN: [70.5, 73.5],
    ID: [69.7, 73.9], PH: [67.4, 73.0], TH: [75.0, 83.0], VN: [70.2, 79.5], MY: [74.0, 78.6], ZA: [63.0, 69.0], BR: [73.1, 79.4],
    MX: [72.4, 78.6], AR: [74.0, 80.6], CL: [78.0, 83.0], FJ: [65.5, 69.3], WS: [70.0, 75.3], TO: [69.0, 74.0], IL: [81.0, 85.0],
  };
  const RECORD_AGE = 122.45; // Jeanne Calment, 1875-1997
  const YEAR_MS = 365.2425 * 864e5;

  // No location set (a new phone): the country from the device's time zone.
  const ZONE_CC = {
    'Pacific/Auckland': 'NZ', 'Pacific/Chatham': 'NZ', 'Australia/Sydney': 'AU', 'Australia/Melbourne': 'AU', 'Australia/Brisbane': 'AU', 'Australia/Perth': 'AU', 'Australia/Adelaide': 'AU', 'Australia/Hobart': 'AU', 'Australia/Darwin': 'AU',
    'Europe/London': 'GB', 'Europe/Dublin': 'IE', 'Europe/Paris': 'FR', 'Europe/Berlin': 'DE', 'Europe/Madrid': 'ES', 'Europe/Rome': 'IT', 'Europe/Amsterdam': 'NL', 'Europe/Stockholm': 'SE', 'Europe/Oslo': 'NO', 'Europe/Copenhagen': 'DK', 'Europe/Helsinki': 'FI', 'Europe/Zurich': 'CH', 'Europe/Vienna': 'AT', 'Europe/Brussels': 'BE', 'Europe/Lisbon': 'PT', 'Europe/Warsaw': 'PL',
    'America/New_York': 'US', 'America/Chicago': 'US', 'America/Denver': 'US', 'America/Los_Angeles': 'US', 'America/Phoenix': 'US', 'America/Anchorage': 'US', 'Pacific/Honolulu': 'US', 'America/Toronto': 'CA', 'America/Vancouver': 'CA', 'America/Mexico_City': 'MX', 'America/Sao_Paulo': 'BR', 'America/Argentina/Buenos_Aires': 'AR', 'America/Santiago': 'CL',
    'Asia/Tokyo': 'JP', 'Asia/Seoul': 'KR', 'Asia/Shanghai': 'CN', 'Asia/Singapore': 'SG', 'Asia/Kolkata': 'IN', 'Asia/Hong_Kong': 'HK', 'Asia/Jerusalem': 'IL', 'Pacific/Fiji': 'FJ', 'Pacific/Apia': 'WS', 'Pacific/Tongatapu': 'TO',
  };
  function countryFromZone() {
    try {
      return ZONE_CC[Intl.DateTimeFormat().resolvedOptions().timeZone] || '';
    } catch (e) {
      return '';
    }
  }

  function lifespanFacts() {
    const st = S.getState().settings;
    const H = window.HealthData;
    const p = H ? H.profile() : {};
    let age = null;
    if (p.birth) age = (Date.now() - S.parseKey(p.birth).getTime()) / YEAR_MS;
    else if (p.age != null) age = p.age + 0.5;
    const code = (st.envCountry || countryFromZone() || '').toUpperCase();
    const cc = LIFE_EXP[code] ? code : '';
    const le = LIFE_EXP[cc];
    const avg = p.sex === 'm' ? le[0] : p.sex === 'f' ? le[1] : (le[0] + le[1]) / 2;
    // Sleep: your own setting, else the Garmin average over the last 90 days, else 8 h.
    let sleepH = Number(st.lifeSleepH) || null;
    let sleepSrc = 'set';
    if (!sleepH) {
      let sum = 0, n = 0;
      for (let i = 1; i <= 90; i++) {
        const h = S.getHealth(S.addDays(S.todayKey(), -i));
        if (h && h.sleepSec > 3600) (sum += h.sleepSec / 3600), n++;
      }
      if (n >= 5) (sleepH = sum / n), (sleepSrc = 'watch');
      else (sleepH = 8), (sleepSrc = 'default');
    }
    const workH = st.lifeWorkH == null || st.lifeWorkH === '' ? 40 : Number(st.lifeWorkH) || 0;
    const retire = Number(st.lifeRetire) || 65;
    return { age, avg, cc, sex: p.sex || '', sleepH, sleepSrc, workH, retire, birth: p.birth || '' };
  }

  // Birth-year cohorts (Pew to Gen Z, McCrindle after).
  const GENERATIONS = [
    ['Boomers', 1946, 1964], ['Gen X', 1965, 1980], ['Gen Y', 1981, 1996], ['Gen Z', 1997, 2012], ['Gen α', 2013, 2024],
    ['Gen β', 2025, 2039], ['Gen γ', 2040, 2054], ['Gen δ', 2055, 2069], ['Gen ε', 2070, 2084], ['Gen ζ', 2085, 2099],
    ['Gen η', 2100, 2114], ['Gen θ', 2115, 2129],
  ];
  const HALE_SHARE = 0.87; // healthy life expectancy is about 87% of life expectancy (WHO)

  function lifespanStrip() {
    const f = lifespanFacts();
    if (f.age == null) return `<div class="life-strip life-empty"><button class="text-btn" data-action="life-edit">Lifespan: set birth date</button></div>`;
    const age = Math.min(f.age, RECORD_AGE);
    const end = Math.max(f.avg, age);
    const left = end - age;
    const birthMs = f.birth ? S.parseKey(f.birth).getTime() : Date.now() - f.age * YEAR_MS;
    const yearAt = (a) => new Date(birthMs + a * YEAR_MS);
    const birthY = new Date(birthMs).getFullYear();
    const pc = (y) => (Math.max(0, Math.min(RECORD_AGE, y)) / RECORD_AGE) * 100;
    const y1 = (y) => (Math.round(y * 10) / 10).toFixed(1);

    // A week, in hours: sleep, work, weekday free, weekend free (work on 5 weekdays).
    const s = Math.min(24, f.sleepH);
    const awake = 24 - s;
    const week = (w) => {
      let wd = 5 * awake - w;
      let we = 2 * awake;
      if (wd < 0) (we += wd), (wd = 0);
      return { sleep: 7 * s, work: Math.min(w, 7 * awake), wd, we: Math.max(0, we) };
    };
    const workYears = Math.max(0, Math.min(f.retire, end) - age);
    const restYears = left - workYears;
    const wk = week(f.workH);
    const rk = week(0);
    const tot = { sleep: 0, work: 0, wd: 0, we: 0 };
    [[wk, workYears], [rk, restYears]].forEach(([k, yrs]) => Object.keys(tot).forEach((n) => (tot[n] += (yrs * k[n]) / 168)));
    const NAMES = { we: 'Weekend', wd: 'Weekday free', work: 'Work', sleep: 'Sleep' };

    // Health above: healthy until about HALE, functional, then frail.
    const hale = f.avg * HALE_SHARE;
    const frail = hale + (f.avg - hale) / 2;
    const health = `<div class="ls-health" style="background:linear-gradient(90deg, var(--ls-h1) 0%, var(--ls-h1) ${pc(hale * 0.6)}%, var(--ls-h2) ${pc(hale)}%, var(--ls-h3) ${pc(frail)}%, var(--ls-h4) ${pc(f.avg)}%, var(--ls-h5) 100%)">
        <i style="left:0;width:${pc(hale)}%" data-tip="Healthy to about ${Math.round(hale)} (${yearAt(hale).getFullYear()})"></i>
        <i style="left:${pc(hale)}%;width:${pc(frail) - pc(hale)}%" data-tip="Functional, ${Math.round(hale)}–${Math.round(frail)} (${yearAt(hale).getFullYear()}–${yearAt(frail).getFullYear()})"></i>
        <i style="left:${pc(frail)}%;width:${pc(f.avg) - pc(frail)}%" data-tip="Frail, ${Math.round(frail)}–${Math.round(f.avg)} (${yearAt(frail).getFullYear()}–${yearAt(f.avg).getFullYear()})"></i>
        <i class="ls-health-lived" style="left:0;width:${pc(age)}%"></i>
      </div>`;

    const who = (f.sex === 'm' ? 'Men' : f.sex === 'f' ? 'Women' : 'People') + (f.cc ? ` in ${f.cc}` : ' worldwide');
    const mark = (cls, at, label, tip) => `<span class="ls-mark ${cls}" style="left:${pc(at)}%" data-tip="${esc(tip)}"><b>${label}</b></span>`;
    const mon = (d) => d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
    const bar = `<div class="ls-bar">
        <i class="ls-lived" style="left:0;width:${pc(age)}%" data-tip="Lived ${y1(age)} years, since ${esc(mon(new Date(birthMs)))}"></i>
        ${(() => {
          let x = age;
          return ['we', 'wd', 'work', 'sleep']
            .map((n) => {
              const from = x;
              x += tot[n];
              return tot[n] > 0 ? `<i class="ls-${n}" style="left:${pc(from)}%;width:${pc(x) - pc(from)}%" data-tip="${esc(`${NAMES[n]} ${y1(tot[n])} years · ${Math.round(tot[n] * 365.2425).toLocaleString()} days`)}"></i>` : '';
            })
            .join('');
        })()}
        <i class="ls-bonus" style="left:${pc(end)}%;width:${100 - pc(end)}%" data-tip="Beyond average to the record, ${y1(RECORD_AGE - end)} years"></i>
        ${mark('ls-now', age, y1(age), `You, ${y1(age)}`)}
        ${mark('ls-avg', f.avg, `${Math.round(f.avg)} · ${yearAt(f.avg).getFullYear()}`, `${who} live ${y1(f.avg)} years on average: ${mon(yearAt(f.avg))}`)}
        ${mark('ls-rec', RECORD_AGE, `122 · ${yearAt(RECORD_AGE).getFullYear()}`, `Longest life recorded (Jeanne Calment, 122 years 164 days): ${mon(yearAt(RECORD_AGE))}`)}
      </div>`;

    // Timeline: birth year, decades, generations.
    const endY = yearAt(RECORD_AGE).getFullYear();
    const ageOfYear = (y) => (new Date(y, 0, 1).getTime() - birthMs) / YEAR_MS;
    let axis = `<span class="ls-tick ls-birth" style="left:0"><b>${birthY}</b></span>`;
    for (let y = Math.ceil((birthY + 1) / 10) * 10; y <= endY; y += 10) {
      const a = ageOfYear(y);
      if (a < 10 || a > RECORD_AGE - 7) continue;
      axis += `<span class="ls-tick" style="left:${pc(a)}%"><b>${y}s</b></span>`;
    }
    const gens = GENERATIONS.filter(([, a, b]) => b >= birthY && a <= endY)
      .map(([name, a, b]) => {
        const from = Math.max(0, ageOfYear(a));
        const to = Math.min(RECORD_AGE, ageOfYear(b + 1));
        const mine = birthY >= a && birthY <= b;
        return `<span class="ls-gen${mine ? ' mine' : ''}" style="left:${pc(from)}%;width:${pc(to) - pc(from)}%" data-tip="${esc(`${name}: born ${a}–${b}`)}">${esc(name)}</span>`;
      })
      .join('');

    // Whole percentages that add up to exactly 100 (largest remainder).
    const pct100 = (vals) => {
      const sum = vals.reduce((a, b) => a + b, 0) || 1;
      const raw = vals.map((v) => (v / sum) * 100);
      const out = raw.map(Math.floor);
      let rest = 100 - out.reduce((a, b) => a + b, 0);
      raw.map((r, i) => [r - out[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => rest-- > 0 && out[i]++);
      return out;
    };
    const [pWe, pWd, pWork, pSleep] = pct100([tot.we, tot.wd, tot.work, tot.sleep]);
    const [pUsed, pLeft] = pct100([age, left]);
    const sw = (cls, label, v, p) => `<span><i class="${cls}"></i>${label} <b>${p}%</b> <span class="muted">${y1(v)} y</span></span>`;
    const moneyParts = lifeMoney(f, age, end, pc, yearAt);
    const money = moneyParts.row || '';
    const moneyLeg = moneyParts.leg || '';
    return `<div class="life-strip" data-action="life-edit">
      ${health}
      ${bar}
      <div class="ls-axis">${axis}</div>
      <div class="ls-gens">${gens}</div>
      ${money}
      <div class="ls-legend"><span><i class="ls-lived"></i>Used <b>${pUsed}%</b> <span class="muted">${y1(age)} y</span></span><span><i class="ls-left"></i>Available <b>${pLeft}%</b> <span class="muted">${y1(left)} y</span></span><span class="ls-sep"></span>${sw('ls-we', 'Weekend', tot.we, pWe)}${sw('ls-wd', 'Weekday free', tot.wd, pWd)}${sw('ls-work', 'Work', tot.work, pWork)}${sw('ls-sleep', 'Sleep', tot.sleep, pSleep)}${moneyLeg}</div>
    </div>`;
  }

  /** Savings projected by age under the lifespan bar, marked every 5 years. */
  function lifeMoney(f, age, end, pc, yearAt) {
    const M = window.Money;
    if (!M || !M.projection) return {};
    const st = S.getState();
    const m = st.money || {};
    if (!(m.savings || []).length && !(m.income || []).some((i) => i.kind === 'passive')) return {};
    const months = Math.ceil((RECORD_AGE - age) * 12);
    const p = M.projection(months, Math.max(0, Math.round((f.retire - age) * 12)), Math.max(0, Math.round((65 - age) * 12)));
    const at = (a) => {
      const i = Math.max(0, Math.min(months, Math.round((a - age) * 12)));
      // In today's money (2% inflation), like KiwiSaver statements.
      const d = Math.pow(1.02, i / 12);
      return { base: p.base[i] / d, passive: p.passive[i] / d, total: (p.base[i] + p.passive[i]) / d, nominal: p.base[i] + p.passive[i] };
    };
    const short = (v) => {
      const c = M.currency();
      const a = Math.abs(v);
      const t = a >= 1e9 ? (a / 1e9).toFixed(a >= 1e10 ? 0 : 1) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M' : a >= 1e3 ? Math.round(a / 1e3) + 'k' : Math.round(a).toString();
      return (v < 0 ? '−' : '') + c + t.replace(/\.0([MB])$/, '$1');
    };
    const full = (v) => M.fmtMoney(Math.round(v)).replace(/\.00$/, '');
    // y scale: up to the average lifespan; past it the area runs off the top.
    const top = Math.max(1, at(end).total);
    const W = 1000, H = 40;
    const X = (a) => (pc(a) / 100) * W;
    const Y = (v) => H - Math.min(H, (v / top) * H);
    const step = 0.25;
    const ages = [];
    for (let a = age; a < end; a += step) ages.push(a);
    ages.push(end);
    const area = (fn) => `M${X(age).toFixed(1)},${H} ` + ages.map((a) => `L${X(a).toFixed(1)},${Y(fn(at(a))).toFixed(2)}`).join(' ') + ` L${X(end).toFixed(1)},${H} Z`;
    const hasPassive = p.passiveMonth > 0;
    const svg = `<svg class="lm-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
        ${hasPassive ? `<path class="lm-passive" d="${area((v) => v.total)}"/>` : ''}
        <path class="lm-base" d="${area((v) => v.base)}"/>
      </svg>`;
    const yr = (a) => yearAt(a).getFullYear();
    const tip = (a, v) => {
      let t = `Age ${Math.round(a)} (${yr(a)}): ${full(v.total)} in today’s money`;
      if (hasPassive && v.passive > 0.5) t += ` · ${full(v.passive)} from passive income`;
      if (a - age > 1) t += ` · ${full(v.nominal)} in ${yr(a)} dollars`;
      return t;
    };
    let marks = '';
    for (let a = Math.ceil((age + 0.6) / 5) * 5; a <= 120; a += 5) {
      const v = at(a);
      // lm-near: too close to the now label to fit a label of its own on a phone.
      const cls = `lm-mark${a % 10 === 0 ? ' lm-ten' : ''}${a > end ? ' lm-past' : ''}${a - age < 7 ? ' lm-near' : ''}${a % 20 === 0 ? ' lm-twenty' : ''}`;
      marks += `<span class="${cls}" style="left:${pc(a)}%" data-tip="${esc(tip(a, v))}"><b>${short(v.total)}</b><em>${a}</em></span>`;
    }
    const now = at(age);
    marks += `<span class="lm-mark lm-now" style="left:${pc(age)}%" data-tip="${esc(`Now: ${full(now.total)}`)}"><b>${short(now.total)}</b></span>`;
    const rate = p.pots.length ? p.pots.map((x) => `${x.name} ${Math.round(x.rate * 10) / 10}%${x.assumed ? ' (assumed)' : x.fromAt ? ' (from its projection)' : ''}${x.add ? `, ${x.add > 0 ? '+' : ''}${full(x.add)}/mo${x.trend ? ' trend' : ''}` : ''}`).join(' · ') : '';
    const atRetire = f.retire > age ? at(f.retire) : null;
    const leg = `<span class="ls-sep"></span><span data-tip="${esc(rate)}"><i class="lm-sw-base"></i>${atRetire ? `At ${Math.round(f.retire)}` : `At ${Math.round(end)}`} <b>${full((atRetire || at(end)).total)}</b></span>${hasPassive ? `<span data-tip="${esc(p.passiveList.join(', '))}"><i class="lm-sw-passive"></i>Passive <b>+${full(p.passiveMonth)}</b><span class="muted">/mo</span></span>` : ''}`;
    return { row: `<div class="ls-money" data-action="nav" data-view="money">${svg}${marks}</div>`, leg };
  }

  // ---------- area trajectory ----------
  // Per area, a running score: each day +1 when most of that area's due
  // dailies were done, -1 when fewer than half were, 0 on a tie or with
  // nothing due. Today counts only once it is a +.
  const TRAJ_RANGES = [1, 3, 6, 12];
  // Lowest a line can sink: one good month always brings it back to 0.
  const TRAJ_FLOOR = -30;
  function areaTrajectory(months) {
    const today = S.todayKey();
    const dailies = S.listTasks().filter((t) => t.type === 'daily' && !t.optional && !t.archived);
    if (!dailies.length) return null;
    const earliest = S.addDays(today, -365 * 3);
    let from = today;
    dailies.forEach((t) => {
      const s = S.startOf(t);
      if (s && s < from) from = s;
    });
    if (from < earliest) from = earliest;
    const ids = new Set(dailies.map((t) => t.id));
    const byKey = {};
    S.getState().entries.forEach((e) => {
      if (ids.has(e.taskId) && e.date >= from) (byKey[e.taskId + '|' + e.date] = byKey[e.taskId + '|' + e.date] || []).push(e);
    });
    const areas = {};
    dailies.forEach((t) => (areas[t.category || ''] = areas[t.category || ''] || []).push(t));
    let shownFrom = S.addDays(today, -Math.round(months * 30.44));
    if (shownFrom < from) shownFrom = from;
    const dates = [];
    for (let d = shownFrom; d <= today; d = S.addDays(d, 1)) dates.push(d);
    const order = S.CATEGORIES.map((c) => c.id).concat(['']);
    const lines = order
      .filter((k) => areas[k])
      .map((k) => {
        let v = 0;
        const vals = [];
        for (let d = from; d <= today; d = S.addDays(d, 1)) {
          let due = 0, done = 0;
          areas[k].forEach((t) => {
            if (!S.isDue(t, d)) return;
            const st = S.dayStatus(t, d, byKey[t.id + '|' + d] || []);
            due++;
            done += st.status === 'success' ? 1 : st.score || 0;
          });
          if (due) {
            if (done > due / 2) v++;
            else if (done < due / 2 && d !== today) v = Math.max(TRAJ_FLOOR, v - 1);
          }
          if (d >= shownFrom) vals.push(v);
        }
        while (vals.length < dates.length) vals.unshift(0);
        return { k, info: S.categoryInfo(k), vals };
      });
    return { dates, lines };
  }

  function trajectoryChart() {
    const months = TRAJ_RANGES.includes(ui.trajRange) ? ui.trajRange : 6;
    const T = areaTrajectory(months);
    if (!T || !T.lines.length) return '';
    const n = T.dates.length;
    const W = 1000, H = 100;
    let lo = 0, hi = 0;
    T.lines.forEach((l) => l.vals.forEach((v) => ((lo = Math.min(lo, v)), (hi = Math.max(hi, v)))));
    if (hi - lo < 4) (hi += 2), (lo -= 2);
    const span = hi - lo;
    hi += span * 0.06;
    lo -= span * 0.06;
    const X = (i) => (n > 1 ? (i / (n - 1)) * W : W);
    const Y = (v) => ((hi - v) / (hi - lo)) * H;
    const zy = Y(0).toFixed(2);
    const sign = (v) => (v > 0 ? '+' + v : v < 0 ? '−' + -v : '0');
    const day = (d) => S.parseKey(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    const paths = T.lines
      .map((l) => {
        const d = l.vals.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(2)}`).join('');
        return `<g class="tl" data-k="${esc(l.k)}"><path d="${d}" style="stroke:${l.info.color}"/></g>`;
      })
      .join('');
    // Hover bands: one per step, tooltip lists every area on that day.
    const step = Math.max(1, Math.round(n / 90));
    let bands = '';
    for (let i = 0; i < n; i += step) {
      const tip = `${day(T.dates[i])} · ` + T.lines.map((l) => `${l.info.name} ${sign(l.vals[i])}`).join(' · ');
      bands += `<rect class="hover-band" x="${(X(i) - (W / n) * step / 2).toFixed(1)}" y="0" width="${((W / n) * step).toFixed(1)}" height="${H}" data-x="${X(i).toFixed(1)}" data-tip="${esc(tip)}"/>`;
    }
    // End labels, nudged apart so they don't overlap.
    const MIN = 13;
    const labs = T.lines.map((l) => ({ l, v: l.vals[n - 1], y: (Y(l.vals[n - 1]) / H) * 100 })).sort((a, b) => a.y - b.y);
    labs.forEach((a, i) => i && (a.y = Math.max(a.y, labs[i - 1].y + MIN)));
    const over = labs.length ? labs[labs.length - 1].y - 100 : 0;
    if (over > 0) labs.forEach((a) => (a.y -= over));
    const firstV = (l) => l.vals[0];
    const labels = labs
      .map((a) => {
        const ch = a.v - firstV(a.l);
        return `<span class="tl-lab ${a.v > 0 ? 'up' : a.v < 0 ? 'down' : ''}" data-k="${esc(a.l.k)}" style="top:${a.y.toFixed(1)}%" data-tip="${esc(`${a.l.info.name} ${sign(a.v)} · ${sign(ch)} since ${day(T.dates[0])}`)}"><i style="background:${a.l.info.color}"></i>${esc(a.l.info.name)} <b>${sign(a.v)}</b></span>`;
      })
      .join('');
    // Month ticks under the chart.
    let axis = '';
    T.dates.forEach((d, i) => {
      if (d.slice(8) !== '01' || i < n * 0.03 || i > n * 0.97) return;
      const dt = S.parseKey(d);
      axis += `<span style="left:${((X(i) / W) * 100).toFixed(2)}%">${esc(dt.toLocaleDateString(undefined, dt.getMonth() ? { month: 'short' } : { month: 'short', year: 'numeric' }))}</span>`;
    });
    const seg = TRAJ_RANGES.map((m) => `<button class="${m === months ? 'on' : ''}" data-action="traj-range" data-m="${m}">${m === 12 ? '1Y' : m + 'M'}</button>`).join('');
    return `<div class="traj">
      <div class="traj-head"><div class="segmented traj-range">${seg}</div></div>
      <div class="traj-body">
        <div class="traj-plot">
          <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="Area trajectory">
            <rect class="tl-bg-up" x="0" y="0" width="${W}" height="${zy}"/>
            <rect class="tl-bg-down" x="0" y="${zy}" width="${W}" height="${(H - zy).toFixed(2)}"/>
            <line class="tl-zero" x1="0" x2="${W}" y1="${zy}" y2="${zy}"/>
            ${paths}
            <line class="crosshair" x1="0" x2="0" y1="0" y2="${H}" style="display:none"/>
            ${bands}
          </svg>
          <div class="traj-axis">${axis}</div>
        </div>
        <div class="traj-labels">${labels}</div>
      </div>
    </div>`;
  }

  function openLifespanModal() {
    const f = lifespanFacts();
    const st = S.getState().settings;
    const H = window.HealthData;
    const num = (name, label, val, ph, step) => `<label class="field"><span>${label}</span><input type="number" min="0" step="${step || 1}" name="${name}" value="${val == null || val === '' ? '' : val}" placeholder="${ph || ''}"></label>`;
    openModal(
      `<form class="log-form">
        <h3>Lifespan</h3>
        <div class="row"><label class="field"><span>Birth date</span><input type="date" name="birth" value="${esc(f.birth)}"></label>
        <label class="field"><span>Sex</span><select name="sex"><option value=""></option><option value="m" ${f.sex === 'm' ? 'selected' : ''}>Male</option><option value="f" ${f.sex === 'f' ? 'selected' : ''}>Female</option></select></label></div>
        <div class="row">${num('work', 'Work h/week', f.workH)}${num('retire', 'Until age', f.retire)}${num('sleep', 'Sleep h/night', st.lifeSleepH, f.sleepSrc === 'watch' ? (Math.round(f.sleepH * 10) / 10).toString() : '8', 0.25)}</div>
        <div class="button-row end" style="margin-top:14px">
          <button type="button" class="text-btn" data-close>Cancel</button>
          <button type="submit" class="primary-btn">Save</button>
        </div>
      </form>`,
      (el) => {
        const form = $('form', el);
        $('[data-close]', el).onclick = closeModal;
        form.onsubmit = (e) => {
          e.preventDefault();
          closeModal();
          if (H) H.setProfile({ birth: form.birth.value, sex: form.sex.value });
          st.lifeWorkH = form.work.value === '' ? 0 : Math.max(0, Math.min(168, Number(form.work.value)));
          st.lifeRetire = Number(form.retire.value) || 65;
          st.lifeSleepH = form.sleep.value === '' ? null : Math.max(0, Math.min(24, Number(form.sleep.value)));
          S.saveNow();
        };
      }
    );
  }

  function openHealthModal() {
    const date = ui.date;
    const h = S.getHealth(date) || {};
    const manual = new Set(h.manual || []);
    const f = (name, label, val, step, hint) => `<label class="field"><span>${label}${manual.has(name) ? ' <span class="muted">(typed in)</span>' : ''}</span><input type="number" min="0" step="${step || 1}" name="${name}" value="${val == null ? '' : val}" placeholder="${hint || ''}"></label>`;
    const tg = S.longevityTargets();
    openModal(
      `<form class="log-form health-form">
        <h3>Watch numbers</h3>
        <p class="muted">${esc(S.parseKey(date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }))}. Numbers you type here stay, even when Garmin syncs. Clear a box to let Garmin fill it again.</p>
        <div class="row">${f('activeKcal', `Active calories <span class="muted">(target ${tg.kcal})</span>`, h.activeKcal)}${f('steps', `Steps <span class="muted">(target ${fmtNum(tg.steps)})</span>`, h.steps)}</div>
        <div class="row">${f('sleepH', `Hours slept <span class="muted">(target ${tg.sleepH})</span>`, h.sleepSec != null ? Math.round((h.sleepSec / 3600) * 100) / 100 : null, 0.05, 'e.g. 7.5')}${f('sleepScore', 'Sleep score', h.sleepScore, 1, '0-100')}</div>
        <div class="row">${f('bbHigh', 'Body Battery high', h.bbHigh, 1, '0-100')}${f('bbLow', 'Body Battery low', h.bbLow, 1, '0-100')}${f('modMin', 'Exercise minutes', h.modMin, 1)}</div>
        <div class="button-row end" style="margin-top:14px">
          <button type="button" class="text-btn" data-close>Cancel</button>
          <button type="submit" class="primary-btn">Save</button>
        </div>
      </form>`,
      (el) => {
        const form = $('form', el);
        $('[data-close]', el).onclick = closeModal;
        const names = ['activeKcal', 'steps', 'sleepH', 'sleepScore', 'bbHigh', 'bbLow', 'modMin'];
        const before = {};
        names.forEach((n) => (before[n] = form[n].value));
        form.onsubmit = (e) => {
          e.preventDefault();
          // Only boxes you changed count as typed in.
          const fields = {};
          names.forEach((n) => {
            const v = form[n].value;
            if (v === before[n]) return;
            if (n === 'sleepH') fields.sleepSec = v === '' ? '' : Math.round(Number(v) * 3600);
            else fields[n] = v;
            if (n === 'modMin') fields.vigMin = v === '' ? '' : 0; // typed total replaces Garmin's split
          });
          closeModal();
          if (Object.keys(fields).length) S.setHealthDay(date, fields);
        };
      }
    );
  }

  function moodLegend() {
    return `<div class="legend mood-legend">${S.MOODS.map((m, i) => `<span><i class="lg" style="background:var(--mood-${i + 1})"></i>${i + 1} ${m}</span>`).join('')}</div>`;
  }

  function legend(tasks) {
    return `<div class="legend">${tasks.map((t) => `<span><i class="dot${t.type === 'mood' ? ' dot-dashed' : ''}" style="background:${t._color}"></i>${esc(t.title)}</span>`).join('')}</div>`;
  }

  function summaryTable(rows, prevName) {
    return `<table class="data-table"><thead><tr><th>Item</th><th>Went well</th><th>Missed</th><th>Rate</th><th>${esc(prevName)}</th><th>Time</th><th>Amount</th></tr></thead><tbody>
      ${rows
        .map((r) => {
          const real = r.task.type === 'daily' || r.task.type === 'reward' || r.task.type === 'todo';
          const time = real ? (r.now.minutes ? C.fmtMin(r.now.minutes) : '–') : r.task.type === 'area' && r.now.value ? C.fmtMin(r.now.value) : '–';
          const amount = real ? (r.now.amount && S.tracksAmount(r.task) ? fmtNum(r.now.amount) + ' ' + esc(S.amountUnit(r.task)) : '–') : r.task.type !== 'area' && r.now.value ? fmtNum(r.now.value) + ' ' + esc((r.task.measure && r.task.measure.unit) || '') : '–';
          return `<tr><td>${esc(r.task.title)}${r.task.optional ? ' <span class="muted">(optional)</span>' : ''}</td><td>${r.now.success}</td><td>${r.task.optional ? `– <span class="muted">(${r.now.off} not ticked)</span>` : r.now.fail}</td><td>${C.pct(r.now.rate)}</td><td>${C.pct(r.prev.rate)}</td><td>${time}</td><td>${amount}</td></tr>`;
        })
        .join('')}</tbody></table>`;
  }

  function renderCorrelation(tasks, periodKeys, width) {
    const st = ui.stats;
    let html = `<section class="card">
      <header class="card-head card-head-row"><div><h3>Do they move together?</h3><p class="card-sub">Blue means two things tend to go well (or get ticked, or come with a better mood) on the same days. Red means when one goes well, the other tends not to. Hover a square for details.</p></div>
      <div class="control-stack">
        <div class="segmented small" role="group" aria-label="Correlation window">
          <button class="${st.corrWindow === 'period' ? 'on' : ''}" data-action="corr-window" data-window="period">Same ${st.range === 'month' ? '30' : '7'} days</button>
          <button class="${st.corrWindow === '90' ? 'on' : ''}" data-action="corr-window" data-window="90">Last 90 days</button>
        </div>
        <div class="segmented small" role="group" aria-label="Timing">
          <button class="${!st.lag ? 'on' : ''}" data-action="corr-lag" data-lag="0">Same day</button>
          <button class="${st.lag ? 'on' : ''}" data-action="corr-lag" data-lag="1">Next day</button>
        </div>
      </div></header>`;
    if (tasks.length < 2) return html + '<p class="empty">Select at least two items to compare.</p></section>';
    let keys = periodKeys;
    if (st.corrWindow === '90') {
      keys = [];
      for (let i = 89; i >= 0; i--) keys.push(S.addDays(S.todayKey(), -i));
    }
    // Next-day mode compares today with tomorrow, so drop days whose "tomorrow" is not over yet.
    if (st.lag) keys = keys.filter((k) => S.addDays(k, 1) < S.todayKey());
    const cells = tasks.map((a) => tasks.map((b) => St.correlate(a, b, keys, st.lag)));
    html += `<div class="chart-wrap">${C.corrMatrix(tasks, cells, Math.min(width, 760), st.lag)}</div>
      <div class="corr-scale"><span>−1 opposite</span><i class="corr-gradient"></i><span>+1 together</span></div>`;

    // Plain-language takeaways
    const found = [];
    tasks.forEach((a, i) =>
      tasks.forEach((b, j) => {
        if (st.lag ? i === j : j <= i) return;
        const c = cells[i][j];
        if (c.r != null && Math.abs(c.r) >= 0.2) found.push({ a, b, ...c });
      })
    );
    found.sort((x, y) => Math.abs(y.r) - Math.abs(x.r));
    // Ignore items with no data at all here (e.g. one added today), so they don't hide the rest.
    const withData = cells.flat().map((c) => c.n).filter((n) => n > 0);
    const minDays = withData.length ? Math.min(...withData) : 0;
    html += '<ul class="insights">';
    if (!found.length) html += '<li>No clear links between the selected items in this window.</li>';
    found.slice(0, 6).forEach((f) => {
      const together = f.r > 0;
      const when = `${insightSubject(f.a)}, ${insightObject(f.b, together, st.lag)}`;
      html += `<li><span class="pill ${together ? 'pill-pos' : 'pill-neg'}">${St.strength(f.r)}</span>${when} <span class="muted">(r = ${f.r.toFixed(2)}, ${f.n} days)</span></li>`;
    });
    html += '</ul>';
    html += `<p class="footnote">${minDays < 3 ? 'Not enough logged days in this window yet. ' : minDays < 14 ? `Only ${minDays} days of overlap here, so treat this as a hint. Switch to “Last 90 days” for a steadier read. ` : ''}For optional items, “goes well” means ticked; watch numbers (steps, sleep score and so on) are compared as they are. These are patterns, not proof that one causes the other.</p>`;
    return html + '</section>';
  }

  // Plain words for the correlation takeaways.
  function insightSubject(t) {
    if (t.type === 'mood') return 'On better-mood days';
    if (t.type === 'longevity') return 'On days with a higher longevity score';
    if (t.type === 'health' && t.more) return `On days with ${esc(t.more)}`;
    if (t.type === 'health') return `On days with ${t.metric === 'sleepScore' ? 'a better sleep score' : t.metric === 'bb' ? 'more Body Battery' : t.metric === 'sleep' ? 'more sleep' : 'more ' + esc(t.title.toLowerCase())}`;
    if (t.optional) return `On days you tick “${esc(t.title)}”`;
    if (t.type === 'reward') return `On days you claim “${esc(t.title)}”`;
    if (t.type === 'todo-all') return 'On days you finish to-dos';
    return `When “${esc(t.title)}” goes well`;
  }
  function insightObject(t, together, lag) {
    const when = lag ? ' the next day' : '';
    if (t.type === 'mood') return `your mood tends to be ${together ? 'higher' : 'lower'}${when}`;
    if (t.type === 'longevity') return `your longevity score tends to be ${together ? 'higher' : 'lower'}${when}`;
    if (t.type === 'health' && t.say) return `${t.say(together)}${when}`;
    if (t.type === 'health' && t.more) return `${esc(t.title)} tends to be ${together ? 'higher' : 'lower'}${when}`;
    if (t.type === 'health') return `${t.metric === 'sleep' ? 'you tend to sleep' : esc(t.title) + ' tends to be'} ${together ? (t.metric === 'sleep' ? 'more' : 'higher') : t.metric === 'sleep' ? 'less' : 'lower'}${when}`;
    if (t.optional) return `you tend to tick “${esc(t.title)}” ${together ? 'more' : 'less'}${when}`;
    if (t.type === 'reward') return `you tend to claim “${esc(t.title)}” ${together ? 'more' : 'less'}${when}`;
    if (t.type === 'todo-all') return `you tend to finish ${together ? 'more' : 'fewer'} to-dos${when}`;
    return `“${esc(t.title)}” tends to go ${together ? (lag ? 'well' : 'well too') : 'worse'}${when}`;
  }

  // ---------- plan (AI + timeline) ----------
  const PRIO_LABEL = { high: 'High', normal: 'Normal', low: 'Low' };
  const AI_EXAMPLES = [
    'Add 2 hours of exam study today, somewhere quiet',
    'Plan my day by priority around my calendar',
    'Move chores to the evening',
    'Make study high priority this week',
  ];

  function gcalOn() {
    return window.GCal && GCal.status() === 'connected';
  }

  // Load Google events for the shown day in the background, then redraw.
  function ensureEvents(date) {
    if (!gcalOn() || GCal.cached(date) || ui.plan.loading[date]) return;
    ui.plan.loading[date] = true;
    GCal.eventsOn(date)
      .then(() => {
        ui.plan.gcalError = '';
      })
      .catch((e) => {
        ui.plan.gcalError = e.message;
      })
      .finally(() => {
        delete ui.plan.loading[date];
        if (ui.view === 'plan') render();
      });
  }

  function gcalLine() {
    const st = window.GCal ? GCal.status() : 'not-set-up';
    if (st === 'connected') {
      const busy = ui.plan.syncing ? '<span class="muted">Syncing…</span>' : `<button class="text-btn" data-action="gcal-sync">Sync now</button>`;
      const n = GCal.readIds().length;
      return `<span class="gcal-dot on"></span>Google Calendar connected (${n} calendar${n === 1 ? '' : 's'}) ${busy}`;
    }
    if (st === 'expired') return `<span class="gcal-dot"></span>Google Calendar sign-in expired <button class="text-btn" data-action="gcal-connect">Reconnect</button>`;
    if (st === 'needs-localhost') return `<span class="gcal-dot"></span>Google Calendar needs the app opened with the start script <button class="text-btn" data-action="nav" data-view="data">How</button>`;
    if (st === 'disconnected') return `<span class="gcal-dot"></span>Google Calendar not connected <button class="text-btn" data-action="gcal-connect">Connect</button>`;
    return `<span class="gcal-dot"></span>Google Calendar not set up <button class="text-btn" data-action="nav" data-view="data">Set up</button>`;
  }

  function renderAiCard() {
    const hasKey = window.AI && AI.getKey();
    const log = ui.ai.log;
    let h = `<section class="card ai-card"><header class="card-head card-head-row"><div><h3>Ask Claude</h3><p class="card-sub">Add tasks, set priorities and move things around in plain words. Changes show up below${gcalOn() ? ' and on your Google Calendar' : ''}.</p></div>
      ${log.length ? '<button class="text-btn" data-action="ai-new">New conversation</button>' : ''}</header>`;
    if (log.length) {
      h += '<div class="ai-log">';
      log.forEach((m, i) => {
        h += `<div class="ai-q">${esc(m.q)}</div>`;
        if (m.pending) h += '<div class="ai-a muted"><span class="spinner"></span> Thinking and planning…</div>';
        else {
          h += `<div class="ai-a${m.error ? ' ai-error' : ''}">${esc(m.error || m.text || 'Done.').replace(/\n/g, '<br>')}`;
          if (m.changes && m.changes.length) h += `<ul class="ai-changes">${m.changes.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`;
          if (m.sync) h += `<div class="muted ai-sync">${esc(m.sync)}</div>`;
          if (m.snapshot && m.changes && m.changes.length && i === log.length - 1 && !m.undone) h += '<button class="text-btn" data-action="ai-undo">Undo these changes</button>';
          if (m.undone) h += '<div class="muted ai-sync">Undone.</div>';
          h += '</div>';
        }
      });
      h += '</div>';
    }
    const busy = log.length && log[log.length - 1].pending;
    h += `<form class="ai-form"><textarea name="q" rows="2" placeholder="${hasKey ? 'e.g. add a study session today to prepare for my exam, after morning exercise' : 'Add your Anthropic API key in Settings to use this'}" ${hasKey && !busy ? '' : 'disabled'}>${esc(ui.ai.draft || '')}</textarea>
      <button type="submit" class="primary-btn" ${hasKey && !busy ? '' : 'disabled'}>Send</button></form>`;
    if (!hasKey) h += `<p class="hint">Claude needs your own API key. <button class="link-btn" data-action="nav" data-view="data">Open Settings</button></p>`;
    else if (!log.length) h += `<div class="chip-row ai-examples">${AI_EXAMPLES.map((x) => `<button class="chip" data-action="ai-example" data-text="${esc(x)}">${esc(x)}</button>`).join('')}</div>`;
    return h + '</section>';
  }

  // Side-by-side lanes for anything that overlaps on the timeline.
  function layoutLanes(items) {
    items.sort((a, b) => a.s - b.s || b.e - a.e);
    let group = [], groupEnd = -1;
    const flush = () => {
      const lanes = [];
      group.forEach((it) => {
        let l = lanes.findIndex((end) => end <= it.s);
        if (l < 0) {
          l = lanes.length;
          lanes.push(0);
        }
        lanes[l] = it.e;
        it.lane = l;
      });
      group.forEach((it) => (it.lanes = lanes.length));
      group = [];
    };
    items.forEach((it) => {
      if (it.s >= groupEnd) flush();
      group.push(it);
      groupEnd = Math.max(groupEnd, it.e);
    });
    flush();
    return items;
  }

  function blockCheck(t) {
    if (!t) return '';
    const future = ui.date > S.todayKey();
    const dis = future ? 'disabled' : '';
    if (t.type === 'daily') {
      const st = S.dayStatus(t, ui.date).status;
      const done = st === 'success';
      return `<button class="check ${done ? 'checked' : ''} ${st === 'partial' ? 'partial' : ''}" data-action="daily-check" data-id="${t.id}" ${dis} aria-label="${done ? 'Mark not done' : 'Mark done'}">${done ? '✓' : ''}</button>`;
    }
    if (t.type === 'todo') return `<button class="check ${t.done ? 'checked' : ''}" data-action="todo-check" data-id="${t.id}" ${dis} aria-label="${t.done ? 'Mark not done' : 'Mark done'}">${t.done ? '✓' : ''}</button>`;
    return '';
  }

  function renderTimeline(plan, events) {
    const st = S.getState().settings;
    const timed = events.filter((e) => !e.allDay && !e.ours);
    const allDay = events.filter((e) => e.allDay);
    const mins = plan.map((b) => [S.toMin(b.start), S.toMin(b.end)]).concat(timed.map((e) => [S.toMin(e.start), S.toMin(e.end)]));
    let from = Math.min(S.toMin(st.dayStart || '07:00'), ...mins.map((m) => m[0]));
    let to = Math.max(S.toMin(st.dayEnd || '22:00'), ...mins.map((m) => m[1]));
    from = Math.floor(from / 60) * 60;
    to = Math.min(24 * 60, Math.ceil(to / 60) * 60);
    const PX = 1.1; // pixels per minute
    const items = layoutLanes(
      plan.map((b) => ({ kind: 'block', b, s: S.toMin(b.start), e: S.toMin(b.end) })).concat(timed.map((ev) => ({ kind: 'event', ev, s: S.toMin(ev.start), e: Math.max(S.toMin(ev.end), S.toMin(ev.start) + 15) })))
    );
    let h = '';
    if (allDay.length) h += `<div class="allday">${allDay.map((e) => `<span class="pill" title="${esc(e.calName || '')}">${e.color ? `<span class="dot" style="background:${esc(e.color)}"></span> ` : ''}${esc(e.title)}</span>`).join('')}</div>`;
    h += `<div class="timeline" style="height:${(to - from) * PX}px">`;
    for (let m = from; m <= to; m += 60) h += `<div class="hour" style="top:${(m - from) * PX}px"><span>${m >= 1440 ? '24:00' : S.fromMin(m)}</span></div>`;
    if (ui.date === S.todayKey()) {
      const n = new Date();
      const nm = n.getHours() * 60 + n.getMinutes();
      if (nm >= from && nm <= to) h += `<div class="now-line" style="top:${(nm - from) * PX}px"></div>`;
    }
    items.forEach((it) => {
      const top = (it.s - from) * PX;
      const height = Math.max(22, (it.e - it.s) * PX - 2);
      const left = `calc(56px + (100% - 60px) * ${it.lane / it.lanes})`;
      const width = `calc((100% - 60px) / ${it.lanes} - 4px)`;
      const style = `top:${top}px;height:${height}px;left:${left};width:${width}`;
      const compact = height < 40 ? ' compact' : '';
      if (it.kind === 'event') {
        const ev = it.ev;
        h += `<div class="tl-item tl-event${compact}" style="${style}${ev.color ? ';border-left:4px solid ' + esc(ev.color) : ''}" data-tip="${esc(ev.title)} · ${ev.start}–${ev.end}${ev.location ? ' · ' + esc(ev.location) : ''} (${esc(ev.calName || 'Google Calendar')})">
          <div class="tl-title">${esc(ev.title)}</div><div class="tl-meta">${ev.start}–${ev.end}${ev.location ? ' · ' + esc(ev.location) : ''}</div></div>`;
      } else {
        const b = it.b;
        const t = S.getTask(b.taskId);
        const done = t && (t.type === 'todo' ? t.done : S.dayStatus(t, ui.date).status === 'success');
        const miss = t ? missLvl(t) : 0;
        h += `<div class="tl-item tl-block prio-${t ? t.priority : 'normal'}${miss ? ' miss-' + miss : ''}${done ? ' is-done' : ''}${compact}" style="${style}">
          ${blockCheck(t)}
          <div class="tl-body" data-action="edit-block" data-block="${b.id}">
            <div class="tl-title">${esc(t ? t.title : 'Deleted task')}</div>
            <div class="tl-meta">${b.start}–${b.end}${b.location ? ' · ' + esc(b.location) : ''}${b.gcalId ? ' · <span title="On Google Calendar">📅</span>' : ''}</div>
            ${b.note && !compact ? `<div class="tl-note">${esc(b.note)}</div>` : ''}
          </div></div>`;
      }
    });
    return h + '</div>';
  }

  function renderPriorityList(plan) {
    const planned = new Map(plan.map((b) => [b.taskId, b]));
    const cands = window.Planner.candidates(ui.date);
    const extra = plan.map((b) => S.getTask(b.taskId)).filter((t) => t && !cands.includes(t));
    const list = cands.concat(extra).sort(S.byPriority);
    if (!list.length) return '<p class="empty">Nothing due on this day. Add to-dos or dailies on the Today page, or ask Claude.</p>';
    return `<div class="prio-list">${list
      .map((t) => {
        const b = planned.get(t.id);
        const len = window.Planner.lengthOf(t);
        const slot = window.Planner.needsTime(t);
        const meta = slot ? [`${len} min`] : [];
        if (t.type === 'todo' && t.due) meta.push(t.due < S.todayKey() ? '<span class="overdue">overdue</span>' : 'due ' + esc(C.fmtDay(t.due)));
        if (t.schedule.location) meta.push(esc(t.schedule.location));
        return `<div class="prio-row${b ? ' is-planned' : ''}">
          <button class="prio-pill prio-${t.priority}${missLvl(t) ? ' miss-' + missLvl(t) : ''}" data-action="cycle-priority" data-id="${t.id}" title="Change priority">${PRIO_LABEL[t.priority]}</button>
          <div class="task-body" data-action="edit" data-id="${t.id}"><div class="task-title">${esc(t.title)}</div><div class="task-meta">${meta.join('<span class="sep">·</span>')}</div></div>
          ${b ? `<span class="muted planned-at">${b.start}</span>` : slot ? `<button class="small-btn" data-action="place-one" data-id="${t.id}">Place</button>` : '<span class="muted planned-at" title="Counted through the day, no time slot needed">any time</span>'}
        </div>`;
      })
      .join('')}</div>`;
  }

  function renderPlan() {
    const today = S.todayKey();
    const isToday = ui.date === today;
    const dateLabel = S.parseKey(ui.date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    ensureEvents(ui.date);
    const events = (gcalOn() && GCal.cached(ui.date)) || [];
    const plan = S.getPlan(ui.date);
    const unplanned = window.Planner.candidates(ui.date).filter((t) => window.Planner.needsTime(t) && !plan.some((b) => b.taskId === t.id)).length;
    return `<div class="plan-page">
      ${renderAiCard()}
      <div class="plan-head">
        <div class="date-nav">
          <button class="icon-btn" data-action="day-prev" aria-label="Previous day">‹</button>
          <div class="date-label"><span class="date-main">${isToday ? 'Today' : esc(dateLabel)}</span>${isToday ? `<span class="date-sub">${esc(dateLabel)}</span>` : ''}</div>
          <button class="icon-btn" data-action="day-next" aria-label="Next day">›</button>
          ${isToday ? '' : '<button class="text-btn" data-action="day-today">Back to today</button>'}
        </div>
        <div class="gcal-line">${gcalLine()}</div>
      </div>
      ${ui.plan.gcalError ? `<p class="hint overdue">${esc(ui.plan.gcalError)}</p>` : ''}
      ${ui.plan.flash ? `<p class="hint">${esc(ui.plan.flash)}</p>` : ''}
      <div class="plan-grid">
        <section class="card timeline-card">
          <header class="card-head card-head-row"><h3>Day plan</h3>
            <div class="button-row">
              <button class="secondary-btn" data-action="auto-place" ${unplanned ? '' : 'disabled'} title="Fill free time by priority, without AI">Auto-place ${unplanned || ''}</button>
              ${plan.length ? '<button class="text-btn" data-action="clear-plan">Clear</button>' : ''}
            </div></header>
          ${plan.length || events.length ? renderTimeline(plan, events) : `<p class="empty">Nothing planned yet. Ask Claude above, use Auto-place, or press Place next to a task.</p>${gcalOn() ? '' : ''}`}
        </section>
        <section class="card prio-card">
          <header class="card-head"><h3>By priority</h3><p class="card-sub">Click a priority to change it. High goes first when placing.</p></header>
          ${renderPriorityList(plan)}
        </section>
      </div>
    </div>`;
  }

  // After the plan changes: push to Google Calendar if that's switched on.
  function afterPlanChange(dates, entry) {
    if (!gcalOn() || !S.getState().settings.gcalAutoSync || !dates.length) return Promise.resolve();
    ui.plan.syncing = true;
    render();
    return GCal.syncDays(dates)
      .then((r) => {
        const msg = r.created || r.updated || r.removed ? `Google Calendar updated (${[r.created && r.created + ' added', r.updated && r.updated + ' updated', r.removed && r.removed + ' removed'].filter(Boolean).join(', ')}).` : '';
        if (entry) entry.sync = msg;
        ui.plan.gcalError = '';
      })
      .catch((e) => {
        ui.plan.gcalError = e.message;
        if (entry) entry.sync = 'Could not update Google Calendar: ' + e.message;
      })
      .finally(() => {
        ui.plan.syncing = false;
        render();
      });
  }

  async function busyFor(date) {
    if (!gcalOn()) return [];
    try {
      return await GCal.busyOn(date);
    } catch (e) {
      ui.plan.gcalError = e.message;
      return [];
    }
  }

  async function sendAi(text) {
    text = text.trim();
    if (!text) return;
    const entry = { q: text, pending: true };
    ui.ai.log.push(entry);
    ui.ai.draft = '';
    const ta0 = $('.ai-form textarea');
    if (ta0) ta0.value = '';
    render();
    try {
      const r = await AI.ask(text, { viewDate: ui.date });
      Object.assign(entry, { text: r.text, changes: r.changes, snapshot: r.snapshot, dates: r.dates, cardNotes: r.cardNotes });
      // Jump to the day Claude planned, if it's not the one on screen.
      if (r.dates.length && !r.dates.includes(ui.date)) ui.date = r.dates.slice().sort()[0];
      entry.pending = false;
      await afterPlanChange(r.dates, entry);
    } catch (e) {
      entry.error = e.message;
      if (e.partial) Object.assign(entry, e.partial);
      entry.pending = false;
    }
    render();
    const ta = $('.ai-form textarea');
    if (ta && !ta.disabled) ta.focus();
  }

  function openBlockModal(date, blockId) {
    const b = S.getPlan(date).find((x) => x.id === blockId);
    if (!b) return;
    const t = S.getTask(b.taskId);
    openModal(
      `<form class="block-form">
        <h3>${esc(t ? t.title : 'Planned block')}</h3>
        <p class="muted">${esc(S.parseKey(date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }))}</p>
        <div class="row">
          <label class="field"><span>Start</span><input type="time" name="start" value="${b.start}" required></label>
          <label class="field"><span>End</span><input type="time" name="end" value="${b.end}" required></label>
        </div>
        <label class="field"><span>Place</span><input name="location" value="${esc(b.location)}" placeholder="optional"></label>
        <label class="field"><span>Note</span><input name="note" value="${esc(b.note)}" placeholder="optional"></label>
        <div class="button-row spread">
          <div><button type="button" class="text-btn danger" data-remove>Remove from plan</button>${t ? '<button type="button" class="text-btn" data-task>Edit task</button>' : ''}</div>
          <div><button type="button" class="text-btn" data-close>Cancel</button><button type="submit" class="primary-btn">Save</button></div>
        </div>
      </form>`,
      (el) => {
        const form = $('form', el);
        $('[data-close]', el).onclick = closeModal;
        $('[data-remove]', el).onclick = () => {
          closeModal();
          S.removeBlock(date, b.id);
          afterPlanChange([date]);
        };
        const tb = $('[data-task]', el);
        if (tb) tb.onclick = () => openEditModal(t);
        form.onsubmit = (e) => {
          e.preventDefault();
          if (form.end.value <= form.start.value) {
            alert('End time must be after the start time.');
            return;
          }
          closeModal();
          S.updateBlock(date, b.id, { start: form.start.value, end: form.end.value, location: form.location.value.trim(), note: form.note.value.trim() });
          afterPlanChange([date]);
        };
      }
    );
  }

  function renderCalendarPicker() {
    const cals = GCal.calendars();
    if (!cals.length) {
      if (ui.plan.calsFailed) return '<p class="hint">Could not load your calendars. <button type="button" class="link-btn" data-action="gcal-refresh-cals">Try again</button></p>';
      if (!ui.plan.calsLoading) {
        ui.plan.calsLoading = true;
        GCal.loadCalendars()
          .catch((e) => {
            ui.plan.gcalError = e.message;
            ui.plan.calsFailed = true;
          })
          .finally(() => {
            ui.plan.calsLoading = false;
            render();
          });
      }
      return '<p class="hint">Loading your calendars…</p>';
    }
    const busy = new Set(GCal.readIds());
    const writable = cals.filter((c) => c.canWrite);
    return `<fieldset class="field cal-picker"><legend>Calendars that count as busy time</legend>
        <p class="footnote">Plans go around events in the ticked calendars. All-day events (birthdays, holidays) are shown but never block time.</p>
        ${cals
          .map(
            (c) => `<label class="cal-row"><input type="checkbox" data-cal-busy value="${esc(c.id)}" ${busy.has(c.id) ? 'checked' : ''} ${c.id === GCal.writeId() ? 'disabled title="Plans are written here, so it is always read"' : ''}>
            <span class="dot" style="background:${esc(c.color || 'var(--axis)')}"></span>${esc(c.name)}${c.primary ? ' <span class="muted">(main)</span>' : ''}${c.canWrite ? '' : ' <span class="muted">(read-only)</span>'}</label>`
          )
          .join('')}
      </fieldset>
      <label class="field"><span>Put planned blocks in</span><select data-cal-write>${writable.map((c) => `<option value="${esc(c.id)}" ${c.id === GCal.writeId() ? 'selected' : ''}>${esc(c.name)}${c.primary ? ' (main)' : ''}</option>`).join('')}</select></label>
      <button type="button" class="link-btn" data-action="gcal-refresh-cals">Refresh calendar list</button>`;
  }

  // Small confirmation message at the bottom of the screen.
  let toastTimer;
  function toast(msg, ms) {
    let el = $('.toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms || 3000);
  }

  // ---------- data / settings ----------
  function renderData() {
    const s = S.getState();
    const theme = s.settings.theme || 'auto';
    const look = `<section class="card"><header class="card-head"><h3>Appearance</h3></header>
        <div class="segmented" role="group" aria-label="Theme">
          ${['auto', 'light', 'dark'].map((t) => `<button class="${theme === t ? 'on' : ''}" data-action="theme" data-theme="${t}">${t === 'auto' ? 'Match system' : t[0].toUpperCase() + t.slice(1)}</button>`).join('')}
        </div>`;
    // The phone version: sync, look and saving only.
    if (window.HT_PHONE) return `<div class="data-page">${window.Sync ? Sync.settingsHtml() : ''}${look}</section></div>`;
    return `<div class="data-page">
      ${look}
      </section>
      ${Body.alarmSettings()}
      ${window.Reader ? Reader.settingsCard() : ''}
      <section class="card"><header class="card-head"><h3>Claude (AI assistant)</h3><p class="card-sub">Lets you add and move tasks in plain words on the Plan page. Uses your own Anthropic API key, which stays in this browser and is never put in backups. Get one at console.anthropic.com → API keys. Each request costs a little on your Anthropic account.</p></header>
        <form class="settings-form" data-form="ai">
          <label class="field"><span>API key ${AI.getKey() ? '<span class="pill pill-pos">saved</span>' : ''}</span><input type="password" name="key" autocomplete="off" placeholder="${AI.getKey() ? '•••••••• (saved, type a new one to replace it)' : 'sk-ant-…'}"></label>
          <label class="field"><span>Model</span><select name="model">${AI.MODELS.map((m) => `<option value="${m.id}" ${s.settings.aiModel === m.id ? 'selected' : ''}>${m.label}</option>`).join('')}</select></label>
          <div class="button-row"><button type="submit" class="primary-btn">Save</button>${AI.getKey() ? '<button type="button" class="text-btn danger" data-action="ai-forget-key">Remove key</button>' : ''}</div>
        </form>
      </section>
      <section class="card"><header class="card-head"><h3>Google Calendar</h3><p class="card-sub">Reads the calendars you tick below so plans go around what you already have, and adds planned blocks as events to the calendar you pick. It only changes events this app created. If you move one of those in Google Calendar, the plan here follows.</p></header>
        ${
          GCal.isFileUrl()
            ? `<p class="hint overdue">Google sign-in does not work when the app is opened as a file. Close this tab and open it with <b>start.bat</b> (Windows) or <b>start.command</b> (Mac), which opens http://localhost:8765. Your data here does not carry over by itself: use Export backup below, then Import backup there.</p>`
            : ''
        }
        <form class="settings-form" data-form="gcal">
          <label class="field"><span>Google OAuth Client ID</span><input name="clientId" value="${esc(s.settings.gcalClientId || '')}" placeholder="1234…apps.googleusercontent.com"></label>
          <p class="footnote">One-time setup, about 5 minutes: see “Connect Google Calendar” in README.md.</p>
          ${GCal.isFileUrl() ? '' : `<div class="field"><span>Authorized JavaScript origin (paste this in Google Cloud)</span><div class="button-row" style="margin-top:0"><code class="origin-code">${esc(location.origin)}</code><button type="button" class="text-btn" data-action="gcal-copy-origin">Copy</button></div>
            <p class="footnote">If Google says <b>Error 400: origin_mismatch</b>, this exact address is missing from your Client ID. In console.cloud.google.com go to <b>Google Auth Platform → Clients</b>, open your Web client, under <b>Authorized JavaScript origins</b> click <b>Add URI</b>, paste it (no slash at the end), and <b>Save</b>. Google can take 5 minutes or more to accept it.</p></div>`}
          <label class="inline"><input type="checkbox" name="autoSync" ${s.settings.gcalAutoSync !== false ? 'checked' : ''}> Put planned blocks on my calendar automatically</label>
          ${GCal.status() === 'connected' ? renderCalendarPicker() : ''}
          <div class="button-row" style="margin-top:12px"><button type="submit" class="secondary-btn">Save</button>
            ${(() => {
              const st = GCal.status();
              if (st === 'connected') return '<span class="pill pill-pos">Connected</span><button type="button" class="text-btn" data-action="gcal-disconnect">Disconnect</button>';
              if (st === 'not-set-up' || st === 'needs-localhost') return '';
              return '<button type="button" class="primary-btn" data-action="gcal-connect">Connect Google Calendar</button>';
            })()}
          </div>
          ${ui.plan.gcalError ? `<p class="hint overdue">${esc(ui.plan.gcalError)}</p>` : ''}
        </form>
      </section>
      ${renderGarminSettings()}
      <section class="card"><header class="card-head"><h3>Planning</h3><p class="card-sub">The hours Auto-place and Claude plan within.</p></header>
        <form class="settings-form" data-form="hours"><div class="row">
          <label class="field"><span>Day starts</span><input type="time" name="dayStart" value="${esc(s.settings.dayStart || '07:00')}"></label>
          <label class="field"><span>Day ends</span><input type="time" name="dayEnd" value="${esc(s.settings.dayEnd || '22:00')}"></label>
        </div><div class="button-row" style="margin-top:4px"><button type="submit" class="secondary-btn">Save</button></div></form>
      </section>
      ${window.Persist ? Persist.settingsHtml() : ''}
      ${window.Sync ? Sync.settingsHtml() : ''}
      <section class="card"><header class="card-head"><h3>Your data</h3><p class="card-sub">${s.tasks.length} items, ${s.entries.length} log entries${S.getState().contacts && S.getState().contacts.people ? `, ${S.getState().contacts.people.length} contacts` : ''}. Saving is automatic (see Saving above). Export backup makes a file with everything, pictures included, to move to another computer or keep somewhere safe.</p></header>
        <div class="button-row">
          <button class="primary-btn" data-action="export">Export backup</button>
          <label class="secondary-btn">Import backup<input type="file" accept="application/json,.json" data-action="import" hidden></label>
          <button class="secondary-btn" data-action="load-sample">Load sample data</button>
          <button class="danger-btn" data-action="reset">Delete everything</button>
        </div>
      </section>
      <section class="card"><header class="card-head"><h3>Archived</h3></header>
        ${
          S.listTasks({ includeArchived: true }).filter((t) => t.archived).map((t) => `<div class="archived-row"><span>${esc(t.title)} <span class="muted">(${t.type})</span></span><button class="text-btn" data-action="unarchive" data-id="${t.id}">Restore</button></div>`).join('') ||
          '<p class="empty">Nothing archived.</p>'
        }
      </section>
    </div>`;
  }

  function renderGarminSettings() {
    const s = S.getState().settings;
    const tg = S.longevityTargets();
    const G = window.Garmin;
    const gs = G.state();
    const st = G.status();
    const err = G.lastError();
    let live = '';
    if (gs === 'needs-localhost')
      live = `<p class="hint">Live sync works when the app is opened with <b>start.bat</b> (Windows) or <b>start.command</b> (Mac), at http://localhost:8765. You can still import a Garmin file below.</p>`;
    else if (gs === 'checking') live = '<p class="hint">Checking…</p>';
    else if (gs === 'no-server' || gs === 'old-server')
      live = `<p class="hint overdue">Can’t reach the Garmin helper in the start script. Close the black window and start the app again with start.bat / start.command${gs === 'old-server' ? ' (it needs the updated serve.py from this version)' : ''}.</p><button class="secondary-btn" data-action="garmin-recheck">Check again</button>`;
    else if (gs === 'not-installed')
      live = st.pythonOk
        ? `<p class="hint">Live sync needs a free helper package (garminconnect). It installs into Python on this computer and takes about a minute.</p><button class="primary-btn" data-action="garmin-install">Install Garmin support</button>`
        : `<p class="hint overdue">Live sync needs Python 3.12 or newer, and this computer has Python ${esc(st.python || '?')}. Install the latest Python from python.org (tick “Add python.exe to PATH”), then start the app again. File import below works meanwhile.</p>`;
    else if (gs === 'installing') live = '<p class="hint">Installing Garmin support… this takes about a minute. Keep this tab open.</p>';
    else if (gs === 'signed-out')
      live = `<form class="settings-form" data-form="garmin-login">
          <div class="row"><label class="field"><span>Garmin Connect email</span><input type="email" name="email" autocomplete="username" required></label>
          <label class="field"><span>Password</span><input type="password" name="password" autocomplete="current-password" required></label></div>
          <p class="footnote">Your password goes only to the start script on this computer and on to Garmin. It isn’t saved; Garmin’s sign-in token is (in a .garminconnect folder in your home folder), so you sign in once.</p>
          <div class="button-row" style="margin-top:8px"><button type="submit" class="primary-btn">Connect Garmin</button></div>
        </form>`;
    else if (gs === 'needs-mfa')
      live = `<form class="settings-form" data-form="garmin-mfa">
          <p class="hint">Garmin sent you a security code (email or text). Type it here.</p>
          <div class="row"><label class="field"><span>Code</span><input name="code" inputmode="numeric" autocomplete="one-time-code" required></label></div>
          <div class="button-row" style="margin-top:8px"><button type="submit" class="primary-btn">Finish connecting</button></div>
        </form>`;
    else if (gs === 'connected')
      live = `<div class="button-row"><span class="pill pill-pos">Connected${st.name ? ' as ' + esc(st.name) : ''}</span>
          <button class="primary-btn" data-action="garmin-sync" ${G.syncing() ? 'disabled' : ''}>${G.syncing() ? 'Syncing…' : 'Sync now'}</button>
          <button class="secondary-btn" data-action="garmin-sync" data-days="120" ${G.syncing() ? 'disabled' : ''}>Get last 120 days</button>
          <button class="text-btn" data-action="garmin-logout">Disconnect</button></div>
        <label class="inline" style="margin-top:10px"><input type="checkbox" data-garmin-auto ${s.garminAutoSync !== false ? 'checked' : ''}> Sync by itself while the app is open (every 30 minutes)</label>
        <p class="footnote">${s.garminLastSync ? `Last synced ${esc(new Date(s.garminLastSync).toLocaleString())}.` : 'Not synced yet.'} Garmin can take a few minutes after your watch syncs with the phone app.</p>`;
    return `<section class="card" id="garmin-settings"><header class="card-head"><h3>Garmin and longevity score</h3><p class="card-sub">Brings in steps, active calories, sleep and sleep score, Body Battery and workouts from Garmin Connect, for the Graphs page and the daily longevity score on Today.</p></header>
      ${live}
      ${err && gs !== 'needs-localhost' ? `<p class="hint overdue">${esc(err)}</p>` : ''}
      <h4 class="sub-head">Or import a file</h4>
      <p class="hint">Works without the start script. Use the .zip from Garmin’s <a href="https://www.garmin.com/account/datamanagement/exportdata/" target="_blank" rel="noopener">Export your data</a> page (Garmin emails a link, which can take a day or two), single JSON files from its DI_CONNECT folder, or a CSV with columns like Date, Steps, Active calories, Hours slept, Sleep score, Body Battery.</p>
      <div class="button-row" style="margin-top:8px"><label class="secondary-btn">Import Garmin file<input type="file" accept=".zip,.json,.csv,application/zip,application/json,text/csv" multiple data-action="garmin-import" hidden></label>
        ${S.hasHealth() ? `<span class="muted">${Object.keys(S.getState().health).length} days of watch data</span><button class="text-btn danger" data-action="garmin-clear">Delete watch data</button>` : ''}</div>
      <h4 class="sub-head">Longevity targets</h4>
      <form class="settings-form" data-form="longevity"><div class="row">
        <label class="field"><span>Active calories</span><input type="number" min="1" name="kcal" value="${tg.kcal}"></label>
        <label class="field"><span>Steps</span><input type="number" min="1" name="steps" value="${tg.steps}"></label>
        <label class="field"><span>Hours slept</span><input type="number" min="1" max="14" step="0.25" name="sleepH" value="${tg.sleepH}"></label>
        <label class="field"><span>Exercise min a day <span class="muted">(graph only)</span></span><input type="number" min="1" name="exercise" value="${Number(s.exerciseTarget) || 30}"></label>
      </div>
      <p class="footnote">Score per day = average of (active calories ÷ target, steps ÷ target, hours slept ÷ target), each capped at 100%. 100% earns the day a tick.</p>
      <div class="button-row" style="margin-top:4px"><button type="submit" class="secondary-btn">Save</button></div></form>
    </section>`;
  }

  async function garminSync(days) {
    try {
      const r = await Garmin.sync(days ? { days } : {});
      toast(r.days ? `Garmin: updated ${r.days} day${r.days === 1 ? '' : 's'}.` : 'Garmin: already up to date.');
    } catch (e) {
      toast('Garmin sync failed: ' + e.message, 6000);
    }
    render();
  }

  // ---------- modals ----------
  function openModal(html, onMount) {
    closeModal();
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
    document.body.appendChild(wrap);
    wrap.addEventListener('mousedown', (e) => {
      if (e.target === wrap) closeModal();
    });
    if (onMount) onMount(wrap.firstElementChild);
    const first = wrap.querySelector('input[autofocus], input, select, textarea');
    if (first) first.focus();
  }
  function closeModal() {
    const m = $('.modal-backdrop');
    if (m) m.remove();
  }

  // Log time and/or an amount. opts.minutes presets the time (from the timer).
  function openLogModal(task, opts) {
    opts = opts || {};
    const m = task.measure;
    const info = S.dayStatus(task, ui.date);
    const isDaily = task.type === 'daily';
    const left = (target, got) => (target && isDaily ? Math.max(0, target - got) || target : null);
    let minutes = opts.minutes != null ? opts.minutes : m.time ? left(m.timeTarget, info.minutes) : null;
    let amount = m.amount ? left(m.amountTarget, info.amount) : null;
    if (amount == null && m.amount && !m.time && isDaily) amount = 1;
    const targets = [];
    if (isDaily && m.timeTarget) targets.push(`${fmtNum(m.timeTarget)} min`);
    if (isDaily && m.amountTarget) targets.push(`${fmtNum(m.amountTarget)} ${esc(m.unit)}`);
    const sofar = info.plus ? measureText(task, info, true) : '';
    const verb = task.type === 'reward' ? 'Claim' : 'Log';
    openModal(
      `<form class="log-form">
        <h3>${esc(task.title)}</h3>
        <p class="muted">${esc(S.parseKey(ui.date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }))}${targets.length ? ` · target ${targets.join(' + ')}` : ''}${sofar ? ` · so far ${sofar}` : ''}</p>
        <div class="row log-fields">
          ${m.time ? `<label class="field"><span>Time (minutes)</span><input type="number" name="minutes" min="0" step="any" value="${minutes == null ? '' : minutes}" placeholder="minutes"></label>` : ''}
          ${m.amount ? `<label class="field"><span>Amount${m.unit ? ` (${esc(m.unit)})` : ''}</span><input type="number" name="amount" min="0" step="any" value="${amount == null ? '' : amount}" placeholder="${esc(m.unit || 'amount')}"></label>` : ''}
        </div>
        <div class="log-part" role="radiogroup" aria-label="Part of the day"><span class="muted">Done in the</span>${S.PARTS.map((p) => `<label class="part-radio"><input type="radio" name="part" value="${p.id}" ${p.id === Body.currentPart(ui.date) ? 'checked' : ''}><span>${esc(p.name.toLowerCase())}</span></label>`).join('')}</div>
        <div class="button-row end">
          <button type="button" class="text-btn" data-close>Cancel</button>
          ${isDaily && targets.length ? '' : `<button type="button" class="secondary-btn" data-skip>${verb} without ${m.time && m.amount ? 'numbers' : m.time ? 'time' : 'amount'}</button>`}
          <button type="submit" class="primary-btn">${verb}</button>
        </div>
      </form>`,
      (el) => {
        const form = $('form', el);
        const first = $('input', form);
        if (first) {
          first.focus();
          first.select();
        }
        $('[data-close]', el).onclick = closeModal;
        const log = (o) => {
          closeModal();
          try {
            const pr = form.querySelector('input[name="part"]:checked');
            S.logEntry(task.id, Object.assign({ date: ui.date, outcome: opts.outcome, part: pr ? pr.value : undefined }, o));
          } catch (err) {
            toast(err.message);
          }
        };
        const skip = $('[data-skip]', el);
        if (skip) skip.onclick = () => log({});
        form.onsubmit = (e) => {
          e.preventDefault();
          const mv = form.minutes ? form.minutes.value : '';
          const av = form.amount ? form.amount.value : '';
          log({ minutes: mv === '' ? null : Number(mv), amount: av === '' ? null : Number(av) });
        };
      }
    );
  }

  // Area dropdown for dailies. New dailies default to a guess from the title.
  function categoryField(t, isNew) {
    const cur = t.category === undefined ? 'auto' : t.category || '';
    const opts = (isNew ? [['auto', 'Guess from the title']] : []).concat(S.CATEGORIES.map((c) => [c.id, c.name]), [['', 'Other (no area)']]);
    return `<label class="field"><span>Area <span class="muted">(which section of Dailies it sits in)</span></span>
      <select name="category">${opts.map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  }

  function openEditModal(task, type, preset) {
    const isNew = !task;
    const t = task || { type, optional: !!(preset && preset.optional), category: preset && preset.category != null ? preset.category : undefined, title: '', notes: '', repeat: { kind: 'weekly', days: [0, 1, 2, 3, 4, 5, 6], every: 1 }, due: '', measure: { time: false, amount: false, unit: '', timeTarget: null, amountTarget: null, kind: 'none', target: null }, schedule: { time: '', durationMin: null, location: '' }, tags: [] };
    const m = t.measure || {};
    const sched = t.schedule || {};
    const r = t.repeat || { kind: 'weekly', days: [] };
    const typeName = t.type === 'daily' && t.optional ? 'optional daily' : { daily: 'daily', todo: 'to-do', reward: 'reward' }[t.type];
    openModal(
      `<form class="edit-form" data-type="${t.type}">
        <h3>${isNew ? 'New ' + typeName : 'Edit ' + typeName}</h3>
        <label class="field"><span>Title</span><input name="title" value="${esc(t.title)}" required autofocus></label>
        <label class="field"><span>Notes</span><textarea name="notes" rows="2">${esc(t.notes || '')}</textarea></label>
        ${t.type === 'daily' ? `<label class="field"><span>Link</span><input name="link" value="${esc(t.link || '')}" placeholder="https://… or chrome-extension://…" autocomplete="off" spellcheck="false"></label>` : ''}
        ${t.type === 'daily' ? categoryField(t, isNew) : ''}
        ${t.type === 'daily' && !isNew ? '<div class="field month-cal" data-month-cal></div>' : ''}

        ${
          t.type === 'daily'
            ? `<fieldset class="field"><legend>Repeat</legend>
              <div class="segmented">
                <label><input type="radio" name="repeatKind" value="weekly" ${!t.optional && r.kind !== 'interval' ? 'checked' : ''}><span>On weekdays</span></label>
                <label><input type="radio" name="repeatKind" value="interval" ${!t.optional && r.kind === 'interval' ? 'checked' : ''}><span>Every few days</span></label>
                <label><input type="radio" name="repeatKind" value="optional" ${t.optional ? 'checked' : ''}><span>Optional</span></label>
              </div>
              <p class="repeat-optional muted">Situational: shown under Optional, ticked when it happens, never counted as missed. Still compared in the graphs.</p>
              <div class="repeat-weekly day-picks">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<label><input type="checkbox" name="days" value="${d}" ${(r.days || []).includes(d) ? 'checked' : ''}><span>${WEEKDAYS[d]}</span></label>`).join('')}</div>
              <label class="repeat-interval inline">Every <input name="every" class="every-input" inputmode="numeric" title="One number, or gaps like 1, 14, 28 that repeat" value="${esc(r.gaps && r.gaps.length > 1 ? r.gaps.join(', ') : String(r.every || 1))}"> days</label>
              <label class="repeat-start inline">From <input type="date" name="start" value="${esc(t.start || t.createdAt || S.todayKey())}"></label>
            </fieldset>`
            : ''
        }

        ${
          t.type !== 'reward'
            ? `<fieldset class="field"><legend>Priority</legend><div class="segmented">
              ${['high', 'normal', 'low'].map((v) => `<label><input type="radio" name="priority" value="${v}" ${(t.priority || 'normal') === v ? 'checked' : ''}><span>${PRIO_LABEL[v]}</span></label>`).join('')}
            </div></fieldset>`
            : ''
        }

        ${t.type === 'todo' ? `<label class="field"><span>Due date</span><input type="date" name="due" value="${t.due || ''}"></label>` : ''}

        ${t.type === 'todo' ? chainFields(t, isNew) : ''}
        ${t.type === 'todo' ? wagerField(t) : ''}
        ${t.type === 'todo' && window.Money ? Money.todoField(t) : ''}
        ${t.type === 'reward' && !isNew ? lockedByNote(t) : ''}
        ${t.type === 'reward' && window.Money ? Money.rewardField(t) : ''}
        ${t.type === 'daily' && window.Links ? Links.autoField(t) : ''}

        <fieldset class="field track-field"><legend>Track each time <span class="muted">(leave both off for just done / not done)</span></legend>
          <div class="track-row">
            <label class="inline track-toggle"><input type="checkbox" name="trackTime" ${m.time ? 'checked' : ''}><span>Time</span></label>
            <div class="track-extra track-time row">
              ${t.type === 'daily' ? `<label class="field"><span>Daily target <span class="muted">(minutes)</span></span><input type="number" name="timeTarget" min="0" step="any" value="${m.timeTarget == null ? '' : m.timeTarget}" placeholder="optional"></label>` : '<p class="muted track-hint">Adds a timer. You type the minutes when you log it.</p>'}
            </div>
          </div>
          <div class="track-row">
            <label class="inline track-toggle"><input type="checkbox" name="trackAmount" ${m.amount ? 'checked' : ''}><span>Amount</span></label>
            <div class="track-extra track-amount row">
              <label class="field unit-field"><span>Unit</span><input name="unit" value="${esc(m.amount ? m.unit || '' : '')}" placeholder="reps, pages, km"></label>
              ${t.type === 'daily' ? `<label class="field"><span>Daily target</span><input type="number" name="amountTarget" min="0" step="any" value="${m.amountTarget == null ? '' : m.amountTarget}" placeholder="optional"></label>` : ''}
            </div>
          </div>
          ${t.type === 'daily' ? '<p class="muted track-hint">With both targets set, the daily is done when both are reached.</p>' : ''}
        </fieldset>

        ${
          t.type !== 'reward'
            ? `<fieldset class="field"><legend>When and where <span class="muted">(used when planning your day)</span></legend>
              <div class="row">
                <label class="field"><span>Time of day</span><input type="time" name="time" value="${esc(sched.time || '')}"></label>
                <label class="field"><span>Planned length (min)</span><input type="number" name="durationMin" min="0" value="${sched.durationMin == null ? '' : sched.durationMin}"></label>
                <label class="field"><span>Place</span><input name="location" value="${esc(sched.location || '')}" placeholder="optional"></label>
              </div>
              ${window.Links ? Links.weatherFields(t) : ''}
            </fieldset>`
            : ''
        }

        <label class="field"><span>Tags</span><input name="tags" value="${esc((t.tags || []).join(', '))}" placeholder="study, health"></label>

        <div class="button-row spread">
          <div>${isNew ? '' : `<button type="button" class="text-btn" data-archive>${t.archived ? 'Restore' : 'Archive'}</button><button type="button" class="text-btn danger" data-delete>Delete</button>`}</div>
          <div><button type="button" class="text-btn" data-close>Cancel</button><button type="submit" class="primary-btn">${isNew ? 'Add' : 'Save'}</button></div>
        </div>
      </form>`,
      (el) => {
        const form = $('form', el);
        const syncVisibility = () => {
          if (form.trackTime) {
            $('.track-time', form).style.display = form.trackTime.checked ? '' : 'none';
            $('.track-amount', form).style.display = form.trackAmount.checked ? '' : 'none';
          }
          if (form.repeatKind) {
            const rk = form.querySelector('[name=repeatKind]:checked').value;
            $('.repeat-weekly', form).style.display = rk === 'weekly' ? '' : 'none';
            $('.repeat-interval', form).style.display = rk === 'interval' ? '' : 'none';
            $('.repeat-optional', form).style.display = rk === 'optional' ? '' : 'none';
            if ($('.repeat-start', form)) $('.repeat-start', form).style.display = rk === 'optional' ? 'none' : '';
          }
        };
        form.addEventListener('change', syncVisibility);
        syncVisibility();
        const mc = $('[data-month-cal]', form);
        if (mc) monthCal(mc, t.id);
        const af = $('.after-filter', form);
        if (af)
          af.oninput = () => {
            const q = af.value.trim().toLowerCase();
            form.querySelectorAll('.after-picks label').forEach((l) => (l.style.display = !q || l.textContent.toLowerCase().includes(q) || l.querySelector('input').checked ? '' : 'none'));
          };
        $('[data-close]', el).onclick = closeModal;
        const del = $('[data-delete]', el);
        if (del)
          del.onclick = () => {
            if (confirm(`Delete “${t.title}” and all of its history? This cannot be undone. (Archive keeps the history.)`)) {
              closeModal();
              S.deleteTask(t.id);
            }
          };
        const arch = $('[data-archive]', el);
        if (arch)
          arch.onclick = () => {
            closeModal();
            S.updateTask(t.id, { archived: !t.archived });
          };
        form.onsubmit = (e) => {
          e.preventDefault();
          const fd = new FormData(form);
          const data = { type: t.type, title: fd.get('title'), notes: fd.get('notes') || '', tags: fd.get('tags') || '' };
          if (t.type === 'daily') {
            const cat = fd.get('category');
            // "auto" = guess from the title when saving a new daily.
            data.category = cat === 'auto' ? undefined : cat || '';
            const days = fd.getAll('days').map(Number);
            const rk = fd.get('repeatKind');
            data.optional = rk === 'optional';
            const gaps = String(fd.get('every') || '').split(/[^0-9]+/).map(Number).filter((n) => n >= 1);
            data.repeat = { kind: rk === 'interval' ? 'interval' : 'weekly', days: days.length ? days : [0, 1, 2, 3, 4, 5, 6], every: gaps[0] || 1 };
            if (gaps.length > 1) data.repeat.gaps = gaps;
            const start = fd.get('start') || '';
            // Only keep a start date that differs from the day it was made.
            data.start = start && start !== (t.createdAt || S.todayKey()) ? start : '';
            data.link = (fd.get('link') || '').trim();
          }
          if (t.type === 'todo') {
            data.due = fd.get('due') || null;
            data.wagerRewardId = fd.get('wagerRewardId') || null;
            data.afterIds = fd.getAll('afterIds');
            data.money = window.Money ? Money.readTodoField(fd) : null;
          }
          if (t.type === 'reward') data.money = window.Money ? Money.readRewardField(fd) : null;
          if (window.Links) Object.assign(data, Links.readFields(fd, t.type, isNew));
          if (fd.get('priority')) data.priority = fd.get('priority');
          data.measure = { time: !!fd.get('trackTime'), amount: !!fd.get('trackAmount'), unit: (fd.get('unit') || '').trim(), timeTarget: fd.get('timeTarget'), amountTarget: fd.get('amountTarget') };
          if (t.type !== 'reward') {
            data.schedule = { time: fd.get('time') || '', durationMin: fd.get('durationMin') ? Number(fd.get('durationMin')) : null, location: (fd.get('location') || '').trim() };
          }
          try {
            if (isNew) S.addTask(data);
            else S.updateTask(t.id, data);
            closeModal();
          } catch (err) {
            alert(err.message);
          }
        };
      }
    );
  }

  // Daily form: the task's month as square days. Click a day to mark it done
  // (fills any time/amount target) or, if it was done, to clear it.
  function monthCal(box, taskId) {
    let month = ui.date.slice(0, 7);
    const draw = () => {
      const task = S.getTask(taskId);
      if (!task) return;
      const today = S.todayKey();
      const first = month + '-01';
      const lead = (S.parseKey(first).getDay() + 6) % 7; // Monday first
      const days = new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate();
      const label = S.parseKey(first).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
      let done = 0;
      let due = 0;
      let cells = '<span class="mc-pad"></span>'.repeat(lead);
      for (let d = 1; d <= days; d++) {
        const key = month + '-' + String(d).padStart(2, '0');
        const st = S.dayStatus(task, key);
        const isDue = S.isDue(task, key);
        if (key <= today && isDue) {
          due++;
          if (st.status === 'success') done++;
        }
        const cls = ['mc-day', 'st-' + st.status, isDue ? 'is-due' : 'not-due', key === today ? 'is-today' : '', key === ui.date ? 'is-sel' : ''].join(' ');
        const tip = `${S.parseKey(key).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}${st.plus ? ' · done' : ''}${st.fraction != null && st.status !== 'success' ? ` · ${Math.round(st.fraction * 100)}%` : ''}`;
        cells += `<button type="button" class="${cls}" data-key="${key}" title="${esc(tip)}" ${key > today ? 'disabled' : ''}>${d}</button>`;
      }
      const nextOk = month < today.slice(0, 7);
      box.innerHTML = `<div class="mc-head"><button type="button" class="icon-btn" data-mc="-1" aria-label="Previous month">‹</button><span class="mc-label">${esc(label)}</span><span class="muted mc-count">${due ? `${done}/${due}` : ''}</span><button type="button" class="icon-btn" data-mc="1" aria-label="Next month" ${nextOk ? '' : 'disabled'}>›</button></div>
        <div class="mc-grid">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((w) => `<span class="mc-wd">${w}</span>`).join('')}${cells}</div>`;
    };
    box.addEventListener('click', (e) => {
      const nav = e.target.closest('[data-mc]');
      if (nav) {
        const [y, m] = month.split('-').map(Number);
        const dt = new Date(y, m - 1 + Number(nav.dataset.mc), 1);
        month = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0');
        draw();
        return;
      }
      const cell = e.target.closest('.mc-day');
      if (!cell || cell.disabled) return;
      const task = S.getTask(taskId);
      const key = cell.dataset.key;
      const st = S.dayStatus(task, key);
      try {
        if (st.status === 'success' || (st.plus && !isMeasuredTarget(task))) S.clearDay(taskId, key);
        else {
          const m = task.measure || {};
          const o = { date: key, outcome: 'success', part: null };
          if (m.time && m.timeTarget) o.minutes = Math.max(0, m.timeTarget - (st.minutes || 0)) || null;
          if (m.amount && m.amountTarget) o.amount = Math.max(0, m.amountTarget - (st.amount || 0)) || null;
          S.logEntry(taskId, o);
        }
      } catch (err) {
        alert(err.message);
      }
      // A tick before the From date moves it back; keep the form in step so Save doesn't undo it.
      const si = box.closest('form') && box.closest('form').elements.start;
      const nt = S.getTask(taskId);
      if (si && nt && nt.start && nt.start < si.value) si.value = nt.start;
      draw();
    });
    draw();
  }
  function isMeasuredTarget(task) {
    const m = task.measure || {};
    return !!((m.time && m.timeTarget) || (m.amount && m.amountTarget));
  }

  // To-do form: what this waits on, and what it unlocks.
  function chainFields(t, isNew) {
    const others = S.listTasks({ type: 'todo' }).filter((o) => o.id !== t.id && (isNew || !S.dependsOn(o.id, t.id)));
    const after = t.afterIds || [];
    // keep showing prerequisites that are archived, so saving doesn't drop them silently
    (after || []).forEach((id) => {
      const o = S.getTask(id);
      if (o && !others.includes(o)) others.push(o);
    });
    others.sort((a, b) => Number(after.includes(b.id)) - Number(after.includes(a.id)) || Number(a.done) - Number(b.done) || a.order - b.order);
    const deps = isNew ? [] : S.dependentsOf(t.id);
    const picker = others.length
      ? `<div class="after-picks">${others
          .map((o) => `<label class="${o.done ? 'is-done' : ''}"><input type="checkbox" name="afterIds" value="${o.id}" ${after.includes(o.id) ? 'checked' : ''}><span>${esc(o.title)}</span>${o.done ? '<span class="muted">done</span>' : ''}${o.archived ? '<span class="muted">archived</span>' : ''}</label>`)
          .join('')}</div>`
      : '<p class="muted">No other to-dos yet.</p>';
    return `<fieldset class="field chain-field"><legend>Unlocks after <span class="muted">(stays locked until every ticked to-do is done)</span></legend>
        <input type="search" class="after-filter" placeholder="Filter to-dos" aria-label="Filter to-dos" ${others.length > 6 ? '' : 'hidden'}>
        ${picker}
      </fieldset>
      ${deps.length ? `<div class="field wager-note"><span>Unlocks next</span><ul>${deps.map((d) => `<li class="${d.done ? 'is-done' : ''}">${esc(d.title)}</li>`).join('')}</ul></div>` : ''}
`;
  }

  // "Wager reward" dropdown on the to-do form.
  function wagerField(t) {
    const rewards = S.listTasks({ type: 'reward' });
    const current = t.wagerRewardId ? S.getTask(t.wagerRewardId) : null;
    if (current && current.archived) rewards.push(current);
    if (!rewards.length) {
      return `<label class="field"><span>Wager reward</span><select name="wagerRewardId" disabled><option value="">No rewards yet</option></select></label>`;
    }
    return `<label class="field"><span>Wager reward <span class="muted">(locked until this to-do is done)</span></span>
      <select name="wagerRewardId">
        <option value="">None</option>
        ${rewards.map((r) => `<option value="${r.id}" ${r.id === t.wagerRewardId ? 'selected' : ''}>${esc(r.title)}${r.archived ? ' (archived)' : ''}</option>`).join('')}
      </select></label>`;
  }

  // On the reward form: which to-dos have wagered it.
  function lockedByNote(t) {
    const wagers = S.wagersFor(t.id);
    if (!wagers.length) return '';
    return `<div class="field wager-note"><span>Wagered on</span><ul>${wagers
      .map((w) => `<li class="${w.done ? 'is-done' : ''}">${esc(w.title)} <span class="muted">${w.done ? 'done' : 'not done yet'}</span></li>`)
      .join('')}</ul><p class="muted">Change this in the to-do's “Wager reward” setting.</p></div>`;
  }

  // ---------- actions ----------
  function needsValue(task) {
    return task.measure && task.measure.kind !== 'none';
  }

  function handleAction(action, el, ev) {
    const id = el.dataset.id;
    const task = id ? S.getTask(id) : null;
    if (action.indexOf('env-') === 0 && Outside.handleAction(action, el)) return;
    if (action.indexOf('hl-') === 0 && Health.handleAction(action, el)) return;
    if (action.indexOf('body-') === 0 && Body.handleAction(action, el)) return;
    switch (action) {
      case 'nav':
        if (el.dataset.scroll) setTimeout(() => {
          const t = document.getElementById(el.dataset.scroll + '-settings');
          if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 30);
        ui.view = el.dataset.view;
        writePref('view', ui.view);
        render();
        break;
      case 'day-prev':
        ui.plan.flash = '';
        ui.date = S.addDays(ui.date, -1);
        render();
        break;
      case 'day-next':
        ui.plan.flash = '';
        ui.date = S.addDays(ui.date, 1);
        render();
        break;
      case 'day-today':
        ui.date = S.todayKey();
        render();
        break;
      case 'toggle-area': {
        const k = el.dataset.area;
        ui.foldedAreas = ui.foldedAreas.includes(k) ? ui.foldedAreas.filter((x) => x !== k) : ui.foldedAreas.concat([k]);
        writePref('foldedAreas', ui.foldedAreas);
        render();
        break;
      }
      case 'add-in-area':
        openEditModal(null, 'daily', { category: el.dataset.area });
        break;
      case 'toggle-notdue':
        ui.showNotDue = !ui.showNotDue;
        render();
        break;
      case 'toggle-locked':
        ui.showLockedTodos = !ui.showLockedTodos;
        writePref('showLocked', ui.showLockedTodos);
        render();
        break;
      case 'todo-locked': {
        const bl = S.blockersOf(id);
        toast(`Finish ${bl.map((x) => `“${x.title}”`).join(' and ')} to unlock “${task.title}”.`);
        break;
      }
      case 'toggle-done':
        ui.showDoneTodos = !ui.showDoneTodos;
        render();
        break;
      case 'edit':
        if (task) openEditModal(task);
        break;
      case 'mood': {
        const lvl = Number(el.dataset.level);
        const part = Body.currentPart(ui.date);
        S.setMood(ui.date, S.getDayPart('mood', ui.date, part) === lvl ? null : lvl, part);
        break;
      }
      case 'entry-part': {
        // Cycle the latest tick of this daily: Morning -> Midday -> Evening.
        const list = S.entriesFor(id, ui.date).filter((e) => e.outcome === 'success').sort((a, b) => b.ts - a.ts);
        if (!list.length) break;
        const ids = S.PART_IDS;
        const cur = list[0].part;
        const next = cur ? ids[(ids.indexOf(cur) + 1) % ids.length] : Body.currentPart(ui.date);
        S.setEntryPart(list[0].id, next);
        toast(`“${task.title}” done in the ${S.partName(next).toLowerCase()}.`);
        break;
      }
      case 'toggle-optional':
        ui.showOptional = !ui.showOptional;
        writePref('showOptional', ui.showOptional);
        render();
        break;
      case 'undo':
        S.undoLast(id, ui.date);
        break;
      case 'daily-check': {
        const st = S.dayStatus(task, ui.date).status;
        if (st === 'success' || st === 'partial') {
          if (st === 'partial' && needsValue(task)) openLogModal(task, { outcome: 'success' });
          else S.clearDay(id, ui.date);
        } else if (needsValue(task)) openLogModal(task, { outcome: 'success' });
        else S.logEntry(id, { date: ui.date, outcome: 'success' });
        break;
      }
      case 'log-more':
        openLogModal(task, { outcome: 'success' });
        break;
      case 'open-link':
        if (task && task.link) openLink(task.link);
        break;
      case 'todo-check': {
        const finishTodo = () => {
          if (needsValue(task)) return openLogModal(task, { outcome: 'success' });
          const before = S.dependentsOf(id).filter((d) => S.isTodoLocked(d.id));
          S.logEntry(id, { date: ui.date, outcome: 'success' });
          const opened = before.filter((d) => !S.isTodoLocked(d.id));
          if (opened.length) toast(`Unlocked ${opened.map((d) => `“${d.title}”`).join(' and ')}.`);
        };
        if (task.done) {
          // Unticking a spend / earn to-do takes its amount back off the Money page.
          if (window.Money) Money.unlogTodo(id);
          S.getState().entries.filter((e) => e.taskId === id).forEach((e) => S.removeEntry(e.id));
          S.updateTask(id, { done: false, doneAt: null });
        } else if (task.money && window.Money) Money.askTodo(task, ui.date, finishTodo);
        else finishTodo();
        break;
      }
      case 'claim':
        if (S.isRewardHidden(id, ui.date)) break;
        if (S.isLocked(id)) {
          toast(`Finish ${S.lockingTodos(id).map((x) => `“${x.title}”`).join(', ')} to unlock “${task.title}”.`);
          break;
        }
        if (needsValue(task)) {
          openLogModal(task, { outcome: 'success' });
          break;
        }
        try {
          S.logEntry(id, { date: ui.date, outcome: 'success' });
        } catch (e) {
          toast(e.message);
        }
        break;
      case 'locked': {
        const locks = S.lockingTodos(id);
        toast(`Finish ${locks.map((x) => `“${x.title}”`).join(', ')} to unlock “${task.title}”.`);
        break;
      }
      case 'timer':
        if (S.timerStart(id)) {
          const mins = S.stopTimer(id);
          openLogModal(task, { outcome: 'success', minutes: mins });
        } else S.startTimer(id);
        break;
      case 'range':
        ui.stats.range = el.dataset.range;
        writePref('range', ui.stats.range);
        render();
        break;
      case 'period-prev':
        ui.stats.anchor = St.shiftAnchor(ui.stats.range, ui.stats.anchor, -1);
        render();
        break;
      case 'period-next':
        ui.stats.anchor = St.shiftAnchor(ui.stats.range, ui.stats.anchor, 1);
        render();
        break;
      case 'period-today':
        ui.stats.anchor = S.todayKey();
        render();
        break;
      case 'toggle-task': {
        const sel = ui.stats.selected || [];
        ui.stats.selected = sel.includes(id) ? sel.filter((x) => x !== id) : sel.concat(id);
        writePref('selected', ui.stats.selected);
        render();
        break;
      }
      case 'select-all':
        ui.stats.selected = statTasks().map((t) => t.id);
        writePref('selected', ui.stats.selected);
        render();
        break;
      case 'select-none':
        ui.stats.selected = [];
        writePref('selected', ui.stats.selected);
        render();
        break;
      case 'area-lens':
        ui.stats.areaLens = el.dataset.lens;
        writePref('areaLens', ui.stats.areaLens);
        render();
        break;
      case 'time-by':
        ui.stats.timeBy = el.dataset.by;
        writePref('timeBy', ui.stats.timeBy);
        render();
        break;
      case 'amount-metric':
        ui.stats.amountMetric = el.dataset.metric;
        render();
        break;
      case 'corr-window':
        ui.stats.corrWindow = el.dataset.window;
        render();
        break;
      case 'corr-lag':
        ui.stats.lag = Number(el.dataset.lag);
        render();
        break;
      case 'theme':
        S.setSetting('theme', el.dataset.theme);
        break;
      case 'export': {
        const download = (text) => {
          const blob = new Blob([text], { type: 'application/json' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `equerry-backup-${S.todayKey()}.json`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        };
        // Library covers and contact pictures live in IndexedDB; add them to the file.
        Promise.all([
          window.Library ? Library.coversForBackup().catch(() => ({})) : {},
          window.Contacts ? Contacts.photosForBackup().catch(() => ({})) : {},
          window.Reader && Reader.picsForBackup ? Reader.picsForBackup().catch(() => ({})) : {},
        ])
          .then(([cov, pics, rdPics]) => {
            const cards = window.Cards ? Cards.exportData() : null;
            const hasCards = cards && cards.cards.length;
            if (!Object.keys(cov).length && !Object.keys(pics).length && !Object.keys(rdPics).length && !hasCards) return download(S.exportJSON());
            const obj = JSON.parse(S.exportJSON());
            if (Object.keys(rdPics).length) obj.readerPics = rdPics;
            if (Object.keys(cov).length) obj.libraryCovers = cov;
            if (Object.keys(pics).length) obj.contactPhotos = pics;
            if (hasCards) obj.cardsData = cards;
            download(JSON.stringify(obj, null, 2));
          })
          .catch(() => download(S.exportJSON()));
        break;
      }
      case 'load-sample':
        if (S.getState().tasks.length && !confirm('Replace your current data with sample data? Export a backup first if you want to keep it.')) return;
        ui.stats.selected = null;
        S.loadSample();
        break;
      case 'reset':
        if (confirm('Delete all dailies, to-dos, rewards, moods and history? This cannot be undone.')) {
          ui.stats.selected = null;
          S.resetAll();
        }
        break;
      case 'unarchive':
        S.updateTask(id, { archived: false });
        break;
      // plan page
      case 'ai-example':
        ui.ai.draft = el.dataset.text;
        render();
        $('.ai-form textarea').focus();
        break;
      case 'ai-new':
        AI.reset();
        ui.ai.log = [];
        render();
        break;
      case 'ai-undo': {
        const last = ui.ai.log[ui.ai.log.length - 1];
        if (!last || !last.snapshot) return;
        S.importJSON(last.snapshot);
        if (last.cardNotes && last.cardNotes.length && window.Cards) Cards.removeNotes(last.cardNotes);
        last.undone = true;
        AI.reset(); // Claude's memory of the conversation no longer matches
        afterPlanChange(last.dates || [], last);
        render();
        break;
      }
      case 'ai-forget-key':
        AI.setKey('');
        render();
        break;
      case 'cycle-priority': {
        const order = ['normal', 'high', 'low'];
        S.updateTask(id, { priority: order[(order.indexOf(task.priority) + 1) % 3] });
        break;
      }
      case 'edit-block':
        openBlockModal(ui.date, el.dataset.block);
        break;
      case 'place-one':
        busyFor(ui.date).then((busy) => {
          const len = window.Planner.lengthOf(task);
          const all = busy.concat(S.getPlan(ui.date));
          let slot = null;
          if (task.schedule.time) {
            const b = { start: task.schedule.time, end: S.fromMin(S.toMin(task.schedule.time) + len) };
            if (!all.some((x) => window.Planner.overlaps(x, b))) slot = b;
          }
          if (!slot) {
            const gap = window.Planner.freeGaps(ui.date, all).find(([s, e]) => e - s >= len);
            if (gap) slot = { start: S.fromMin(gap[0]), end: S.fromMin(gap[0] + len) };
          }
          if (!slot) {
            ui.plan.flash = `No free ${len}-minute gap left on this day for “${task.title}”.`;
            render();
            return;
          }
          ui.plan.flash = '';
          S.addBlock(ui.date, Object.assign(slot, { taskId: task.id, location: task.schedule.location || '' }));
          afterPlanChange([ui.date]);
        });
        break;
      case 'auto-place':
        busyFor(ui.date).then((busy) => {
          const r = window.Planner.autoPlace(ui.date, busy);
          ui.plan.flash = (r.skipped.length ? `Placed ${r.placed}. No room for: ${r.skipped.map((t) => t.title).join(', ')}.` : `Placed ${r.placed} by priority.`) + (r.swapped || []).map((x) => ` Wet day: “${x.to.title}” instead of “${x.from.title}”.`).join('');
          afterPlanChange([ui.date]);
          render();
        });
        break;
      case 'clear-plan':
        if (!confirm('Remove every block from this day’s plan?' + (gcalOn() ? ' Their Google Calendar events are removed too.' : ''))) return;
        S.setPlan(ui.date, []);
        afterPlanChange([ui.date]);
        break;
      case 'gcal-connect':
        GCal.connect()
          .then(() => {
            ui.plan.gcalError = '';
            GCal.forget();
          })
          .catch((e) => (ui.plan.gcalError = e.message))
          .finally(render);
        break;
      case 'gcal-refresh-cals':
        ui.plan.calsFailed = false;
        GCal.loadCalendars()
          .then(() => toast('Calendar list updated.'))
          .catch((e) => (ui.plan.gcalError = e.message))
          .finally(render);
        break;
      case 'gcal-copy-origin':
        (navigator.clipboard ? navigator.clipboard.writeText(location.origin) : Promise.reject())
          .then(() => toast('Copied ' + location.origin))
          .catch(() => toast('Copy did not work. Select the address and copy it by hand.'));
        break;
      case 'gcal-disconnect':
        GCal.disconnect();
        render();
        break;
      case 'garmin-sync':
        garminSync(el.dataset.days ? Number(el.dataset.days) : 0);
        break;
      case 'garmin-recheck':
        Garmin.refresh();
        break;
      case 'garmin-install':
        el.disabled = true;
        Garmin.install()
          .then((st) => toast(st.installed ? 'Garmin support installed. Now sign in.' : st.error || 'Install did not finish.', 6000))
          .catch((e) => toast(e.message, 6000));
        break;
      case 'garmin-logout':
        if (confirm('Disconnect Garmin? Your synced data stays; the saved Garmin sign-in on this computer is deleted.')) Garmin.logout().then(render);
        break;
      case 'garmin-clear':
        if (confirm('Delete all watch data (steps, sleep, Body Battery and the longevity history)? Your dailies and moods are kept.')) S.clearHealth();
        break;
      case 'traj-range':
        ui.trajRange = Number(el.dataset.m) || 6;
        writePref('trajRange', ui.trajRange);
        render();
        break;
      case 'life-edit':
        openLifespanModal();
        break;
      case 'health-edit':
        openHealthModal();
        break;
      case 'gcal-sync':
        GCal.forget(ui.date);
        GCal.eventsOn(ui.date)
          .then(() => afterPlanChange([ui.date]))
          .catch((e) => {
            ui.plan.gcalError = e.message;
            render();
          });
        break;
    }
  }

  // ---------- events ----------
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-action]');
    if (!el || el.disabled || el.tagName === 'INPUT') return;
    if (el.classList.contains('task-body') && ev.target.closest('button')) return;
    handleAction(el.dataset.action, el, ev);
  });

  document.addEventListener('change', (ev) => {
    if (ev.target.matches('[data-cal-busy]')) {
      const st = S.getState().settings;
      const ids = new Set(Array.isArray(st.gcalBusyIds) ? st.gcalBusyIds : GCal.readIds());
      if (ev.target.checked) ids.add(ev.target.value);
      else ids.delete(ev.target.value);
      GCal.forget();
      S.setSetting('gcalBusyIds', Array.from(ids));
      toast(`${GCal.calInfo(ev.target.value).name} ${ev.target.checked ? 'now counts' : 'no longer counts'} as busy time.`);
      return;
    }
    if (ev.target.matches('[data-cal-write]')) {
      GCal.forget();
      S.setSetting('gcalWriteId', ev.target.value);
      toast(`New plans go to ${GCal.calInfo(ev.target.value).name}. Existing ones move there next time a day syncs.`, 5000);
      return;
    }
    if (ev.target.matches('[data-garmin-auto]')) {
      S.setSetting('garminAutoSync', ev.target.checked);
      toast(ev.target.checked ? 'Garmin syncs by itself while the app is open.' : 'Garmin syncs only when you press Sync.');
      return;
    }
    if (ev.target.matches('[data-action="garmin-import"]')) {
      const files = ev.target.files;
      if (!files || !files.length) return;
      toast('Reading Garmin file…', 20000);
      Garmin.importFiles(files)
        .then((r) => toast(`Imported ${r.days} day${r.days === 1 ? '' : 's'} of watch data (${S.parseKey(r.from).toLocaleDateString()} – ${S.parseKey(r.to).toLocaleDateString()}).`, 6000))
        .catch((e) => toast(e.message, 8000));
      ev.target.value = '';
      return;
    }
    if (ev.target.matches('[data-action="import"]')) {
      const file = ev.target.files[0];
      if (!file) return;
      file.text().then((txt) => {
        try {
          if (!confirm('Replace your current data with this backup?')) return;
          let covers = null;
          let pics = null;
          let cardsData = null;
          let rdPics = null;
          if (txt.includes('"libraryCovers"') || txt.includes('"contactPhotos"') || txt.includes('"cardsData"') || txt.includes('"readerPics"')) {
            const obj = JSON.parse(txt);
            covers = obj.libraryCovers;
            pics = obj.contactPhotos;
            cardsData = obj.cardsData;
            rdPics = obj.readerPics;
            delete obj.readerPics;
            delete obj.libraryCovers;
            delete obj.contactPhotos;
            delete obj.cardsData;
            txt = JSON.stringify(obj);
          }
          S.importJSON(txt);
          if (covers && window.Library) Library.restoreCovers(covers).then(() => render());
          if (pics && window.Contacts) Contacts.restorePhotos(pics).then(() => render());
          if (rdPics && window.Reader && Reader.restorePics) Reader.restorePics(rdPics);
          if (cardsData && window.Cards) Cards.importData(cardsData).catch((e) => toast('Cards not restored: ' + e.message, 8000));
          ui.stats.selected = null;
          render();
        } catch (e) {
          alert(e.message);
        }
      });
    }
  });

  document.addEventListener('submit', (ev) => {
    const hlForm = ev.target.closest('[data-form^="hl-"]');
    if (hlForm) {
      ev.preventDefault();
      Health.handleSubmit(hlForm);
      return;
    }
    const envForm = ev.target.closest('[data-form^="env-"]');
    if (envForm) {
      ev.preventDefault();
      Outside.handleSubmit(envForm);
      return;
    }
    const aiForm = ev.target.closest('.ai-form');
    if (aiForm) {
      ev.preventDefault();
      sendAi(aiForm.q.value);
      return;
    }
    const sf = ev.target.closest('.settings-form');
    if (sf) {
      ev.preventDefault();
      const kind = sf.dataset.form;
      if (kind === 'ai') {
        const newKey = sf.key.value.trim();
        if (newKey) AI.setKey(newKey);
        S.setSetting('aiModel', sf.model.value);
        toast(newKey ? 'Saved. Claude is ready on the Plan page.' : AI.getKey() ? 'Saved.' : 'Saved, but there is no API key yet. Paste one first.');
      } else if (kind === 'gcal') {
        const st = S.getState().settings;
        const id = sf.clientId.value.trim();
        if (id !== (st.gcalClientId || '')) {
          GCal.disconnect();
          Object.assign(st, { gcalBusyIds: null, gcalWriteId: '', gcalCalendars: [] });
        }
        st.gcalAutoSync = sf.autoSync.checked;
        S.setSetting('gcalClientId', id);
        if (!id) toast('Saved. Paste your Client ID to connect.');
        else if (GCal.isFileUrl()) toast('Saved. To connect, open the app with start.bat (Windows) or start.command (Mac); see the red note above.', 7000);
        else if (GCal.status() === 'connected') toast('Saved.');
        else toast('Saved. Now click Connect Google Calendar.');
      } else if (kind === 'garmin-login') {
        const btn = $('button[type=submit]', sf);
        btn.disabled = true;
        btn.textContent = 'Connecting…';
        Garmin.login(sf.email.value, sf.password.value)
          .then((r) => toast(r.needsMfa ? 'Garmin sent you a code. Type it in.' : 'Garmin connected. Getting the last 30 days…', 5000))
          .catch((e) => toast('Garmin sign-in failed: ' + e.message, 8000))
          .finally(render);
      } else if (kind === 'garmin-mfa') {
        Garmin.mfa(sf.code.value)
          .then(() => toast('Garmin connected. Getting the last 30 days…', 5000))
          .catch((e) => toast('That code didn’t work: ' + e.message, 8000))
          .finally(render);
      } else if (kind === 'longevity') {
        const st = S.getState().settings;
        const v = (n, d) => (Number(sf[n].value) > 0 ? Number(sf[n].value) : d);
        st.longevityKcal = v('kcal', 350);
        st.longevitySteps = v('steps', 3500);
        st.longevitySleepH = v('sleepH', 7);
        S.setSetting('exerciseTarget', v('exercise', 30));
        toast('Saved. Longevity scores are worked out again with the new targets.');
      } else if (kind === 'hours') {
        if (sf.dayEnd.value <= sf.dayStart.value) return alert('The day has to end after it starts.');
        S.getState().settings.dayStart = sf.dayStart.value;
        S.setSetting('dayEnd', sf.dayEnd.value);
        toast('Saved.');
      }
      return;
    }
    const form = ev.target.closest('.quick-add');
    if (!form) return;
    ev.preventDefault();
    const input = $('input', form);
    const title = input.value.trim();
    const type = form.dataset.type;
    const optional = !!form.dataset.optional;
    if (!title) {
      openEditModal(null, type, { optional });
      return;
    }
    if (optional) {
      S.addTask({ type: 'daily', optional: true, title });
      const again = $('.quick-add[data-optional] input');
      if (again) again.focus();
      return;
    }
    ui.focusType = type;
    // "Fitness: Stretch" puts a daily straight into an area.
    if (type === 'daily') {
      const m = title.match(/^\s*([A-Za-z]+)\s*:\s*(.+)$/);
      const cat = m ? S.toCategory(m[1]) || (m[1].toLowerCase() === 'other' ? '' : null) : null;
      if (cat != null) {
        S.addTask({ type, title: m[2], category: cat });
        return;
      }
    }
    // "Learner licence > Restricted licence > Full licence" writes a chain.
    const steps = type === 'todo' ? title.split(/\s*(?:>|→|->)\s*/).filter(Boolean) : [];
    if (steps.length > 1) {
      S.addChain(steps);
      toast(`Added a chain of ${steps.length} to-dos. Each unlocks when the one before is done.`);
    } else S.addTask({ type, title });
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') closeModal();
    if (ev.key === 'Enter' && !ev.shiftKey && ev.target.matches('.ai-form textarea')) {
      ev.preventDefault();
      sendAi(ev.target.value);
    }
  });

  // Tooltip for anything with data-tip (chart marks, mostly).
  const tip = document.createElement('div');
  tip.className = 'tooltip';
  tip.setAttribute('role', 'tooltip');
  document.body.appendChild(tip);
  // Area trajectory: hovering a label or line brings that area forward.
  document.addEventListener('mouseover', (ev) => {
    const t = ev.target.closest && ev.target.closest('.traj');
    document.querySelectorAll('.traj.focus').forEach((c) => c !== t && c.classList.remove('focus'));
    if (!t) return;
    const hit = ev.target.closest('.tl-lab, .tl');
    t.classList.toggle('focus', !!hit);
    t.querySelectorAll('.tl').forEach((g) => g.classList.toggle('on', !!hit && g.dataset.k === hit.dataset.k));
  });
  document.addEventListener('mousemove', (ev) => {
    const el = ev.target.closest && ev.target.closest('[data-tip]');
    document.querySelectorAll('.crosshair').forEach((c) => (c.style.display = 'none'));
    if (!el) {
      tip.style.display = 'none';
      return;
    }
    if (el.classList.contains('hover-band')) {
      const ch = el.ownerSVGElement.querySelector('.crosshair');
      ch.setAttribute('x1', el.dataset.x);
      ch.setAttribute('x2', el.dataset.x);
      ch.style.display = '';
    }
    tip.textContent = el.dataset.tip;
    tip.style.display = 'block';
    const pad = 14;
    let x = ev.clientX + pad, y = ev.clientY + pad;
    const r = tip.getBoundingClientRect();
    if (x + r.width > window.innerWidth - 8) x = ev.clientX - r.width - pad;
    if (y + r.height > window.innerHeight - 8) y = ev.clientY - r.height - pad;
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  });

  // Running timers tick once a second.
  function updateTimers() {
    document.querySelectorAll('.timer-elapsed').forEach((el) => {
      const s = Math.floor((Date.now() - Number(el.dataset.start)) / 1000);
      const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
      el.textContent = (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(sec).padStart(2, '0');
    });
  }
  setInterval(updateTimers, 1000);

  // If the app stays open past midnight, move "today" along.
  let lastToday = S.todayKey();
  setInterval(() => {
    const now = S.todayKey();
    if (now !== lastToday) {
      if (ui.date === lastToday) ui.date = now;
      lastToday = now;
      render();
    } else if (ui.view === 'plan' && !$('.modal-backdrop') && document.activeElement && !document.activeElement.matches('textarea, input')) render();
  }, 60000);

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => ui.view === 'stats' && render(), 150);
  });

  S.subscribe(render);
  if (window.Persist) {
    // Repaint the Saving card in Settings when its status changes (not while typing there).
    let lastFail = null;
    Persist.setUi({
      repaint: () => ui.view === 'data' && !$('.modal-backdrop') && !(document.activeElement && document.activeElement.matches('input, textarea, select')) && render(),
      toast,
    });
    Persist.onStatus(() => {
      const f = Persist.failing() + (Persist.status().disk.conflict ? 'c' : '');
      if (f !== lastFail) {
        lastFail = f;
        if (ui.view === 'data' && !$('.modal-backdrop') && !(document.activeElement && document.activeElement.matches('input, textarea, select'))) render();
      }
    });
    // Contact pictures and library covers go to the disk too (media.json).
    const media = () =>
      Promise.all([
        window.Library ? Library.coversForBackup().catch(() => ({})) : {},
        window.Contacts ? Contacts.photosForBackup().catch(() => ({})) : {},
        window.Reader && Reader.picsForBackup ? Reader.picsForBackup().catch(() => ({})) : {},
      ]).then(([libraryCovers, contactPhotos, readerPics]) => ({ libraryCovers, contactPhotos, readerPics }));
    Persist.setMediaProvider(media);
    // New browser or address with no pictures yet: bring them back from the disk.
    media().then((m) =>
      Persist.restoreMedia(Object.keys(m.libraryCovers).length + Object.keys(m.contactPhotos).length + Object.keys(m.readerPics).length > 0, async (d) => {
        if (d.readerPics && window.Reader && Reader.restorePics) await Reader.restorePics(d.readerPics);
        if (d.libraryCovers && window.Library) await Library.restoreCovers(d.libraryCovers);
        if (d.contactPhotos && window.Contacts) await Contacts.restorePhotos(d.contactPhotos);
        render();
      })
    );
  }
  // Outside conditions: refresh on start and every 30 minutes.
  Outside.init({ render, toast });
  Health.init({ render, toast });
  Diary.init({ render, toast });
  if (window.Reader) Reader.init({ render, toast });
  if (window.Likes) Likes.init({ toast });
  if (window.YtLikes) YtLikes.init({ toast });
  if (window.Library) Library.init({ render, toast });
  if (window.Contacts) Contacts.init({ render, toast });
  if (window.Cards) Cards.init({ render, toast });
  if (window.Courses) Courses.init({ render, toast });
  if (window.Links) Links.init({ render, toast });
  Body.init({ render, toast, date: () => ui.date });
  Env.onChange(() => {
    const a = document.activeElement;
    if ($('.modal-backdrop') || (a && a.closest && a.matches('input, textarea, select') && a.closest('.settings-form, .ai-form, .loc-form, .water-row'))) return;
    render();
  });
  Env.refresh();
  setInterval(() => S.getState().settings.envAuto !== false && Env.refresh(), 5 * 60e3);
  if (window.GCal) GCal.onChange(render);
  if (window.Garmin) {
    Garmin.onChange(() => {
      // Don't wipe something half-typed in a form or dialog.
      const a = document.activeElement;
      if ($('.modal-backdrop') || (a && a.closest && a.matches('input, textarea, select') && a.closest('.settings-form, .ai-form'))) return;
      render();
    });
    Garmin.refresh().then(() => Garmin.autoSync());
    setInterval(() => Garmin.autoSync(), 5 * 60e3);
  }
  render();
})();
