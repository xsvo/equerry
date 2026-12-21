/*
 * Money page: income (jobs, benefits), housing, subscriptions, transport,
 * loans (student loan and others), short- and mid-term savings, and a log
 * of what you spend through the week (trips, going out, eating out). Food costs
 * are carried over from the Food page. Data lives in state.money, so it is
 * in backups.
 *
 * The page wires its own clicks (data-mn), forms (data-mn-form) and changes
 * (data-mn-change), so app.js only needs to call renderPage().
 */
(function () {
  'use strict';
  const S = window.Store;
  const esc = window.Charts.esc;

  const EVERY = [
    { k: 'week', n: 'a week', perMonth: 52 / 12 },
    { k: '2weeks', n: 'every 2 weeks', perMonth: 26 / 12 },
    { k: '4weeks', n: 'every 4 weeks', perMonth: 13 / 12 },
    { k: 'month', n: 'a month', perMonth: 1 },
    { k: 'quarter', n: 'every 3 months', perMonth: 1 / 3 },
    { k: 'year', n: 'a year', perMonth: 1 / 12 },
  ];
  const INCOME_KINDS = [
    { k: 'job', n: 'Job' },
    { k: 'benefit', n: 'Benefit' },
    { k: 'passive', n: 'Passive' },
    { k: 'other', n: 'Other' },
  ];
  // Regular costs, one card each.
  const BILL_KINDS = [
    { k: 'house', n: 'House', title: 'House', sub: 'Rent or mortgage, council tax, energy, water, internet, insurance.', add: 'Add a house cost', eg: 'Rent' },
    { k: 'sub', n: 'Subscriptions', title: 'Subscriptions', sub: 'Streaming, music, phone, gym, apps, game passes.', add: 'Add a subscription', eg: 'Netflix' },
    { k: 'transport', n: 'Transport', title: 'Transport', sub: 'Regular costs like a bus pass, car insurance, tax or parking permit. Single trips and fuel go in the week log.', add: 'Add a regular transport cost', eg: 'Monthly bus pass' },
    { k: 'care', n: 'Amenities', title: 'Amenities', sub: 'Things you rebuy every week or month: toothpaste, mouthwash, moisturiser, shampoo, razors, toilet roll.', add: 'Add an amenity', eg: 'Toothpaste' },
  ];
  // Things logged through the week.
  const CATS = [
    { k: 'transport', n: 'Transport', eg: 'Bus to town, fuel, taxi' },
    { k: 'food', n: 'Eating out / snacks', eg: 'Lunch out, coffee' },
    { k: 'fun', n: 'Going out / hobbies', eg: 'Cinema, a game, climbing' },
    { k: 'clothes', n: 'Clothes and shoes', eg: 'Jeans, trainers' },
    { k: 'care', n: 'Toiletries / personal care', eg: 'Toothpaste, haircut' },
    { k: 'health', n: 'Health / pharmacy', eg: 'Prescription, vitamins' },
    { k: 'home', n: 'Home and household', eg: 'Cleaning spray, light bulb' },
    { k: 'tech', n: 'Tech and phone', eg: 'Charger, headphones' },
    { k: 'learning', n: 'Books and learning', eg: 'Textbook, course' },
    { k: 'gifts', n: 'Gifts and giving', eg: 'Birthday present, donation' },
    { k: 'bills', n: 'One-off bills / fees', eg: 'Bank fee, fine, repair' },
    { k: 'other', n: 'Other', eg: 'Anything else' },
  ];
  const catOf = (k) => CATS.find((c) => c.k === k) || CATS[CATS.length - 1];
  // Old kinds that were folded into others.
  const OLD_CATS = { games: 'fun' };
  // How much of an amenity is left. 'buy' and 'low' show on the Food shopping list,
  // which sets 'full' + boughtOn when ticked off there.
  const STOCK = [
    { k: 'spare', n: 'Got spare' },
    { k: 'full', n: 'Full' },
    { k: 'half', n: 'Half' },
    { k: 'low', n: 'Low' },
    { k: 'buy', n: 'Buy more' },
  ];
  const LOAN_KINDS = [
    { k: 'student', n: 'Student loan' },
    { k: 'loan', n: 'Loan' },
    { k: 'card', n: 'Credit card' },
    { k: 'other', n: 'Other' },
  ];
  const TERMS = [
    { k: 'short', n: 'Short term', sub: 'Easy to reach: emergency fund, things in the next few months.' },
    { k: 'mid', n: 'Mid term', sub: 'For the next 1 to 5 years: a deposit, a car, a course.' },
    { k: 'long', n: 'Long term', sub: 'KiwiSaver, investments, term deposits.' },
  ];
  const UI_KEY = 'minimal-tracker-ui-money';
  // Sections that share one box, switched with buttons.
  const BOXES = [
    { k: 'income', n: 'Income' },
    { k: 'food', n: 'Food' },
    { k: 'house', n: 'House' },
    { k: 'sub', n: 'Subscriptions' },
    { k: 'transport', n: 'Transport' },
    { k: 'care', n: 'Amenities' },
    { k: 'loans', n: 'Loans' },
    { k: 'savings', n: 'Savings' },
  ];
  const ui = Object.assign({ per: 'month', box: 'income', week: '', edit: null, adding: null }, readUi());
  ui.edit = null;
  ui.adding = null;
  ui.week = '';

  function readUi() {
    try {
      const v = JSON.parse(localStorage.getItem(UI_KEY) || '{}');
      return { per: v.per === 'week' ? 'week' : 'month', box: BOXES.some((b) => b.k === v.box) ? v.box : 'income' };
    } catch (e) {
      return {};
    }
  }
  function keepUi() {
    try {
      localStorage.setItem(UI_KEY, JSON.stringify({ per: ui.per, box: ui.box }));
    } catch (e) {
      /* ignore */
    }
  }

  // ---------- data ----------
  function money() {
    const st = S.getState();
    if (!st.money || typeof st.money !== 'object') st.money = {};
    const m = st.money;
    if (!m.settings || typeof m.settings !== 'object') m.settings = {};
    ['income', 'bills', 'loans', 'savings', 'spends', 'earnings', 'saved'].forEach((k) => {
      if (!Array.isArray(m[k])) m[k] = [];
    });
    m.spends.forEach((x) => OLD_CATS[x.cat] && (x.cat = OLD_CATS[x.cat]));
    return m;
  }
  function currency() {
    const st = S.getState();
    const own = money().settings.currency;
    if (own != null && own !== '') return own;
    const fs = st.food && st.food.settings;
    if (fs && fs.currency != null && fs.currency !== '') return fs.currency;
    const cc = (st.settings.envCountry || '').toUpperCase();
    return (window.FoodData && FoodData.CURRENCY[cc]) || '$';
  }
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const today = () => S.todayKey();
  const num = (v) => {
    const n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, ''));
    return isFinite(n) ? n : 0;
  };
  function weekKey(d) {
    const k = d || today();
    const dow = S.parseKey(k).getDay();
    return S.addDays(k, -((dow + 6) % 7));
  }
  const everyOf = (k) => EVERY.find((e) => e.k === k) || EVERY[3];
  /** Monthly amount of a regular item. */
  const monthly = (it) => num(it.amount) * everyOf(it.every).perMonth;
  /** Turn a monthly amount into the period on screen. */
  const per = (m) => (ui.per === 'week' ? (m * 12) / 52 : m);
  const perWord = () => (ui.per === 'week' ? 'a week' : 'a month');
  const fromWeek = (w) => (w * 52) / 12;

  function fmtMoney(n, whole) {
    if (n == null || !isFinite(n)) return '–';
    const c = currency();
    const neg = n < 0 ? '−' : '';
    const a = Math.abs(n);
    // Always to the cent, like the bank shows it.
    return neg + c + a.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtDate(k) {
    const d = S.parseKey(k);
    return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  }
  function fmtMonths(n) {
    if (!isFinite(n)) return 'never at this rate';
    if (n < 1) return 'within a month';
    if (n < 24) return `about ${Math.ceil(n)} month${Math.ceil(n) === 1 ? '' : 's'}`;
    const y = n / 12;
    return `about ${y < 10 ? y.toFixed(1).replace(/\.0$/, '') : Math.round(y)} years`;
  }
  function monthsFromNow(n) {
    if (!isFinite(n)) return '';
    const d = new Date();
    d.setMonth(d.getMonth() + Math.ceil(n));
    return d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  }

  /** Food costs from the Food page: planned weekly cost and this week's shop. */
  function foodFromPage() {
    if (!window.Food || !Food.plan) return null;
    try {
      const p = Food.plan();
      const f = S.getState().food || {};
      const hasRecipes = (f.recipes || []).length || ((f.extras || {}).lines || []).length;
      if (!hasRecipes) return null;
      return { week: p.avgWeek || 0, trip: p.tripCost || 0, missing: (p.missing || []).length };
    } catch (e) {
      return null;
    }
  }

  /** Logged spends between two dates (inclusive). */
  function spendsIn(from, to) {
    return money().spends.filter((s) => s.date >= from && s.date <= to);
  }
  /** Average logged spend per week by category over the last 4 full weeks plus this one. */
  function loggedWeekly() {
    const end = today();
    const thisMon = weekKey(end);
    const from = S.addDays(thisMon, -28);
    const list = spendsIn(from, end);
    const earned = money().earnings.filter((e) => e.date >= from && e.date <= end);
    const saved = money().saved.filter((e) => e.date >= from && e.date <= end);
    const first = list.concat(earned, saved).reduce((a, s) => (s.date < a ? s.date : a), end);
    // Weeks covered: from the first log (at most 4 weeks back) to today.
    const days = Math.max(7, (S.parseKey(end) - S.parseKey(first)) / 864e5 + 1);
    const weeks = days / 7;
    const by = {};
    CATS.forEach((c) => (by[c.k] = 0));
    list.forEach((s) => (by[s.cat in by ? s.cat : 'other'] += num(s.amount)));
    Object.keys(by).forEach((k) => (by[k] /= weeks));
    // One-off spending week by week inside the window, newest first (for the Left over explanation).
    const perWeek = [];
    for (let wk = thisMon; wk >= weekKey(first); wk = S.addDays(wk, -7)) perWeek.push({ wk, v: sum(list.filter((x) => x.date >= wk && x.date <= S.addDays(wk, 6)), (x) => num(x.amount)) });
    return { by, weeks, count: list.length, earned: sum(earned, (e) => num(e.amount)) / weeks, saved: sum(saved, (e) => num(e.amount)) / weeks, oneWeek: sum(list, (x) => num(x.amount)) / weeks, perWeek };
  }

  function sum(list, fn) {
    return list.reduce((s, x) => s + fn(x), 0);
  }

  /** Everything per month, for the overview. */
  function totals() {
    const m = money();
    const food = foodFromPage();
    const logged = loggedWeekly();
    const bill = (k) => sum(m.bills.filter((b) => b.kind === k), monthly);
    const loanPay = sum(m.loans, (l) => num(l.payment) * everyOf(l.every).perMonth);
    const saveAdd = sum(m.savings, (s) => num(s.add) * everyOf(s.every).perMonth);
    // reg = regular costs, one = one-off spending from the week log (averaged), both per month.
    const part = (k, n, reg, one) => ({ k, n, reg, one, v: reg + one });
    const parts = [
      part('house', 'House', bill('house'), 0),
      part('sub', 'Subscriptions', bill('sub'), 0),
      part('transport', 'Transport', bill('transport'), fromWeek(logged.by.transport)),
      part('food', 'Food', food ? fromWeek(food.week) : 0, fromWeek(logged.by.food)),
      part('care', 'Amenities / personal care', bill('care'), fromWeek(logged.by.care)),
    ]
      .concat(CATS.filter((c) => !['transport', 'food', 'care'].includes(c.k)).map((c) => part(c.k, c.n, c.k === 'other' ? bill('other') : 0, fromWeek(logged.by[c.k]))))
      .concat([part('loans', 'Loan payments', loanPay, 0)]);
    parts.forEach((p) => {
      if (p.k === 'food') p.note = p.reg && p.one ? 'food shop + eating out' : p.reg ? 'from Food page' : p.one ? 'eating out' : '';
      else if (p.reg && p.one) p.note = 'regular + one-off';
    });
    const regularIncome = sum(m.income, monthly);
    const income = regularIncome + fromWeek(logged.earned);
    const out = sum(parts, (p) => p.v);
    const savedLogged = fromWeek(logged.saved);
    const regOut = sum(parts, (p) => p.reg);
    const oneOut = sum(parts, (p) => p.one);
    // This week so far, in real amounts (not averages).
    const wk = weekKey();
    const inWeek = (l) => l.filter((x) => x.date >= wk && x.date <= today());
    const week = {
      income: (regularIncome * 12) / 52,
      earned: sum(inWeek(m.earnings), (x) => num(x.amount)),
      reg: (regOut * 12) / 52,
      spent: sum(inWeek(m.spends), (x) => num(x.amount)),
      saveAdd: (saveAdd * 12) / 52,
      saved: sum(inWeek(m.saved), (x) => num(x.amount)),
    };
    week.left = week.income + week.earned - week.reg - week.spent - week.saveAdd - week.saved;
    return {
      income,
      regularIncome,
      earnedMonth: fromWeek(logged.earned),
      incomeBy: INCOME_KINDS.map((k) => ({ k: k.k, n: k.n, v: sum(m.income.filter((i) => (i.kind || 'other') === k.k), monthly) })),
      parts,
      out,
      regOut,
      oneOut,
      saveAdd,
      savedLogged,
      week,
      left: income - out - saveAdd - savedLogged,
      saved: sum(m.savings, (s) => num(s.balance)),
      savedBy: TERMS.map((t) => ({ k: t.k, n: t.n, v: sum(m.savings.filter((s) => (s.term || 'short') === t.k), (s) => num(s.balance)) })),
      owed: sum(m.loans, (l) => num(l.balance)),
      food,
      logged,
    };
  }

  // ---------- savings projection (lifespan strip) ----------
  const LONG_RATE = 5; // % a year assumed for long-term pots with no rate set
  /**
   * Month-by-month savings from now: every pot grows by its own interest and
   * regular add (or, with no add set, its recent balance trend) until `stopAt`
   * months; passive income is reinvested at the long-term rate for good.
   * Returns { base[], passive[], ... } indexed by month from now.
   */
  /**
   * Yearly % a pot grows at, from a provider's estimate of its value at
   * retirement with nothing added (KiwiSaver statements give these in today's
   * money, so 2% inflation is added back).
   */
  function atRate(s, stopAt) { // stopAt: months until 65, the age KiwiSaver projects to
    const at = num(s.at);
    const bal = num(s.balance);
    if (!(at > 0) || !(bal > 0) || !(stopAt > 0)) return null;
    const real = Math.pow(at / bal, 12 / stopAt) - 1;
    return (Math.pow((1 + real) * 1.02, 1 / 12) - 1) * 1200; // monthly compounding, as projection() runs
  }
  function projection(months, stopAt, to65) {
    const m = money();
    const pots = m.savings.map((s) => {
      let add = num(s.add) * everyOf(s.every).perMonth;
      let trend = false;
      if (!add && s.bankAcct) {
        const h = (s.history || []).filter((x) => x && x.date);
        if (h.length >= 2) {
          const days = (S.parseKey(h[h.length - 1].date) - S.parseKey(h[0].date)) / 864e5;
          if (days >= 28) (add = ((num(h[h.length - 1].balance) - num(h[0].balance)) / days) * 30.44), (trend = true);
        }
      }
      const set = s.rate !== '' && s.rate != null && isFinite(parseFloat(s.rate));
      const fromAt = !set && atRate(s, to65 == null ? stopAt : to65);
      const rate = set ? num(s.rate) : fromAt != null ? fromAt : (s.term || 'short') === 'long' ? LONG_RATE : 0;
      return { name: s.name || 'Savings', term: s.term || 'short', bal: num(s.balance), add, trend, rate, fromAt: fromAt != null, assumed: !set && fromAt == null && (s.term || 'short') === 'long' };
    });
    const longs = pots.filter((p) => p.term === 'long');
    const w = sum(longs, (p) => Math.max(1, p.bal));
    const longRate = longs.length ? sum(longs, (p) => p.rate * Math.max(1, p.bal)) / w : LONG_RATE;
    const passiveList = m.income.filter((i) => i.kind === 'passive');
    const passiveMonth = sum(passiveList, monthly);
    const base = [];
    const passive = [];
    const bal = pots.map((p) => p.bal);
    let pv = 0;
    for (let i = 0; i <= months; i++) {
      base.push(Math.max(0, sum(bal, (v) => v)));
      passive.push(pv);
      pots.forEach((p, j) => {
        bal[j] = bal[j] * (1 + p.rate / 1200) + (i < stopAt ? p.add : 0);
        if (bal[j] < 0) bal[j] = 0;
      });
      pv = pv * (1 + longRate / 1200) + passiveMonth;
    }
    return { base, passive, pots, longRate, passiveMonth, passiveList: passiveList.map((i) => i.name), addMonth: sum(pots, (p) => p.add) };
  }

  /** Months to pay off a loan, and total interest, from balance, yearly rate and payment. */
  function payoff(l) {
    const bal = num(l.balance);
    const pay = num(l.payment) * everyOf(l.every).perMonth;
    const r = num(l.rate) / 100 / 12;
    if (!(bal > 0)) return { months: 0, interest: 0 };
    if (!(pay > 0)) return { months: Infinity, interest: null, noPay: true };
    if (r > 0 && pay <= bal * r) return { months: Infinity, interest: null, tooLow: true, monthInterest: bal * r };
    const months = r > 0 ? -Math.log(1 - (r * bal) / pay) / Math.log(1 + r) : bal / pay;
    return { months, interest: Math.max(0, pay * months - bal), monthInterest: bal * r };
  }

  // ---------- render ----------
  // ---------- keep what you're typing across redraws ----------
  // The whole page is redrawn whenever anything in the app saves (another tab,
  // a feed refresh, a sync), which used to wipe half-typed entries.
  let drafts = null;
  function draftKey(el) {
    const f = el.closest('[data-mn-form]');
    return f ? `${f.dataset.mnForm}|${f.dataset.id || ''}|${el.name}` : '';
  }
  function grabDrafts() {
    const page = document.querySelector('.money-page');
    if (!page || ui.dropDrafts) {
      ui.dropDrafts = false;
      drafts = null;
      return;
    }
    const vals = {};
    page.querySelectorAll('[data-mn-form] input:not([type=hidden]):not([type=submit]), [data-mn-form] select, [data-mn-form] textarea').forEach((el) => {
      const k = draftKey(el);
      if (k && el.name) vals[k] = el.value;
    });
    const a = document.activeElement;
    const focus = a && page.contains(a) && a.name ? { k: draftKey(a), start: a.selectionStart, end: a.selectionEnd } : null;
    drafts = { vals, focus };
  }
  function putDrafts() {
    const d = drafts;
    drafts = null;
    const page = document.querySelector('.money-page');
    if (!d || !page) return;
    page.querySelectorAll('[data-mn-form] input:not([type=hidden]):not([type=submit]), [data-mn-form] select, [data-mn-form] textarea').forEach((el) => {
      const k = draftKey(el);
      if (k in d.vals && el.value !== d.vals[k]) el.value = d.vals[k];
      if (d.focus && k === d.focus.k) {
        el.focus();
        try {
          if (d.focus.start != null) el.setSelectionRange(d.focus.start, d.focus.end);
        } catch (e) {
          /* not a text field */
        }
      }
    });
    const cat = page.querySelector('[data-mn-form="spend"] [name=cat]');
    if (cat) handleChange(cat);
  }

  function renderPage() {
    grabDrafts();
    if (drafts) Promise.resolve().then(putDrafts); // runs right after the page is put in
    money();
    const t = totals();
    let html = '<div class="money-page">';
    html += `<div class="hl-head mn-head">
      <div><h2>Money</h2><p class="muted">What comes in, where it goes, what you owe and what you have saved.</p></div>
      <div class="mn-head-tools"><button class="secondary-btn" data-mb="import">Import</button><div class="segmented" role="tablist" aria-label="Show amounts">
        ${[['week', 'Per week'], ['month', 'Per month']].map(([k, n]) => `<button class="${ui.per === k ? 'on' : ''}" data-mn="per" data-per="${k}" role="tab" aria-selected="${ui.per === k}">${n}</button>`).join('')}
      </div></div>
    </div>`;
    if (window.MoneyBank) html += MoneyBank.render();
    html += summary(t);
    // Where it goes and this week's spending side by side; the rest share one box.
    html += '<div class="mn-top">' + breakdownCard(t) + weekCard() + '</div>';
    if (window.MoneyBank && MoneyBank.hasData()) {
      // Bank transactions under their What replace the old manual tabs, which stay folded away.
      html += MoneyBank.ledger();
      html += `<details class="card mn-settings mn-manual" ${ui.manualOpen ? 'open' : ''}><summary data-mn="manual">Manual entries</summary>${boxCard(t)}</details>`;
    } else html += boxCard(t);
    html += settingsCard();
    return html + '</div>';
  }

  /** Income, food, house, subscriptions, transport, amenities, loans and savings in one box. */
  function boxCard(t) {
    const m = money();
    const billTotal = (k) => sum(m.bills.filter((b) => b.kind === k), monthly);
    const amount = {
      income: per(t.income),
      food: t.food ? (ui.per === 'week' ? t.food.week : fromWeek(t.food.week)) : null,
      house: per(billTotal('house')),
      sub: per(billTotal('sub')),
      transport: per(billTotal('transport')),
      care: per(billTotal('care')),
      loans: t.owed,
      savings: t.saved,
    };
    const body = ui.box === 'income' ? incomeCard(t) : ui.box === 'food' ? foodCard(t) : ui.box === 'loans' ? loansCard(t) : ui.box === 'savings' ? savingsCard(t) : billCard(BILL_KINDS.find((b) => b.k === ui.box) || BILL_KINDS[0]);
    return `<section class="card mn-box"><div class="mn-tabs" role="tablist" aria-label="Money sections">${BOXES.map(
      (b) => `<button class="mn-tab ${ui.box === b.k ? 'on' : ''}" data-mn="box" data-box="${b.k}" role="tab" aria-selected="${ui.box === b.k}"><span>${b.n}</span><small>${amount[b.k] ? fmtMoney(amount[b.k], true) : '–'}</small></button>`
    ).join('')}</div><div class="mn-box-body">${body}</div></section>`;
  }

  function summary(t) {
    const m = money();
    const empty = !m.income.length && !m.bills.length && !m.loans.length && !m.savings.length && !m.spends.length && !t.food;
    const tile = (label, value, sub, cls) => `<div class="mn-stat ${cls || ''}"><span class="mn-stat-label">${label}</span><b>${value}</b><span class="muted">${sub}</span></div>`;
    let html = `<section class="card mn-summary">
      ${tile('Money in', fmtMoney(per(t.income)), perWord())}
      ${tile('Money out', fmtMoney(per(t.out)), `${perWord()}, bills, spending and loan payments`)}
      ${tile('Into savings', fmtMoney(per(t.saveAdd + t.savedLogged)), perWord())}
      ${tile('Left over', fmtMoney(per(t.left)), `${t.left < 0 ? 'more going out than coming in' : perWord() + ' on average'}${t.income ? ` · this week so far ${fmtMoney(t.week.left)}` : ''}`, t.left < 0 ? 'mn-bad' : t.income ? 'mn-good' : '')}
      ${tile('Saved', fmtMoney(t.saved), t.savedBy.map((s) => `${s.n.toLowerCase()} ${fmtMoney(s.v, true)}`).join(' · '))}
      ${tile('Owed', fmtMoney(t.owed), m.loans.length ? `${m.loans.length} loan${m.loans.length === 1 ? '' : 's'}` : 'no loans added')}
    </section>`;
    if (empty) {
      html += `<section class="card mn-empty"><h3>Getting started</h3>
        <ol>
          <li>Add your income: wages from each job and any benefits, with how often they are paid.</li>
          <li>Add regular costs: rent and house bills, subscriptions, a bus pass.</li>
          <li>Through the week, log what you spend on trips, going out and other buys. Food comes over from the Food page by itself.</li>
          <li>Add your student loan and other loans, and your short- and mid-term savings, to see when they are paid off or reached.</li>
        </ol>
        <div class="button-row"><button class="secondary-btn" data-mn="examples">Fill in an example to try it</button></div></section>`;
    }
    return html;
  }

  function breakdownCard(t) {
    const rows = t.parts.concat([{ k: 'save', n: 'Into savings', reg: t.saveAdd, one: t.savedLogged, v: t.saveAdd + t.savedLogged, note: t.savedLogged && t.saveAdd ? 'regular + placed' : t.savedLogged ? 'placed in savings' : '' }]).filter((p) => p.v > 0.004);
    const total = sum(rows, (p) => p.v);
    let body;
    if (!rows.length) body = '<p class="muted">Nothing yet. Add costs below, or log some spending.</p>';
    else {
      const max = Math.max(...rows.map((r) => r.v));
      body = `<div class="mn-stack" aria-hidden="true">${rows.map((r) => `<i class="mn-c-${r.k}" style="width:${((r.v / total) * 100).toFixed(2)}%" title="${esc(r.n)}"></i>`).join('')}</div>
        <div class="mn-bars">${rows
          .sort((a, b) => b.v - a.v)
          .map(
            (r) => `<div class="mn-bar"><span class="mn-bar-name"><span class="mn-dot mn-c-${r.k}"></span>${esc(r.n)}${r.note ? ` <small class="muted">${esc(r.note)}</small>` : ''}</span>
              <span class="mn-track" title="${esc(`Regular ${fmtMoney(per(r.reg || 0))} · one-off ${fmtMoney(per(r.one || 0))}`)}"><i class="mn-c-${r.k}" style="width:${(((r.reg || 0) / max) * 100).toFixed(1)}%"></i><i class="mn-c-${r.k} mn-one" style="width:${(((r.one || 0) / max) * 100).toFixed(1)}%"></i></span>
              <span class="mn-val">${fmtMoney(per(r.v))}</span><span class="mn-pct muted">${t.income ? Math.round((r.v / t.income) * 100) + '% of income' : Math.round((r.v / total) * 100) + '%'}</span></div>`
          )
          .join('')}</div>`;
    }
    const legend = rows.some((r) => r.one > 0.004) ? '<p class="mn-legend muted"><span><i class="mn-key"></i>Regular</span><span><i class="mn-key mn-one"></i>One-off (week log, averaged)</span></p>' : '';
    return `<section class="card mn-breakdown"><div class="card-head"><h3>Where it goes</h3><p class="card-sub">${perWord()[0].toUpperCase() + perWord().slice(1)}. One-off spending from the week log is averaged over the weeks you have logged.</p></div>${leftCard(t)}${body}${legend}</section>`;
  }

  /** How Left over is worked out: the average next to this week so far. */
  function leftCard(t) {
    if (!t.income && !t.out) return '';
    const L = t.logged;
    const w = t.week;
    const avgWord = ui.per === 'week' ? 'Average week' : 'Average month';
    const row = (label, a, b, cls) => `<div class="mn-lo-row ${cls || ''}"><span>${label}</span><b>${a}</b><b>${b}</b></div>`;
    const minus = (n) => (n > 0.004 ? '−' + fmtMoney(n) : fmtMoney(0));
    const weeksText = L.perWeek.length > 1 ? L.perWeek.slice(0, 3).map((x, i) => `${i === 0 ? 'this week' : i === 1 ? 'last week' : 'week of ' + fmtDate(x.wk)} ${fmtMoney(x.v)}`).join(', ') : '';
    let why = '';
    const oneAvgWeek = L.oneWeek;
    const last = L.perWeek[1];
    if (last && last.v > w.spent + 0.5 && oneAvgWeek > w.spent + 0.5) why = `The average is lower than this week because one-offs from earlier weeks count in it (last week ${fmtMoney(last.v)}, this week so far ${fmtMoney(w.spent)}).`;
    else if (w.reg > 0 && w.reg >= w.spent) why = `Most of what comes off is regular costs: ${fmtMoney(w.reg)} a week, mostly ${esc(t.parts.filter((p) => p.reg > 0).sort((a, b) => b.reg - a.reg).slice(0, 2).map((p) => p.n.toLowerCase()).join(' and '))}. Monthly bills are spread over every week.`;
    else if (w.spent > 0) why = `One-off spending this week (${fmtMoney(w.spent)}) is the biggest thing coming off.`;
    return `<div class="mn-leftover">
      <div class="mn-lo-row mn-lo-head"><span>How Left over is worked out</span><b>${avgWord}</b><b>This week so far</b></div>
      ${row('Money in', fmtMoney(per(t.regularIncome)), fmtMoney(w.income))}
      ${t.earnedMonth > 0.004 || w.earned ? row('One-off money earned', '+' + fmtMoney(per(t.earnedMonth)), '+' + fmtMoney(w.earned)) : ''}
      ${row('Regular costs <small class="muted">bills, subscriptions, food shop, loans; monthly ones spread over each week</small>', minus(per(t.regOut)), minus(w.reg))}
      ${row(`One-off spending <small class="muted">${ui.per === 'week' ? 'average' : 'monthly average'} of ${L.weeks < 1.05 ? 'the last week' : (Math.round(L.weeks * 10) / 10) + ' weeks'}${weeksText ? ': ' + weeksText : ''}</small>`, minus(per(t.oneOut)), minus(w.spent))}
      ${row('Into savings <small class="muted">regular adds + placed in savings</small>', minus(per(t.saveAdd + t.savedLogged)), minus(w.saveAdd + w.saved))}
      ${row('Left over', fmtMoney(per(t.left)), fmtMoney(w.left), 'mn-lo-total')}
      ${why ? `<p class="mn-note">${why}</p>` : ''}
    </div>`;
  }

  function placeholderFor(cat) {
    return cat === 'earn' ? 'Sold something, extra shift' : cat === 'saved' ? 'Put away for later' : catOf(cat || 'transport').eg;
  }
  function weekCard() {
    const m = money();
    const wk = ui.week || weekKey();
    const end = S.addDays(wk, 6);
    const earned = m.earnings.filter((e) => e.date >= wk && e.date <= end).map((e) => Object.assign({ earn: true }, e));
    const savedL = m.saved.filter((e) => e.date >= wk && e.date <= end).map((e) => Object.assign({ moved: true }, e));
    const list = spendsIn(wk, end).concat(earned, savedL).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    const isNow = wk === weekKey();
    const byCat = CATS.map((c) => ({ c, v: sum(list.filter((s) => s.cat === c.k), (s) => num(s.amount)) })).filter((x) => x.v > 0);
    const total = sum(list.filter((s) => !s.earn && !s.moved), (s) => num(s.amount));
    const savedTotal = sum(savedL, (s) => num(s.amount));
    const pots = m.savings;
    const earnTotal = sum(earned, (s) => num(s.amount));
    const defDate = isNow ? today() : wk;
    let html = `<section class="card mn-week" id="mn-week"><div class="card-head card-head-row">
      <div><h3>Spending this week</h3><p class="card-sub">Trips, going out, eating out and other things you buy as you go, plus one-off money earned.</p></div>
      <div class="mn-weeknav"><button class="icon-btn" data-mn="week-prev" aria-label="Previous week">‹</button><span>${isNow ? 'This week' : `Week of ${fmtDate(wk)}`}</span><button class="icon-btn" data-mn="week-next" aria-label="Next week" ${isNow ? 'disabled' : ''}>›</button></div>
    </div>
    <form class="mn-log" data-mn-form="spend">
      <label class="field"><span>Day</span><input type="date" name="date" value="${defDate}" min="${wk}" max="${isNow ? today() : end}" required></label>
      <label class="field"><span>Kind</span><select name="cat"><optgroup label="Spent">${CATS.map((c) => `<option value="${c.k}" ${ui.lastCat === c.k ? 'selected' : ''}>${c.n}</option>`).join('')}</optgroup><optgroup label="Money in"><option value="earn" ${ui.lastCat === 'earn' ? 'selected' : ''}>Earned (one-off)</option></optgroup><optgroup label="Savings"><option value="saved" ${ui.lastCat === 'saved' ? 'selected' : ''}>Placed in savings</option></optgroup></select></label>
      <label class="field mn-pot ${ui.lastCat === 'saved' && pots.length ? '' : 'mn-hide'}"><span>Into</span><select name="pot">${pots.map((p) => `<option value="${p.id}" ${ui.lastPot === p.id ? 'selected' : ''}>${esc(p.name || 'Savings')}</option>`).join('')}<option value="" ${ui.lastPot === '' ? 'selected' : ''}>No pot</option></select></label>
      <label class="field mn-grow"><span>What</span><input name="name" placeholder="${esc(placeholderFor(ui.lastCat))}" autocomplete="off"></label>
      <label class="field mn-amt"><span>Amount</span><input name="amount" inputmode="decimal" placeholder="0.00" required autocomplete="off"></label>
      <button class="primary-btn" type="submit">Add</button>
    </form>`;
    if (!list.length) html += `<p class="muted">${isNow ? 'Nothing logged yet this week.' : 'Nothing logged that week.'}</p>`;
    else {
      html += `<div class="mn-chips">${byCat.map((x) => `<span class="mn-chip"><span class="mn-dot mn-c-${x.c.k}"></span>${esc(x.c.n)} <b>${fmtMoney(x.v)}</b></span>`).join('')}<span class="mn-chip mn-chip-total">Spent <b>${fmtMoney(total)}</b></span>${earnTotal ? `<span class="mn-chip mn-chip-earn">Earned <b>+${fmtMoney(earnTotal)}</b></span>` : ''}${savedTotal ? `<span class="mn-chip mn-chip-earn">Placed in savings <b>${fmtMoney(savedTotal)}</b></span>` : ''}</div>
        <ul class="mn-list">${list
          .map(
            (s) => {
              const pot = s.moved && s.potId ? pots.find((p) => p.id === s.potId) : null;
              const kind = s.earn ? 'Earned' : s.moved ? 'Placed in savings' + (pot ? ' → ' + (pot.name || 'Savings') : '') : catOf(s.cat).n;
              return `<li class="${s.earn ? 'mn-earn' : s.moved ? 'mn-moved' : ''}"><span class="mn-dot mn-c-${s.earn || s.moved ? 'save' : catOf(s.cat).k}"></span><span class="mn-list-main">${esc(s.name || kind)}<small class="muted">${fmtDate(s.date)} · ${esc(kind)}${s.todoId ? ' · from a to-do' : ''}</small></span><b>${s.earn ? '+' : ''}${fmtMoney(num(s.amount))}</b><button class="icon-btn mn-del" data-mn="spend-del" data-id="${s.id}" aria-label="Delete ${esc(s.name || 'entry')}" title="Delete">×</button></li>`;
            }
          )
          .join('')}</ul>`;
    }
    html += weeksChart();
    return html + '</section>';
  }

  /** Logged spending for the last 8 weeks, stacked by kind. */
  function weeksChart() {
    const m = money();
    if (!m.spends.length) return '';
    const cur = weekKey();
    const weeks = [];
    for (let i = 7; i >= 0; i--) {
      const wk = S.addDays(cur, -7 * i);
      const list = spendsIn(wk, S.addDays(wk, 6));
      weeks.push({ wk, total: sum(list, (s) => num(s.amount)), by: CATS.map((c) => ({ k: c.k, v: sum(list.filter((s) => s.cat === c.k), (s) => num(s.amount)) })) });
    }
    const max = Math.max(1, ...weeks.map((w) => w.total));
    const sel = ui.week || cur;
    return `<h4 class="mn-sub">Last 8 weeks</h4><div class="mn-weeks">${weeks
      .map(
        (w) => `<button class="mn-wk ${w.wk === sel ? 'on' : ''}" data-mn="week-go" data-week="${w.wk}" title="${esc(`Week of ${fmtDate(w.wk)}: ${fmtMoney(w.total)}`)}">
          <span class="mn-wk-col">${w.by
            .filter((b) => b.v > 0)
            .map((b) => `<i class="mn-c-${b.k}" style="height:${((b.v / max) * 100).toFixed(1)}%"></i>`)
            .join('')}</span>
          <span class="mn-wk-val">${w.total ? fmtMoney(w.total, true) : '–'}</span>
          <span class="mn-wk-lbl muted">${S.parseKey(w.wk).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span></button>`
      )
      .join('')}</div>`;
  }

  function incomeCard(t) {
    const m = money();
    let html = `<section class="card mn-income"><div class="card-head card-head-row"><div><h3>Income</h3><p class="card-sub">Jobs, benefits and anything else that comes in. Use take-home pay.</p></div><b class="mn-head-total">${fmtMoney(per(t.income))} <small class="muted">${perWord()}</small></b></div>`;
    html += itemRows(
      'income',
      m.income.slice().sort((a, b) => monthly(b) - monthly(a)),
      (i) => `${esc((INCOME_KINDS.find((k) => k.k === i.kind) || INCOME_KINDS[2]).n)} · ${fmtMoney(num(i.amount))} ${everyOf(i.every).n}`,
      (i) => fmtMoney(per(monthly(i)))
    );
    if (t.earnedMonth > 0.004) html += `<p class="muted mn-note">Includes one-off earnings from the week log, about ${fmtMoney(per(t.earnedMonth))} ${perWord()} on average.</p>`;
    if (m.income.length > 1) html += `<p class="muted mn-note">${t.incomeBy.filter((x) => x.v).map((x) => `${x.n}s ${fmtMoney(per(x.v))}`).join(' · ')}</p>`;
    html += addArea('income', 'Add income');
    return html + '</section>';
  }

  function foodCard(t) {
    const f = t.food;
    const out = t.logged.by.food;
    let body;
    if (!f) body = `<p class="muted">No recipes on the Food page yet. Once you add recipes and prices there, the weekly food cost shows here and counts in Money out.</p>`;
    else
      body = `<div class="mn-kv">
        <div><span class="muted">Food shop (planned)</span><b>${fmtMoney(ui.per === 'week' ? f.week : fromWeek(f.week))}</b><small class="muted">${perWord()}</small></div>
        <div><span class="muted">This week’s shop</span><b>${fmtMoney(f.trip)}</b><small class="muted">what to buy now</small></div>
        <div><span class="muted">Eating out (logged)</span><b>${fmtMoney(ui.per === 'week' ? out : fromWeek(out))}</b><small class="muted">${perWord()}, average</small></div>
      </div>${f.missing ? `<p class="mn-warn">${f.missing} food item${f.missing === 1 ? ' has' : 's have'} no price on the Food page, so the real cost is a bit higher.</p>` : ''}`;
    return `<section class="card mn-food"><div class="card-head card-head-row"><div><h3>Food</h3><p class="card-sub">Carried over from the Food page. Change it there.</p></div><button class="small-btn" data-action="nav" data-view="food">Open Food</button></div>${body}</section>`;
  }

  function billCard(kind) {
    const m = money();
    const list = m.bills.filter((b) => b.kind === kind.k).sort((a, b) => monthly(b) - monthly(a));
    const total = sum(list, monthly);
    let html = `<section class="card mn-bills" id="mn-${kind.k}"><div class="card-head card-head-row"><div><h3>${kind.title}</h3><p class="card-sub">${kind.sub}</p></div><b class="mn-head-total">${fmtMoney(per(total))} <small class="muted">${perWord()}</small></b></div>`;
    const groups = kind.k === 'care' && list.length ? [['Every week', list.filter((b) => ['week', '2weeks'].includes(b.every))], ['Every month', list.filter((b) => ['4weeks', 'month'].includes(b.every))], ['Less often', list.filter((b) => ['quarter', 'year'].includes(b.every))]].filter((g) => g[1].length) : [['', list]];
    groups.forEach(([gname, glist]) => {
    if (gname) html += `<h4 class="mn-group">${gname} <span class="muted">${fmtMoney(per(sum(glist, monthly)))} ${perWord()}</span></h4>`;
    html += itemRows(
      'bill',
      glist,
      (b) => `${fmtMoney(num(b.amount))} ${everyOf(b.every).n}${b.day ? ` · due ${b.every === 'year' ? esc(b.day) : 'on the ' + ordinal(b.day)}` : ''}${kind.k === 'sub' ? ` · ${fmtMoney(monthly(b) * 12, true)} a year` : ''}`,
      (b) => fmtMoney(per(monthly(b))),
      kind.k === 'care' ? stockRow : null
    );
    });
    if (kind.k === 'care') {
      const lw = loggedWeekly().by.care;
      if (lw) html += `<p class="muted mn-note">Plus toiletries logged in the week log, about ${fmtMoney(ui.per === 'week' ? lw : fromWeek(lw))} ${perWord()}.</p>`;
    }
    if (kind.k === 'sub' && list.length) html += `<p class="muted mn-note">All subscriptions together: ${fmtMoney(total * 12, true)} a year.</p>`;
    if (kind.k === 'transport') {
      const lw = loggedWeekly().by.transport;
      if (lw) html += `<p class="muted mn-note">Plus logged trips, about ${fmtMoney(ui.per === 'week' ? lw : fromWeek(lw))} ${perWord()}.</p>`;
    }
    html += addArea('bill-' + kind.k, kind.add);
    return html + '</section>';
  }
  function ordinal(d) {
    const n = parseInt(d, 10);
    if (!n) return esc(d);
    const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
    return n + s;
  }

  function loansCard(t) {
    const m = money();
    let html = `<section class="card mn-loans"><div class="card-head card-head-row"><div><h3>Loans</h3><p class="card-sub">Student loan, other loans and cards. Add the interest rate to see when each is paid off.</p></div><b class="mn-head-total">${fmtMoney(t.owed)} <small class="muted">owed</small></b></div>`;
    if (m.loans.length)
      html += `<ul class="mn-items">${m.loans
        .slice()
        .sort((a, b) => num(b.balance) - num(a.balance))
        .map((l) => {
          if (ui.edit === l.id) return `<li class="mn-editing">${form('loan', l)}</li>`;
          const p = payoff(l);
          const kind = (LOAN_KINDS.find((k) => k.k === l.kind) || LOAN_KINDS[3]).n;
          let when;
          if (p.noPay) when = l.kind === 'student' ? 'No payment set. If it is taken from your pay, add that amount.' : 'No payment set.';
          else if (p.tooLow) when = `<span class="mn-warn">The payment doesn’t cover the interest (about ${fmtMoney(p.monthInterest)} a month), so it keeps growing.</span>`;
          else if (p.months > 0) when = `Paid off in ${fmtMoneyMonths(p)}`;
          else when = 'Paid off';
          return `<li><span class="mn-list-main"><span class="mn-item-name">${esc(l.name || kind)}</span><small class="muted">${esc(kind)}${l.rate !== '' && l.rate != null ? ` · ${esc(String(l.rate))}% a year` : ''}${num(l.payment) ? ` · paying ${fmtMoney(num(l.payment))} ${everyOf(l.every).n}` : ''}</small><small>${when}</small>${l.kind === 'student' ? '<small class="muted">Student loans often depend on income and may be written off after a set time; check your loan plan’s rules.</small>' : ''}</span>
            <b>${fmtMoney(num(l.balance))}</b><span class="mn-row-tools"><button class="small-btn" data-mn="edit" data-id="${l.id}">Edit</button></span></li>`;
        })
        .join('')}</ul>`;
    html += addArea('loan', 'Add a loan');
    return html + '</section>';
  }
  function fmtMoneyMonths(p) {
    return `${fmtMonths(p.months)} (${monthsFromNow(p.months)})${p.interest > 0.5 ? `, about ${fmtMoney(p.interest, true)} in interest` : ''}`;
  }

  function savingsCard(t) {
    const m = money();
    const outMonth = t.out;
    let html = `<section class="card mn-savings"><div class="card-head card-head-row"><div><h3>Savings</h3><p class="card-sub">Short term and mid term pots. Update the balance now and then to see progress.</p></div><b class="mn-head-total">${fmtMoney(t.saved)} <small class="muted">saved</small></b></div>`;
    TERMS.forEach((term) => {
      const list = m.savings.filter((s) => (s.term || 'short') === term.k);
      const tot = sum(list, (s) => num(s.balance));
      html += `<div class="mn-term"><h4>${term.n} <span class="muted">${fmtMoney(tot)}</span></h4><p class="muted mn-note">${term.sub}</p>`;
      if (term.k === 'short' && outMonth > 0 && (tot > 0 || list.length)) {
        const months = tot / outMonth;
        html += `<p class="mn-note ${months < 3 ? 'mn-warn' : 'mn-goodtext'}">Covers about ${months < 1 ? Math.round(months * 30) + ' days' : months.toFixed(1).replace(/\.0$/, '') + ' months'} of what goes out. A common aim is 3 to 6 months.</p>`;
      }
      if (list.length)
        html += `<ul class="mn-items">${list
          .map((s) => {
            if (ui.edit === s.id) return `<li class="mn-editing">${form('saving', s)}</li>`;
            const bal = num(s.balance);
            const goal = num(s.goal);
            const add = num(s.add) * everyOf(s.every).perMonth;
            const pct = goal ? Math.min(100, (bal / goal) * 100) : 0;
            let when = '';
            if (goal && bal >= goal) when = 'Goal reached';
            else if (goal) when = add > 0 ? `Goal in ${fmtMonths((goal - bal) / add)} (${monthsFromNow((goal - bal) / add)})` : 'Set how much you add to see when you reach it';
            const hist = (s.history || []).slice(-2);
            const change = hist.length === 2 ? num(hist[1].balance) - num(hist[0].balance) : null;
            return `<li><span class="mn-list-main"><span class="mn-item-name">${esc(s.name || 'Savings')}</span>
                <small class="muted">${add ? `adding ${fmtMoney(num(s.add))} ${everyOf(s.every).n}` : 'nothing added regularly'}${num(s.rate) ? ` · ${esc(String(s.rate))}% interest` : num(s.at) ? ` · ${fmtMoney(num(s.at), true)} at 65` : ''}${change != null ? ` · ${change >= 0 ? '+' : ''}${fmtMoney(change)} since ${fmtDate(hist[0].date)}` : ''}</small>
                ${goal ? `<span class="mn-goal"><span class="mn-track"><i class="mn-c-save" style="width:${pct.toFixed(1)}%"></i></span><small class="muted">${Math.round(pct)}% of ${fmtMoney(goal, true)}</small></span>` : ''}
                ${when ? `<small>${when}</small>` : ''}</span>
              <b>${fmtMoney(bal)}</b>
              <span class="mn-row-tools"><form class="mn-bal" data-mn-form="balance" data-id="${s.id}"><input name="balance" inputmode="decimal" placeholder="New balance" aria-label="New balance for ${esc(s.name || 'savings')}" autocomplete="off"><button class="small-btn" type="submit">Update</button></form><button class="small-btn" data-mn="edit" data-id="${s.id}">Edit</button></span></li>`;
          })
          .join('')}</ul>`;
      html += addArea('saving-' + term.k, `Add a ${term.n.toLowerCase()} pot`);
      html += '</div>';
    });
    return html + '</section>';
  }

  /** Savings not imported from the bank (KiwiSaver…), for the bank Accounts panel. */
  function otherAccounts() {
    const list = money().savings.filter((s) => !s.bankAcct);
    const term = (k) => (TERMS.find((t) => t.k === (k || 'short')) || TERMS[0]).n;
    return `<div class="mn-other">${list.length ? `<ul class="mn-items">${list
      .map((s) =>
        ui.edit === s.id
          ? `<li class="mn-editing">${form('saving', s)}</li>`
          : `<li><span class="mn-list-main"><span class="mn-item-name">${esc(s.name || 'Savings')}</span><small class="muted">${term(s.term)}${num(s.at) ? ` · ${fmtMoney(num(s.at), true)} at 65` : ''}</small></span><b>${fmtMoney(num(s.balance))}</b><span class="mn-row-tools"><button class="small-btn" data-mn="edit" data-id="${s.id}">Edit</button></span></li>`
      )
      .join('')}</ul>` : ''}${addArea('saving-long-acct', 'Add account')}</div>`;
  }

  function settingsCard() {
    const c = money().settings.currency || '';
    return `<details class="card mn-settings"><summary>Money settings</summary>
      <form class="row" data-mn-form="settings">
        <label class="field"><span>Currency symbol</span><input name="currency" value="${esc(c)}" placeholder="${esc(currency())} (same as Food)" maxlength="5"></label>
        <div class="button-row"><button class="secondary-btn" type="submit">Save</button></div>
      </form></details>`;
  }

  /** Rows of a simple list (income, bills) with Edit. */
  function itemRows(type, list, sub, right, extra) {
    if (!list.length) return '';
    return `<ul class="mn-items">${list
      .map((it) => {
        if (ui.edit === it.id) return `<li class="mn-editing">${form(type, it)}</li>`;
        return `<li><span class="mn-list-main"><span class="mn-item-name">${esc(it.name)}</span><small class="muted">${sub(it)}</small></span><b>${right(it)}</b><span class="mn-row-tools"><button class="small-btn" data-mn="edit" data-id="${it.id}">Edit</button></span>${extra ? extra(it) : ''}</li>`;
      })
      .join('')}</ul>`;
  }
  /** Got spare / Full / Half / Low / Buy more buttons for an amenity. */
  function stockRow(b) {
    const cur = b.stock || '';
    const note = cur === 'buy' ? 'On the Food shopping list' : cur === 'low' ? 'Shown as running low on the Food shopping list' : '';
    return `<div class="mn-stock" role="group" aria-label="How much ${esc(b.name)} is left">${STOCK.map((x) => `<button class="mn-stock-btn mn-st-${x.k} ${cur === x.k ? 'on' : ''}" data-mn="stock" data-id="${b.id}" data-stock="${x.k}" aria-pressed="${cur === x.k}">${x.n}</button>`).join('')}${note ? `<span class="mn-stock-note">${note}</span>` : ''}${b.boughtOn ? `<small class="mn-stock-note">bought ${fmtDate(b.boughtOn)}</small>` : ''}</div>`;
  }

  function addArea(key, label) {
    if (ui.adding === key) {
      const [type, sub] = key.split('-');
      return `<div class="mn-adding">${form(type, null, sub)}</div>`;
    }
    return `<button class="link-btn mn-add" data-mn="add" data-key="${key}">+ ${label}</button>`;
  }

  const sel = (name, opts, v) => `<select name="${name}">${opts.map((o) => `<option value="${o.k}" ${o.k === v ? 'selected' : ''}>${o.n}</option>`).join('')}</select>`;
  const inp = (label, name, v, ph, cls, extra) => `<label class="field ${cls || ''}"><span>${label}</span><input name="${name}" value="${esc(v == null ? '' : String(v))}" placeholder="${esc(ph || '')}" autocomplete="off" ${extra || ''}></label>`;

  /** Add / edit form for income, bill, loan or saving. */
  function form(type, it, sub) {
    const x = it || {};
    const id = it ? it.id : '';
    let f = '';
    if (type === 'income') {
      f += inp('Name', 'name', x.name, 'Café job', 'mn-grow', 'required');
      f += `<label class="field"><span>Kind</span>${sel('kind', INCOME_KINDS, x.kind || 'job')}</label>`;
      f += inp('Take-home amount', 'amount', x.amount, '0.00', 'mn-amt', 'inputmode="decimal" required');
      f += `<label class="field"><span>How often</span>${sel('every', EVERY, x.every || 'month')}</label>`;
    } else if (type === 'bill') {
      const kind = x.kind || sub || 'other';
      const k = BILL_KINDS.find((b) => b.k === kind) || BILL_KINDS[0];
      if (!it) f += `<input type="hidden" name="kind" value="${esc(kind)}">`;
      f += inp('Name', 'name', x.name, k.eg, 'mn-grow', 'required');
      f += inp('Cost', 'amount', x.amount, '0.00', 'mn-amt', 'inputmode="decimal" required');
      f += `<label class="field"><span>How often</span>${sel('every', EVERY, x.every || 'month')}</label>`;
      if (kind !== 'care') f += inp('Due (day of month)', 'day', x.day, 'e.g. 1', 'mn-amt');
      if (it) f += `<label class="field"><span>Card</span>${sel('kind', BILL_KINDS, kind)}</label>`;
    } else if (type === 'loan') {
      f += inp('Name', 'name', x.name, 'Student loan', 'mn-grow');
      f += `<label class="field"><span>Kind</span>${sel('kind', LOAN_KINDS, x.kind || 'student')}</label>`;
      f += inp('Still owed', 'balance', x.balance, '0.00', 'mn-amt', 'inputmode="decimal" required');
      f += inp('Interest % a year', 'rate', x.rate, 'e.g. 6.25', 'mn-amt', 'inputmode="decimal"');
      f += inp('Payment', 'payment', x.payment, '0.00', 'mn-amt', 'inputmode="decimal"');
      f += `<label class="field"><span>How often</span>${sel('every', EVERY, x.every || 'month')}</label>`;
    } else if (type === 'saving') {
      const term = x.term || sub || 'short';
      f += inp('Name', 'name', x.name, term === 'short' ? 'Emergency fund' : 'House deposit', 'mn-grow', 'required');
      f += `<label class="field"><span>Term</span>${sel('term', TERMS, term)}</label>`;
      f += inp('Balance now', 'balance', x.balance, '0.00', 'mn-amt', 'inputmode="decimal"');
      f += inp('Goal', 'goal', x.goal, 'optional', 'mn-amt', 'inputmode="decimal"');
      f += inp('Adding', 'add', x.add, '0.00', 'mn-amt', 'inputmode="decimal"');
      f += `<label class="field"><span>How often</span>${sel('every', EVERY, x.every || 'month')}</label>`;
      f += inp('Interest %', 'rate', x.rate, 'optional', 'mn-amt', 'inputmode="decimal"');
      f += inp('Projected at 65', 'at', x.at, 'optional', 'mn-amt', 'inputmode="decimal"');
    }
    return `<form class="mn-form row" data-mn-form="${type}" data-id="${id}">${f}
      <div class="button-row mn-form-btns"><button class="primary-btn" type="submit">${it ? 'Save' : 'Add'}</button><button class="secondary-btn" type="button" data-mn="cancel">Cancel</button>${it ? `<button class="danger-btn" type="button" data-mn="delete" data-id="${id}">Delete</button>` : ''}</div></form>`;
  }

  // ---------- actions ----------
  function rerender() {
    const main = document.getElementById('main');
    if (main && main.querySelector('.money-page')) main.innerHTML = renderPage();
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
  function focusFirst(sel) {
    setTimeout(() => {
      const el = document.querySelector(sel);
      if (el) el.focus();
    }, 20);
  }
  function findAny(id) {
    const m = money();
    for (const k of ['income', 'bills', 'loans', 'savings', 'spends', 'earnings', 'saved']) {
      const it = m[k].find((x) => x.id === id);
      if (it) return { list: k, it };
    }
    return null;
  }

  function handleClick(el) {
    const a = el.dataset.mn;
    const id = el.dataset.id;
    const m = money();
    switch (a) {
      case 'manual':
        ui.manualOpen = !ui.manualOpen;
        rerender();
        break;
      case 'box':
        ui.box = el.dataset.box;
        ui.edit = null;
        ui.adding = null;
        keepUi();
        rerender();
        break;
      case 'per':
        ui.per = el.dataset.per;
        keepUi();
        rerender();
        break;
      case 'week-prev':
        ui.week = S.addDays(ui.week || weekKey(), -7);
        rerender();
        break;
      case 'week-next': {
        const n = S.addDays(ui.week || weekKey(), 7);
        ui.week = n >= weekKey() ? '' : n;
        rerender();
        break;
      }
      case 'week-go':
        ui.week = el.dataset.week === weekKey() ? '' : el.dataset.week;
        rerender();
        break;
      case 'add':
        ui.adding = el.dataset.key;
        ui.edit = null;
        rerender();
        focusFirst('.mn-adding input:not([type=hidden])');
        break;
      case 'edit':
        ui.edit = id;
        ui.adding = null;
        rerender();
        focusFirst('.mn-editing input:not([type=hidden])');
        break;
      case 'cancel':
        ui.edit = null;
        ui.adding = null;
        rerender();
        break;
      case 'delete': {
        const f = findAny(id);
        if (!f || !confirm(`Delete ${f.it.name || 'this'}?`)) return;
        m[f.list] = m[f.list].filter((x) => x.id !== id);
        ui.edit = null;
        save();
        break;
      }
      case 'spend-del': {
        const s = m.spends.find((x) => x.id === id) || m.earnings.find((x) => x.id === id) || m.saved.find((x) => x.id === id);
        if (!s) return;
        if (m.saved.includes(s)) {
          // Take it back off the pot it went into.
          const pot = s.potId && m.savings.find((p) => p.id === s.potId);
          if (pot) setBalance(pot, Math.round((num(pot.balance) - num(s.amount)) * 100) / 100);
          m.saved = m.saved.filter((x) => x.id !== id);
        }
        m.spends = m.spends.filter((x) => x.id !== id);
        m.earnings = m.earnings.filter((x) => x.id !== id);
        save();
        toast(`Removed ${s.name || 'entry'}.`);
        break;
      }
      case 'stock': {
        const b = m.bills.find((x) => x.id === id);
        if (!b) return;
        b.stock = b.stock === el.dataset.stock ? '' : el.dataset.stock;
        save();
        if (b.stock === 'buy') toast(`${b.name} added to the shopping list on the Food page.`);
        break;
      }
      case 'examples':
        addExamples();
        save();
        toast('Example added. Edit or delete anything you like.');
        break;
      default:
    }
  }

  function handleChange(el) {
    if (el.name === 'cat' && el.closest('[data-mn-form="spend"]')) {
      ui.lastCat = el.value;
      const input = el.form.querySelector('[name=name]');
      if (input) input.placeholder = placeholderFor(el.value);
      const pot = el.form.querySelector('.mn-pot');
      if (pot) pot.classList.toggle('mn-hide', el.value !== 'saved' || !money().savings.length);
    }
  }

  function handleSubmit(form) {
    ui.dropDrafts = true; // what was typed is saved now, so start the form fresh
    const type = form.dataset.mnForm;
    const id = form.dataset.id;
    const fd = new FormData(form);
    const g = (k) => String(fd.get(k) == null ? '' : fd.get(k)).trim();
    const m = money();
    const numOrBlank = (k) => (g(k) === '' ? '' : num(g(k)));
    if (type === 'spend') {
      const amount = num(g('amount'));
      if (!(amount > 0)) throw new Error('Type a cost above 0.');
      const date = /^\d{4}-\d{2}-\d{2}$/.test(g('date')) ? g('date') : today();
      ui.lastCat = g('cat');
      if (g('cat') === 'saved') ui.lastPot = g('pot');
      const e = logSpend({ date, cat: g('cat'), name: g('name'), amount, potId: g('pot') });
      if (e.potId) {
        const pot = m.savings.find((p) => p.id === e.potId);
        toast(`${fmtMoney(e.amount)} added to ${pot.name || 'savings'}: now ${fmtMoney(num(pot.balance))}.`);
      }
      ui.week = weekKey(date) === weekKey() ? '' : weekKey(date);
      save();
      focusFirst('[data-mn-form="spend"] [name=name]');
      return;
    }
    if (type === 'settings') {
      m.settings.currency = g('currency');
      save();
      toast('Saved.');
      return;
    }
    if (type === 'balance') {
      const s = m.savings.find((x) => x.id === id);
      if (!s || g('balance') === '') return;
      setBalance(s, num(g('balance')));
      save();
      toast(`${s.name}: ${fmtMoney(num(s.balance))}`);
      return;
    }
    let data;
    let list;
    if (type === 'income') {
      list = 'income';
      data = { name: g('name'), kind: g('kind'), amount: num(g('amount')), every: g('every') };
    } else if (type === 'bill') {
      list = 'bills';
      data = { name: g('name'), kind: g('kind'), amount: num(g('amount')), every: g('every'), day: g('day') };
    } else if (type === 'loan') {
      list = 'loans';
      data = { name: g('name'), kind: g('kind'), balance: num(g('balance')), rate: numOrBlank('rate'), payment: num(g('payment')), every: g('every') };
    } else if (type === 'saving') {
      list = 'savings';
      data = { name: g('name'), term: g('term'), goal: numOrBlank('goal'), add: num(g('add')), every: g('every'), rate: numOrBlank('rate'), at: numOrBlank('at') };
    } else return;
    const old = id ? m[list].find((x) => x.id === id) : null;
    if (old) {
      Object.assign(old, data);
      if (type === 'saving' && num(g('balance')) !== num(old.balance)) setBalance(old, num(g('balance')));
    } else {
      const it = Object.assign({ id: uid(), added: today() }, data);
      if (type === 'saving') setBalance(it, num(g('balance')));
      m[list].push(it);
    }
    ui.edit = null;
    ui.adding = null;
    save();
  }

  function setBalance(s, v) {
    s.balance = v;
    if (!Array.isArray(s.history)) s.history = [];
    const last = s.history[s.history.length - 1];
    if (last && last.date === today()) last.balance = v;
    else s.history.push({ date: today(), balance: v });
    if (s.history.length > 120) s.history = s.history.slice(-120);
  }

  /** Log one spend. Used by the form and by Claude. */
  function logSpend(o) {
    const earn = o.cat === 'earn';
    const moved = o.cat === 'saved';
    const cat = earn ? 'earn' : moved ? 'saved' : CATS.some((c) => c.k === o.cat) ? o.cat : OLD_CATS[o.cat] || 'other';
    const amount = num(o.amount);
    if (!(amount > 0)) throw new Error('Amount must be above 0.');
    let date = /^\d{4}-\d{2}-\d{2}$/.test(o.date || '') ? o.date : today();
    if (date > today()) {
      if (!o.clampDate) throw new Error("Can't log money on a future day.");
      date = today();
    }
    const s = { id: uid(), date, cat, name: String(o.name || '').slice(0, 120), amount: Math.round(amount * 100) / 100 };
    if (o.todoId) s.todoId = o.todoId;
    if (moved) {
      const m = money();
      const pot = o.potId ? m.savings.find((p) => p.id === o.potId) : !o.potId && o.potId !== '' && m.savings.length === 1 ? m.savings[0] : null;
      if (pot) {
        s.potId = pot.id;
        setBalance(pot, Math.round((num(pot.balance) + s.amount) * 100) / 100);
      }
      m.saved.push(s);
    } else if (earn) money().earnings.push(s);
    else money().spends.push(s);
    return s;
  }

  // ---------- to-dos that spend or earn ----------
  const MONEY_TYPES = [
    { k: '', n: 'No' },
    { k: 'spend', n: 'Spend' },
    { k: 'earn', n: 'Earn' },
  ];
  /** Field on the to-do edit form. */
  function todoField(t) {
    const mo = t.money || {};
    return `<fieldset class="field mn-todo-field"><legend>Money <span class="muted">(ticking it off logs the amount on the Money page)</span></legend>
      <div class="row">
        <label class="field"><span>Type</span><select name="moneyType" onchange="this.closest('fieldset').classList.toggle('mn-todo-off', !this.value); this.closest('fieldset').querySelector('[name=moneyCat]').disabled = this.value !== 'spend'">${MONEY_TYPES.map((o) => `<option value="${o.k}" ${o.k === (mo.type || '') ? 'selected' : ''}>${o.n}</option>`).join('')}</select></label>
        <label class="field"><span>Kind</span><select name="moneyCat" ${mo.type === 'spend' ? '' : 'disabled'}>${CATS.map((c) => `<option value="${c.k}" ${c.k === (mo.cat || 'other') ? 'selected' : ''}>${c.n}</option>`).join('')}</select></label>
        <label class="field"><span>Expected amount <span class="muted">(optional)</span></span><input name="moneyAmount" inputmode="decimal" value="${mo.amount ? esc(String(mo.amount)) : ''}" placeholder="${esc(currency())}0.00" autocomplete="off"></label>
      </div></fieldset>`;
  }
  function readTodoField(fd) {
    const type = String(fd.get('moneyType') || '');
    if (type !== 'spend' && type !== 'earn') return null;
    const amount = num(fd.get('moneyAmount'));
    return { type, cat: type === 'spend' ? String(fd.get('moneyCat') || 'other') : '', amount: amount > 0 ? amount : null };
  }
  function todoTag(t) {
    const mo = t.money;
    if (!mo || !mo.type) return '';
    if (t.type === 'reward') return `<span class="mn-todo-tag mn-todo-spend" title="Logged on the Money page when claimed">${fmtMoney(num(mo.amount))}</span>`;
    const logged = todoLogged(t.id);
    const amt = logged ? num(logged.amount) : num(mo.amount);
    const word = mo.type === 'earn' ? 'Earn' : 'Spend';
    return `<span class="mn-todo-tag mn-todo-${mo.type}" title="${mo.type === 'earn' ? 'Money in' : 'Money out'}, logged on the Money page when ticked">${logged ? (mo.type === 'earn' ? 'Earned' : 'Spent') : word}${amt ? ' ' + (mo.type === 'earn' ? '+' : '') + fmtMoney(amt) : ''}</span>`;
  }
  function todoLogged(todoId) {
    const m = money();
    return m.spends.concat(m.earnings).find((x) => x.todoId === todoId) || null;
  }
  /** Remove what a to-do logged (when it is unticked). */
  function unlogTodo(todoId) {
    const m = money();
    const before = m.spends.length + m.earnings.length;
    m.spends = m.spends.filter((x) => x.todoId !== todoId);
    m.earnings = m.earnings.filter((x) => x.todoId !== todoId);
    return before !== m.spends.length + m.earnings.length;
  }
  /** Ask how much a spend / earn to-do came to, log it, then call done(). */
  function askTodo(task, date, done) {
    const mo = task.money;
    const earn = mo.type === 'earn';
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><form class="mn-ask">
      <h3>${esc(task.title)}</h3>
      <p class="muted">${earn ? 'How much did you earn?' : 'How much did you spend?'} It goes on the Money page.</p>
      <div class="row">
        <label class="field"><span>${earn ? 'Earned' : 'Spent'}</span><input name="amount" inputmode="decimal" value="${mo.amount ? esc(String(mo.amount)) : ''}" placeholder="${esc(currency())}0.00" autocomplete="off" required></label>
        ${earn ? '' : `<label class="field"><span>Kind</span><select name="cat">${CATS.map((c) => `<option value="${c.k}" ${c.k === (mo.cat || 'other') ? 'selected' : ''}>${c.n}</option>`).join('')}</select></label>`}
      </div>
      <div class="button-row end">
        <button type="button" class="text-btn" data-mn-close>Cancel</button>
        <button type="button" class="secondary-btn" data-mn-skip>Done, don't log money</button>
        <button type="submit" class="primary-btn">Done and log</button>
      </div></form></div>`;
    document.body.appendChild(wrap);
    const close = () => wrap.remove();
    wrap.addEventListener('mousedown', (e) => e.target === wrap && close());
    const form = wrap.querySelector('form');
    const input = form.querySelector('[name=amount]');
    input.focus();
    input.select();
    wrap.querySelector('[data-mn-close]').onclick = close;
    wrap.querySelector('[data-mn-skip]').onclick = () => {
      close();
      done();
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const amount = num(input.value);
      if (!(amount > 0)) {
        input.focus();
        return;
      }
      try {
        unlogTodo(task.id);
        const s = logSpend({ date, cat: earn ? 'earn' : form.cat.value, name: task.title, amount, todoId: task.id, clampDate: true });
        close();
        done(); // saves and re-renders
        S.saveNow();
        toast(`${earn ? 'Earned' : 'Spent'} ${fmtMoney(s.amount)} logged on the Money page.`);
      } catch (err) {
        alert(err.message);
      }
    };
  }

  // ---------- rewards that cost money ----------
  /** Field on the reward edit form: what claiming it costs. */
  function rewardField(t) {
    const mo = (t && t.money) || {};
    return `<fieldset class="field mn-todo-field"><legend>Costs</legend>
      <div class="row">
        <label class="field"><span>Amount</span><input name="costAmount" inputmode="decimal" value="${mo.amount ? esc(String(mo.amount)) : ''}" placeholder="${esc(currency())}0.00" autocomplete="off"></label>
        <label class="field"><span>Kind</span><select name="costCat">${CATS.map((c) => `<option value="${c.k}" ${c.k === (mo.cat || 'fun') ? 'selected' : ''}>${c.n}</option>`).join('')}</select></label>
      </div></fieldset>`;
  }
  function readRewardField(fd) {
    const amount = num(fd.get('costAmount'));
    return amount > 0 ? { type: 'spend', cat: String(fd.get('costCat') || 'fun'), amount: Math.round(amount * 100) / 100 } : null;
  }
  // Claiming a reward logs its cost; taking the claim back removes it.
  S.onEntry((kind, e, task) => {
    if (!task || task.type !== 'reward') return;
    const m = money();
    if (kind === 'remove') {
      m.spends = m.spends.filter((x) => x.entryId !== e.id);
      return;
    }
    const mo = task.money;
    if (!mo || e.outcome !== 'success' || !(num(mo.amount) > 0)) return;
    try {
      const sp = logSpend({ date: e.date, cat: mo.cat || 'fun', name: task.title, amount: mo.amount, clampDate: true });
      sp.entryId = e.id;
      setTimeout(() => toast(`Spent ${fmtMoney(sp.amount)} logged on the Money page.`), 0);
    } catch (err) {
      /* a bad amount just doesn't log */
    }
  });

  // ---------- savings goals as to-dos ----------
  // Every pot with a goal has a to-do ("Save £1,500 for Emergency fund"),
  // ticked by itself once the balance reaches the goal.
  let syncing = false;
  function goalTitle(pot) {
    return `Save ${fmtMoney(num(pot.goal), true)} for ${pot.name || 'savings'}`;
  }
  function goalDue(pot) {
    const add = num(pot.add) * everyOf(pot.every).perMonth;
    const left = num(pot.goal) - num(pot.balance);
    if (!(add > 0) || !(left > 0)) return null;
    const d = new Date();
    d.setMonth(d.getMonth() + Math.ceil(left / add));
    return S.dateKey(d);
  }
  function syncGoals() {
    if (syncing) return;
    syncing = true;
    try {
      const pots = money().savings;
      const todos = S.listTasks({ type: 'todo', includeArchived: true }).filter((t) => t.savingsPot);
      pots.forEach((pot) => {
        const goal = num(pot.goal);
        const t = todos.find((x) => x.savingsPot === pot.id);
        const reached = goal > 0 && num(pot.balance) >= goal;
        if (!(goal > 0)) {
          if (t && !t.done) S.deleteTask(t.id);
          return;
        }
        if (!t) {
          // made once; if you delete the to-do it stays gone
          if (reached || pot.goalTodo) return;
          pot.goalTodo = S.addTask({ type: 'todo', title: goalTitle(pot), savingsPot: pot.id, due: goalDue(pot), tags: ['savings'] }).id;
          S.saveQuiet();
          return;
        }
        const patch = {};
        if (t.title !== goalTitle(pot) && !t.done) patch.title = goalTitle(pot);
        const due = goalDue(pot);
        if (!t.done && due && due !== t.due) patch.due = due;
        if (Object.keys(patch).length) S.updateTask(t.id, patch);
        if (reached && !t.done && !t.archived) S.logEntry(t.id, { outcome: 'success' });
      });
      todos.forEach((t) => {
        if (!pots.some((p) => p.id === t.savingsPot) && !t.done) S.deleteTask(t.id);
      });
    } finally {
      syncing = false;
    }
  }
  let syncTimer = null;
  S.subscribe(() => {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncGoals, 0);
  });
  setTimeout(syncGoals, 0);

  /** Money out per day (spending log, rewards, spend to-dos; not money moved into savings). */
  function spentOn(date) {
    return money().spends.reduce((a, x) => a + (x.date === date ? num(x.amount) : 0), 0);
  }
  function firstSpend() {
    return money().spends.reduce((m, x) => (!m || x.date < m ? x.date : m), '') || null;
  }

  function addExamples() {
    const m = money();
    const mk = (o) => Object.assign({ id: uid(), added: today() }, o);
    m.income.push(mk({ name: 'Part-time job', kind: 'job', amount: 820, every: 'month' }), mk({ name: 'Maintenance support', kind: 'benefit', amount: 150, every: '4weeks' }));
    m.bills.push(
      mk({ kind: 'house', name: 'Rent (my share)', amount: 450, every: 'month', day: '1' }),
      mk({ kind: 'house', name: 'Energy and internet', amount: 55, every: 'month', day: '15' }),
      mk({ kind: 'sub', name: 'Music streaming', amount: 11.99, every: 'month' }),
      mk({ kind: 'sub', name: 'Game pass', amount: 14.99, every: 'month' }),
      mk({ kind: 'sub', name: 'Phone', amount: 12, every: 'month' }),
      mk({ kind: 'transport', name: 'Bus pass', amount: 40, every: 'month' }),
      mk({ kind: 'care', name: 'Toothpaste', amount: 2.5, every: 'month' }),
      mk({ kind: 'care', name: 'Mouthwash', amount: 3, every: 'month' }),
      mk({ kind: 'care', name: 'Moisturiser', amount: 6, every: 'month' }),
      mk({ kind: 'care', name: 'Toilet roll', amount: 3.5, every: 'week' })
    );
    m.loans.push(mk({ name: 'Student loan', kind: 'student', balance: 28500, rate: 6.25, payment: 0, every: 'month' }), mk({ name: 'Laptop loan', kind: 'loan', balance: 420, rate: 9.9, payment: 35, every: 'month' }));
    const s1 = mk({ name: 'Emergency fund', term: 'short', goal: 1500, add: 50, every: 'month', rate: '' });
    const s2 = mk({ name: 'Car', term: 'mid', goal: 4000, add: 60, every: 'month', rate: 3.5 });
    s1.history = [{ date: S.addDays(today(), -30), balance: 600 }];
    setBalance(s1, 650);
    setBalance(s2, 900);
    m.savings.push(s1, s2);
    const d = (n) => S.addDays(today(), -n);
    [
      [0, 'transport', 'Train to see family', 14.6],
      [1, 'fun', 'Indie game on sale', 9.99],
      [2, 'food', 'Lunch out', 7.5],
      [5, 'transport', 'Taxi home', 11],
      [8, 'clothes', 'Socks', 4.99],
      [10, 'fun', 'Cinema', 9],
      [15, 'fun', 'New game release', 49.99],
      [20, 'transport', 'Train', 14.6],
      [26, 'food', 'Coffee', 3.2],
    ].forEach(([n, cat, name, amount]) => m.spends.push({ id: uid(), date: d(n), cat, name, amount }));
  }

  // ---------- wiring ----------
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-mn]');
    if (!el || el.disabled) return;
    ev.preventDefault();
    handleClick(el);
  });
  document.addEventListener('change', (ev) => {
    if (ev.target.closest && ev.target.closest('.money-page')) handleChange(ev.target);
  });
  document.addEventListener('submit', (ev) => {
    const form = ev.target.closest && ev.target.closest('[data-mn-form]');
    if (!form) return;
    ev.preventDefault();
    try {
      handleSubmit(form);
    } catch (e) {
      ui.dropDrafts = false;
      console.error(e);
      alert(e.message);
    }
  });

  /** A short summary for Claude. */
  function snapshot() {
    money();
    const t = totals();
    const r = (n) => Math.round(n * 100) / 100;
    const wk = weekKey();
    return {
      currency: currency(),
      per_month: { income: r(t.income), out: r(t.out), into_savings: r(t.saveAdd), left_over: r(t.left), by_kind: Object.fromEntries(t.parts.map((p) => [p.k, r(p.v)])) },
      food_week_from_food_page: t.food ? r(t.food.week) : null,
      this_week_spends: spendsIn(wk, S.addDays(wk, 6)).map((s) => ({ date: s.date, kind: s.cat, what: s.name, amount: s.amount })),
      left_over_this_week_so_far: Math.round(t.week.left * 100) / 100,
      this_week_placed_in_savings: money().saved.filter((e) => e.date >= wk && e.date <= S.addDays(wk, 6)).map((e) => ({ date: e.date, what: e.name, amount: e.amount })),
      this_week_earned: money().earnings.filter((e) => e.date >= wk && e.date <= S.addDays(wk, 6)).map((e) => ({ date: e.date, what: e.name, amount: e.amount })),
      amenities: money().bills.filter((b) => b.kind === 'care').map((b) => ({ name: b.name, amount: b.amount, every: b.every, stock: b.stock || '' })),
      subscriptions: money().bills.filter((b) => b.kind === 'sub').map((b) => ({ name: b.name, amount: b.amount, every: b.every })),
      loans: money().loans.map((l) => {
        const p = payoff(l);
        return { name: l.name, kind: l.kind, owed: l.balance, rate: l.rate, payment: l.payment, every: l.every, months_left: isFinite(p.months) ? Math.ceil(p.months) : null };
      }),
      savings: money().savings.map((s) => ({ name: s.name, term: s.term, balance: s.balance, goal: s.goal || null })),
      total_saved: r(t.saved),
      total_owed: r(t.owed),
      bank_month: window.MoneyBank ? MoneyBank.snapshot() : undefined,
    };
  }

  window.Money = { renderPage, projection, otherAccounts, snapshot, logSpend, totals, CATS, todoField, readTodoField, todoTag, askTodo, unlogTodo, rewardField, readRewardField, syncGoals, spentOn, firstSpend, currency, fmtMoney, _ui: ui };
})();
