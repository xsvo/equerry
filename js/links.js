/*
 * Links: the glue between pages.
 *  - Cards -> Dailies: a "Review cards" daily ticks itself once the day's cards are done.
 *  - Outside -> Plan: outdoors / indoors on a task, and an indoor task to do instead when it rains
 *    (the placing itself is in planner.js).
 *  - Food <-> Health: what you ate each day (Food -> Meals), next to mood, energy, symptoms
 *    and sleep, and foods that line up with bad days.
 *  - Reader -> Library: link a post to a Library entry.
 *  - Contacts <-> Diary: people named in a diary entry get a canon event; Graphs shows your
 *    mood on days you saw each person.
 *  - Graphs: people in touch, reading time, cards reviewed, card streak, spending and foods
 *    as series you can compare and correlate.
 * Money <-> Rewards lives in money.js (reward cost, savings goals as to-dos).
 */
(function () {
  'use strict';
  const S = window.Store;
  const St = window.Stats;
  const esc = window.Charts.esc;
  let ctx = { render: () => {}, toast: () => {} };
  const today = () => S.todayKey();
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  // Values used many times while drawing one page; cleared on every change.
  let memo = {};
  const cached = (k, fn) => (k in memo ? memo[k] : (memo[k] = fn()));
  function clearMemo() {
    memo = {};
  }

  // ======================================================================
  // Cards -> Dailies
  // ======================================================================
  const CARDS_WORDS = /\b(flash ?cards?|anki)\b|\b(review|study|revise|do)\b.*\bcards?\b/i;
  /** What a daily's self-tick follows: '*' (every deck), a deck name, or null. */
  function autoCards(t) {
    if (!t || t.type !== 'daily') return null;
    if (t.auto === undefined) return CARDS_WORDS.test(t.title) ? '*' : null;
    return t.auto && typeof t.auto.cards === 'string' ? t.auto.cards : null;
  }
  function autoField(t) {
    const cur = t.id ? autoCards(t) : null;
    const decks = window.Cards ? Cards.deckNames() : [];
    if (!decks.length && !cur) return '';
    const opts = [['', 'No'], ['*', 'When today’s cards are done']].concat(decks.map((d) => [d, `When “${d}” is done`]));
    if (cur && !opts.some((o) => o[0] === cur)) opts.push([cur, `When “${cur}” is done`]);
    return `<label class="field"><span>Ticks itself</span><select name="autoCards">${opts.map(([v, n]) => `<option value="${esc(v)}" ${v === (cur || '') ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
  }
  function ticked() {
    const st = S.getState();
    if (!st.autoTicks || typeof st.autoTicks !== 'object') st.autoTicks = {};
    return st.autoTicks;
  }
  let checking = false;
  function checkCards() {
    if (checking || !window.Cards || !Cards.left) return;
    const k = today();
    const list = S.listTasks({ type: 'daily' }).filter((t) => autoCards(t) && S.isDue(t, k) && S.dayStatus(t, k).status !== 'success');
    if (!list.length) return;
    const done = ticked();
    checking = true;
    try {
      list.forEach((t) => {
        if ((done[k] || []).includes(t.id)) return; // ticked once today; you unticked it
        const c = Cards.left(autoCards(t));
        if (!c || !c.total || c.left > 0) return;
        // keep a week of these
        Object.keys(done).forEach((d) => d < S.addDays(k, -7) && delete done[d]);
        (done[k] = done[k] || []).push(t.id);
        S.logEntry(t.id, { date: k, outcome: 'success' });
        ctx.toast(`“${t.title}” ticked: cards done.`);
      });
    } finally {
      checking = false;
    }
  }

  // ======================================================================
  // Outside -> Plan (fields; placing is in planner.js)
  // ======================================================================
  function weatherFields(t) {
    if (t.type === 'reward') return '';
    const where = t.where || '';
    const others = S.listTasks()
      .filter((o) => o.id !== t.id && (o.type === 'daily' || (o.type === 'todo' && !o.done)) && !(window.Planner && Planner.isOutdoor(o)))
      .sort((a, b) => (a.type === b.type ? a.title.localeCompare(b.title) : a.type === 'daily' ? -1 : 1));
    return `<div class="row ln-where">
      <label class="field"><span>Outside</span><select name="where" onchange="this.closest('.ln-where').querySelector('.ln-backup').hidden = this.value === 'in'">
        <option value="" ${where === '' ? 'selected' : ''}>Guess</option>
        <option value="out" ${where === 'out' ? 'selected' : ''}>Outdoors</option>
        <option value="in" ${where === 'in' ? 'selected' : ''}>Indoors</option>
      </select></label>
      <label class="field ln-backup" ${where === 'in' ? 'hidden' : ''}><span>If it rains</span><select name="rainBackupId">
        <option value="">Nothing</option>
        ${others.map((o) => `<option value="${esc(o.id)}" ${o.id === t.rainBackupId ? 'selected' : ''}>${esc(o.title)}${o.type === 'todo' ? ' (to-do)' : o.optional ? ' (optional)' : ''}</option>`).join('')}
      </select></label>
    </div>`;
  }
  /** Fields from the edit form that belong to this file. */
  function readFields(fd, type, isNew) {
    const out = {};
    if (type === 'daily' && fd.has('autoCards')) {
      const v = String(fd.get('autoCards') || '');
      // a new daily left on "No" still gets the guess from its title ("Review cards")
      if (v || !isNew) out.auto = v ? { cards: v } : null;
    }
    if (type !== 'reward' && fd.has('where')) {
      out.where = String(fd.get('where') || '') || null;
      out.rainBackupId = String(fd.get('rainBackupId') || '') || null;
    }
    return out;
  }

  // ======================================================================
  // Food <-> Health: meals
  // ======================================================================
  const MEALS = [
    { k: 'breakfast', n: 'Breakfast' },
    { k: 'lunch', n: 'Lunch' },
    { k: 'dinner', n: 'Dinner' },
    { k: 'snack', n: 'Snack' },
  ];
  const mealName = (k) => (MEALS.find((m) => m.k === k) || MEALS[3]).n;
  const mui = { date: null };
  function mealsBook() {
    const st = S.getState();
    if (!st.meals || typeof st.meals !== 'object') st.meals = {};
    return st.meals;
  }
  function mealsOn(date) {
    return (mealsBook()[date] || []).slice().sort((a, b) => MEALS.findIndex((m) => m.k === a.meal) - MEALS.findIndex((m) => m.k === b.meal));
  }
  function recipes() {
    return window.Food && Food.food ? Food.food().recipes : [];
  }
  function mealNow() {
    const h = new Date().getHours();
    return h < 11 ? 'breakfast' : h < 15 ? 'lunch' : h >= 17 && h < 22 ? 'dinner' : 'snack';
  }
  function addMeal(date, meal, name) {
    const n = String(name || '').trim().slice(0, 120);
    if (!n) return null;
    const r = recipes().find((x) => x.name.toLowerCase() === n.toLowerCase());
    const m = { id: uid(), meal: MEALS.some((x) => x.k === meal) ? meal : mealNow(), name: r ? r.name : n };
    if (r) m.rid = r.id;
    const b = mealsBook();
    (b[date] = b[date] || []).push(m);
    S.saveNow();
    return m;
  }
  function removeMeal(date, id) {
    const b = mealsBook();
    b[date] = (b[date] || []).filter((m) => m.id !== id);
    if (!b[date].length) delete b[date];
    S.saveNow();
  }
  const norm = (s) => String(s || '').trim().toLowerCase();
  /** Foods in one meal: the recipe and its ingredients, or the typed words split on commas and "and". */
  function foodsOf(m) {
    const out = new Set();
    const r = m.rid ? recipes().find((x) => x.id === m.rid) : null;
    if (r) {
      out.add(r.name);
      const items = (window.Food && Food.food().items) || [];
      (r.lines || []).forEach((l) => {
        const it = items.find((x) => x.id === l.itemId);
        const n = it ? it.name : l.name;
        if (n) out.add(n.charAt(0).toUpperCase() + n.slice(1));
      });
    } else
      String(m.name || '')
        .split(/,|\+|\band\b|\bwith\b|&/i)
        .map((x) => x.trim())
        .filter((x) => x.length > 1)
        .forEach((x) => out.add(x.charAt(0).toUpperCase() + x.slice(1)));
    return Array.from(out);
  }
  /** food (lower case) -> { name, days: Set } */
  function foodDays() {
    return cached('foodDays', () => {
      const map = new Map();
      const b = mealsBook();
      Object.keys(b).forEach((d) =>
        b[d].forEach((m) =>
          foodsOf(m).forEach((f) => {
            const k = norm(f);
            const e = map.get(k) || { name: f, days: new Set() };
            e.days.add(d);
            map.set(k, e);
          })
        )
      );
      return map;
    });
  }
  const firstMealDay = () => cached('firstMeal', () => Object.keys(mealsBook()).sort()[0] || null);

  /** How a day went for the body: { bad, why[] }. null = nothing logged. */
  function dayHealth(d) {
    const why = [];
    let any = false;
    const mood = S.getMood(d);
    if (mood) {
      any = true;
      if (S.moodMean(d) <= 2) why.push('low mood');
    }
    const en = window.Body && Body.getEnergy(d) ? S.dayMean('energy', d) : null;
    if (en != null) {
      any = true;
      if (en <= 2) why.push('low energy');
    }
    if (window.Body) {
      const sy = Body.getSymptoms(d);
      Body.SYMPTOMS.forEach((x) => {
        if (Body.symptomValue(d, x.id) != null) any = true;
        if (sy[x.id]) why.push(x.name.toLowerCase());
      });
    }
    const h = S.getHealth(d);
    if (h && h.sleepScore != null) {
      any = true;
      if (h.sleepScore < 60) why.push('poor sleep');
    }
    return any ? { bad: why.length > 0, why } : null;
  }
  /** Foods eaten on at least 2 days, with how often that day or the next went badly. */
  function badFoods() {
    const days = Object.keys(mealsBook()).filter((d) => d <= today());
    const judged = (d) => {
      const a = dayHealth(d);
      const b = S.addDays(d, 1) <= today() ? dayHealth(S.addDays(d, 1)) : null;
      if (!a && !b) return null;
      return !!((a && a.bad) || (b && b.bad));
    };
    const all = days.map(judged).filter((x) => x != null);
    if (all.length < 4) return { base: null, list: [] };
    const base = all.filter(Boolean).length / all.length;
    const list = [];
    foodDays().forEach((e) => {
      const js = Array.from(e.days).map(judged).filter((x) => x != null);
      if (js.length < 2) return;
      const rate = js.filter(Boolean).length / js.length;
      list.push({ name: e.name, n: js.length, rate });
    });
    list.sort((a, b) => b.rate - a.rate || b.n - a.n);
    return { base, list: list.filter((x) => x.rate > base) };
  }

  function mealsTab() {
    const date = mui.date && mui.date <= today() ? mui.date : today();
    const isToday = date === today();
    const label = S.parseKey(date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    const list = mealsOn(date);
    const rs = recipes();
    const pick = mealNow();
    let h = `<section class="card ln-meals"><div class="hl-datebar">
        <button class="icon-btn" data-ln="meal-day" data-step="-1" aria-label="Previous day">‹</button>
        <b>${isToday ? 'Today' : esc(label)}</b>${isToday ? `<span class="muted">${esc(label)}</span>` : ''}
        <button class="icon-btn" data-ln="meal-day" data-step="1" aria-label="Next day" ${isToday ? 'disabled' : ''}>›</button>
      </div>
      <form class="ln-meal-add" data-ln-form="meal">
        <select name="meal" aria-label="Meal">${MEALS.map((m) => `<option value="${m.k}" ${m.k === pick ? 'selected' : ''}>${m.n}</option>`).join('')}</select>
        <input name="name" list="ln-recipes" placeholder="What you ate" autocomplete="off" required>
        <button class="secondary-btn" type="submit">Add</button>
        <datalist id="ln-recipes">${rs.map((r) => `<option value="${esc(r.name)}">`).join('')}</datalist>
      </form>`;
    const quick = rs.filter((r) => !list.some((m) => m.rid === r.id) && (!r.meal || r.meal === pick)).slice(0, 10);
    if (quick.length) h += `<div class="dy-quick">${quick.map((r) => `<button class="chip" data-ln="meal-quick" data-name="${esc(r.name)}" data-meal="${esc(r.meal || pick)}">${esc(r.name)}</button>`).join('')}</div>`;
    if (list.length) h += `<ul class="ln-meal-list">${list.map((m) => `<li><span class="muted">${esc(mealName(m.meal))}</span><b>${esc(m.name)}</b><button class="text-btn" data-ln="meal-del" data-id="${esc(m.id)}" aria-label="Remove">✕</button></li>`).join('')}</ul>`;
    h += '</section>';

    // Last 14 days: meals next to how you felt and slept.
    const end = date;
    const rows = [];
    for (let i = 0; i < 14; i++) rows.push(S.addDays(end, -i));
    const energyTxt = (d) => (window.Body && Body.getEnergy(d) ? Body.energyName(Math.round(S.dayMean('energy', d))) : '');
    const sleepTxt = (d) => {
      const x = S.getHealth(d);
      if (!x) return '';
      const hrs = x.sleepSec != null ? `${Math.round((x.sleepSec / 3600) * 10) / 10} h` : '';
      return [hrs, x.sleepScore != null ? String(x.sleepScore) : ''].filter(Boolean).join(' · ');
    };
    h += `<section class="card"><div class="card-head"><h3>Meals and how you felt</h3></div><div class="table-scroll"><table class="ln-mtable"><thead><tr><th>Day</th><th>Ate</th><th>Mood</th><th>Energy</th><th>Symptoms</th><th>Sleep</th></tr></thead><tbody>`;
    rows.forEach((d) => {
      const ms = mealsOn(d);
      const dh = dayHealth(d);
      const sy = window.Body ? Body.SYMPTOMS.filter((x) => Body.getSymptoms(d)[x.id]).map((x) => x.name) : [];
      const mood = S.getMood(d);
      h += `<tr class="${dh && dh.bad ? 'ln-bad' : ''}"><td><button class="link-btn" data-ln="meal-open" data-date="${d}">${esc(S.parseKey(d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }))}</button></td>
        <td>${ms.length ? ms.map((m) => esc(m.name)).join(', ') : '<span class="muted">–</span>'}</td>
        <td>${mood ? esc(S.moodName(mood)) : ''}</td><td>${esc(energyTxt(d))}</td><td>${esc(sy.join(', '))}</td><td>${esc(sleepTxt(d))}</td></tr>`;
    });
    h += '</tbody></table></div></section>';

    const bf = badFoods();
    if (bf.list.length) {
      h += `<section class="card"><div class="card-head"><h3>Lines up with bad days</h3><p class="card-sub">Low mood or energy, a symptom or poor sleep, that day or the next. Usually ${Math.round(bf.base * 100)}%.</p></div>
        <ul class="ln-bars">${bf.list.slice(0, 12).map((x) => `<li><span>${esc(x.name)}</span><span class="ln-bar"><i style="width:${Math.round(x.rate * 100)}%"></i><b style="left:${Math.round(bf.base * 100)}%"></b></span><span class="muted">${Math.round(x.rate * 100)}% · ${x.n} days</span></li>`).join('')}</ul></section>`;
    }
    return h;
  }

  // ======================================================================
  // Reader -> Library
  // ======================================================================
  function libItems() {
    const l = S.getState().library;
    return (l && Array.isArray(l.items) && l.items) || [];
  }
  function libFor(k) {
    return libItems().find((it) => (it.posts || []).some((p) => p.k === k)) || null;
  }
  /** Library entries whose title is in the post title, best first. */
  function suggest(post) {
    const t = norm(post.t + ' ' + (post.h ? post.h.replace(/<[^>]+>/g, ' ').slice(0, 2000) : ''));
    return libItems()
      .filter((it) => it.title && it.title.length >= 3 && t.includes(norm(it.title)))
      .sort((a, b) => b.title.length - a.title.length);
  }
  function postButton(it) {
    const lib = libFor(it.k);
    if (lib) return `<button class="text-btn ln-lib-on" data-ln="lib-open" data-id="${esc(lib.id)}" title="Open in Library">📚 ${esc(lib.title)}</button>`;
    const s = libItems().length ? suggest(it)[0] : null;
    if (!libItems().length) return '';
    return `<button class="text-btn${s ? ' ln-lib-hint' : ''}" data-rd="lib-link" data-k="${esc(it.k)}" title="${s ? `About ${esc(s.title)}?` : 'Link to a Library entry'}">📚 Library</button>`;
  }
  function closePick() {
    const p = document.querySelector('.ln-pick');
    if (p) p.remove();
  }
  function pickLibrary(post, anchor, done) {
    closePick();
    if (!post) return;
    const sug = suggest(post);
    const all = sug.concat(libItems().filter((x) => !sug.includes(x)).sort((a, b) => a.title.localeCompare(b.title)));
    const box = document.createElement('div');
    box.className = 'ln-pick';
    const rows = (q) =>
      all
        .filter((x) => !q || norm(x.title + ' ' + (x.creator || '')).includes(q))
        .slice(0, 40)
        .map((x) => `<button class="ln-pick-row${sug.includes(x) ? ' ln-sug' : ''}" data-id="${esc(x.id)}">${window.Library && Library.coverOf ? Library.coverOf(x) : ''}<span><b>${esc(x.title)}</b><span class="muted">${esc([x.creator, x.year].filter(Boolean).join(' · '))}</span></span></button>`)
        .join('') || '<p class="muted">No match.</p>';
    box.innerHTML = `<input type="search" placeholder="Find in Library" aria-label="Find in Library"><div class="ln-pick-list">${rows('')}</div>`;
    document.body.appendChild(box);
    const r = anchor.getBoundingClientRect();
    box.style.top = Math.min(window.innerHeight - 340, r.bottom + 4) + 'px';
    box.style.left = Math.max(8, Math.min(window.innerWidth - 328, r.left)) + 'px';
    const inp = box.querySelector('input');
    inp.focus();
    inp.oninput = () => (box.querySelector('.ln-pick-list').innerHTML = rows(norm(inp.value)));
    inp.onkeydown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closePick();
      }
      if (e.key === 'Enter') {
        const b = box.querySelector('.ln-pick-row');
        if (b) b.click();
      }
    };
    box.addEventListener('click', (e) => {
      const b = e.target.closest('.ln-pick-row');
      if (!b) return;
      e.stopPropagation();
      const it = libItems().find((x) => x.id === b.dataset.id);
      if (!it) return;
      if (!Array.isArray(it.posts)) it.posts = [];
      if (!it.posts.some((p) => p.k === post.k)) it.posts.unshift({ k: post.k, t: String(post.t || '').slice(0, 300), l: post.l || '', d: post.d || Date.now(), ft: post.ft || '', img: post.img || '' });
      S.saveQuiet();
      closePick();
      ctx.toast(`Linked to ${it.title}.`);
      if (done) done();
    });
    setTimeout(() => document.addEventListener('mousedown', function off(e) {
      if (!box.contains(e.target)) {
        closePick();
        document.removeEventListener('mousedown', off);
      }
    }), 0);
  }
  function libraryPosts(it) {
    const ps = it.posts || [];
    if (!ps.length) return '';
    return `<div class="lb-d-links ln-posts"><h4>Posts <span class="lb-n">${ps.length}</span></h4><ul>${ps
      .map((p) => `<li>${p.l ? `<a href="${esc(p.l)}" target="_blank" rel="noopener noreferrer">${esc(p.t || p.l)}</a>` : `<span>${esc(p.t)}</span>`}<span class="muted">${esc([p.ft, p.d ? new Date(p.d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : ''].filter(Boolean).join(' · '))}</span><button class="text-btn" data-ln="post-unlink" data-id="${esc(it.id)}" data-k="${esc(p.k)}" aria-label="Unlink">✕</button></li>`)
      .join('')}</ul></div>`;
  }

  // ======================================================================
  // Contacts <-> Diary
  // ======================================================================
  function people() {
    const c = S.getState().contacts;
    return ((c && Array.isArray(c.people) && c.people) || []).filter((p) => !p.me && p.name);
  }
  const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  /** People named in a text: full name (any case), or a first name only one person has (written with a capital). */
  function mentions(text) {
    const t = String(text || '');
    if (!t.trim()) return [];
    const ps = people();
    const firsts = {};
    ps.forEach((p) => {
      const f = p.name.trim().split(/\s+/)[0];
      firsts[f.toLowerCase()] = (firsts[f.toLowerCase()] || 0) + 1;
    });
    return ps.filter((p) => {
      const full = p.name.trim();
      if (new RegExp(`(^|[^\\p{L}])${reEsc(full)}(?![\\p{L}])`, 'iu').test(t)) return true;
      const f = full.split(/\s+/)[0];
      if (f.length < 3 || firsts[f.toLowerCase()] > 1 || f === full) return false;
      return new RegExp(`(^|[^\\p{L}])${reEsc(f)}(?![\\p{L}])`, 'u').test(t);
    });
  }
  function sentenceWith(text, p) {
    const bits = String(text).split(/(?<=[.!?])\s+|\n+/);
    const f = p.name.trim().split(/\s+/)[0].toLowerCase();
    const s = bits.find((b) => b.toLowerCase().includes(p.name.toLowerCase())) || bits.find((b) => b.toLowerCase().includes(f)) || bits[0] || '';
    const x = s.trim();
    return x.length > 160 ? x.slice(0, 157) + '…' : x;
  }
  /** After a diary day is saved: canon events for people named in it (and taken off people no longer named). */
  function diaryChanged(date) {
    const d = (S.getState().diary || {})[date];
    const text = d ? d.text || '' : '';
    const named = new Set(mentions(text).map((p) => p.id));
    let changed = false;
    people().forEach((p) => {
      if (!Array.isArray(p.events)) p.events = [];
      const i = p.events.findIndex((e) => e.diary === date);
      if (named.has(p.id)) {
        const txt = sentenceWith(text, p);
        if (i < 0) {
          p.events.push({ date, text: txt, diary: date });
          changed = true;
        } else if (p.events[i].text !== txt) {
          p.events[i].text = txt;
          changed = true;
        }
      } else if (i >= 0) {
        p.events.splice(i, 1);
        changed = true;
      }
    });
    if (changed) clearMemo();
    return changed;
  }
  /** person id -> Set of days you talked or they were in the diary. */
  function seenDays() {
    return cached('seen', () => {
      const out = new Map();
      people().forEach((p) => {
        const s = new Set((p.talks || []).concat(p.lastContact ? [p.lastContact] : []));
        (p.events || []).forEach((e) => e.diary && s.add(e.diary));
        if (s.size) out.set(p.id, s);
      });
      return out;
    });
  }
  function firstSeen() {
    return cached('firstSeen', () => {
      let m = null;
      seenDays().forEach((s) => s.forEach((d) => (!m || d < m) && (m = d)));
      return m;
    });
  }
  function peopleOn(date) {
    const out = [];
    seenDays().forEach((s, id) => s.has(date) && out.push(id));
    return out;
  }
  function diaryRows(date) {
    const rows = [];
    const ps = people();
    const on = peopleOn(date).map((id) => ps.find((p) => p.id === id)).filter(Boolean);
    if (on.length) rows.push(['People', on.map((p) => esc(p.name)).join(', ')]);
    const ms = mealsOn(date);
    if (ms.length) rows.push(['Ate', ms.map((m) => `${esc(m.name)} <span class="muted">(${esc(mealName(m.meal).toLowerCase())})</span>`).join('<br>')]);
    return rows;
  }
  function peopleMoodCard(keys, label) {
    const moods = S.getState().moods || {};
    const moodDays = Object.keys(moods).filter((d) => moods[d]);
    if (moodDays.length < 3 || !seenDays().size) return '';
    const avg = (ds) => (ds.length ? ds.reduce((a, d) => a + S.moodMean(d), 0) / ds.length : null);
    const ps = people();
    const rows = [];
    seenDays().forEach((s, id) => {
      const p = ps.find((x) => x.id === id);
      const withP = moodDays.filter((d) => s.has(d));
      if (!p || withP.length < 2) return;
      const without = moodDays.filter((d) => !s.has(d));
      rows.push({ p, n: withP.length, a: avg(withP), b: avg(without) });
    });
    if (!rows.length) return '';
    rows.sort((x, y) => y.a - x.a);
    const pos = (v) => ((v - 1) / 4) * 100;
    return `<section class="card"><header class="card-head"><h3>Mood with people</h3><p class="card-sub">Average mood on days with each person (talked, or in your diary). Tick = other days.</p></header>
      <ul class="ln-bars ln-people">${rows
        .map((r) => {
          const diff = r.b == null ? null : r.a - r.b;
          return `<li><span>${esc(r.p.name)}</span><span class="ln-bar"><i style="width:${pos(r.a).toFixed(1)}%;background:${window.Charts.moodFill(Math.round(r.a))}"></i>${r.b != null ? `<b style="left:${pos(r.b).toFixed(1)}%"></b>` : ''}</span><span class="muted">${esc(S.moodName(Math.round(r.a)))}${diff != null && Math.abs(diff) >= 0.05 ? ` ${diff > 0 ? '+' : '−'}${Math.abs(diff).toFixed(1)}` : ''} · ${r.n} days</span></li>`;
        })
        .join('')}</ul></section>`;
  }

  // ======================================================================
  // Graphs: series from the other pages
  // ======================================================================
  const inRange = (k, since) => !!since && k >= since && k <= today();
  function readSec(k) {
    const r = S.getState().reader;
    return (r && r.time && r.time[k]) || 0;
  }
  const firstRead = () => cached('firstRead', () => Object.keys((S.getState().reader || {}).time || {}).sort()[0] || null);
  const cardDays = () => (window.Cards && Cards.dayLog ? Cards.dayLog() : {});
  const firstCard = () => cached('firstCard', () => Object.keys(cardDays()).sort()[0] || null);
  function streakOn(k) {
    const days = cardDays();
    let n = 0;
    let d = k;
    while (days[d] && days[d].n) {
      n++;
      d = S.addDays(d, -1);
    }
    return n;
  }
  const spendOn = (k) => (window.Money && Money.spentOn ? Money.spentOn(k) : 0);
  const firstSpend = () => cached('firstSpend', () => (window.Money && Money.firstSpend ? Money.firstSpend() : null));
  function maxOf(key, from, fn) {
    return cached('max:' + key, () => {
      let m = 0;
      if (!from) return 1;
      for (let d = from; d <= today(); d = S.addDays(d, 1)) m = Math.max(m, fn(d));
      return m || 1;
    });
  }
  const money = (v) => (window.Money && Money.fmtMoney ? Money.fmtMoney(v, true) : String(Math.round(v)));
  const short = (v) => (v >= 1000 ? Math.round(v / 100) / 10 + 'k' : String(Math.round(v)));
  const slug = (s) => norm(s).replace(/[^a-z0-9]+/g, '-').slice(0, 40);

  function fixed() {
    return [
      { id: '__x_people', chip: 'people', key: 'x_people', title: 'People in touch', get: (k) => (inRange(k, firstSeen()) ? peopleOn(k).length : null), ref: () => Math.max(3, maxOf('people', firstSeen(), (d) => peopleOn(d).length)), fmt: (v) => (v ? String(v) : ''), tip: (v) => `${v} ${v === 1 ? 'person' : 'people'}`, say: (up) => `you tend to be in touch with ${up ? 'more' : 'fewer'} people`, more: 'more people in touch', has: () => !!firstSeen(), since: () => firstSeen() },
      { id: '__x_read', chip: 'reader', key: 'x_read', title: 'Reading time', unit: 'min', get: (k) => (inRange(k, firstRead()) ? Math.round(readSec(k) / 60) : null), ref: () => 60, fmt: (v) => (v ? String(v) : ''), tip: (v) => `${v} min reading`, say: (up) => `you tend to read ${up ? 'more' : 'less'}`, more: 'more reading', has: () => !!firstRead(), since: () => firstRead() },
      { id: '__x_cards', chip: 'cards', key: 'x_cards', title: 'Cards reviewed', unit: 'cards', get: (k) => (inRange(k, firstCard()) ? (cardDays()[k] || { n: 0 }).n : null), ref: () => maxOf('cards', firstCard(), (d) => (cardDays()[d] || { n: 0 }).n), fmt: (v) => (v ? short(v) : ''), tip: (v) => `${v} cards`, say: (up) => `you tend to review ${up ? 'more' : 'fewer'} cards`, more: 'more cards reviewed', has: () => !!firstCard(), since: () => firstCard() },
      { id: '__x_streak', chip: 'cards', key: 'x_streak', title: 'Card streak', unit: 'days', get: (k) => (inRange(k, firstCard()) ? streakOn(k) : null), ref: () => 30, fmt: (v) => (v ? String(v) : ''), tip: (v) => `${v}-day streak`, say: (up) => `your card streak tends to be ${up ? 'longer' : 'shorter'}`, more: 'a longer card streak', has: () => !!firstCard(), since: () => firstCard() },
      { id: '__x_spend', chip: 'money', key: 'x_spend', title: 'Spending', unit: '', get: (k) => (inRange(k, firstSpend()) ? spendOn(k) : null), ref: () => maxOf('spend', firstSpend(), spendOn), fmt: (v) => (v ? short(v) : ''), tip: (v) => `${money(v)} spent`, say: (up) => `you tend to spend ${up ? 'more' : 'less'}`, more: 'more spending', has: () => !!firstSpend(), since: () => firstSpend() },
    ];
  }
  // People and foods come and go, so their rows are added as they show up.
  function dynamic() {
    const out = [];
    const ps = people();
    seenDays().forEach((s, id) => {
      const p = ps.find((x) => x.id === id);
      if (!p || s.size < 3) return;
      out.push({ id: '__x_p_' + id, chip: 'people', key: 'x_p_' + id, title: `Saw ${p.name}`, get: (k) => { const ss = seenDays().get(id); return ss && inRange(k, firstSeen()) ? (ss.has(k) ? 1 : 0) : null; }, ref: () => 1, fmt: (v) => (v ? '●' : ''), tip: (v) => (v ? 'yes' : 'no'), say: (up) => `you're ${up ? 'more' : 'less'} likely to see ${p.name}`, more: `seeing ${p.name}`, has: () => { const ss = seenDays().get(id); return !!ss && ss.size >= 3; }, since: () => firstSeen() });
    });
    foodDays().forEach((e, k) => {
      if (e.days.size < 2) return;
      out.push({ id: '__x_f_' + slug(k), chip: 'food', key: 'x_f_' + slug(k), title: `Ate ${e.name.toLowerCase()}`, get: (d) => { const f = foodDays().get(k); return f && inRange(d, firstMealDay()) ? (f.days.has(d) ? 1 : mealsOn(d).length ? 0 : null) : null; }, ref: () => 1, fmt: (v) => (v ? '●' : ''), tip: (v) => (v ? 'yes' : 'no'), say: (up) => `you're ${up ? 'more' : 'less'} likely to eat ${e.name.toLowerCase()}`, more: `eating ${e.name.toLowerCase()}`, has: () => { const f = foodDays().get(k); return !!f && f.days.size >= 2; }, since: () => firstMealDay() });
    });
    return out;
  }
  function register() {
    if (!St || !St.BODY) return;
    fixed().concat(dynamic()).forEach((m) => {
      if (St.HEALTH_BY_ID[m.id]) return;
      const full = Object.assign({ body: true, unit: '' }, m);
      St.BODY.push(full);
      St.HEALTH_BY_ID[m.id] = full;
    });
  }

  // ======================================================================
  // Wiring
  // ======================================================================
  let regTimer = null;
  function afterChange() {
    clearMemo();
    clearTimeout(regTimer);
    regTimer = setTimeout(() => {
      register();
      checkCards();
    }, 0);
  }
  S.subscribe(afterChange);
  document.addEventListener('ht:cards', afterChange);
  setInterval(checkCards, 5 * 60000);
  register();

  function rerender() {
    if (document.querySelector('.food-page')) ctx.render();
  }
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest && ev.target.closest('[data-ln]');
    if (!el) return;
    const a = el.dataset.ln;
    ev.stopPropagation();
    switch (a) {
      case 'meal-day': {
        const st = +el.dataset.step;
        const cur = mui.date || today();
        mui.date = st === 0 ? null : S.addDays(cur, st);
        if (mui.date && mui.date >= today()) mui.date = null;
        rerender();
        break;
      }
      case 'meal-open':
        mui.date = el.dataset.date === today() ? null : el.dataset.date;
        rerender();
        window.scrollTo(0, 0);
        break;
      case 'meal-quick':
        addMeal(mui.date || today(), el.dataset.meal, el.dataset.name);
        break;
      case 'meal-del':
        removeMeal(mui.date || today(), el.dataset.id);
        break;
      case 'lib-open': {
        const id = el.dataset.id;
        const close = document.querySelector('#rd-pane [data-rd="close"]');
        if (close) close.click();
        const nav = document.querySelector('.nav-btn[data-view="library"]');
        if (nav) nav.click();
        setTimeout(() => window.Library && Library.openEntry(id), 0);
        break;
      }
      case 'post-unlink': {
        const it = libItems().find((x) => x.id === el.dataset.id);
        if (it && it.posts) {
          it.posts = it.posts.filter((p) => p.k !== el.dataset.k);
          if (!it.posts.length) delete it.posts;
          S.saveQuiet();
          if (window.Library) Library.redraw();
        }
        break;
      }
    }
  }, true);
  document.addEventListener('submit', (ev) => {
    const form = ev.target.closest && ev.target.closest('[data-ln-form="meal"]');
    if (!form) return;
    ev.preventDefault();
    ev.stopPropagation();
    const fd = new FormData(form);
    if (addMeal(mui.date || today(), String(fd.get('meal') || ''), fd.get('name'))) {
      const box = document.querySelector('[data-ln-form="meal"] input[name="name"]');
      if (box) box.focus();
    }
  }, true);

  function init(c) {
    ctx = Object.assign(ctx, c || {});
    checkCards();
  }

  // ---------- for the AI ----------
  function dayForAI(date) {
    const o = {};
    const ms = mealsOn(date);
    if (ms.length) o.meals = ms.map((m) => `${m.meal}: ${m.name}`);
    const ps = people();
    const on = peopleOn(date).map((id) => (ps.find((p) => p.id === id) || {}).name).filter(Boolean);
    if (on.length) o.people_seen = on;
    const rs = readSec(date);
    if (rs >= 60) o.reading_min = Math.round(rs / 60);
    const cd = cardDays()[date];
    if (cd && cd.n) o.cards_reviewed = cd.n;
    const sp = spendOn(date);
    if (sp) o.spent = Math.round(sp * 100) / 100;
    return o;
  }
  function aiMeal(input) {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(input.date || '') && input.date <= today() ? input.date : today();
    const m = addMeal(date, input.meal, input.what);
    if (!m) throw new Error('what is empty');
    return { date, meal: m.meal, what: m.name, recipe: !!m.rid };
  }

  window.Links = { init, autoCards, autoField, checkCards, weatherFields, readFields, mealsTab, mealsOn, addMeal, removeMeal, badFoods, dayHealth, postButton, pickLibrary, libraryPosts, libFor, mentions, diaryChanged, seenDays, peopleOn, diaryRows, peopleMoodCard, register, dayForAI, aiMeal, MEALS };
})();
