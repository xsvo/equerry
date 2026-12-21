/*
 * Bank import for the Money page (Kiwibank exports: CSV, OFX, QIF, JSON).
 * Reads the files in the browser, keeps transactions in state.money.bank,
 * shows how Accounts / Short / Mid / Long term balances changed each month,
 * lets you sort spending into categories one after another (remembering the
 * category for each payee) and ends with where the money went plus what to
 * cut and where to put it.
 *
 * state.money.bank = {
 *   accounts: { [num]: { num, name, term: account|short|long|skip, potId, sure } },
 *   tx: [{ id, a, d, amt, desc, payee, key, bal, seq, cat, how }],
 *   payees: { [key]: cat }
 * }
 * Money.renderPage() calls MoneyBank.render(); clicks use data-mb.
 */
(function () {
  'use strict';
  const S = window.Store;
  const esc = window.Charts.esc;

  // Spending categories, in sorter order, with the key that picks each one.
  const CATS = [
    { k: 'groceries', n: 'Food shop', key: '1' },
    { k: 'food', n: 'Eating out', key: '2', want: true },
    { k: 'house', n: 'House', key: '3' },
    { k: 'sub', n: 'Subscriptions', key: '4', want: true },
    { k: 'transport', n: 'Transport', key: '5' },
    { k: 'fun', n: 'Going out / hobbies', key: '6', want: true },
    { k: 'clothes', n: 'Clothes', key: '7', want: true },
    { k: 'care', n: 'Personal care', key: '8' },
    { k: 'health', n: 'Health', key: '9' },
    { k: 'home', n: 'Household', key: '0' },
    { k: 'tech', n: 'Tech', key: 'q', want: true },
    { k: 'learning', n: 'Learning', key: 'w' },
    { k: 'gifts', n: 'Gifts / giving', key: 'e', want: true },
    { k: 'bills', n: 'Fees / one-off bills', key: 'r' },
    { k: 'loans', n: 'Loan payments', key: 't' },
    { k: 'other', n: 'Other', key: 'y', want: true },
    { k: 'save', n: 'Into savings', key: 'u', notSpend: true },
    { k: 'skip', n: 'Not spending', key: 'i', notSpend: true },
  ];
  const CUSTOM_KEYS = 'opasdfghjklzxcvbnm';
  const WHY_DEFAULT = ['Needed / planned', 'Friends', 'Cravings / bored', 'Treat'];
  /** Built-in categories (renamed or merged away as you chose) plus your own (What it was). */
  function allCats() {
    const b = bank();
    const own = (b.cats || []).map((c, i) => ({ k: c.k, n: c.n, key: CUSTOM_KEYS[i] || '', want: true, own: true }));
    const built = (l) => l.filter((c) => !b.catMerge[c.k]).map((c) => (b.catNames[c.k] ? Object.assign({}, c, { n: b.catNames[c.k] }) : c));
    return built(CATS.slice(0, 16)).concat(own, built(CATS.slice(16)));
  }
  /** Where a category ended up after merges. */
  function resolveCat(k) {
    const mg = bank().catMerge;
    for (let i = 0; i < 10 && k && mg[k]; i++) k = mg[k];
    return k;
  }
  const catOf = (k) => allCats().find((c) => c.k === resolveCat(k)) || (k === 'in' ? { k: 'in', n: 'Money in', notSpend: true } : CATS[15]);
  const whys = () => bank().whys;
  const whyName = (k) => (whys().find((w) => w.k === k) || {}).n || '';
  const isSpend = (k) => !!k && k !== 'in' && k !== 'save' && k !== 'skip';
  const GROUPS = [
    { k: 'account', n: 'Accounts' },
    { k: 'short', n: 'Short term' },
    { k: 'mid', n: 'Mid term' },
    { k: 'long', n: 'Long term' },
  ];
  const SAVING = ['short', 'mid', 'long'];

  // First-time guesses for NZ shops and services (a remembered payee always wins).
  const GUESS = [
    ['groceries', /NEW WORLD|COUNTDOWN|WOOLWORTHS|PAK ?N ?SAVE|PAKNSAVE|FOUR SQUARE|FRESH CHOICE|SUPERVALUE|FARRO|BIN INN|COMMONSENSE|HUCKLEBERRY|VEGE|FRUIT|PRODUCE|ORGANIC|SUPERMARKET|GROCER/],
    ['food', /UBER ?EATS|DELIVEREASY|MENULOG|DOORDASH|CAFE|COFFEE|ESPRESSO|SUSHI|BURGER|PIZZA|DOMINO|SUBWAY|KEBAB|BAKERY|RESTAURANT|TAKEAWAY|NOODLE|DUMPLING|THAI|INDIAN|CURRY|RAMEN|BURRITO|MEXICAN|HELL PIZZA|MCDONALD|KFC|BURGER KING|BAR\b|PUB\b|BREWERY/],
    ['transport', /Z ENERGY|\bBP\b|MOBIL|\bGULL\b|CALTEX|WAITOMO|\bNPD\b|\bAT HOP\b|AT PUBLIC|SNAPPER|METLINK|BEE CARD|\bUBER\b(?! ?EATS)|TAXI|PARKING|NZTA|WAKA KOTAHI|AIR ?NZ|AIR NEW ZEALAND|JETSTAR|INTERCITY|INTERISLANDER|BLUEBRIDGE|\bLIME\b|BEAM\b|FUEL/],
    ['house', /CONTACT ENERGY|MERCURY|GENESIS|MERIDIAN|ELECTRIC KIWI|POWERSHOP|FLICK|NOVA ENERGY|TRUSTPOWER|WATERCARE|WELLINGTON WATER|RATES|COUNCIL|\bRENT\b|TENANCY|PROPERTY|SPARK|ONE NZ|ONE\.NZ|VODAFONE|2DEGREES|SKINNY|ORCON|SLINGSHOT|WOOSH|VORTEX|INSURANCE|\bAMI\b|\bAA INS|TOWER INS|\bSTATE INS/],
    ['sub', /NETFLIX|SPOTIFY|DISNEY|\bNEON\b|APPLE\.COM|ITUNES|ICLOUD|GOOGLE|YOUTUBE|AMAZON PRIME|PRIME VIDEO|XBOX|PLAYSTATION|\bPSN\b|NINTENDO ONLINE|PATREON|OPENAI|CHATGPT|ANTHROPIC|CLAUDE|ADOBE|MICROSOFT|DROPBOX|AUDIBLE|KINDLE UNL|LES MILLS|CITYFITNESS|SNAP FITNESS|ANYTIME FITNESS|JETTS|\bGYM\b|SKY TV|SKY NETWORK|TVNZ|DUOLINGO/],
    ['fun', /STEAM|EPIC GAMES|NINTENDO|EB GAMES|GAMES|CINEMA|EVENT CINEMAS|READING CINEMA|HOYTS|TICKETEK|TICKETMASTER|EVENTFINDA|IAMTIX|CLIMB|BOWL|MINI GOLF|MUSEUM|ZOO|CONCERT/],
    ['clothes', /\bH ?& ?M\b|UNIQLO|COTTON ON|GLASSONS|HALLENSTEIN|NUMBER ONE SHOES|PLATYPUS|REBEL SPORT|MACPAC|KATHMANDU|SHOES|SHOE CLINIC|JAY JAYS|ICEBREAKER|ALLBIRDS|HUFFER|STAX/],
    ['care', /BARBER|HAIR|SALON|PRICELINE|LUSH|\bMECCA\b|SEPHORA|BEAUTY/],
    ['health', /CHEMIST|PHARMACY|UNICHEM|LIFE PHARMACY|DOCTOR|MEDICAL|MEDICAL CENTRE|DENTAL|DENTIST|PHYSIO|HEALTH|OPTOMETR|SPECSAVERS|HOSPITAL/],
    ['home', /BUNNINGS|MITRE ?10|THE WAREHOUSE|WAREHOUSE STATIONERY|KMART|BRISCOES|FARMERS|IKEA|SPOTLIGHT|HOMETOWN|COUNTRY ROAD HOME|TORPEDO7|\bPLACEMAKERS\b/],
    ['tech', /NOEL LEEMING|JB HI-?FI|PB TECH|HARVEY NORMAN|COMPUTER LOUNGE|MIGHTY APE|APPLE STORE|SAMSUNG/],
    ['learning', /WHITCOULLS|PAPER PLUS|BOOK|UNIVERSITY|POLYTECH|\bUDEMY\b|COURSERA|STUDYLINK FEE|LIBRARY/],
    ['gifts', /GIVEALITTLE|DONATION|RED CROSS|\bSPCA\b|CHARITY|GREENPEACE|FOREST ?& ?BIRD|WWF|SAFE INC|OXFAM|UNICEF/],
    ['bills', /\bFEE\b|FEES|ACCOUNT FEE|INTEREST CHARGED|DEBIT INTEREST|OVERDRAWN|DISHONOUR|\bFINE\b|INFRINGEMENT|\bIRD\b(?!.*STUDENT)/],
    ['loans', /STUDENT LOAN|LOAN REPAY|AFTERPAY|LAYBUY|\bZIP\b|HUMM|Q ?CARD|GEM VISA|CREDIT CARD/],
    ['save', /KIWISAVER|SHARESIES|\bHATCH\b|SIMPLICITY|INVESTNOW|KERNEL|SMARTSHARES|MILFORD|SUPERLIFE|STAKE\b/],
  ];

  const ui = { month: '', sorting: false, pos: 0, undo: [], open: '', mapping: false, msg: '', why: '', span: 1, shopSort: 'v', adding: '' };

  // ---------- data ----------
  function bank() {
    const st = S.getState();
    if (!st.money || typeof st.money !== 'object') st.money = {};
    const m = st.money;
    if (!m.bank || typeof m.bank !== 'object') m.bank = {};
    const b = m.bank;
    if (!b.accounts || typeof b.accounts !== 'object') b.accounts = {};
    if (!Array.isArray(b.tx)) b.tx = [];
    if (!b.payees || typeof b.payees !== 'object') b.payees = {};
    if (!b.payeeWhy || typeof b.payeeWhy !== 'object') b.payeeWhy = {};
    if (!Array.isArray(b.cats)) b.cats = [];
    if (!Array.isArray(b.whys)) b.whys = WHY_DEFAULT.map((n, i) => ({ k: 'w' + i, n }));
    if (!b.catMerge || typeof b.catMerge !== 'object') b.catMerge = {};
    if (!b.catNames || typeof b.catNames !== 'object') b.catNames = {};
    if (!b.merged1) {
      // Merged lists: Unplanned cravings + Bored, Personal care + Health.
      b.merged1 = true;
      const find = (n) => b.whys.find((w) => w.n.toLowerCase() === n);
      const cr = find('unplanned cravings');
      const bo = find('bored');
      if (cr && bo) mergeTag(b, 'why', bo.k, cr.k);
      if (cr) cr.n = 'Cravings / bored';
      if (!b.catMerge.health) mergeTag(b, 'what', 'health', 'care');
      if (!b.catNames.care) b.catNames.care = 'Health / care';
    }
    if (!b.merged2) {
      // Needed + Planned are one reason.
      b.merged2 = true;
      const find = (n) => b.whys.find((w) => w.n.toLowerCase() === n);
      const ne = find('needed');
      const pl = find('planned');
      if (ne && pl) mergeTag(b, 'why', pl.k, ne.k);
      if (ne) ne.n = 'Needed / planned';
    }
    return b;
  }
  const M = () => window.Money;
  const fmt = (n, whole) => (M() ? M().fmtMoney(n, whole) : (n < 0 ? '−$' : '$') + Math.abs(n).toFixed(2));
  const r2 = (n) => Math.round(n * 100) / 100;
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const sum = (l, f) => l.reduce((s, x) => s + f(x), 0);
  const monthOf = (d) => d.slice(0, 7);
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  function monthName(ym, long) {
    const [y, mo] = ym.split('-').map(Number);
    return new Date(y, mo - 1, 1).toLocaleDateString(undefined, long ? { month: 'long', year: 'numeric' } : { month: 'short' });
  }
  function addMonth(ym, n) {
    const [y, mo] = ym.split('-').map(Number);
    const d = new Date(y, mo - 1 + n, 1);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }
  function fmtDay(k) {
    return S.parseKey(k).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  }

  // ---------- parsing ----------
  const pad = (n) => String(n).padStart(2, '0');
  /** Any date the bank might write, NZ day-first, to YYYY-MM-DD. */
  function parseDate(v) {
    const s = String(v == null ? '' : v).trim();
    if (!s) return '';
    let m = s.match(/^(\d{4})(\d{2})(\d{2})/); // OFX 20261128120000
    if (m && !/[-/.]/.test(s.slice(0, 8))) return `${m[1]}-${m[2]}-${m[3]}`;
    m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
    if (m) {
      const y = m[3].length === 2 ? '20' + m[3] : m[3];
      return `${y}-${pad(m[2])}-${pad(m[1])}`;
    }
    m = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[A-Za-z]*\.?[\s-,]+(\d{2,4})/);
    if (m && MONTHS.includes(m[2].toLowerCase())) {
      const y = m[3].length === 2 ? '20' + m[3] : m[3];
      return `${y}-${pad(MONTHS.indexOf(m[2].toLowerCase()) + 1)}-${pad(m[1])}`;
    }
    m = s.match(/^([A-Za-z]{3})[A-Za-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/);
    if (m && MONTHS.includes(m[1].toLowerCase())) return `${m[3]}-${pad(MONTHS.indexOf(m[1].toLowerCase()) + 1)}-${pad(m[2])}`;
    return '';
  }
  const NUM_RE = /^\(?[-+−]?\s*\$?\s*[\d,]*\.?\d+\)?\s*(CR|DR)?$/i;
  function parseNum(v) {
    if (typeof v === 'number') return v;
    const s = String(v == null ? '' : v).trim();
    if (!s || !NUM_RE.test(s)) return null;
    let n = parseFloat(s.replace(/[^0-9.]/g, ''));
    if (!isFinite(n)) return null;
    if (/^\(|[-−]|DR$/i.test(s)) n = -n;
    return n;
  }
  /** Bank account numbers as 38-9012-0123456-00. */
  function normAcct(v) {
    const d = String(v || '').replace(/\D/g, '');
    if (d.length >= 15 && d.length <= 16) return `${d.slice(0, 2)}-${d.slice(2, 6)}-${d.slice(6, 13)}-${d.slice(13)}`;
    return String(v || '').trim();
  }
  const ACCT_RE = /\b\d{2}[- ]?\d{4}[- ]?\d{7}[- ]?\d{2,3}\b/;

  function csvRows(text) {
    const rows = [];
    let row = [];
    let cell = '';
    let q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') {
          if (text[i + 1] === '"') {
            cell += '"';
            i++;
          } else q = false;
        } else cell += c;
      } else if (c === '"') q = true;
      else if (c === ',') {
        row.push(cell);
        cell = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else cell += c;
    }
    if (cell || row.length) {
      row.push(cell);
      rows.push(row);
    }
    return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some((x) => x));
  }

  /** Which column is which, from header names (CSV headers or JSON keys). */
  function mapCols(names) {
    const low = names.map((h) => String(h).toLowerCase().replace(/[_]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim());
    const find = (re, not) => low.findIndex((h) => re.test(h) && !(not && not.test(h)));
    const c = {
      acct: find(/^account( number| no\.?| num)?$|^account ?number|^accountnumber$|^account id$/),
      date: find(/^(transaction )?date$|^date|posted|transaction date/, /processed|value date/),
      desc: find(/memo|description|details|particulars|narrative|^transaction$|^text$/),
      payee: find(/op name|other party( name)?$|payee|merchant|counterparty|^name$/, /account/),
      opacct: find(/op bank account|other party account|other account|counterparty account/),
      amount: find(/^amount$|^amount \(|^value$|^amount nzd|^transaction amount/),
      credit: find(/credit/),
      debit: find(/debit/),
      balance: find(/balance/),
      type: find(/source code|^type$|payment type|transaction type/),
      ref: find(/^(tp )?(ref|reference)$|^tp ref/),
      part: find(/^(tp )?part(iculars)?$|^tp part/),
      code: find(/^(tp )?code$|^tp code/),
    };
    if (c.date < 0 && low.some((h) => h.includes('date'))) c.date = low.findIndex((h) => h.includes('date'));
    return c;
  }
  function rowTx(get, c) {
    const d = parseDate(get(c.date));
    if (!d) return null;
    let amt = c.amount >= 0 ? parseNum(get(c.amount)) : null;
    if (amt == null && (c.credit >= 0 || c.debit >= 0)) {
      const cr = parseNum(get(c.credit)) || 0;
      const dr = parseNum(get(c.debit)) || 0;
      amt = cr - Math.abs(dr);
      if (!cr && !dr) amt = null;
    }
    if (amt == null) return null;
    const desc = [get(c.desc), get(c.part), get(c.code), get(c.ref)].filter((x) => x && String(x).trim()).join(' ').replace(/\s+/g, ' ').trim();
    return {
      d,
      amt: r2(amt),
      desc: desc || String(get(c.payee) || ''),
      op: String(get(c.payee) || '').trim(),
      opAcct: normAcct(get(c.opacct)),
      bal: c.balance >= 0 ? parseNum(get(c.balance)) : null,
      acct: c.acct >= 0 ? normAcct(get(c.acct)) : '',
    };
  }

  function parseCSV(text, fallbackAcct) {
    const rows = csvRows(text);
    let acct = '';
    const hi = rows.findIndex((r) => r.some((x) => /date/i.test(x)) && r.some((x) => /amount|debit|credit/i.test(x)));
    const out = [];
    if (hi >= 0) {
      const c = mapCols(rows[hi]);
      for (const r of rows.slice(0, hi)) {
        const a = r.join(' ').match(ACCT_RE);
        if (a) acct = normAcct(a[0]);
      }
      rows.slice(hi + 1).forEach((r) => {
        const t = rowTx((i) => (i >= 0 ? r[i] : ''), c);
        if (t) out.push(t);
      });
    } else {
      // Kiwibank's plain CSV: account number on the first line, then
      // date, description, (blank), amount, balance.
      rows.forEach((r) => {
        const di = r.findIndex((x) => parseDate(x) && !NUM_RE.test(x));
        if (di < 0) {
          const a = r.join(' ').match(ACCT_RE);
          if (a && !acct) acct = normAcct(a[0]);
          return;
        }
        const nums = [];
        const texts = [];
        r.forEach((x, i) => {
          if (i === di || !x) return;
          const n = parseNum(x);
          if (n != null && i > di) nums.push(n);
          else texts.push(x);
        });
        if (!nums.length) return;
        const two = nums.length >= 2;
        out.push({ d: parseDate(r[di]), amt: r2(two ? nums[nums.length - 2] : nums[0]), bal: two ? nums[nums.length - 1] : null, desc: texts.join(' ').replace(/\s+/g, ' '), op: '', opAcct: '', acct: '' });
      });
    }
    return groupByAcct(out, acct || fallbackAcct);
  }

  function groupByAcct(list, acct) {
    const by = {};
    list.forEach((t) => {
      const a = t.acct || acct;
      (by[a] = by[a] || { num: a, txs: [] }).txs.push(t);
    });
    return Object.values(by);
  }

  function parseOFX(text, fallbackAcct) {
    const tag = (s, t) => {
      const m = s.match(new RegExp('<' + t + '>([^<\\r\\n]*)', 'i'));
      return m ? m[1].trim() : '';
    };
    const blocks = text.split(/<STMTRS>|<CCSTMTRS>/i).slice(1);
    return (blocks.length ? blocks : [text]).map((blk) => {
      const id = tag(blk, 'ACCTID').replace(/\D/g, '');
      const full = (tag(blk, 'BANKID') + tag(blk, 'BRANCHID') + tag(blk, 'ACCTID')).replace(/\D/g, '');
      const num = normAcct(id.length >= 15 ? id : full.length >= 15 && full.length <= 16 ? full : tag(blk, 'ACCTID')) || fallbackAcct;
      const txs = blk
        .split(/<STMTTRN>/i)
        .slice(1)
        .map((s) => {
          const name = tag(s, 'NAME');
          const memo = tag(s, 'MEMO');
          return { d: parseDate(tag(s, 'DTPOSTED')), amt: r2(parseNum(tag(s, 'TRNAMT')) || 0), desc: [name, memo].filter(Boolean).join(' ').replace(/\s+/g, ' '), op: '', opAcct: '', bal: null };
        })
        .filter((t) => t.d && t.amt);
      const lb = blk.match(/<LEDGERBAL>([\s\S]*?)(<\/LEDGERBAL>|<AVAILBAL>|$)/i);
      const ledger = lb ? { bal: parseNum(tag(lb[1], 'BALAMT')), date: parseDate(tag(lb[1], 'DTASOF')) } : null;
      return { num, txs, ledger };
    });
  }

  function parseQIF(text, fallbackAcct) {
    const txs = [];
    let cur = {};
    text.split(/\r?\n/).forEach((line) => {
      const k = line[0];
      const v = line.slice(1).trim();
      if (k === '^') {
        if (cur.d && cur.amt != null) txs.push({ d: cur.d, amt: r2(cur.amt), desc: [cur.p, cur.m].filter(Boolean).join(' '), op: cur.p || '', opAcct: '', bal: null });
        cur = {};
      } else if (k === 'D') cur.d = parseDate(v.replace(/'/g, '/'));
      else if (k === 'T' || k === 'U') cur.amt = parseNum(v);
      else if (k === 'P') cur.p = v;
      else if (k === 'M') cur.m = v;
    });
    const a = text.match(ACCT_RE);
    return [{ num: a ? normAcct(a[0]) : fallbackAcct, txs }];
  }

  function parseJSON(text, fallbackAcct) {
    const data = JSON.parse(text);
    const found = [];
    const walk = (v, acct, depth) => {
      if (depth > 6 || !v || typeof v !== 'object') return;
      if (Array.isArray(v)) {
        const objs = v.filter((x) => x && typeof x === 'object' && !Array.isArray(x));
        if (objs.length && objs.some((o) => Object.keys(o).some((k) => /date/i.test(k)) && Object.keys(o).some((k) => /amount|debit|credit|value/i.test(k)))) {
          objs.forEach((o) => {
            const flat = flatten(o);
            const keys = Object.keys(flat);
            const c = mapCols(keys);
            const t = rowTx((i) => (i >= 0 ? flat[keys[i]] : ''), c);
            if (t) {
              if (!t.acct) t.acct = acct;
              found.push(t);
            }
          });
          return;
        }
        v.forEach((x) => walk(x, acct, depth + 1));
        return;
      }
      let a = acct;
      Object.keys(v).forEach((k) => {
        if (/account/i.test(k) && typeof v[k] === 'string' && ACCT_RE.test(v[k])) a = normAcct(v[k].match(ACCT_RE)[0]);
      });
      Object.values(v).forEach((x) => walk(x, a, depth + 1));
    };
    const nums = [...new Set((text.match(new RegExp(ACCT_RE.source, 'g')) || []).map(normAcct))];
    walk(data, nums.length === 1 ? nums[0] : '', 0);
    return groupByAcct(found, fallbackAcct);
  }
  function flatten(o, pre, out) {
    out = out || {};
    Object.keys(o).forEach((k) => {
      const v = o[k];
      const key = pre ? pre + ' ' + k : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
      else out[key] = v;
    });
    return out;
  }

  function parseFile(name, text) {
    const fb = (name.match(ACCT_RE) || [])[0] ? normAcct(name.match(ACCT_RE)[0]) : name.replace(/\.[^.]+$/, '');
    const t = text.replace(/^﻿/, '');
    if (/^%PDF/.test(t)) throw new Error(`${name} is a PDF. Export CSV instead.`);
    if (/<OFX>|OFXHEADER/i.test(t)) return parseOFX(t, fb);
    if (/^\s*!Type:/im.test(t)) return parseQIF(t, fb);
    if (/^\s*[[{]/.test(t)) return parseJSON(t, fb);
    return parseCSV(t, fb);
  }

  // ---------- payees ----------
  const PREFIX = /^(POS W\/D|POS|EFTPOS( TRANSACTION| PURCHASE)?|VISA (DEBIT|PURCHASE|PURCH)|DEBIT CARD (PURCHASE|TRANSACTION)|DEBIT TRANSACTION|CARD PURCHASE|PURCHASE|DC|D\/C|CARD \d+|BILL PAYMENT|DIRECT DEBIT|D\/D|DD|AUTOMATIC PAYMENT|AUTO PAYMENT|AP#?\d*|AP|TFR|TRANSFER (TO|FROM)|PAYMENT (TO|FROM)|ONLINE PAYMENT|INTERNET PAYMENT|MOBILE PAYMENT|FT|TO|FROM|CONTACTLESS|PAYWAVE|APPLE PAY|GOOGLE PAY|-)[\s:#-]+/;
  function cleanPayee(t) {
    let s = String(t.op || t.desc || '').toUpperCase();
    for (let i = 0; i < 5; i++) {
      const n = s.replace(PREFIX, '');
      if (n === s) break;
      s = n;
    }
    s = s
      .replace(/-\s*\d{1,2}:\d{2}.*$/, '')
      .replace(/\b\d{1,2}[/-]\d{1,2}([/-]\d{2,4})?\b/g, ' ')
      .replace(/\d{4}\*+\d+|\*+\d+|X{4,}\d*/g, ' ')
      .replace(/\b\d{5,}\b/g, ' ')
      .replace(/\b(NZ|NZL|AU|AUS|USA?|NZD)\b\s*$/g, '')
      .replace(/[^A-Z0-9&'.+ ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return s || String(t.desc || '').toUpperCase().trim() || 'UNKNOWN';
  }
  function payeeKey(clean) {
    for (const [, re] of GUESS) {
      const m = clean.match(re);
      if (m && m[0].length >= 3) return m[0].replace(/\s+/g, ' ').trim();
    }
    return clean.split(' ').filter(Boolean).slice(0, 2).join(' ');
  }
  const titleCase = (s) => s.toLowerCase().replace(/(^|[\s&/(-])([a-z])/g, (a, p, c) => p + c.toUpperCase());
  function guessCat(t) {
    const s = (t.payee + ' ' + t.desc).toUpperCase();
    for (const [cat, re] of GUESS) if (re.test(s)) return resolveCat(cat);
    return '';
  }
  /** Fold one What or Why into another: transactions, remembered payees and the list. */
  function mergeTag(b, kind, from, to) {
    if (!from || !to || from === to) return;
    const f = kind === 'why' ? 'why' : 'cat';
    const mem = kind === 'why' ? b.payeeWhy : b.payees;
    b.tx.forEach((t) => t[f] === from && (t[f] = to));
    Object.keys(mem).forEach((k) => mem[k] === from && (mem[k] = to));
    if (kind === 'why') b.whys = b.whys.filter((w) => w.k !== from);
    else if (b.cats.some((c) => c.k === from)) b.cats = b.cats.filter((c) => c.k !== from);
    else b.catMerge[from] = to;
    Object.keys(b.catMerge).forEach((k) => b.catMerge[k] === from && (b.catMerge[k] = to));
  }

  // ---------- import ----------
  function hashId(a, d, amt, n) {
    return `${a.replace(/\D/g, '') || a}|${d}|${Math.round(amt * 100)}|${n}`;
  }

  /** Put parsed accounts into the store. Returns { added, dup, accounts, months }. */
  function addParsed(parsed) {
    const b = bank();
    const have = new Map(b.tx.map((t) => [t.id, t]));
    let added = 0;
    let dup = 0;
    const months = new Set();
    const touched = new Set();
    parsed.forEach((acc) => {
      const num = acc.num || 'Account';
      if (!b.accounts[num]) b.accounts[num] = { num, name: '', term: '', potId: '', sure: false };
      touched.add(num);
      let txs = acc.txs.slice();
      if (!txs.length) return;
      // Put the file in date order, keeping the bank's order inside a day.
      if (txs[0].d > txs[txs.length - 1].d) txs.reverse();
      txs = txs.map((t, i) => Object.assign(t, { i })).sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : x.i - y.i));
      // Running balance from OFX's closing balance.
      if (acc.ledger && acc.ledger.bal != null && txs.every((t) => t.bal == null)) {
        let bal = acc.ledger.bal;
        for (let i = txs.length - 1; i >= 0; i--) {
          txs[i].bal = r2(bal);
          bal -= txs[i].amt;
        }
      }
      const seen = {};
      txs.forEach((t, i) => {
        const base = hashId(num, t.d, t.amt, 0).slice(0, -2);
        seen[base] = (seen[base] || 0) + 1;
        const id = base + '|' + (seen[base] - 1);
        const old = have.get(id);
        if (old) {
          if (old.bal == null && t.bal != null) old.bal = r2(t.bal);
          dup++;
          return;
        }
        const clean = cleanPayee(t);
        const tx = { id, a: num, d: t.d, amt: t.amt, desc: t.desc.slice(0, 160), payee: titleCase(clean).slice(0, 60), key: payeeKey(clean), bal: t.bal == null ? null : r2(t.bal), seq: i, cat: '', how: '' };
        if (t.opAcct) tx.op = t.opAcct;
        b.tx.push(tx);
        have.set(id, tx);
        months.add(monthOf(t.d));
        added++;
      });
    });
    b.tx.sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : x.a < y.a ? -1 : x.a > y.a ? 1 : x.seq - y.seq));
    guessTerms();
    classify();
    return { added, dup, accounts: [...touched], months: [...months].sort() };
  }

  /** First guess at which account is which: the busiest one is the everyday account. */
  function guessTerms() {
    const b = bank();
    const list = Object.values(b.accounts);
    const count = (a) => b.tx.filter((t) => t.a === a.num).length;
    const busiest = list.slice().sort((x, y) => count(y) - count(x))[0];
    list.forEach((a) => {
      if (a.term) return;
      const n = count(a);
      const months = new Set(b.tx.filter((t) => t.a === a.num).map((t) => monthOf(t.d))).size || 1;
      a.term = a === busiest || n / months > 12 ? 'account' : 'short';
    });
  }

  /** Transfers, money in and remembered payees. Leaves your own choices alone. */
  function classify() {
    const b = bank();
    const own = b.accounts;
    const ownDigits = Object.keys(own).map((k) => k.replace(/\D/g, '')).filter((d) => d.length >= 13);
    const live = (t) => own[t.a] && own[t.a].term !== 'skip';
    b.tx.forEach((t) => {
      if (t.how === 'transfer') {
        t.cat = '';
        t.how = '';
        delete t.pair;
      }
    });
    // Pairs: the same amount leaving one of your accounts and arriving in another within 5 days.
    const open = b.tx.filter((t) => live(t) && t.how !== 'you');
    const byAmt = {};
    open.forEach((t) => (byAmt[Math.round(Math.abs(t.amt) * 100)] = byAmt[Math.round(Math.abs(t.amt) * 100)] || []).push(t));
    Object.values(byAmt).forEach((l) => {
      l.filter((t) => t.amt < 0).forEach((out) => {
        const inn = l.find((u) => u.amt > 0 && u.a !== out.a && !u.pair && Math.abs(S.parseKey(u.d) - S.parseKey(out.d)) <= 5 * 864e5);
        if (!inn || out.pair) return;
        out.pair = inn.id;
        inn.pair = out.id;
        const from = own[out.a].term;
        const to = own[inn.a].term;
        out.cat = from === 'account' && SAVING.includes(to) ? 'save' : 'skip';
        inn.cat = 'skip';
        out.how = inn.how = 'transfer';
      });
    });
    // Your own name: payees seen on paired transfers ("TO A B SMITH"), plus ones you marked
    // Not spending / Into savings on a transfer. The rest to or from them are transfers too.
    if (!Array.isArray(b.selfKeys)) b.selfKeys = [];
    const self = new Set(b.selfKeys);
    b.tx.forEach((t) => {
      if (t.how === 'transfer' && t.pair && t.key && !/^\d/.test(t.key)) self.add(t.key);
    });
    b.selfKeys = [...self].slice(0, 30);
    b.tx.forEach((t) => {
      if (t.how === 'you' || t.how === 'transfer' || !live(t) || !self.has(t.key)) return;
      t.cat = t.amt < 0 && own[t.a].term === 'account' && b.payees[t.key] === 'save' ? 'save' : 'skip';
      t.how = 'transfer';
    });
    b.tx.forEach((t) => {
      if (t.how || !live(t)) return;
      const digits = ((t.op || '') + ' ' + t.desc).replace(/[^\d]/g, ' ');
      const hit = ownDigits.find((d) => digits.replace(/\s/g, '').includes(d) || (t.op || '').replace(/\D/g, '') === d);
      if (hit) {
        const dest = Object.values(own).find((a) => a.num.replace(/\D/g, '') === hit);
        t.cat = t.amt < 0 && own[t.a].term === 'account' && dest && SAVING.includes(dest.term) ? 'save' : 'skip';
        t.how = 'transfer';
        return;
      }
      const known = b.payees[t.key];
      if (t.amt > 0) {
        // Money back from a shop you sorted before counts against that category.
        t.cat = known && isSpend(known) ? known : 'in';
        t.how = 'in';
        return;
      }
      if (known) {
        t.cat = known;
        t.how = 'payee';
        if (!t.why && b.payeeWhy[t.key]) t.why = b.payeeWhy[t.key];
      }
    });
  }

  async function importFiles(files) {
    const parsed = [];
    const errs = [];
    for (const f of files) {
      try {
        parsed.push(...parseFile(f.name, await f.text()));
      } catch (e) {
        errs.push(e.message || f.name);
      }
    }
    const txCount = sum(parsed, (p) => p.txs.length);
    if (!txCount) {
      ui.msg = errs[0] || 'No transactions found in that file.';
      S.saveNow();
      rerender();
      return;
    }
    const res = addParsed(parsed);
    const b = bank();
    if (res.months.length) ui.month = res.months[res.months.length - 1];
    ui.mapping = Object.values(b.accounts).some((a) => !a.sure);
    ui.sorting = !ui.mapping && queue().length > 0;
    ui.pos = 0;
    ui.undo = [];
    ui.msg = `${res.added} new${res.dup ? `, ${res.dup} already in` : ''}${errs.length ? ' · ' + errs.join(' · ') : ''}`;
    syncPots();
    S.saveNow();
    rerender();
  }

  // ---------- balances ----------
  /** Balance of an account at the end of a day (null if unknown). */
  function balanceAt(num, day) {
    const l = bank().tx.filter((t) => t.a === num);
    let last = null;
    for (const t of l) {
      if (t.d > day) break;
      if (t.bal != null) last = t.bal;
    }
    if (last != null) return last;
    const next = l.find((t) => t.d > day && t.bal != null);
    return next ? r2(next.bal - next.amt) : null;
  }
  function monthBounds(ym) {
    const start = ym + '-01';
    const end = S.addDays(addMonth(ym, 1) + '-01', -1);
    return { start, end, before: S.addDays(start, -1) };
  }
  /** Start, end and change for Accounts / Short term / Long term in a month. */
  function changes(ym) {
    const b = bank();
    const { start, end, before } = monthBounds(ym);
    return GROUPS.map((g) => {
      const accts = Object.values(b.accounts).filter((a) => a.term === g.k);
      if (!accts.length) return { g, none: true };
      let s = 0;
      let e = 0;
      let known = true;
      let flow = 0;
      accts.forEach((a) => {
        const sb = balanceAt(a.num, before);
        const eb = balanceAt(a.num, end);
        flow += sum(b.tx.filter((t) => t.a === a.num && t.d >= start && t.d <= end), (t) => t.amt);
        if (sb == null || eb == null) known = false;
        else {
          s += sb;
          e += eb;
        }
      });
      const change = known ? e - s : flow;
      return { g, start: known ? s : null, end: known ? e : null, change, pct: known && Math.abs(s) > 0.5 ? (change / Math.abs(s)) * 100 : null, n: accts.length };
    });
  }

  /** Short / long accounts keep a matching pot on the Savings tab up to date. */
  function syncPots() {
    const st = S.getState();
    const m = st.money;
    if (!Array.isArray(m.savings)) m.savings = [];
    const b = bank();
    const lastDay = b.tx.reduce((a, t) => (t.d > a ? t.d : a), '');
    Object.values(b.accounts).forEach((a) => {
      if (!SAVING.includes(a.term)) return;
      let pot = a.potId && m.savings.find((p) => p.id === a.potId);
      if (!pot) {
        pot = { id: uid(), added: S.todayKey(), name: a.name || 'Kiwibank ' + a.num.slice(-2), term: a.term, balance: 0, goal: '', add: 0, every: 'month', rate: '', history: [], bankAcct: a.num };
        m.savings.push(pot);
        a.potId = pot.id;
      }
      pot.term = a.term;
      if (a.name) pot.name = a.name;
      const bal = balanceAt(a.num, lastDay || S.todayKey());
      if (bal == null) return;
      pot.balance = bal;
      if (!Array.isArray(pot.history)) pot.history = [];
      // Month-end balances from the bank as the pot's history.
      const months = [...new Set(b.tx.filter((t) => t.a === a.num).map((t) => monthOf(t.d)))].sort();
      months.forEach((ym) => {
        const { end } = monthBounds(ym);
        const day = end < lastDay ? end : lastDay;
        const v = balanceAt(a.num, day);
        if (v == null) return;
        const h = pot.history.find((x) => x.date === day);
        if (h) h.balance = v;
        else pot.history.push({ date: day, balance: v });
      });
      pot.history.sort((x, y) => (x.date < y.date ? -1 : 1));
      if (pot.history.length > 120) pot.history = pot.history.slice(-120);
    });
  }

  // ---------- sorting ----------
  function queue() {
    const b = bank();
    return b.tx.filter((t) => t.amt < 0 && !t.cat && b.accounts[t.a] && b.accounts[t.a].term !== 'skip');
  }
  function pick(cat) {
    const q = queue();
    const t = q[Math.min(ui.pos, q.length - 1)];
    if (!t) return;
    const b = bank();
    const step = { ids: [], key: t.key, prev: b.payees[t.key] };
    t.cat = cat;
    t.how = 'you';
    step.ids.push(t.id);
    if ((cat === 'skip' || cat === 'save') && /\b(TO|FROM)\b|AP#|TRANSFER|TFR/i.test(t.desc) && b.selfKeys && !b.selfKeys.includes(t.key)) b.selfKeys.push(t.key);
    b.payees[t.key] = cat;
    // Same payee further on gets the same category.
    b.tx.forEach((u) => {
      if (u !== t && u.key === t.key && u.amt < 0 && !u.cat) {
        u.cat = cat;
        u.how = 'payee';
        step.ids.push(u.id);
      }
      if (u.key === t.key && u.amt > 0 && u.how === 'in' && isSpend(cat)) u.cat = cat;
    });
    ui.undo.push(step);
    ui.why = t.id; // next: why you spent it
    S.saveNow();
    rerender();
  }
  /** Second step: why you spent it (or skip). */
  function pickWhy(w) {
    const b = bank();
    const t = b.tx.find((x) => x.id === ui.why);
    ui.why = '';
    if (t && w) {
      t.why = w;
      b.payeeWhy[t.key] = w;
      // The others from this payee sorted along with it get the same why.
      const step = ui.undo[ui.undo.length - 1];
      if (step && step.ids[0] === t.id) b.tx.forEach((u) => step.ids.includes(u.id) && !u.why && (u.why = w));
    }
    if (!queue().length) ui.sorting = false;
    S.saveNow();
    rerender();
  }
  function undo() {
    const step = ui.undo.pop();
    if (!step) return;
    const b = bank();
    ui.why = '';
    b.tx.forEach((t) => {
      if (step.ids.includes(t.id)) {
        t.cat = '';
        t.how = '';
        delete t.why;
      }
    });
    if (step.prev) b.payees[step.key] = step.prev;
    else delete b.payees[step.key];
    ui.sorting = true;
    S.saveNow();
    rerender();
  }

  // ---------- month figures ----------
  function monthTx(ym) {
    const b = bank();
    const { start, end } = monthBounds(ym);
    return b.tx.filter((t) => t.d >= start && t.d <= end && b.accounts[t.a] && b.accounts[t.a].term !== 'skip');
  }
  function monthFigures(ym) {
    const l = monthTx(ym);
    const by = {};
    l.forEach((t) => {
      if (isSpend(t.cat)) by[t.cat] = (by[t.cat] || 0) - t.amt;
    });
    const accts = bank().accounts;
    const income = sum(l.filter((t) => t.cat === 'in' && accts[t.a].term === 'account'), (t) => t.amt);
    // Moved to savings you didn't import (KiwiSaver, Sharesies...). Moves between your
    // imported accounts already show in their balance tiles, so they aren't counted again.
    const saved = -sum(l.filter((t) => t.cat === 'save' && !t.pair), (t) => t.amt);
    const unsortedAmt = -sum(l.filter((t) => t.amt < 0 && !t.cat), (t) => t.amt);
    const spent = sum(Object.values(by), (v) => v);
    const unsorted = l.filter((t) => t.amt < 0 && !t.cat);
    return { by, income, saved, spent, unsorted, unsortedAmt, list: l };
  }
  function months() {
    return [...new Set(bank().tx.map((t) => monthOf(t.d)))].sort();
  }

  /** What to cut and where to put it. */
  function advice(ym) {
    const f = monthFigures(ym);
    const all = months().filter((x) => x < ym).slice(-3);
    const prev = all.map(monthFigures);
    const avg = (k) => (prev.length ? sum(prev, (p) => p.by[k] || 0) / prev.length : null);
    const round5 = (n) => Math.round(n / 5) * 5;
    const cuts = [];
    allCats().filter((c) => c.want && (f.by[c.k] || 0) >= 25).forEach((c) => {
      const now = f.by[c.k];
      const base = avg(c.k);
      let to;
      if (base != null && now > base * 1.15 && base > 0) to = base;
      else to = now * 0.75;
      const cut = round5(now - to);
      if (cut >= 5) cuts.push({ c, now, to: now - cut, cut, base });
    });
    cuts.sort((a, b) => b.cut - a.cut);
    const top = cuts.slice(0, 4);
    // Small buys that add up.
    const l = f.list.filter((t) => t.amt < 0 && isSpend(t.cat) && catOf(t.cat).want);
    const byPayee = {};
    l.forEach((t) => {
      const p = (byPayee[t.key] = byPayee[t.key] || { name: titleCase(t.key), n: 0, v: 0, small: true });
      p.n++;
      p.v -= t.amt;
      if (-t.amt > 30) p.small = false;
    });
    const habits = Object.values(byPayee)
      .filter((p) => p.n >= 4 && p.small)
      .sort((a, b) => b.v - a.v)
      .slice(0, 3);
    const subs = Object.values(
      f.list
        .filter((t) => t.cat === 'sub' && t.amt < 0)
        .reduce((o, t) => {
          (o[t.key] = o[t.key] || { name: titleCase(t.key), v: 0 }).v -= t.amt;
          return o;
        }, {})
    ).sort((a, b) => b.v - a.v);
    const rises = allCats().filter((c) => isSpend(c.k) && prev.length)
      .map((c) => ({ c, d: (f.by[c.k] || 0) - (prev[prev.length - 1].by[c.k] || 0) }))
      .filter((x) => x.d >= 40 && !top.some((y) => y.c.k === x.c.k))
      .sort((a, b) => b.d - a.d)
      .slice(0, 2);
    // Where the money should go.
    const total = sum(top, (x) => x.cut);
    const ch = changes(ym);
    const shortBal = (ch.find((x) => x.g.k === 'short') || {}).end;
    const spendMonth = prev.length ? (sum(prev, (p) => p.spent) + f.spent) / (prev.length + 1) : f.spent;
    const target = spendMonth * 3;
    const money = S.getState().money || {};
    const loan = (money.loans || []).filter((x) => Number(x.balance) > 0 && Number(x.rate) >= 7 && x.kind !== 'student').sort((a, b) => Number(b.rate) - Number(a.rate))[0];
    let to = null;
    if (total > 0) {
      const have = shortBal || 0;
      if (have < target) to = { k: 'short', text: `into Short term`, sub: `${fmt(have, true)} of ${fmt(target, true)} (3 months of spending)${total ? ` · there in ${Math.max(1, Math.ceil((target - have) / total))} months` : ''}` };
      else if (loan) to = { k: 'loan', text: `off ${esc(loan.name || 'your loan')}`, sub: `${loan.rate}% interest` };
      else to = { k: 'long', text: 'into Long term', sub: `Short term already covers 3 months` };
    }
    return { top, total, to, habits, subs, rises, over: f.spent > f.income && f.income > 0 ? f.spent - f.income : 0, prevName: prev.length ? monthName(all[all.length - 1]) : '' };
  }

  // ---------- render ----------
  function render() {
    const b = bank();
    if (b.tx.length && b.cv !== 2) {
      // Newer transfer detection: check what's already imported once.
      b.cv = 2;
      classify();
      S.saveQuiet();
    }
    if (!b.tx.length) return ui.msg ? `<p class="mb-msg">${esc(ui.msg)}</p>` : '';
    const ms = months();
    if (!ui.month || !ms.includes(ui.month)) ui.month = ms[ms.length - 1];
    let html = '<section class="card mb-card" id="mb-card">';
    html += `<div class="mb-head"><div class="mn-weeknav"><button class="icon-btn" data-mb="month" data-to="-1" aria-label="Previous month" ${ui.month === ms[0] ? 'disabled' : ''}>‹</button><span>${monthName(ui.month, true)}</span><button class="icon-btn" data-mb="month" data-to="1" aria-label="Next month" ${ui.month === ms[ms.length - 1] ? 'disabled' : ''}>›</button></div>${ui.msg ? `<span class="mb-msg muted">${esc(ui.msg)}</span>` : ''}<button class="link-btn mb-accts" data-mb="tags">Tags</button><button class="link-btn" data-mb="mapping">Accounts</button></div>`;
    if (ui.mapping) html += mappingHtml();
    if (ui.tags) html += tagsHtml();
    html += changesHtml(ui.month);
    const q = queue();
    if (ui.sorting && (q.length || ui.why)) html += sorterHtml(q);
    else if (q.length && !ui.mapping) html += `<button class="primary-btn mb-sortbtn" data-mb="sort">Sort ${q.length}</button>`;
    html += lineChart(ui.month);
    html += whereHtml(ui.month);
    return html + '</section>';
  }

  function mappingHtml() {
    const b = bank();
    const accts = Object.values(b.accounts);
    return `<div class="mb-map">${accts
      .map((a) => {
        const n = b.tx.filter((t) => t.a === a.num).length;
        const bal = balanceAt(a.num, S.todayKey());
        return `<div class="mb-map-row"><span class="mb-num">${esc(a.num)}<small class="muted">${n} · ${bal == null ? '–' : fmt(bal)}</small></span>
          <input class="mb-name" data-mb-name="${esc(a.num)}" value="${esc(a.name || '')}" placeholder="Name" aria-label="Name for ${esc(a.num)}">
          ${(() => {
            const pot = SAVING.includes(a.term) && a.potId && (S.getState().money.savings || []).find((p) => p.id === a.potId);
            return pot ? `<label class="mb-rate"><input data-mb-rate="${esc(pot.id)}" value="${esc(pot.rate == null ? '' : String(pot.rate))}" inputmode="decimal" placeholder="${a.term === 'long' ? '5' : '0'}" aria-label="Interest % for ${esc(a.name || a.num)}">%</label>` : '';
          })()}
          <span class="segmented">${GROUPS.concat([{ k: 'skip', n: 'Skip' }])
            .map((g) => `<button class="${a.term === g.k ? 'on' : ''}" data-mb="term" data-num="${esc(a.num)}" data-term="${g.k}">${g.n}</button>`)
            .join('')}</span></div>`;
      })
      .join('')}${window.Money && Money.otherAccounts ? Money.otherAccounts() : ''}<div class="button-row"><button class="primary-btn" data-mb="map-done">Done</button></div></div>`;
  }

  /** Rename or merge Whats and Whys. */
  function tagsHtml() {
    const b = bank();
    const count = (f, k) => b.tx.filter((t) => t[f] === k).length;
    const row = (kind, k, n, list) => `<div class="mb-tag-row"><input class="mb-name" data-mb-rename="${kind}|${k}" value="${esc(n)}" aria-label="Name"><small class="muted">${count(kind === 'why' ? 'why' : 'cat', k)}</small><select data-mb-merge="${kind}|${k}" aria-label="Merge ${esc(n)} into"><option value="">Merge into…</option>${list
      .filter((x) => x.k !== k)
      .map((x) => `<option value="${x.k}">${esc(x.n)}</option>`)
      .join('')}</select></div>`;
    const cats = allCats().filter((c) => isSpend(c.k));
    return `<div class="mb-map mb-tags"><div class="mb-tag-col"><h4>What</h4>${cats.map((c) => row('what', c.k, c.n, cats)).join('')}</div><div class="mb-tag-col"><h4>Why</h4>${whys()
      .map((w) => row('why', w.k, w.n, whys()))
      .join('')}</div></div>`;
  }

  function changesHtml(ym) {
    const ch = changes(ym).filter((x) => !x.none);
    const f = monthFigures(ym);
    const tiles = ch
      .map((x) => {
        const up = x.change >= 0;
        return `<div class="mn-stat mb-ch ${Math.abs(x.change) < 0.005 ? '' : up ? 'mn-good' : 'mn-bad'}"><span class="mn-stat-label">${x.g.n}</span><b>${up ? '+' : ''}${fmt(x.change)}</b><span class="muted">${x.pct != null ? `${up ? '▲' : '▼'} ${Math.abs(x.pct).toFixed(1)}%` : ''}${x.end != null ? ` · ${fmt(x.end, true)}` : ''}</span></div>`;
      })
      .join('');
    const spent = f.spent + f.unsortedAmt;
    const subs = [f.unsorted.length ? `<button class="link-btn mb-sortlink" data-mb="sort">${fmt(f.unsortedAmt)} unsorted</button>` : '', f.saved > 0.004 ? `${fmt(f.saved)} to other savings` : ''].filter(Boolean).join(' · ');
    return `<div class="mb-changes">${tiles}
      <div class="mn-stat"><span class="mn-stat-label">Spent</span><b>${fmt(spent)}</b>${subs ? `<span class="muted">${subs}</span>` : ''}</div></div>`;
  }

  function sorterHtml(q) {
    const b = bank();
    const whyTx = ui.why && b.tx.find((x) => x.id === ui.why);
    if (!whyTx) ui.why = '';
    ui.pos = Math.max(0, Math.min(ui.pos, q.length - 1));
    const t = whyTx || q[ui.pos];
    const acct = b.accounts[t.a] || { num: t.a };
    const done = ui.undo.length;
    const left = q.length;
    let pickRow;
    if (whyTx) {
      const sug = b.payeeWhy[t.key] || '';
      pickRow = `<h4 class="mb-step">Why <span class="muted">· ${esc(catOf(t.cat).n)}</span></h4><div class="mb-cats">${whys()
        .map((w, i) => `<button class="mb-cat ${w.k === sug ? 'sug' : ''}" data-mb="why" data-why="${w.k}"><kbd>${i < 9 ? i + 1 : ''}</kbd>${esc(w.n)}</button>`)
        .join('')}${addBtn('why')}<button class="mb-cat mb-skip" data-mb="why" data-why=""><kbd>␣</kbd>Skip</button></div>`;
    } else {
      const sug = b.payees[t.key] || guessCat(t);
      pickRow = `<h4 class="mb-step">What</h4><div class="mb-cats">${allCats()
        .map((c) => `<button class="mb-cat ${c.k === sug ? 'sug' : ''}" data-mb="pick" data-cat="${c.k}"><kbd>${c.key}</kbd><span class="mn-dot mn-c-${c.own ? 'other' : c.k}"></span>${esc(c.n)}</button>`)
        .join('')}${addBtn('what')}</div>`;
    }
    return `<div class="mb-sorter" tabindex="-1">
      <div class="mb-sort-top"><span class="muted">${left} left</span><span class="mb-sort-tools"><button class="small-btn" data-mb="undo" ${done ? '' : 'disabled'}>Back</button>${whyTx ? '' : '<button class="small-btn" data-mb="later">Later</button>'}<button class="icon-btn" data-mb="sort-close" aria-label="Close">×</button></span></div>
      <div class="mb-sort-tx"><div><b class="mb-payee">${esc(t.payee)}</b><small class="muted">${fmtDay(t.d)} · ${esc(acct.name || acct.num)} · ${esc(t.desc)}</small></div><b class="mb-amt">${fmt(-t.amt)}</b></div>
      ${pickRow}
    </div>`;
  }
  function addBtn(kind) {
    if (ui.adding === kind) return `<form class="mb-addform" data-mb-form="${kind}"><input name="n" placeholder="${kind === 'why' ? 'Why' : 'What'}" maxlength="30" autocomplete="off" aria-label="New ${kind}"></form>`;
    return `<button class="mb-cat mb-new" data-mb="add" data-kind="${kind}">+</button>`;
  }

  function whereHtml(ym) {
    const f = monthFigures(ym);
    const rows = Object.keys(f.by)
      .map((k) => ({ c: catOf(k), v: f.by[k] }))
      .filter((x) => x.v > 0.004)
      .sort((a, b) => b.v - a.v);
    if (!rows.length) return '';
    const prevYm = months().filter((x) => x < ym).pop();
    const pf = prevYm ? monthFigures(prevYm) : null;
    const max = rows[0].v;
    let html = '<div class="mb-where"><div class="mn-bars">';
    rows.forEach((r) => {
      const d = pf ? r.v - (pf.by[r.c.k] || 0) : null;
      html += `<button class="mn-bar mb-bar ${ui.open === r.c.k ? 'on' : ''}" data-mb="ledger" data-cat="${r.c.k}"><span class="mn-bar-name"><span class="mn-dot mn-c-${r.c.k}"></span>${esc(r.c.n)}</span><span class="mn-track"><i class="mn-c-${r.c.k}" style="width:${((r.v / max) * 100).toFixed(1)}%"></i></span><span class="mn-val">${fmt(r.v)}</span><span class="mn-pct muted">${Math.round((r.v / f.spent) * 100)}%${d != null && Math.abs(d) >= 1 ? ` <span class="${d > 0 ? 'mb-up' : 'mb-down'}">${d > 0 ? '+' : '−'}${fmt(Math.abs(d), true).replace(/^−/, '')}</span>` : ''}</span></button>`;
    });
    html += '</div>';
    html += adviceHtml(ym);
    return html + '</div>' + shopsHtml(ym);
  }

  function txList(l) {
    const b = bank();
    return `<ul class="mn-list mb-txs">${l
      .map(
        (t) => `<li><span class="mn-list-main">${esc(t.payee)}<small class="muted">${fmtDay(t.d)} · ${esc((b.accounts[t.a] || {}).name || t.a)} · ${esc(t.desc)}</small></span><b class="${t.amt > 0 ? 'mb-down' : ''}">${t.amt > 0 ? '+' : ''}${fmt(Math.abs(t.amt))}</b><select data-mb-cat="${esc(t.id)}" aria-label="What">${t.cat ? '' : '<option value="" selected>–</option>'}${allCats().concat(t.amt > 0 ? [{ k: 'in', n: 'Money in' }] : []).map((c) => `<option value="${c.k}" ${c.k === resolveCat(t.cat) ? 'selected' : ''}>${esc(c.n)}</option>`).join('')}</select><select data-mb-why="${esc(t.id)}" aria-label="Why"><option value="">–</option>${whys().map((w) => `<option value="${w.k}" ${w.k === t.why ? 'selected' : ''}>${esc(w.n)}</option>`).join('')}</select></li>`
      )
      .join('')}</ul>`;
  }

  const OWN_COLORS = ['#c06c84', '#6c8ec0', '#c0a96c', '#6cc0a0', '#a06cc0', '#c0846c', '#7c9c4c', '#4c8c9c'];
  /** Running totals through the month(s): all spending, savings change, and each What. */
  function lineChart(ym) {
    const b = bank();
    const span = spanMonths(ym);
    if (!span.length) return '';
    const start = span[0] + '-01';
    const lastTx = b.tx.reduce((a, t) => (t.d > a ? t.d : a), '');
    const endM = monthBounds(span[span.length - 1]).end;
    const end = lastTx && lastTx < endM ? lastTx : endM;
    if (end < start) return '';
    const days = [];
    for (let d = start; d <= end; d = S.addDays(d, 1)) days.push(d);
    if (days.length < 2) return '';
    const l = [].concat(...span.map(monthTx));
    const idx = {};
    days.forEach((d, i) => (idx[d] = i));
    const run = (fn) => {
      const v = days.map(() => 0);
      l.forEach((t) => {
        const a = fn(t);
        if (a && idx[t.d] != null) v[idx[t.d]] += a;
      });
      for (let i = 1; i < v.length; i++) v[i] += v[i - 1];
      return v;
    };
    const total = run((t) => (t.amt < 0 && (!t.cat || isSpend(t.cat)) ? -t.amt : t.amt > 0 && isSpend(t.cat) ? -t.amt : 0));
    const cats = allCats()
      .filter((c) => isSpend(c.k))
      .map((c, i) => ({ c, v: run((t) => (resolveCat(t.cat) === c.k ? -t.amt : 0)) }))
      .filter((x) => Math.abs(x.v[x.v.length - 1]) > 0.5)
      .sort((a, b2) => b2.v[b2.v.length - 1] - a.v[a.v.length - 1]);
    const savAccts = Object.values(b.accounts).filter((a) => SAVING.includes(a.term));
    let saved = null;
    if (savAccts.length) {
      const before = S.addDays(start, -1);
      const base = savAccts.map((a) => balanceAt(a.num, before));
      if (base.every((x) => x != null)) saved = days.map((d) => sum(savAccts, (a, i) => (balanceAt(a.num, d) || 0)) - sum(base, (x) => x));
    }
    if (!ui.lines) ui.lines = {};
    const shown = (k) => !ui.lines[k];
    const series = [{ k: 'total', n: 'Spent', v: total, cls: 'mb-ln-total' }]
      .concat(saved ? [{ k: 'saved', n: 'Savings', v: saved, cls: 'mb-ln-saved' }] : [])
      .concat(cats.map((x) => ({ k: x.c.k, n: x.c.n, v: x.v, cls: x.c.own ? '' : 'mb-ln-c mn-s-' + x.c.k, color: x.c.own ? OWN_COLORS[allCats().filter((c) => c.own).indexOf(x.c) % OWN_COLORS.length] : '' })));
    const vis = series.filter((s2) => shown(s2.k));
    const W = 720;
    const H = 220;
    const L = 52;
    const R = 8;
    const T = 8;
    const B = 22;
    const all = vis.reduce((a, s2) => a.concat(s2.v), [0]);
    let lo = Math.min(...all);
    let hi = Math.max(...all, 1);
    const step = niceStep((hi - lo) / 4);
    lo = Math.floor(lo / step) * step;
    hi = Math.ceil(hi / step) * step;
    const x = (i) => L + (i / (days.length - 1)) * (W - L - R);
    const y = (v) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
    let svg = '';
    for (let v = lo; v <= hi + 0.001; v += step) svg += `<line class="mb-grid" x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="mb-axis" x="${L - 6}" y="${(y(v) + 3).toFixed(1)}" text-anchor="end">${esc(fmt(v, true).replace(/\.00$/, ''))}</text>`;
    days.forEach((d, i) => {
      const day = Number(d.slice(8));
      const tick = span.length > 1 ? day === 1 : [1, 8, 15, 22, 29].includes(day);
      if (tick) svg += `<text class="mb-axis" x="${x(i).toFixed(1)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : 'middle'}">${span.length > 1 ? monthName(d.slice(0, 7)) : day}</text>`;
    });
    vis
      .slice()
      .reverse()
      .forEach((s2) => {
        svg += `<path class="mb-ln ${s2.cls}" ${s2.color ? `style="stroke:${s2.color}"` : ''} d="${s2.v.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join('')}"/>`;
      });
    const colW = (W - L - R) / (days.length - 1);
    days.forEach((d, i) => {
      const tip = `${fmtDay(d)}\n` + vis.map((s2) => `${s2.n}: ${fmt(s2.v[i])}`).join('\n');
      svg += `<rect class="mb-hit" x="${(x(i) - colW / 2).toFixed(1)}" y="${T}" width="${colW.toFixed(1)}" height="${H - T - B}"><title>${esc(tip)}</title></rect>`;
    });
    const legend = series
      .map((s2) => `<button class="mb-leg ${shown(s2.k) ? '' : 'off'}" data-mb="line" data-k="${s2.k}"><i class="${s2.cls.replace('mb-ln ', '')}" ${s2.color ? `style="border-color:${s2.color}"` : ''}></i>${esc(s2.n)}</button>`)
      .join('');
    return `<div class="mb-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Spending and savings through the month">${svg}</svg><div class="mb-legend">${legend}</div></div>`;
  }
  function niceStep(raw) {
    if (!(raw > 0)) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
  }

  /** Months covered by the 1 / 3 month switch, ending at ym. */
  function spanMonths(ym) {
    const out = [];
    for (let i = ui.span - 1; i >= 0; i--) out.push(addMonth(ym, -i));
    return out.filter((x) => months().includes(x));
  }
  /** Top businesses by total and by how often, and spending by why. */
  function shopsHtml(ym) {
    const ms = spanMonths(ym);
    const l = [].concat(...ms.map(monthTx)).filter((t) => t.amt < 0 && isSpend(t.cat));
    if (!l.length) return '';
    const by = {};
    const why = {};
    l.forEach((t) => {
      const p = (by[t.key] = by[t.key] || { name: titleCase(t.key), v: 0, n: 0, cat: t.cat });
      p.v -= t.amt;
      p.n++;
      const w = t.why || '';
      why[w] = (why[w] || 0) - t.amt;
    });
    const list = Object.values(by).sort((a, b) => (ui.shopSort === 'n' ? b.n - a.n || b.v - a.v : b.v - a.v)).slice(0, 12);
    const total = sum(l, (t) => -t.amt);
    const maxV = Math.max(...list.map((p) => p.v));
    const maxN = Math.max(...list.map((p) => p.n));
    const perWk = (n) => n / (ms.length * 4.35);
    const seg = (name, opts, cur) => `<span class="segmented">${opts.map(([k, n]) => `<button class="${String(cur) === String(k) ? 'on' : ''}" data-mb="${name}" data-v="${k}">${n}</button>`).join('')}</span>`;
    let html = `<div class="mb-shops"><div class="mb-shops-head"><h4>Where</h4>${seg('span', [[1, '1 month'], [3, '3 months']], ui.span)}${seg('shopsort', [['v', 'Most spent'], ['n', 'Most often']], ui.shopSort)}</div>
      <div class="mb-shop-grid"><span class="muted"></span><span class="muted">Spent</span><span class="muted">Times</span>`;
    list.forEach((p) => {
      const f = perWk(p.n);
      html += `<span class="mb-shop-name"><span class="mn-dot mn-c-${catOf(p.cat).own ? 'other' : p.cat}"></span>${esc(p.name)}</span>
        <span class="mb-shop-v"><span class="mn-track"><i class="mn-c-${catOf(p.cat).own ? 'other' : p.cat}" style="width:${((p.v / maxV) * 100).toFixed(1)}%"></i></span><b>${fmt(p.v, true)}</b><small class="muted">${Math.round((p.v / total) * 100)}%</small></span>
        <span class="mb-shop-n"><span class="mn-track"><i class="mb-freq" style="width:${((p.n / maxN) * 100).toFixed(1)}%"></i></span><b>${p.n}</b><small class="muted">${f >= 1 ? f.toFixed(1).replace(/\.0$/, '') + '/wk' : Math.round(f * 4.35 * 10) / 10 + '/mo'}</small></span>`;
    });
    html += '</div>';
    const wl = Object.keys(why)
      .filter((k) => k)
      .map((k) => ({ n: whyName(k) || 'Other', v: why[k] }))
      .sort((a, b) => b.v - a.v);
    if (wl.length) {
      const mx = wl[0].v;
      html += `<h4 class="mb-why-h">Why</h4><div class="mn-bars">${wl
        .map((w) => `<div class="mn-bar"><span class="mn-bar-name">${esc(w.n)}</span><span class="mn-track"><i class="mb-freq" style="width:${((w.v / mx) * 100).toFixed(1)}%"></i></span><span class="mn-val">${fmt(w.v, true)}</span><span class="mn-pct muted">${Math.round((w.v / total) * 100)}%</span></div>`)
        .join('')}${why[''] ? `<div class="mn-bar muted"><span class="mn-bar-name">–</span><span></span><span class="mn-val">${fmt(why[''], true)}</span><span></span></div>` : ''}</div>`;
    }
    return html + '</div>';
  }

  /** Every transaction, under its What, for the months on show. Replaces the old manual tabs. */
  function ledger() {
    const b = bank();
    if (!b.tx.length) return '';
    const ms = months();
    if (!ui.month || !ms.includes(ui.month)) ui.month = ms[ms.length - 1];
    const span = spanMonths(ui.month);
    const l = [].concat(...span.map(monthTx)).slice().reverse();
    const groups = [{ k: '', n: 'Unsorted', l: l.filter((t) => !t.cat) }]
      .concat(allCats().map((c) => ({ k: c.k, n: c.n, l: l.filter((t) => resolveCat(t.cat) === c.k) })))
      .concat([{ k: 'in', n: 'Money in', l: l.filter((t) => t.cat === 'in') }])
      .filter((g) => g.l.length);
    if (!groups.length) return '';
    if (!groups.some((g) => g.k === ui.ledger)) ui.ledger = (groups.find((g) => g.k && g.k !== 'in') || groups[0]).k;
    const cur = groups.find((g) => g.k === ui.ledger);
    const total = (g) => Math.abs(sum(g.l, (t) => t.amt));
    const seg = `<span class="segmented">${[[1, '1 month'], [3, '3 months']].map(([k, n]) => `<button class="${ui.span === k ? 'on' : ''}" data-mb="span" data-v="${k}">${n}</button>`).join('')}</span>`;
    return `<section class="card mn-box mb-ledger" id="mb-ledger"><div class="mb-shops-head"><h4>${span.length > 1 ? `${monthName(span[0])} – ${monthName(span[span.length - 1], true)}` : monthName(ui.month, true)}</h4>${seg}</div>
      <div class="mn-tabs" role="tablist">${groups
        .map((g) => `<button class="mn-tab ${g.k === ui.ledger ? 'on' : ''}" data-mb="ledger" data-cat="${g.k}" role="tab" aria-selected="${g.k === ui.ledger}"><span>${g.k && g.k !== 'in' ? `<span class="mn-dot mn-c-${catOf(g.k).own ? 'other' : g.k}"></span>` : ''}${esc(g.n)}</span><small>${fmt(total(g))} · ${g.l.length}</small></button>`)
        .join('')}</div>${cur.k === '' && queue().length ? `<button class="primary-btn mb-sortbtn mb-sort-here" data-mb="sort">Sort ${queue().length}</button>` : ''}${txList(cur.l)}</section>`;
  }

  function adviceHtml(ym) {
    const a = advice(ym);
    const lines = [];
    if (a.over) lines.push(`<li class="mb-bad">${fmt(a.over)} more out than in</li>`);
    a.top.forEach((x) => lines.push(`<li><span class="mn-dot mn-c-${x.c.k}"></span><span class="mb-a-name">${esc(x.c.n)}</span><span class="muted">${fmt(x.now, true)} → ${fmt(x.to, true)}${x.base != null && x.now > x.base * 1.15 ? ` <small>(usual ${fmt(x.base, true)})</small>` : ''}</span><b>−${fmt(x.cut, true)}</b></li>`));
    a.habits.forEach((h) => lines.push(`<li><span class="mb-a-name">${esc(h.name)}</span><span class="muted">${h.n}×</span><b>${fmt(h.v, true)}</b></li>`));
    if (a.subs.length) lines.push(`<li><span class="mn-dot mn-c-sub"></span><span class="mb-a-name">Subscriptions</span><span class="muted">${a.subs.map((s) => `${esc(s.name)} ${fmt(s.v, true)}`).join(' · ')}</span><b>${fmt(sum(a.subs, (s) => s.v) * 12, true)}/yr</b></li>`);
    a.rises.forEach((x) => lines.push(`<li><span class="mn-dot mn-c-${x.c.k}"></span><span class="mb-a-name">${esc(x.c.n)}</span><span class="muted">vs ${esc(a.prevName)}</span><b class="mb-up">+${fmt(x.d, true)}</b></li>`));
    if (!lines.length) return '';
    return `<div class="mb-advice"><h4>Cut back</h4><ul>${lines.join('')}</ul>${a.to ? `<p class="mb-to"><b>${fmt(a.total, true)} a month ${a.to.text}</b><span class="muted">${a.to.sub}</span></p>` : ''}</div>`;
  }

  // ---------- wiring ----------
  function rerender() {
    const main = document.getElementById('main');
    if (main && main.querySelector('.money-page') && M()) main.innerHTML = M().renderPage();
  }
  function onMoney() {
    return !!document.querySelector('.money-page');
  }
  function openPicker() {
    let inp = document.getElementById('mb-file');
    if (!inp) {
      inp = document.createElement('input');
      inp.type = 'file';
      inp.id = 'mb-file';
      inp.multiple = true;
      inp.accept = '.csv,.ofx,.qfx,.qif,.json,.txt';
      inp.hidden = true;
      inp.addEventListener('change', () => {
        const fl = [...inp.files];
        inp.value = '';
        if (fl.length) importFiles(fl);
      });
      document.body.appendChild(inp);
    }
    inp.click();
  }

  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-mb]');
    if (!el || el.disabled) return;
    ev.preventDefault();
    const a = el.dataset.mb;
    const b = bank();
    if (a === 'import') return openPicker();
    if (a === 'month') {
      const ms = months();
      const i = ms.indexOf(ui.month) + Number(el.dataset.to);
      if (ms[i]) ui.month = ms[i];
      ui.open = '';
    } else if (a === 'sort') {
      ui.sorting = true;
      ui.pos = 0;
      rerender();
      const c = document.getElementById('mb-card');
      if (c && el.closest('.mb-ledger')) c.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    } else if (a === 'sort-close') ui.sorting = false;
    else if (a === 'later') ui.pos = (ui.pos + 1) % Math.max(1, queue().length);
    else if (a === 'undo') return undo();
    else if (a === 'pick') return pick(el.dataset.cat);
    else if (a === 'why') return pickWhy(el.dataset.why);
    else if (a === 'add') {
      ui.adding = el.dataset.kind;
      rerender();
      const i = document.querySelector('.mb-addform input');
      if (i) i.focus();
      return;
    } else if (a === 'span') ui.span = Number(el.dataset.v) || 1;
    else if (a === 'shopsort') ui.shopSort = el.dataset.v;
    else if (a === 'ledger') {
      ui.ledger = el.dataset.cat;
      if (!el.closest('.mb-ledger')) {
        rerender();
        const box = document.getElementById('mb-ledger');
        if (box) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
    }
    else if (a === 'mapping') ui.mapping = !ui.mapping;
    else if (a === 'tags') ui.tags = !ui.tags;
    else if (a === 'line') {
      if (!ui.lines) ui.lines = {};
      ui.lines[el.dataset.k] = !ui.lines[el.dataset.k];
    }
    else if (a === 'term') {
      const acc = b.accounts[el.dataset.num];
      if (acc) {
        acc.term = el.dataset.term;
        acc.sure = true;
        classify();
        syncPots();
        S.saveNow();
      }
    } else if (a === 'map-done') {
      Object.values(b.accounts).forEach((x) => (x.sure = true));
      ui.mapping = false;
      classify();
      syncPots();
      ui.sorting = queue().length > 0;
      ui.pos = 0;
      S.saveNow();
    }
    rerender();
  });
  document.addEventListener('change', (ev) => {
    const t = ev.target;
    if (!t.closest || !t.closest('.money-page')) return;
    const b = bank();
    if (t.dataset.mbRename) {
      const [kind, k] = t.dataset.mbRename.split('|');
      const n = t.value.trim().slice(0, 30);
      if (!n) return rerender();
      if (kind === 'why') {
        const w = b.whys.find((x) => x.k === k);
        if (w) w.n = n;
      } else {
        const own = b.cats.find((x) => x.k === k);
        if (own) own.n = n;
        else b.catNames[k] = n;
      }
      S.saveNow();
      rerender();
      return;
    }
    if (t.dataset.mbMerge) {
      const [kind, k] = t.dataset.mbMerge.split('|');
      if (t.value) {
        mergeTag(b, kind, k, t.value);
        S.saveNow();
      }
      rerender();
      return;
    }
    if (t.dataset.mbRate) {
      const pot = (S.getState().money.savings || []).find((p) => p.id === t.dataset.mbRate);
      if (pot) {
        const v = parseFloat(t.value);
        pot.rate = isFinite(v) ? v : '';
        S.saveNow();
      }
      return;
    }
    if (t.dataset.mbName) {
      const acc = b.accounts[t.dataset.mbName];
      if (acc) {
        acc.name = t.value.trim().slice(0, 40);
        syncPots();
        S.saveNow();
      }
    } else if (t.dataset.mbWhy) {
      const tx = b.tx.find((x) => x.id === t.dataset.mbWhy);
      if (tx) {
        if (t.value) tx.why = t.value;
        else delete tx.why;
        S.saveNow();
        rerender();
      }
    } else if (t.dataset.mbCat) {
      const tx = b.tx.find((x) => x.id === t.dataset.mbCat);
      if (tx) {
        tx.cat = t.value;
        tx.how = 'you';
        b.payees[tx.key] = t.value;
        S.saveNow();
        rerender();
      }
    }
  });
  document.addEventListener('submit', (ev) => {
    const f = ev.target.closest && ev.target.closest('[data-mb-form]');
    if (!f) return;
    ev.preventDefault();
    const n = String(new FormData(f).get('n') || '').trim().slice(0, 30);
    const kind = f.dataset.mbForm;
    ui.adding = '';
    if (!n) return rerender();
    const b = bank();
    if (kind === 'why') {
      const have = b.whys.find((w) => w.n.toLowerCase() === n.toLowerCase());
      const w = have || { k: 'w' + uid(), n };
      if (!have) b.whys.push(w);
      if (ui.why) return pickWhy(w.k);
    } else {
      const have = allCats().find((c) => c.n.toLowerCase() === n.toLowerCase());
      const c = have || { k: 'c' + uid(), n };
      if (!have) b.cats.push(c);
      if (ui.sorting && !ui.why) return pick(c.k);
    }
    S.saveNow();
    rerender();
  });
  document.addEventListener('keydown', (ev) => {
    if (!ui.sorting || ui.adding || !onMoney() || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const tag = (ev.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    const k = ev.key.toLowerCase();
    if (ui.why) {
      const n = parseInt(k, 10);
      const w = n >= 1 && n <= 9 ? whys()[n - 1] : null;
      if (w) {
        ev.preventDefault();
        pickWhy(w.k);
      } else if (k === 'enter') {
        ev.preventDefault();
        const sug = document.querySelector('.mb-cat.sug[data-mb="why"]');
        pickWhy(sug ? sug.dataset.why : '');
      } else if (k === ' ' || k === 'arrowright') {
        ev.preventDefault();
        pickWhy('');
      } else if (k === 'backspace') {
        ev.preventDefault();
        undo();
      } else if (k === 'escape') {
        ui.why = '';
        ui.sorting = false;
        rerender();
      }
      return;
    }
    const c = allCats().find((x) => x.key && x.key === k);
    if (c) {
      ev.preventDefault();
      pick(c.k);
    } else if (k === 'enter') {
      const sug = document.querySelector('.mb-cat.sug');
      if (sug) {
        ev.preventDefault();
        pick(sug.dataset.cat);
      }
    } else if (k === 'backspace') {
      ev.preventDefault();
      undo();
    } else if (k === 'arrowright' || k === ' ') {
      ev.preventDefault();
      ui.pos = (ui.pos + 1) % Math.max(1, queue().length);
      rerender();
    } else if (k === 'escape') {
      ui.sorting = false;
      rerender();
    }
  });
  // Drop export files anywhere on the Money page.
  document.addEventListener('dragover', (ev) => {
    if (onMoney() && ev.dataTransfer && [...ev.dataTransfer.types].includes('Files')) ev.preventDefault();
  });
  document.addEventListener('drop', (ev) => {
    if (!onMoney() || !ev.dataTransfer || !ev.dataTransfer.files.length) return;
    ev.preventDefault();
    importFiles([...ev.dataTransfer.files]);
  });

  function snapshot() {
    const b = bank();
    if (!b.tx.length) return undefined;
    const ym = months().pop();
    const f = monthFigures(ym);
    const a = advice(ym);
    return {
      month: ym,
      income: r2(f.income),
      spent: r2(f.spent),
      into_savings: r2(f.saved),
      by_category: Object.fromEntries(Object.entries(f.by).map(([k, v]) => [catOf(k).n, r2(v)])),
      balances: changes(ym).filter((x) => !x.none).map((x) => ({ group: x.g.n, end: x.end, change: r2(x.change), pct: x.pct == null ? null : r2(x.pct) })),
      unsorted: f.unsorted.length,
      by_why: Object.fromEntries(Object.entries(f.list.filter((t) => t.why && isSpend(t.cat)).reduce((o, t) => ((o[whyName(t.why)] = (o[whyName(t.why)] || 0) - t.amt), o), {})).map(([k, v]) => [k, r2(v)])),
      suggested_cuts: a.top.map((x) => ({ category: x.c.n, now: r2(x.now), cut: x.cut })),
    };
  }

  const hasData = () => bank().tx.length > 0;
  window.MoneyBank = { render, ledger, hasData, importFiles, parseFile, addParsed, changes, monthFigures, advice, queue, pick, snapshot, CATS, _ui: ui, _parseDate: parseDate, _cleanPayee: cleanPayee };
})();
