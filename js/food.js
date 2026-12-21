/*
 * Food page: recipes, weekly calories and cost, a shopping list split
 * into weekly buys and now-and-then buys, where to shop, and healthier
 * swaps. Data lives in state.food (so it is in backups). Food tables,
 * units and the line parser are in food-data.js.
 *
 * The page wires its own clicks (data-fd), forms (data-fd-form) and
 * changes (data-fd-change), so app.js only needs to call renderPage().
 */
(function () {
  'use strict';
  const S = window.Store;
  const F = window.FoodData;
  const esc = window.Charts.esc;

  // Things that share a built-in entry but are bought separately.
  const NO_MERGE = { spices: 1, 'oat-milk': 1, 'soy-yoghurt': 1, 'fresh-herbs': 1, 'canned-beans': 1, 'white-fish': 1, 'mixed-nuts': 1, seeds: 1, 'beef-steak': 1, lamb: 1, 'pork-chops': 1, 'frozen-mixed-vegetables': 1, cheese: 1, 'curry-paste': 1, vinegar: 1, mustard: 1 };
  const KEEPS = [
    { d: 4, n: 'A few days (berries, salad leaves, fresh herbs)' },
    { d: 7, n: 'About a week (most fresh food)' },
    { d: 21, n: 'Two to three weeks' },
    { d: 60, n: 'A month or two' },
    { d: 180, n: 'Months (frozen, dry goods)' },
    { d: 540, n: 'A year or more (cans, salt)' },
  ];
  const UI_KEY = 'minimal-tracker-ui-food';
  const MEALS = [
    { k: 'breakfast', n: 'Breakfast' },
    { k: 'lunch', n: 'Lunch' },
    { k: 'dinner', n: 'Dinner' },
  ];
  const ui = Object.assign({ tab: 'recipes', editRecipe: null, editItem: null, open: {}, editExtras: false, shopMode: 'split', fold: {}, more: {} }, readUi());
  ui.editRecipe = null;
  ui.editItem = null;
  ui.editExtras = false;

  function readUi() {
    try {
      const v = JSON.parse(localStorage.getItem(UI_KEY) || '{}');
      return { tab: v.tab === 'shop' || v.tab === 'prices' ? 'shop' : v.tab === 'meals' ? 'meals' : 'recipes', shopMode: v.shopMode || 'split', open: v.open || {}, fold: v.fold || {}, more: v.more || {} };
    } catch (e) {
      return {};
    }
  }
  function keepUi() {
    try {
      localStorage.setItem(UI_KEY, JSON.stringify({ tab: ui.tab, shopMode: ui.shopMode, open: ui.open, fold: ui.fold, more: ui.more }));
    } catch (e) {
      /* ignore */
    }
  }

  // ---------- data ----------
  function food() {
    const st = S.getState();
    if (!st.food || typeof st.food !== 'object') st.food = {};
    const f = st.food;
    if (!f.settings) f.settings = {};
    if (!Array.isArray(f.shops)) f.shops = [];
    if (!Array.isArray(f.items)) f.items = [];
    if (!Array.isArray(f.recipes)) f.recipes = [];
    if (!f.extras || !Array.isArray(f.extras.lines)) f.extras = { lines: [] };
    if (!f.got || typeof f.got !== 'object') f.got = {};
    // Recipes picked to cook, and their ingredients already in the cupboard.
    if (!f.cook || typeof f.cook !== 'object') f.cook = {};
    if (!Array.isArray(f.cook.ids)) f.cook.ids = [];
    if (!Array.isArray(f.cook.have)) f.cook.have = [];
    return f;
  }
  function settings() {
    const s = food().settings;
    const cc = (S.getState().settings.envCountry || '').toUpperCase();
    return {
      currency: s.currency != null && s.currency !== '' ? s.currency : F.CURRENCY[cc] || '$',
      people: Math.max(1, Number(s.people) || 1),
      budget: Number(s.budget) || 0,
      kcal: Number(s.kcal) || defaultKcal(),
      kcalSet: !!Number(s.kcal),
    };
  }
  function defaultKcal() {
    const H = window.HealthData;
    try {
      const sex = H && H.profile ? H.profile().sex : '';
      return sex === 'm' ? 2500 : 2000;
    } catch (e) {
      return 2000;
    }
  }
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  const today = () => S.todayKey();
  function weekKey(d) {
    const k = d || today();
    const dow = S.parseKey(k).getDay();
    return S.addDays(k, -((dow + 6) % 7));
  }
  const getItem = (id) => food().items.find((i) => i.id === id) || null;
  const getRecipe = (id) => food().recipes.find((r) => r.id === id) || null;
  const shopName = (id) => {
    const s = food().shops.find((x) => x.id === id);
    return s ? s.name : 'Unknown shop';
  };

  /** Nutrition and weights for an item: built-in values with your own on top. */
  function info(item) {
    const b = item.foodId ? F.BY_ID[item.foodId] : null;
    const per100 = {};
    let known = !!b;
    F.FIELDS.forEach((k) => {
      const own = item.custom && item.custom[k];
      if (own != null && own !== '' && isFinite(Number(own))) {
        per100[k] = Number(own);
        if (k === 'kcal') known = true;
      } else per100[k] = b ? b.per100[k] : 0;
    });
    return {
      per100,
      known,
      each: Number(item.each) || (b ? b.each : 0),
      density: Number(item.density) || (b ? b.density : 1),
      keepDays: Number(item.keepDays) || (b ? b.keepDays : 7),
      group: item.group || (b ? b.group : 'other'),
      builtin: b,
    };
  }
  function rowGrams(item, row) {
    const inf = info(item);
    return F.toGrams(row.size, row.unit, { each: inf.each, density: inf.density });
  }
  function defaultPackG(item) {
    const rows = (item.prices || []).map((r) => rowGrams(item, r)).filter((g) => g > 0);
    return rows.length ? Math.min.apply(null, rows) : null;
  }
  function lineGrams(line, item) {
    if (!item) return null;
    if (line.qty == null || line.qty === 0) return 0;
    const inf = info(item);
    return F.toGrams(line.qty, line.unit, { each: inf.each, density: inf.density, packG: defaultPackG(item) });
  }

  // ---------- items ----------
  function findItem(name, match) {
    const n = norm(name);
    const items = food().items;
    let it = items.find((i) => norm(i.name) === n || (i.names || []).includes(n));
    if (it) return it;
    if (match && !NO_MERGE[match.id]) it = items.find((i) => i.foodId === match.id);
    return it || null;
  }
  function itemFor(name) {
    const match = F.match(name);
    let it = findItem(name, match);
    if (it) {
      const n = norm(name);
      if (norm(it.name) !== n) it.names = Array.from(new Set((it.names || []).concat(n)));
      return it;
    }
    const nice = match && !NO_MERGE[match.id] ? match.name : name.replace(/\s+/g, ' ').trim();
    it = { id: uid(), name: cap(nice), foodId: match ? match.id : '', custom: {}, prices: [], lastBought: '', names: [norm(name)] };
    food().items.push(it);
    return it;
  }
  function parseLines(text, oldLines) {
    const old = {};
    (oldLines || []).forEach((l) => (old[l.raw] = l.itemId));
    return String(text || '')
      .split('\n')
      .map((raw) => F.parseLine(raw))
      .filter((p) => p && p.name)
      .map((p) => {
        let itemId = old[p.raw] && getItem(old[p.raw]) ? old[p.raw] : null;
        if (!itemId) itemId = itemFor(p.name).id;
        return Object.assign(p, { itemId });
      });
  }

  // ---------- maths ----------
  /** Weekly grams used of each item, from recipes on the menu and weekly extras. */
  function weeklyUse() {
    const use = {};
    const add = (lines, times) =>
      lines.forEach((l) => {
        const g = lineGrams(l, getItem(l.itemId));
        if (g > 0) use[l.itemId] = (use[l.itemId] || 0) + g * times;
      });
    food().recipes.forEach((r) => Number(r.perWeek) > 0 && add(r.lines, Number(r.perWeek)));
    add(food().extras.lines, 1);
    return use;
  }

  /** How to buy one price row given weekly use (grams). */
  function evalRow(item, row, usage) {
    const g = rowGrams(item, row);
    const price = Number(row.price);
    if (!(g > 0) || !(price > 0)) return null;
    const keepW = info(item).keepDays / 7;
    const out = { row, shopId: row.shopId, g, price, cpg: price / g, usage };
    if (!(usage > 0)) return Object.assign(out, { mode: keepW < 1.5 ? 'weekly' : 'sometimes', weekCost: 0, tripCost: price, packs: 1, intervalW: null, wasteG: 0 });
    const wpp = g / usage;
    if (keepW < 1.5) {
      const packs = Math.max(1, Math.ceil(usage / g - 1e-9));
      return Object.assign(out, { mode: 'weekly', packs, weekCost: packs * price, tripCost: packs * price, intervalW: 1, wasteG: packs * g - usage });
    }
    if (wpp < 1) {
      const packs = Math.max(1, Math.round(usage / g));
      return Object.assign(out, { mode: 'weekly', packs, weekCost: (usage / g) * price, tripCost: packs * price, intervalW: 1, wasteG: 0 });
    }
    const intervalW = Math.min(wpp, keepW);
    return Object.assign(out, { mode: 'sometimes', packs: 1, weekCost: price / intervalW, tripCost: price, intervalW, wasteG: wpp > keepW ? g - usage * keepW : 0 });
  }
  function bestRow(item, usage, shopId) {
    let best = null;
    (item.prices || []).forEach((r) => {
      if (shopId && r.shopId !== shopId) return;
      const e = evalRow(item, r, usage);
      if (!e) return;
      if (!best || (usage > 0 ? e.weekCost < best.weekCost - 1e-9 || (Math.abs(e.weekCost - best.weekCost) < 1e-9 && e.cpg < best.cpg) : e.cpg < best.cpg)) best = e;
    });
    return best;
  }
  /** Cost per gram to use for recipe costs. */
  function cpgOf(item, usage) {
    const b = bestRow(item, usage);
    return b ? b.cpg : null;
  }

  /** Recipes picked with "Shop for this" that still exist. */
  function cookRecipes() {
    return food().cook.ids.map(getRecipe).filter(Boolean);
  }
  /** Ingredients of the picked recipes, summed per item, with cupboard ticks. */
  function cookNeeds() {
    const have = new Set(food().cook.have);
    const by = {};
    const out = [];
    cookRecipes().forEach((r) =>
      r.lines.forEach((l) => {
        const item = getItem(l.itemId);
        if (!item) return;
        let n = by[item.id];
        if (!n) {
          n = by[item.id] = { item, g: 0, unknown: [], recipes: [], have: have.has(item.id) };
          out.push(n);
        }
        const g = lineGrams(l, item);
        if (g == null || (l.qty == null && !g)) n.unknown.push(l.raw);
        else n.g += g;
        if (!n.recipes.includes(r.name)) n.recipes.push(r.name);
      })
    );
    out.sort((a, b) => a.have - b.have || a.item.name.localeCompare(b.item.name));
    out.forEach((n) => (n.buy = n.have ? null : buyFor(n.item, n.g)));
    return out;
  }
  /** Cheapest way to buy at least g grams of an item, from any shop. */
  function buyFor(item, g) {
    let best = null;
    (item.prices || []).forEach((row) => {
      const rg = rowGrams(item, row);
      const price = Number(row.price);
      if (!(rg > 0) || !(price > 0)) return;
      const packs = g > 0 ? Math.max(1, Math.ceil(g / rg - 1e-9)) : 1;
      const cost = packs * price;
      if (!best || cost < best.cost - 1e-9 || (Math.abs(cost - best.cost) < 1e-9 && price / rg < best.cpg)) best = { row, shopId: row.shopId, packs, cost, g: rg, cpg: price / rg, price };
    });
    return best;
  }
  const mealName = (k) => (MEALS.find((m) => m.k === k) || { n: 'Not sorted' }).n;

  function emptyTotals() {
    const t = { grams: 0, cost: 0, vegG: 0, legumeG: 0, missingPrice: [], unknownFood: [], unknownWeight: [] };
    F.FIELDS.forEach((k) => (t[k] = 0));
    return t;
  }
  function addLine(t, line, use, times) {
    const item = getItem(line.itemId);
    if (!item) return;
    const g = lineGrams(line, item);
    if (g == null) {
      t.unknownWeight.push(line);
      return;
    }
    if (!g) return;
    const inf = info(item);
    const m = times || 1;
    t.grams += g * m;
    F.FIELDS.forEach((k) => (t[k] += (inf.per100[k] * g * m) / 100));
    if (!inf.known && g > 5) t.unknownFood.push(line);
    if ((inf.group === 'veg' && item.foodId !== 'potato') || inf.group === 'fruit') t.vegG += g * m;
    if (inf.group === 'legume') t.legumeG += g * m;
    const cpg = cpgOf(item, use[item.id] || 0);
    if (cpg == null) {
      if (g >= 3) t.missingPrice.push(line);
    } else t.cost += cpg * g * m;
  }
  function recipeTotals(r, use) {
    const t = emptyTotals();
    r.lines.forEach((l) => addLine(t, l, use || weeklyUse()));
    return t;
  }
  function perServing(t, servings) {
    const n = Math.max(1, Number(servings) || 1);
    const o = {};
    F.FIELDS.concat(['cost', 'vegG', 'legumeG', 'grams']).forEach((k) => (o[k] = t[k] / n));
    return o;
  }
  function weekTotals(use) {
    const t = emptyTotals();
    food().recipes.forEach((r) => Number(r.perWeek) > 0 && r.lines.forEach((l) => addLine(t, l, use, Number(r.perWeek))));
    food().extras.lines.forEach((l) => addLine(t, l, use, 1));
    return t;
  }
  /** Fruit and veg portions: beans count, but only once a day. */
  const portions = (vegG, legumeG, days) => (vegG + Math.min(legumeG, F.PORTION_G * (days || 1))) / F.PORTION_G;

  /** Every week or now and then: your own choice on the item, else worked out from how long it keeps. */
  function itemMode(item, b) {
    if (item.buyMode === 'weekly' || item.buyMode === 'sometimes') return item.buyMode;
    const keepW = info(item).keepDays / 7;
    return b ? b.mode : keepW < 1.5 ? 'weekly' : 'sometimes';
  }
  /** For now-and-then items: when they are next due, from the last "Bought". */
  function dueInfo(item, b) {
    if (itemMode(item, b) !== 'sometimes' || !item.lastBought) return { due: true, dueOn: '' };
    const keepW = info(item).keepDays / 7;
    const days = Math.max(7, Math.floor((b && b.intervalW ? b.intervalW : Math.min(keepW, 4)) * 7));
    const dueOn = S.addDays(item.lastBought, days);
    return { due: dueOn <= S.addDays(today(), 3), dueOn };
  }

  /** Shopping plan for the week: every used item, how and where to buy it. */
  function plan() {
    const use = weeklyUse();
    const wk = weekKey();
    const got = new Set(food().got[wk] || []);
    const rows = [];
    Object.keys(use).forEach((id) => {
      const item = getItem(id);
      if (!item) return;
      const b = bestRow(item, use[id]);
      const mode = itemMode(item, b);
      const { due, dueOn } = dueInfo(item, b);
      rows.push({ item, use: use[id], best: b, mode, due, dueOn, got: got.has(id) });
    });
    rows.sort((a, b) => a.item.name.localeCompare(b.item.name));
    const weekly = rows.filter((r) => r.mode === 'weekly');
    const sometimes = rows.filter((r) => r.mode === 'sometimes');
    const trip = rows.filter((r) => r.mode === 'weekly' || r.due);
    const avgWeek = rows.reduce((s, r) => s + (r.best ? r.best.weekCost : 0), 0);
    const tripCost = trip.reduce((s, r) => s + (r.best ? r.best.tripCost : 0), 0);
    const missing = rows.filter((r) => !r.best);
    return { use, rows, weekly, sometimes, trip, avgWeek, tripCost, missing };
  }

  // ---------- formatting ----------
  function money(n) {
    if (n == null || !isFinite(n)) return '–';
    const c = settings().currency;
    return c + (Math.abs(n) >= 100 ? Math.round(n).toLocaleString() : n.toFixed(2));
  }
  /** Amount of an item: litres for things priced by volume, else grams. */
  function fmtAmt(item, g) {
    const r = (item.prices || [])[0];
    if (g != null && r && (r.unit === 'ml' || r.unit === 'l')) {
      const ml = g / (info(item).density || 1);
      return ml >= 1000 ? (ml / 1000).toFixed(1).replace(/\.0$/, '') + ' l' : Math.round(ml) + ' ml';
    }
    return fmtG(g);
  }
  function fmtG(g) {
    if (g == null) return '?';
    if (g >= 1000) return (g / 1000).toFixed(g >= 10000 ? 0 : 1).replace(/\.0$/, '') + ' kg';
    return (g >= 10 ? Math.round(g) : Math.round(g * 10) / 10) + ' g';
  }
  const fmt = (n, d) => (n == null || !isFinite(n) ? '–' : Number(n).toFixed(d || 0));
  const sizeText = (row) => {
    const n = Number(row.size);
    const num = fmt(n, n % 1 ? (n < 1 ? 2 : 1) : 0);
    return row.unit === 'pcs' ? `${num} piece${n === 1 ? '' : 's'}` : `${num} ${row.unit}`;
  };
  function keepText(d) {
    if (d <= 5) return 'a few days';
    if (d <= 10) return 'about a week';
    if (d <= 25) return 'two to three weeks';
    if (d <= 75) return 'a month or two';
    if (d <= 200) return 'months';
    return 'a year or more';
  }
  function everyText(w) {
    if (w == null) return '';
    if (w < 1.5) return 'every week or so';
    if (w < 6) return `every ${Math.round(w)} weeks`;
    if (w < 40) return `every ${Math.round(w / 4.33)} month${Math.round(w / 4.33) === 1 ? '' : 's'}`;
    return 'about once a year';
  }
  function perKg(item, b) {
    if (!b) return '';
    const u = info(item);
    const unit = b.row.unit === 'ml' || b.row.unit === 'l' ? 'L' : b.row.unit === 'pcs' ? 'each' : 'kg';
    if (unit === 'each') return `${money(b.price / Number(b.row.size))} each`;
    const per = unit === 'L' ? (b.cpg * 1000 * u.density) : b.cpg * 1000;
    return `${money(per)}/${unit}`;
  }
  const perWeekText = (n) => (n >= 1 ? `${fmt(n, n % 1 ? 1 : 0)}× a week` : n === 0.5 ? 'every 2 weeks' : n === 0.25 ? 'once a month' : n > 0 ? `${fmt(n, 2)}× a week` : 'not on the menu');

  // ---------- page ----------
  function renderPage() {
    food();
    ui.formShown = null;
    const p = plan();
    let html = '<div class="food-page">';
    html += `<div class="hl-head fd-head">
      <div><h2>Food</h2><p class="muted">Your recipes, what a week of them costs, what to buy and where.</p></div>
      <div class="segmented" role="tablist">
        ${[['recipes', 'Recipes'], ['shop', 'Shopping list'], ['meals', 'Meals']].map(([k, n]) => `<button class="${ui.tab === k ? 'on' : ''}" data-fd="tab" data-tab="${k}" role="tab" aria-selected="${ui.tab === k}">${n}</button>`).join('')}
      </div>
    </div>`;
    if (ui.tab === 'meals' && window.Links) return html + Links.mealsTab() + '</div>';
    html += summary(p);
    if (ui.tab === 'shop') html += renderShop(p);
    else html += renderRecipes(p);
    return html + '</div>';
  }

  function summary(p) {
    const st = settings();
    const f = food();
    if (!f.recipes.length && !f.extras.lines.length) return '';
    const t = weekTotals(p.use);
    const days = 7 * st.people;
    const kcalDay = t.kcal / days;
    const vegDay = portions(t.vegG / st.people, t.legumeG / st.people, 7) / 7;
    const budget = st.budget;
    const pct = budget ? Math.min(100, (p.avgWeek / budget) * 100) : 0;
    const over = budget && p.avgWeek > budget;
    const tile = (label, value, sub, cls) => `<div class="fd-stat ${cls || ''}"><span class="fd-stat-label">${label}</span><b>${value}</b><span class="muted">${sub}</span></div>`;
    return `<section class="card fd-summary">
      ${tile('Food per week', money(p.avgWeek), p.missing.length ? `${p.missing.length} item${p.missing.length === 1 ? '' : 's'} without a price` : `${money(p.avgWeek * 52 / 12)} a month`)}
      ${tile('This week’s shop', money(p.tripCost), `${p.trip.length} thing${p.trip.length === 1 ? '' : 's'} to buy`)}
      ${tile('Energy', `${fmt(kcalDay)} kcal`, `a day per person · goal ${st.kcal}`, kcalDay < st.kcal * 0.6 ? 'fd-low' : '')}
      ${tile('Fruit and veg', `${fmt(vegDay, 1)} portions`, 'a day per person · aim for 5+', vegDay >= 5 ? 'fd-good' : vegDay < 3 ? 'fd-low' : '')}
      ${budget ? `<div class="fd-budget ${over ? 'over' : ''}"><div class="fd-budget-bar"><i style="width:${pct}%"></i></div><span>${over ? `${money(p.avgWeek - budget)} over` : `${money(budget - p.avgWeek)} under`} your ${money(budget)} weekly budget</span></div>` : ''}
    </section>`;
  }

  // ---------- recipes tab ----------
  function renderRecipes(p) {
    const f = food();
    let html = '';
    if (ui.editRecipe) html += recipeForm(ui.editRecipe === 'new' ? null : getRecipe(ui.editRecipe));
    else html += `<div class="button-row fd-actions"><button class="primary-btn" data-fd="recipe-new">Add a recipe</button>${f.recipes.length ? '' : '<button class="secondary-btn" data-fd="examples">Add three example recipes</button>'}</div>`;
    if (!f.recipes.length && !ui.editRecipe) {
      html += `<section class="card fd-empty"><h3>How it works</h3>
        <ol>
          <li>Add a recipe: paste the ingredient list, one per line, like “400 g firm tofu” or “2 onions”. Calories come from a built-in food table.</li>
          <li>Say how many times a week you make it. Calories per day and the weekly amounts follow from that.</li>
          <li>In the <b>Shopping list</b>, add your shops and type what things cost there. The app works out the weekly cost, which shop is cheapest, and which things you only need to buy now and then.</li>
        </ol></section>`;
    }
    const sorted = f.recipes
      .filter((r) => ui.editRecipe !== r.id)
      .sort((a, b) => (Number(b.perWeek) > 0) - (Number(a.perWeek) > 0) || a.name.localeCompare(b.name));
    if (f.cook.ids.length) html += cookBar();
    MEALS.concat([{ k: '', n: 'Not sorted' }]).forEach((m) => {
      const list = sorted.filter((r) => (MEALS.some((x) => x.k === r.meal) ? r.meal : '') === m.k);
      if (!list.length && (!m.k || !f.recipes.length)) return;
      html += mealSection(m, list, p.use);
    });
    html += extrasCard(p.use);
    if (f.recipes.length || f.extras.lines.length) html += nutritionCard(p.use);
    return html;
  }

  /** One meal (breakfast, lunch, dinner): folds away, and shows a few recipes until "Show more". */
  function mealSection(m, list, use) {
    const key = m.k || 'none';
    const folded = !!ui.fold[key];
    const onMenu = list.filter((r) => Number(r.perWeek) > 0).length;
    let html = `<section class="fd-meal ${folded ? 'fd-folded' : ''}" data-meal="${key}">
      <button class="fd-meal-head" data-fd="meal-fold" data-meal="${key}" aria-expanded="${!folded}">
        <span class="fd-caret" aria-hidden="true">${folded ? '▸' : '▾'}</span><h3>${m.n}</h3>
        <span class="muted">${list.length ? `${list.length} recipe${list.length === 1 ? '' : 's'}${onMenu ? ` · ${onMenu} on the menu` : ''}` : 'no recipes yet'}</span>
        ${list.length ? `<span class="fd-meal-more">${folded ? `Show ${list.length === 1 ? 'recipe' : `all ${list.length}`}` : 'Hide'}</span>` : ''}
      </button>`;
    if (folded) return html + '</section>';
    if (!list.length) return html + `<p class="muted fd-meal-empty">Pick “${m.n}” when you add or edit a recipe.</p></section>`;
    // Every recipe of the meal shows when the heading is open: a hidden "show more" cut-off made moved recipes look lost.
    html += '<div class="fd-recipes">' + list.map((r) => recipeCard(r, use)).join('') + '</div>';
    return html + '</section>';
  }

  /** Strip on the recipes tab naming what you are shopping for. */
  function cookBar() {
    const rs = cookRecipes();
    if (!rs.length) return '';
    const left = cookNeeds().filter((n) => !n.have).length;
    return `<div class="fd-cookbar"><span>Shopping for <b>${rs.map((r) => esc(r.name)).join(', ')}</b> · ${left} ingredient${left === 1 ? '' : 's'} to get</span>
      <button class="secondary-btn" data-fd="tab" data-tab="shop">Open shopping list</button><button class="text-btn" data-fd="cook-clear">Clear</button></div>`;
  }

  function badges(ps) {
    const out = [];
    const vp = portions(ps.vegG, ps.legumeG, 1);
    if (vp >= 2) out.push(['good', `${fmt(vp, 1)} veg portions`]);
    if (ps.protein >= 20) out.push(['good', 'Good protein']);
    if (ps.fibre >= 8) out.push(['good', 'High fibre']);
    if (ps.salt > F.DAILY.salt * 0.3) out.push(['bad', `High salt ${fmt(ps.salt, 1)} g`]);
    if (ps.satfat > F.DAILY.satfat * 0.3) out.push(['bad', `High sat fat ${fmt(ps.satfat)} g`]);
    if (ps.sugar > F.DAILY.sugar * 0.3) out.push(['bad', `High sugar ${fmt(ps.sugar)} g`]);
    if (vp < 1 && ps.kcal > 300) out.push(['mid', 'Little veg']);
    return out.map(([c, t]) => `<span class="fd-badge fd-${c}">${esc(t)}</span>`).join('');
  }

  function recipeCard(r, use) {
    const t = recipeTotals(r, use);
    const ps = perServing(t, r.servings);
    const open = !!ui.open[r.id];
    const pw = Number(r.perWeek) || 0;
    const warn = t.missingPrice.length || t.unknownFood.length || t.unknownWeight.length;
    const cooking = food().cook.ids.includes(r.id);
    let html = `<section class="card fd-recipe ${ui.flash === r.id ? 'fd-flash' : ''} ${pw > 0 ? '' : 'fd-off'} ${open ? 'fd-open' : ''} ${cooking ? 'fd-cooking' : ''}">
      <header class="fd-recipe-head">
        <div><h3>${esc(r.name)}</h3><p class="card-sub">Makes ${r.servings} serving${Number(r.servings) === 1 ? '' : 's'} · ${perWeekText(pw)}</p></div>
        <div class="fd-perweek" aria-label="Times a week">
          <button class="small-btn" data-fd="perweek" data-id="${r.id}" data-step="-1" aria-label="Less often" ${pw <= 0 ? 'disabled' : ''}>−</button>
          <span>${pw >= 1 ? fmt(pw, pw % 1 ? 1 : 0) + '×' : pw > 0 ? fmt(pw, 2) + '×' : 'off'}<small>a week</small></span>
          <button class="small-btn" data-fd="perweek" data-id="${r.id}" data-step="1" aria-label="More often">+</button>
        </div>
      </header>
      <div class="fd-per">
        <div><b>${fmt(ps.kcal)}</b><span>kcal</span></div>
        <div><b>${fmt(ps.protein)} g</b><span>protein</span></div>
        <div><b>${fmt(ps.fibre, 1)} g</b><span>fibre</span></div>
        <div><b>${t.cost ? money(ps.cost) : '–'}</b><span>a serving${t.missingPrice.length && t.cost ? '*' : ''}</span></div>
      </div>
      <div class="fd-badges">${badges(ps)}</div>
      ${buyLine(r, use)}
      ${warn ? `<p class="hint fd-warn">${[t.missingPrice.length ? `${t.missingPrice.length} without a price` : '', t.unknownFood.length ? `${t.unknownFood.length} not in the food table` : '', t.unknownWeight.length ? `${t.unknownWeight.length} with no weight` : ''].filter(Boolean).join(' · ')}. <button class="link-btn" data-fd="toggle" data-id="${r.id}">${open ? 'Hide' : 'See which'}</button></p>` : ''}
      <div class="button-row fd-recipe-tools">
        <button class="${cooking ? 'primary-btn' : 'secondary-btn'} fd-cook-btn" data-fd="cook" data-id="${r.id}" aria-pressed="${cooking}">${cooking ? '✓ On shopping list' : 'Shop for this'}</button>
        <button class="text-btn" data-fd="toggle" data-id="${r.id}">${open ? 'Hide ingredients' : 'Ingredients'}</button>
        <button class="text-btn" data-fd="recipe-edit" data-id="${r.id}">Edit</button>
        <button class="text-btn" data-fd="recipe-copy" data-id="${r.id}">Duplicate</button>
        <button class="text-btn danger" data-fd="recipe-del" data-id="${r.id}">Delete</button>
      </div>`;
    if (open) html += linesTable(r.lines, use, Number(r.servings) || 1) + (r.method ? `<div class="fd-method"><h4>Method</h4><p>${esc(r.method).replace(/\n/g, '<br>')}</p></div>` : '') + swapList(r.lines);
    return html + '</section>';
  }

  /** "Every week 4 · Now and then 3 (1 due)" on a recipe card; opens the ingredients to change them. */
  function buyLine(r, use) {
    const seen = {};
    let wk = 0;
    let nt = 0;
    let due = 0;
    r.lines.forEach((l) => {
      const item = getItem(l.itemId);
      if (!item || seen[item.id]) return;
      seen[item.id] = 1;
      const b = bestRow(item, use[item.id] || 0);
      if (itemMode(item, b) === 'weekly') wk++;
      else {
        nt++;
        if (dueInfo(item, b).due) due++;
      }
    });
    if (!wk && !nt) return '';
    return `<p class="fd-buyline"><button class="link-btn" data-fd="toggle" data-id="${r.id}" title="Change in the ingredients"><span class="fd-mode fd-mode-weekly">Every week ${wk}</span> <span class="fd-mode fd-mode-sometimes">Now and then ${nt}${nt ? ` · ${due} due` : ''}</span></button></p>`;
  }

  /** Every week / Now and then switch for one ingredient (plus Bought for now-and-then). */
  function modeSwitch(item, use) {
    const b = bestRow(item, use[item.id] || 0);
    const mode = itemMode(item, b);
    const auto = !item.buyMode;
    const d = dueInfo(item, b);
    const btn = (k, n) => `<button class="${mode === k ? 'on' : ''}" data-fd="buymode" data-id="${item.id}" data-mode="${k}" aria-pressed="${mode === k}" title="${mode === k && auto ? 'Worked out from how long it keeps; click to keep it this way' : ''}">${n}</button>`;
    let html = `<span class="segmented small fd-modesw">${btn('weekly', 'Every week')}${btn('sometimes', 'Now and then')}</span>`;
    if (mode === 'sometimes') html += ` <button class="small-btn" data-fd="bought" data-id="${item.id}">${item.lastBought === today() ? 'Bought today' : 'Bought'}</button><span class="muted fd-small fd-due"> ${item.lastBought ? (d.due ? 'due now' : `next around ${fmtDate(d.dueOn)}`) : 'due'}</span>`;
    return html;
  }

  function linesTable(lines, use, servings) {
    const rows = lines
      .map((l) => {
        const item = getItem(l.itemId);
        const g = item ? lineGrams(l, item) : null;
        const inf = item ? info(item) : null;
        const kcal = g != null && inf ? (inf.per100.kcal * g) / 100 : null;
        const cpg = item ? cpgOf(item, use[item.id] || 0) : null;
        const flags = [];
        if (!item) flags.push('not linked');
        else {
          if (g == null) flags.push(`no weight for one ${l.unit || 'piece'}`);
          if (!inf.known && g) flags.push('not in food table');
          if (cpg == null && g >= 3) flags.push('no price');
        }
        return `<tr>
          <td>${esc(l.raw)}${l.qty == null ? ' <span class="muted">(no amount)</span>' : ''}</td>
          <td>${item ? `<button class="link-btn" data-fd="item-open" data-id="${item.id}">${esc(item.name)}</button>` : '–'}</td>
          <td class="num">${g == null ? '?' : fmtG(g)}</td>
          <td class="num">${kcal == null ? '–' : fmt(kcal)}</td>
          <td class="num">${cpg != null && g != null ? money(cpg * g) : item && g >= 3 ? `<button class="small-btn" data-fd="item-edit" data-id="${item.id}">Add price</button>` : '–'}</td>
          <td class="fd-buycol">${item ? modeSwitch(item, use) : ''}</td>
          <td>${flags.filter((x) => x !== 'no price').map((x) => `<span class="fd-flag">${esc(x)}</span>`).join(' ')}</td></tr>`;
      })
      .join('');
    return `<div class="fd-table-wrap"><table class="fd-table"><thead><tr><th>As written</th><th>Counts as</th><th class="num">Weight</th><th class="num">kcal</th><th class="num">Cost</th><th>Buy</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="hint">Click an ingredient to set its price, weight per piece or nutrition. <b>Every week</b> or <b>Now and then</b> says how you buy it; press <b>Bought</b> on now-and-then things so the app knows when they are due again. Whole recipe: ${servings} serving${servings === 1 ? '' : 's'}.</p>`;
  }

  function swapList(lines) {
    const seen = {};
    const out = [];
    lines.forEach((l) => {
      const item = getItem(l.itemId);
      const sw = item && F.SWAPS[item.foodId];
      if (sw && !seen[item.foodId]) {
        seen[item.foodId] = 1;
        out.push(`<li><b>${esc(item.name)} → ${esc(sw.to)}</b><span class="muted">${esc(sw.why)}</span></li>`);
      }
    });
    return out.length ? `<div class="fd-swaps"><h4>Healthier, often cheaper</h4><ul>${out.join('')}</ul></div>` : '';
  }

  function recipeForm(r) {
    const pw = r ? Number(r.perWeek) : 1;
    const opts = [0, 0.25, 0.5, 1, 2, 3, 4, 5, 6, 7, 10, 14];
    if (!opts.includes(pw)) opts.push(pw);
    opts.sort((a, b) => a - b);
    return `<section class="card fd-form-card">
      <header class="card-head"><h3>${r ? 'Edit recipe' : 'New recipe'}</h3><p class="card-sub">One ingredient per line, with the amount first: “400 g firm tofu”, “2 onions”, “1 tbsp olive oil”, “1 can chopped tomatoes”.</p></header>
      <form data-fd-form="recipe" data-id="${r ? r.id : ''}">
        <div class="row">
          <label class="field fd-grow"><span>Name</span><input name="name" required value="${esc(r ? r.name : '')}" placeholder="Chickpea and vegetable curry"></label>
          <label class="field"><span>Meal</span><select name="meal"><option value="">Not sorted</option>${MEALS.map((m) => `<option value="${m.k}" ${(r ? r.meal : ui.newMeal) === m.k ? 'selected' : ''}>${m.n}</option>`).join('')}</select></label>
          <label class="field"><span>Servings it makes</span><input name="servings" type="number" min="1" step="1" value="${r ? r.servings : 4}"></label>
          <label class="field"><span>How often you make it</span><select name="perWeek">${opts.map((o) => `<option value="${o}" ${o === pw ? 'selected' : ''}>${perWeekText(o)}</option>`).join('')}</select></label>
        </div>
        <label class="field"><span>Ingredients</span><textarea name="lines" rows="10" required placeholder="400 g firm tofu\n1 onion\n2 cloves garlic\n1 tbsp curry powder\n1 can chopped tomatoes\n200 ml coconut milk\n1 cup rice">${esc(r ? r.lines.map((l) => l.raw).join('\n') : '')}</textarea></label>
        <label class="field"><span>Method <span class="muted">(optional)</span></span><textarea name="method" rows="3">${esc(r ? r.method || '' : '')}</textarea></label>
        <div class="button-row"><button class="primary-btn" type="submit">Save recipe</button><button class="text-btn" type="button" data-fd="recipe-cancel">Cancel</button></div>
      </form></section>`;
  }

  function extrasCard(use) {
    const ex = food().extras;
    if (ui.editExtras) {
      return `<section class="card fd-form-card"><header class="card-head"><h3>Every week, outside recipes</h3><p class="card-sub">Breakfast, snacks and drinks you buy each week, one per line with the weekly amount: “2 l milk”, “7 bananas”, “500 g oats”.</p></header>
        <form data-fd-form="extras"><label class="field"><span>Each week</span><textarea name="lines" rows="7" placeholder="2 l milk\n7 bananas\n1 loaf wholemeal bread\n500 g yoghurt">${esc(ex.lines.map((l) => l.raw).join('\n'))}</textarea></label>
        <div class="button-row"><button class="primary-btn" type="submit">Save</button><button class="text-btn" type="button" data-fd="extras-cancel">Cancel</button></div></form></section>`;
    }
    const t = emptyTotals();
    ex.lines.forEach((l) => addLine(t, l, use, 1));
    return `<section class="card fd-extras"><header class="card-head card-head-row"><div><h3>Every week, outside recipes</h3><p class="card-sub">${ex.lines.length ? `${ex.lines.length} thing${ex.lines.length === 1 ? '' : 's'} · ${fmt(t.kcal / 7)} kcal a day · ${t.cost ? money(t.cost) + ' a week' : 'no prices yet'}` : 'Breakfast, snacks, milk, fruit: things you buy every week that are not in a recipe.'}</p></div>
      <button class="secondary-btn" data-fd="extras-edit">${ex.lines.length ? 'Edit' : 'Add'}</button></header>
      ${ex.lines.length ? `<p class="fd-extras-list">${ex.lines.map((l) => esc(l.raw)).join(' · ')}</p>` : ''}</section>`;
  }

  function nutritionCard(use) {
    const st = settings();
    const picked = cookRecipes();
    const day = {};
    let veg;
    if (picked.length) {
      // The recipes picked with "Shop for this" make the day: one serving of each.
      const d = emptyTotals();
      picked.forEach((r) => {
        const ps = perServing(recipeTotals(r, use), r.servings);
        F.FIELDS.concat(['vegG', 'legumeG']).forEach((k) => (d[k] += ps[k] || 0));
      });
      F.FIELDS.forEach((k) => (day[k] = d[k]));
      veg = portions(d.vegG, d.legumeG, 1);
    } else {
      const t = weekTotals(use);
      const n = 7 * st.people;
      F.FIELDS.forEach((k) => (day[k] = t[k] / n));
      veg = portions(t.vegG / st.people, t.legumeG / st.people, 7) / 7;
    }
    const bar = (label, val, goal, unit, kind) => {
      const pct = goal ? Math.min(100, (val / goal) * 100) : 0;
      const cls = kind === 'max' ? (val > goal ? 'bad' : 'good') : val >= goal ? 'good' : val >= goal * 0.6 ? 'mid' : 'low';
      return `<div class="fd-nbar"><span class="fd-nlabel">${label}</span><div class="fd-ntrack"><i class="fd-${cls}" style="width:${pct}%"></i></div><span class="fd-nval">${fmt(val, unit === 'g' && val < 10 ? 1 : 0)}${unit ? ' ' + unit : ''} <span class="muted">${kind === 'max' ? 'of max' : 'of'} ${goal}${unit ? ' ' + unit : ''}</span></span></div>`;
    };
    const meals = food().recipes.reduce((s, r) => s + (Number(r.perWeek) || 0) * (Number(r.servings) || 1), 0) / st.people;
    const sub = picked.length
      ? `One serving each of ${picked.map((r) => esc(r.name)).join(', ')}: the recipes you picked with “Shop for this”. Guides are general adult reference intakes, not medical advice.`
      : `${fmt(meals, meals % 1 ? 1 : 0)} recipe servings a week each, plus the weekly extras, shared by ${st.people} ${st.people === 1 ? 'person' : 'people'}. Pick recipes with “Shop for this” to see just those as a day. Guides are general adult reference intakes, not medical advice.`;
    return `<section class="card fd-nutrition"><header class="card-head card-head-row"><div><h3>${picked.length ? 'A day of your picked meals, per person' : 'A day of this menu, per person'}</h3>
      <p class="card-sub">${sub}</p></div>
      <label class="fd-inline" ${picked.length ? 'hidden' : ''}>People eating <select data-fd-change="people">${[1, 2, 3, 4, 5, 6, 7, 8].map((x) => `<option ${x === st.people ? 'selected' : ''}>${x}</option>`).join('')}</select></label></header>
      ${bar('Energy', day.kcal, st.kcal, 'kcal', 'min')}
      ${bar('Fruit and veg', veg, 5, 'portions', 'min')}
      ${bar('Protein', day.protein, F.DAILY.protein, 'g', 'min')}
      ${bar('Fibre', day.fibre, F.DAILY.fibre, 'g', 'min')}
      ${bar('Saturated fat', day.satfat, F.DAILY.satfat, 'g', 'max')}
      ${bar('Sugars', day.sugar, F.DAILY.sugar, 'g', 'max')}
      ${bar('Salt', day.salt, F.DAILY.salt, 'g', 'max')}
    </section>`;
  }

  // ---------- shopping tab ----------
  function renderShop(p) {
    let html = cookCard(p);
    html += amenitiesCard();
    html += pricesSection(p);
    return html;
  }

  // ---------- amenities (from the Money page) ----------
  /** Amenities from Money (toothpaste, moisturiser…) with their stock state. */
  function amenities() {
    const m = S.getState().money;
    return m && Array.isArray(m.bills) ? m.bills.filter((b) => b.kind === 'care') : [];
  }
  function amenitiesCard() {
    const all = amenities();
    const buy = all.filter((b) => b.stock === 'buy');
    const low = all.filter((b) => b.stock === 'low');
    if (!buy.length && !low.length) return '';
    const ms = S.getState().money.settings;
    const cur = (ms && ms.currency) || settings().currency;
    const cost = (b) => (Number(b.amount) > 0 ? `${cur}${Number(b.amount).toFixed(2)}` : '–');
    const total = buy.reduce((t, b) => t + (Number(b.amount) || 0), 0);
    let html = `<section class="card fd-list fd-amen"><header class="card-head card-head-row"><div><h3>Amenities</h3><p class="card-sub">Marked “Buy more” on the Money page. Tick when bought and it goes back to Full.</p></div>${total ? `<b class="fd-total">${cur}${total.toFixed(2)}</b>` : ''}</header>`;
    if (buy.length) {
      html += '<ul class="fd-buy">' + buy.map((b) => `<li class="fd-hl">
        <label class="fd-check" title="Bought"><input type="checkbox" data-fd-change="amen-bought" data-id="${b.id}" aria-label="Bought ${esc(b.name)}"><span></span></label>
        <div class="fd-buy-main"><span class="fd-buy-name">${esc(b.name)}</span><span class="muted">usually ${cost(b)}</span></div>
        <b class="num">${cost(b)}</b></li>`).join('') + '</ul>';
    } else html += '<p class="muted">Nothing marked “Buy more”.</p>';
    if (low.length) html += `<p class="hint fd-amen-low">Running low: ${low.map((b) => `<button class="fd-chip" data-fd="amen-buy" data-id="${b.id}" title="Add to the list">${esc(b.name)} +</button>`).join(' ')}</p>`;
    return html + '</section>';
  }

  function cookMap() {
    const m = {};
    cookNeeds().forEach((n) => (m[n.item.id] = n));
    return m;
  }
  const needAmt = (n) => (n.g > 0 ? fmtAmt(n.item, n.g) : '') + (n.unknown.length ? `${n.g > 0 ? ' + ' : ''}${n.unknown.map(esc).join(', ')}` : '');

  /** Shopping list: the picked recipes' ingredients. Tick what is in the cupboard; the rest shows its price and shop. */
  function cookCard(p) {
    const rs = cookRecipes();
    if (!rs.length) {
      return `<section class="card fd-cook fd-cook-empty"><header class="card-head"><h3>Shopping list</h3>
        <p class="card-sub">Press <b>Shop for this</b> on a recipe and its ingredients appear here. Tick what is already in your cupboard; the rest shows its price and the cheapest shop.</p></header>
        <button class="secondary-btn" data-fd="tab" data-tab="recipes">Pick recipes</button></section>`;
    }
    const needs = cookNeeds();
    const left = needs.filter((n) => !n.have);
    let html = `<section class="card fd-cook" id="fd-cook"><header class="card-head card-head-row"><div><h3>Shopping list</h3>
      <div class="fd-chips fd-cook-chips">${rs.map((r) => `<span class="fd-chip fd-pick">${esc(r.name)}<button class="fd-x" data-fd="cook" data-id="${r.id}" aria-label="Stop shopping for ${esc(r.name)}">×</button></span>`).join('')}</div>
      <p class="card-sub">Tick what is already in your cupboard. The rest shows the cheapest shop for the amount you need; click <b>Price</b> to add or change prices.</p></div>
      <button class="text-btn" data-fd="cook-clear">Clear</button></header>`;
    if (!needs.length) return html + '<p class="muted">These recipes have no linked ingredients yet.</p></section>';
    html += '<ul class="fd-buy fd-cook-list">';
    needs.forEach((n) => {
      if (ui.editItem === n.item.id) {
        ui.formShown = n.item.id;
        html += `<li class="fd-edit-li">${itemForm(n.item)}</li>`;
        return;
      }
      const b = bestRow(n.item, p.use[n.item.id] || 0);
      const mode = itemMode(n.item, b);
      const where = n.have ? 'In your cupboard' : n.buy ? `${esc(shopName(n.buy.shopId))} · ${n.buy.packs > 1 ? n.buy.packs + ' × ' : ''}${esc(sizeText(n.buy.row))} · ${perKg(n.item, n.buy)}` : 'No price yet';
      html += `<li class="fd-hl ${n.have ? 'fd-have' : ''}">
        <label class="fd-check" title="In my cupboard"><input type="checkbox" data-fd-change="have" data-id="${n.item.id}" ${n.have ? 'checked' : ''} aria-label="${esc(n.item.name)} is in my cupboard"><span></span></label>
        <div class="fd-buy-main"><span class="fd-buy-name">${esc(n.item.name)} <span class="fd-mode fd-mode-${mode}">${mode === 'weekly' ? 'Every week' : 'Now and then'}</span></span>
          <span class="muted">Need ${needAmt(n) || 'some'}${rs.length > 1 ? ` · ${esc(n.recipes.join(', '))}` : ''}</span>
          <span class="muted fd-where">${where}</span></div>
        <button class="small-btn" data-fd="item-edit" data-id="${n.item.id}">${(n.item.prices || []).length ? 'Price' : 'Add price'}</button>
        <b class="num">${n.have ? '' : n.buy ? money(n.buy.cost) : '–'}</b></li>`;
    });
    html += '</ul>';
    const shops = {};
    let total = 0;
    let noPrice = 0;
    left.forEach((n) => {
      if (!n.buy) return noPrice++;
      total += n.buy.cost;
      shops[n.buy.shopId] = (shops[n.buy.shopId] || 0) + n.buy.cost;
    });
    const split = Object.keys(shops).map((sid) => `${esc(shopName(sid))} ${money(shops[sid])}`).join(' · ');
    html += `<div class="fd-cook-foot"><span>${left.length ? `<b>${left.length}</b> to buy${total ? ` · <b>${money(total)}</b>` : ''}${split && Object.keys(shops).length > 1 ? ` <span class="muted">(${split})</span>` : split ? ` <span class="muted">at ${split.replace(/ [^ ]+$/, '')}</span>` : ''}${noPrice ? ` · ${noPrice} without a price` : ''}` : '<b>All in the cupboard.</b> Nothing to buy.'}</span></div>`;
    return html + '</section>';
  }

  function fmtDate(k) {
    return S.parseKey(k).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }

  // ---------- prices (part of the shopping list) ----------
  function pricesSection(p) {
    const st = settings();
    let html = '';
    // Prices are edited on the shopping list row; an ingredient opened from a recipe that is not picked gets its own card.
    const it = ui.editItem && ui.formShown !== ui.editItem ? getItem(ui.editItem) : null;
    if (it) html += `<section class="card fd-cook fd-price-card"><header class="card-head"><h3>Price for ${esc(it.name)}</h3></header>${itemForm(it)}</section>`;
    html += `<section class="card fd-settings"><header class="card-head"><h3>Settings</h3></header>
      <form data-fd-form="settings"><div class="row">
        <label class="field"><span>Currency sign</span><input name="currency" value="${esc(st.currency)}" maxlength="5"></label>
        <label class="field"><span>People eating</span><input name="people" type="number" min="1" max="20" value="${st.people}"></label>
        <label class="field"><span>Weekly food budget <span class="muted">(optional)</span></span><input name="budget" type="number" min="0" step="1" value="${st.budget || ''}"></label>
        <label class="field"><span>Calories a day per person</span><input name="kcal" type="number" min="800" max="6000" step="50" value="${st.kcalSet ? st.kcal : ''}" placeholder="${defaultKcal()}"></label>
      </div><div class="button-row"><button class="secondary-btn" type="submit">Save</button></div>
      <p class="hint">The calorie goal defaults to 2,000 (2,500 if your Health profile says male). Food data is part of your backup in Settings.</p></form></section>`;
    return html;
  }

  function itemForm(it) {
    const inf = info(it);
    const b = inf.builtin;
    const shops = food().shops;
    // Meat and fish stay in the table so old lines still match, but are not offered.
    const foods = F.FOODS.filter((x) => (x.group !== 'meat' && x.group !== 'fish') || x.id === it.foodId).sort((x, y) => x.name.localeCompare(y.name));
    const keepOpts = KEEPS.slice();
    if (!keepOpts.some((k) => k.d === inf.keepDays)) keepOpts.push({ d: inf.keepDays, n: keepText(inf.keepDays) });
    const prices = (it.prices || []).concat([{ id: '', shopId: shops[0] ? shops[0].id : '', price: '', size: '', unit: 'g' }]);
    const field = (k) => {
      const v = it.custom && it.custom[k] != null && it.custom[k] !== '' ? it.custom[k] : '';
      return `<label class="field"><span>${F.NUTRIENTS[k].name} (${F.NUTRIENTS[k].unit})</span><input name="n_${k}" type="number" step="any" min="0" value="${esc(v)}" placeholder="${b ? b.per100[k] : ''}"></label>`;
    };
    return `<form class="fd-item-form" data-fd-form="item" data-id="${it.id}">
      <div class="row">
        <label class="field fd-grow"><span>Name</span><input name="name" value="${esc(it.name)}" required></label>
        <label class="field fd-grow"><span>Nutrition from</span><select name="foodId"><option value="">Not in the list (type it below)</option>${foods.map((x) => `<option value="${x.id}" ${x.id === it.foodId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
        <label class="field"><span>Keeps for</span><select name="keepDays">${keepOpts.map((k) => `<option value="${k.d}" ${k.d === inf.keepDays ? 'selected' : ''}>${esc(k.n)}</option>`).join('')}</select></label>
        <label class="field"><span>One piece weighs (g)</span><input name="each" type="number" min="0" step="any" value="${esc(it.each || '')}" placeholder="${b && b.each ? b.each : ''}"></label>
      </div>
      <fieldset class="fd-prices"><legend>Prices <span class="muted">(the price on the shelf and the pack size; add a row for each shop or pack size)</span></legend>
        <datalist id="fd-shop-names">${shops.map((s) => `<option value="${esc(s.name)}">`).join('')}</datalist>
        <div class="fd-price-rows">${prices
          .map(
            (r, i) => `<div class="fd-price-row" data-row="${i}">
          <input name="p_shopname_${i}" class="fd-shopname" list="fd-shop-names" value="${esc(r.id ? shopName(r.shopId) : shops.length === 1 ? shops[0].name : '')}" placeholder="Shop, e.g. Aldi" aria-label="Shop" autocomplete="off">
          <span class="fd-cur">${esc(settings().currency)}</span><input name="p_price_${i}" type="number" step="0.01" min="0" value="${esc(r.price)}" placeholder="Price" aria-label="Price">
          <span>for</span><input name="p_size_${i}" type="number" step="any" min="0" value="${esc(r.size)}" placeholder="Size" aria-label="Pack size">
          <select name="p_unit_${i}" aria-label="Unit">${F.PACK_UNITS.map((u) => `<option value="${u}" ${u === r.unit ? 'selected' : ''}>${u === 'pcs' ? 'pieces' : u}</option>`).join('')}</select>
          ${r.id ? `<label class="fd-del-price"><input type="checkbox" name="p_del_${i}"> remove</label>` : '<span class="muted fd-small">new</span>'}
          <input type="hidden" name="p_id_${i}" value="${r.id || ''}"></div>`
          )
          .join('')}</div>
        <input type="hidden" name="p_count" value="${prices.length}">
        <a class="link-btn fd-small" href="https://www.google.com/search?q=${encodeURIComponent(it.name + ' price ' + shops.map((s) => s.name).slice(0, 3).join(' '))}" target="_blank" rel="noopener">Look up prices online</a>
      </fieldset>
      <details class="fd-nutri" ${inf.known ? '' : 'open'}><summary>Nutrition per 100 g ${b ? '<span class="muted">(blank = built-in value shown in grey)</span>' : ''}</summary>
        <div class="fd-nutri-grid">${F.FIELDS.map(field).join('')}
        <label class="field"><span>Food group</span><select name="group">${Object.keys(F.GROUPS).map((g) => `<option value="${g}" ${g === inf.group ? 'selected' : ''}>${F.GROUPS[g]}</option>`).join('')}</select></label></div>
        <p class="hint"><button class="link-btn" type="button" data-fd="off-lookup" data-id="${it.id}">Fill from Open Food Facts</button> <span class="fd-off-status muted"></span></p>
      </details>
      <div class="button-row"><button class="primary-btn" type="submit">Save</button><button class="text-btn" type="button" data-fd="item-cancel">Cancel</button><button class="text-btn danger" type="button" data-fd="item-del" data-id="${it.id}">Delete ingredient</button></div>
    </form>`;
  }

  // ---------- actions ----------
  function rerender() {
    const main = document.getElementById('main');
    if (main && main.querySelector('.food-page')) main.innerHTML = renderPage();
  }
  function save() {
    S.saveNow(); // app re-renders on save
  }
  function toast(msg) {
    let el = document.querySelector('.toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => el.classList.remove('show'), 3200);
  }

  function handleClick(el) {
    const a = el.dataset.fd;
    const id = el.dataset.id;
    const f = food();
    switch (a) {
      case 'tab':
        ui.tab = el.dataset.tab;
        ui.editItem = null;
        keepUi();
        rerender();
        window.scrollTo(0, 0);
        break;
      case 'recipe-new':
        ui.editRecipe = 'new';
        rerender();
        focusFirst('[data-fd-form="recipe"] input[name="name"]');
        break;
      case 'recipe-edit':
        ui.editRecipe = id;
        ui.tab = 'recipes';
        rerender();
        focusFirst('[data-fd-form="recipe"] textarea[name="lines"]');
        break;
      case 'recipe-cancel':
        ui.editRecipe = null;
        rerender();
        break;
      case 'recipe-copy': {
        const r = getRecipe(id);
        if (!r) return;
        const c = JSON.parse(JSON.stringify(r));
        c.id = uid();
        c.name = r.name + ' (copy)';
        c.perWeek = 0;
        f.recipes.push(c);
        ui.editRecipe = c.id;
        save();
        break;
      }
      case 'recipe-del': {
        const r = getRecipe(id);
        if (!r || !confirm(`Delete “${r.name}”?`)) return;
        f.recipes = f.recipes.filter((x) => x.id !== id);
        f.cook.ids = f.cook.ids.filter((x) => x !== id);
        pruneItems();
        save();
        toast(`Deleted ${r.name}.`);
        break;
      }
      case 'perweek': {
        const r = getRecipe(id);
        if (!r) return;
        const steps = [0, 0.25, 0.5, 1, 2, 3, 4, 5, 6, 7, 10, 14];
        const cur = Number(r.perWeek) || 0;
        let i = steps.findIndex((s) => s >= cur - 1e-9);
        if (i < 0) i = steps.length - 1;
        if (Number(el.dataset.step) > 0) i = steps[i] > cur + 1e-9 ? i : Math.min(steps.length - 1, i + 1);
        else i = Math.max(0, steps[i] > cur + 1e-9 ? i - 1 : i - 1);
        r.perWeek = steps[i];
        save();
        break;
      }
      case 'cook': {
        const ids = f.cook.ids;
        const on = ids.includes(id);
        f.cook.ids = on ? ids.filter((x) => x !== id) : ids.concat(id);
        // Drop cupboard ticks nobody needs any more.
        const used = new Set();
        cookRecipes().forEach((r) => r.lines.forEach((l) => used.add(l.itemId)));
        f.cook.have = f.cook.have.filter((x) => used.has(x));
        if (!on && ui.tab === 'recipes') {
          ui.tab = 'shop';
          keepUi();
          window.scrollTo(0, 0);
          toast(`${getRecipe(id).name}: tick what is in your cupboard.`);
        }
        save();
        break;
      }
      case 'cook-clear':
        f.cook = { ids: [], have: [] };
        save();
        break;
      case 'amen-buy': {
        const b = amenities().find((x) => x.id === id);
        if (!b) return;
        b.stock = 'buy';
        save();
        break;
      }
      case 'buymode': {
        const it = getItem(id);
        if (!it) return;
        it.buyMode = el.dataset.mode;
        save();
        toast(`${it.name}: ${el.dataset.mode === 'weekly' ? 'buy every week' : 'buy now and then, when it runs out'}.`);
        break;
      }
      case 'items-all':
        ui.allItems = !ui.allItems;
        rerender();
        break;
      case 'meal-fold': {
        const k = el.dataset.meal;
        if (ui.fold[k]) delete ui.fold[k];
        else ui.fold[k] = 1;
        keepUi();
        rerender();
        break;
      }
      case 'meal-more': {
        const k = el.dataset.meal;
        if (ui.more[k]) delete ui.more[k];
        else ui.more[k] = 1;
        keepUi();
        rerender();
        break;
      }
      case 'toggle':
        if (ui.open[id]) delete ui.open[id];
        else ui.open[id] = 1;
        keepUi();
        rerender();
        break;
      case 'extras-edit':
        ui.editExtras = true;
        rerender();
        focusFirst('[data-fd-form="extras"] textarea');
        break;
      case 'extras-cancel':
        ui.editExtras = false;
        rerender();
        break;
      case 'examples':
        addExamples();
        save();
        toast('Added three example recipes. Add prices from the Shopping list.');
        break;
      case 'shop-add':
        addShop(el.dataset.name);
        break;
      case 'shop-del': {
        const s = f.shops.find((x) => x.id === id);
        const n = f.items.reduce((c, it) => c + (it.prices || []).filter((r) => r.shopId === id).length, 0);
        if (!s || !confirm(`Remove ${s.name}${n ? ` and its ${n} price${n === 1 ? '' : 's'}` : ''}?`)) return;
        f.shops = f.shops.filter((x) => x.id !== id);
        f.items.forEach((it) => (it.prices = (it.prices || []).filter((r) => r.shopId !== id)));
        if (ui.shopMode === id) ui.shopMode = 'split';
        save();
        break;
      }
      case 'item-open':
      case 'item-edit':
        ui.tab = 'shop';
        ui.editItem = id;
        keepUi();
        rerender();
        setTimeout(() => {
          const row = document.querySelector(`[data-fd-form="item"][data-id="${id}"]`);
          if (row) {
            row.scrollIntoView({ block: 'center' });
            const inp = row.querySelector('input[name="p_price_' + Math.max(0, (getItem(id).prices || []).length) + '"]');
            if (inp && food().shops.length) inp.focus();
          }
        }, 20);
        break;
      case 'item-cancel':
        ui.editItem = null;
        rerender();
        break;
      case 'item-del': {
        const it = getItem(id);
        if (!it) return;
        const used = f.recipes.filter((r) => r.lines.some((l) => l.itemId === id)).map((r) => r.name);
        if (!confirm(`Delete ${it.name}?${used.length ? ` It is used in ${used.join(', ')}; those lines will be matched again the next time you save the recipe.` : ''}`)) return;
        f.items = f.items.filter((x) => x.id !== id);
        f.recipes.concat([f.extras]).forEach((r) => r.lines.forEach((l) => l.itemId === id && (l.itemId = null)));
        ui.editItem = null;
        save();
        break;
      }
      case 'bought': {
        const it = getItem(id);
        if (!it) return;
        it.lastBought = today();
        const wk = weekKey();
        const got = new Set(f.got[wk] || []);
        got.add(id);
        f.got[wk] = Array.from(got);
        save();
        toast(`Noted: ${it.name} bought today.`);
        break;
      }
      case 'off-lookup':
        offLookup(el, id);
        break;
    }
  }
  function focusFirst(sel) {
    setTimeout(() => {
      const e = document.querySelector(sel);
      if (e) {
        e.focus();
        e.scrollIntoView({ block: 'center' });
      }
    }, 20);
  }
  function addShop(name) {
    const n = String(name || '').trim();
    if (!n) return;
    const f = food();
    if (f.shops.some((s) => norm(s.name) === norm(n))) return toast(`${n} is already on the list.`);
    f.shops.push({ id: uid(), name: n });
    save();
    toast(`Added ${n}.`);
  }
  /** Drop ingredients nobody uses and that have no prices. */
  function pruneItems() {
    const f = food();
    const used = new Set();
    f.recipes.concat([f.extras]).forEach((r) => r.lines.forEach((l) => used.add(l.itemId)));
    f.items = f.items.filter((it) => used.has(it.id) || (it.prices || []).length || Object.keys(it.custom || {}).length);
  }

  function handleChange(el) {
    const f = food();
    const a = el.dataset.fdChange;
    if (a === 'got') {
      const wk = weekKey();
      const got = new Set(f.got[wk] || []);
      if (el.checked) got.add(el.dataset.id);
      else got.delete(el.dataset.id);
      f.got[wk] = Array.from(got);
      // keep only the last 8 weeks of ticks
      Object.keys(f.got).sort().slice(0, -8).forEach((k) => delete f.got[k]);
      save();
    } else if (a === 'amen-bought') {
      const b = amenities().find((x) => x.id === el.dataset.id);
      if (!b) return;
      b.stock = 'full';
      b.boughtOn = today();
      save();
      toast(`${b.name} bought: marked Full on the Money page.`);
    } else if (a === 'have') {
      const have = new Set(f.cook.have);
      if (el.checked) have.add(el.dataset.id);
      else have.delete(el.dataset.id);
      f.cook.have = Array.from(have);
      save();
    } else if (a === 'people') {
      f.settings.people = Number(el.value) || 1;
      save();
    }
  }

  function handleSubmit(form) {
    const f = food();
    const kind = form.dataset.fdForm;
    if (kind === 'recipe') {
      const name = form.name.value.trim();
      if (!name) return;
      const id = form.dataset.id;
      const old = id ? getRecipe(id) : null;
      const lines = parseLines(form.lines.value, old && old.lines);
      if (!lines.length) return alert('Add at least one ingredient line.');
      const r = old || { id: uid(), created: today() };
      const meal = MEALS.some((m) => m.k === form.meal.value) ? form.meal.value : '';
      Object.assign(r, { name, meal, servings: Math.max(1, Math.round(Number(form.servings.value) || 1)), perWeek: Number(form.perWeek.value) || 0, lines, method: form.method.value.trim() });
      delete ui.fold[meal || 'none'];
      ui.flash = r.id;
      if (!old) f.recipes.push(r);
      ui.editRecipe = null;
      ui.open[r.id] = 1;
      keepUi();
      pruneItems();
      save();
      // Take you to the recipe in its (maybe new) meal group.
      setTimeout(() => {
        const card = document.querySelector('.fd-recipe.fd-flash');
        if (card) card.scrollIntoView({ block: 'start', behavior: 'smooth' });
        setTimeout(() => (ui.flash = null), 2000);
      }, 80);
      const t = recipeTotals(r);
      const unknown = t.unknownFood.length + t.unknownWeight.length;
      toast(`Saved ${r.name}.${unknown ? ` ${unknown} ingredient${unknown === 1 ? '' : 's'} need a closer look.` : ''}`);
    } else if (kind === 'extras') {
      f.extras.lines = parseLines(form.lines.value, f.extras.lines);
      ui.editExtras = false;
      pruneItems();
      save();
    } else if (kind === 'shop') {
      addShop(form.name.value);
    } else if (kind === 'item-add') {
      const it = itemFor(form.name.value.trim());
      ui.editItem = it.id;
      save();
    } else if (kind === 'item') {
      const it = getItem(form.dataset.id);
      if (!it) return;
      it.name = form.name.value.trim() || it.name;
      it.foodId = form.foodId.value;
      const b = F.BY_ID[it.foodId];
      const keep = Number(form.keepDays.value);
      it.keepDays = b && b.keepDays === keep ? undefined : keep;
      it.each = Number(form.each.value) || undefined;
      it.group = b && b.group === form.group.value ? undefined : form.group.value;
      it.custom = {};
      F.FIELDS.forEach((k) => {
        const v = form['n_' + k].value;
        if (v !== '' && isFinite(Number(v))) it.custom[k] = Number(v);
      });
      const n = Number(form.p_count.value);
      // Check every price row first, so a half-filled row is pointed out instead of silently dropped.
      for (let i = 0; i < n; i++) {
        const pv = form['p_price_' + i].value.trim();
        const sv = form['p_size_' + i].value.trim();
        const del = form['p_del_' + i] && form['p_del_' + i].checked;
        if (del || (!pv && !sv)) continue;
        const bad = !(Number(pv) > 0) ? form['p_price_' + i] : !(Number(sv) > 0) ? form['p_size_' + i] : null;
        if (bad) {
          bad.classList.add('fd-bad-input');
          bad.focus();
          toast(bad.name.startsWith('p_price') ? 'Type the price, or clear the pack size to skip that row.' : 'Type the pack size too (like 500 g or 6 pieces), so the price per kg can be worked out.');
          return;
        }
      }
      const rows = [];
      for (let i = 0; i < n; i++) {
        const price = Number(form['p_price_' + i].value);
        const size = Number(form['p_size_' + i].value);
        const del = form['p_del_' + i] && form['p_del_' + i].checked;
        let shopEl = null;
        if (del || !(price > 0) || !(size > 0)) continue;
        if (!shopEl || !shopEl.value) {
          // Shops come from what you type: an existing one is reused, a new name adds it.
          const typed = ((form['p_shopname_' + i] || {}).value || '').trim() || 'My shop';
          let sh = f.shops.find((x) => norm(x.name) === norm(typed));
          if (!sh) f.shops.push((sh = { id: uid(), name: typed }));
          shopEl = { value: sh.id };
        }
        const oldRow = (it.prices || []).find((r) => r.id === form['p_id_' + i].value);
        const changed = !oldRow || oldRow.price !== price || oldRow.size !== size;
        rows.push({ id: form['p_id_' + i].value || uid(), shopId: shopEl.value, price, size, unit: form['p_unit_' + i].value, date: changed ? today() : oldRow.date });
      }
      it.prices = rows;
      // Forget shops nothing is priced at any more (there is no separate shops list to tidy them).
      f.shops = f.shops.filter((sh) => f.items.some((x) => (x.prices || []).some((r) => r.shopId === sh.id)));
      ui.editItem = null;
      save();
      toast(rows.length ? `Saved ${it.name}: ${rows.length} price${rows.length === 1 ? '' : 's'}.` : `Saved ${it.name} (no price yet).`);
    } else if (kind === 'settings') {
      f.settings.currency = form.currency.value;
      f.settings.people = Math.max(1, Math.round(Number(form.people.value) || 1));
      f.settings.budget = Number(form.budget.value) || 0;
      f.settings.kcal = Number(form.kcal.value) || 0;
      save();
      toast('Saved.');
    }
  }

  // ---------- Open Food Facts ----------
  async function offLookup(el, id) {
    const it = getItem(id);
    const form = el.closest('form');
    const status = form && form.querySelector('.fd-off-status');
    if (!it || !form) return;
    if (status) status.textContent = 'Looking up…';
    try {
      const q = form.name.value.trim() || it.name;
      const url = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=20&fields=product_name,nutriments`;
      const res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const keys = { kcal: 'energy-kcal_100g', protein: 'proteins_100g', fat: 'fat_100g', satfat: 'saturated-fat_100g', carbs: 'carbohydrates_100g', sugar: 'sugars_100g', fibre: 'fiber_100g', salt: 'salt_100g' };
      const prods = (data.products || []).filter((p) => p.nutriments && isFinite(Number(p.nutriments['energy-kcal_100g'])));
      if (!prods.length) throw new Error('nothing found');
      F.FIELDS.forEach((k) => {
        const vals = prods.map((p) => Number(p.nutriments[keys[k]])).filter((v) => isFinite(v)).sort((a, b) => a - b);
        if (!vals.length) return;
        const med = vals[Math.floor(vals.length / 2)];
        form['n_' + k].value = Math.round(med * 10) / 10;
      });
      if (status) status.textContent = `Filled with the middle value of ${prods.length} products. Check it, then Save.`;
    } catch (e) {
      if (status) status.textContent = `Could not look that up (${e.message}). Type the values from the pack instead.`;
    }
  }

  // ---------- examples ----------
  function addExamples() {
    const f = food();
    const ex = [
      { name: 'Chickpea and tofu curry', meal: 'dinner', servings: 4, perWeek: 1, text: '2 cans chickpeas\n300 g firm tofu\n1 onion\n2 cloves garlic\n1 tbsp curry powder\n1 can chopped tomatoes\n200 ml lite coconut milk\n2 cups frozen mixed vegetables\n1 tbsp vegetable oil\n1.5 cups rice' },
      { name: 'Lentil bolognese', meal: 'dinner', servings: 4, perWeek: 1, text: '250 g mushrooms\n1.5 cups red lentils\n1 onion\n2 carrots\n2 cloves garlic\n2 cans chopped tomatoes\n1 tbsp tomato paste\n1 tsp dried oregano\n400 g wholemeal pasta' },
      { name: 'Overnight oats', meal: 'breakfast', servings: 1, perWeek: 5, text: '50 g oats\n150 ml soy milk\n100 g soy yoghurt\n80 g frozen berries\n1 tsp maple syrup' },
    ];
    ex.forEach((e) => f.recipes.push({ id: uid(), created: today(), name: e.name, meal: e.meal, servings: e.servings, perWeek: e.perWeek, method: '', lines: parseLines(e.text) }));
  }

  // ---------- wiring ----------
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-fd]');
    if (!el || el.disabled) return;
    if (el.tagName === 'A') return;
    ev.preventDefault();
    handleClick(el);
  });
  document.addEventListener('change', (ev) => {
    if (ev.target.matches && ev.target.matches('[data-fd-change]')) handleChange(ev.target);
  });
  document.addEventListener('submit', (ev) => {
    const form = ev.target.closest && ev.target.closest('[data-fd-form]');
    if (!form) return;
    ev.preventDefault();
    try {
      handleSubmit(form);
    } catch (e) {
      console.error(e);
      alert(e.message);
    }
  });

  /** A short summary other parts of the app (like Claude) can read. */
  function snapshot() {
    const p = plan();
    const st = settings();
    const t = weekTotals(p.use);
    return {
      currency: st.currency,
      people: st.people,
      week_cost: Math.round(p.avgWeek * 100) / 100,
      this_week_shop: Math.round(p.tripCost * 100) / 100,
      kcal_per_person_day: Math.round(t.kcal / 7 / st.people),
      cooking: cookRecipes().map((r) => r.name),
      cooking_to_buy: cookNeeds().filter((n) => !n.have).map((n) => n.item.name),
      recipes: food().recipes.map((r) => {
        const ps = perServing(recipeTotals(r, p.use), r.servings);
        return { name: r.name, meal: r.meal || '', per_week: r.perWeek, servings: r.servings, kcal_serving: Math.round(ps.kcal), cost_serving: Math.round(ps.cost * 100) / 100 };
      }),
    };
  }

  window.Food = { renderPage, snapshot, plan, recipeTotals, weeklyUse, food, MEALS, _ui: ui };
})();
