/*
 * Country profile for the Outside page. It follows the place picked at the top.
 *
 * The country comes from the location set on the Outside page. Everything is
 * fetched from free, keyless public sources and cached in this browser:
 *   World Bank API      economy, jobs by age, literacy, degrees, STEM share, PISA
 *   Our World in Data   World Happiness Report (life evaluation) and UNDP HDI
 *   Wikidata            leaders, legislature, seats (fallback)
 *   Wikipedia           ethnic + religious makeup (country infobox), seats per
 *                       party (legislature infobox), "<year> in <country>" events
 * Optional: "Ask Claude" summarises last month's law and economic changes with
 * web search, using the Anthropic key from Settings.
 */
(function () {
  'use strict';
  const S = window.Store;
  const E = window.Env;
  const esc = window.Charts.esc;

  const CACHE_KEY = 'minimal-tracker-country-cache';
  const DAY = 86400000;
  const PROFILE_MS = 7 * DAY; // slow-moving statistics
  const NEWS_MS = 12 * 3600000; // events and seats
  const RETRY_MS = 10 * 60000;

  const SOURCES = {
    wb: { name: 'World Bank Open Data', url: 'https://data.worldbank.org/' },
    whr: { name: 'World Happiness Report via Our World in Data', url: 'https://ourworldindata.org/grapher/happiness-cantril-ladder' },
    hdi: { name: 'UNDP Human Development Report via Our World in Data', url: 'https://ourworldindata.org/grapher/human-development-index' },
    wd: { name: 'Wikidata', url: 'https://www.wikidata.org/' },
    wp: { name: 'Wikipedia', url: 'https://en.wikipedia.org/' },
    oecd: { name: 'OECD members and partners', url: 'https://www.oecd.org/en/about/members-partners.html' },
    gnh: { name: 'Centre for Bhutan Studies & GNH Research, GNH Survey 2022', url: 'https://www.gnhcentrebhutan.org/' },
  };

  // World Bank indicators. Each is fetched for the country, OECD members (OED) and the world (WLD).
  const WB = {
    pop: { id: 'SP.POP.TOTL', label: 'Population' },
    gdp: { id: 'NY.GDP.MKTP.CD', label: 'GDP' },
    gdppc: { id: 'NY.GDP.PCAP.CD', label: 'GDP per person' },
    gdppcppp: { id: 'NY.GDP.PCAP.PP.CD', label: 'GDP per person (PPP)' },
    growth: { id: 'NY.GDP.MKTP.KD.ZG', label: 'GDP growth' },
    infl: { id: 'FP.CPI.TOTL.ZG', label: 'Inflation' },
    gini: { id: 'SI.POV.GINI', label: 'Gini (inequality)' },
    emp1524: { id: 'SL.EMP.1524.SP.ZS', label: 'Ages 15–24' },
    emp15: { id: 'SL.EMP.TOTL.SP.ZS', label: 'Ages 15+' },
    unemp1524: { id: 'SL.UEM.1524.ZS', label: 'Ages 15–24' },
    unemp: { id: 'SL.UEM.TOTL.ZS', label: 'Ages 15+' },
    lit: { id: 'SE.ADT.LITR.ZS', label: 'Adults 15+ who can read and write' },
    lit1524: { id: 'SE.ADT.1524.LT.ZS', label: 'Youth 15–24 who can read and write' },
    pisaRead: { id: 'LO.PISA.REA', label: 'PISA reading score (15-year-olds)' },
    bachelor: { id: 'SE.TER.CUAT.BA.ZS', label: 'Adults 25+ with a bachelor’s degree or higher' },
    tertiary: { id: 'SE.TER.ENRR', label: 'Tertiary enrolment (gross)' },
    gradSci: { id: 'SE.TER.GRAD.SC.ZS', label: 'Graduates in natural sciences, maths, statistics' },
    gradEng: { id: 'SE.TER.GRAD.EN.ZS', label: 'Graduates in engineering, manufacturing, construction' },
  };

  // OECD members and the year they joined; candidates in accession talks.
  const OECD = { AU: 1971, AT: 1961, BE: 1961, CA: 1961, CL: 2010, CO: 2020, CR: 2021, CZ: 1995, DK: 1961, EE: 2010, FI: 1969, FR: 1961, DE: 1961, GR: 1961, HU: 1996, IS: 1961, IE: 1961, IL: 2010, IT: 1962, JP: 1964, KR: 1996, LV: 2016, LT: 2018, LU: 1961, MX: 1994, NL: 1961, NZ: 1973, NO: 1961, PL: 1996, PT: 1961, SK: 2000, SI: 2010, ES: 1961, SE: 1961, CH: 1961, TR: 1961, GB: 1961, US: 1961 };
  const OECD_CANDIDATES = ['AR', 'BR', 'BG', 'HR', 'ID', 'PE', 'RO', 'TH'];

  const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const TOPICS = [
    { id: 'law', label: 'Law', re: /\b(act|acts|bill|bills|law|laws|legislat\w*|parliament\w*|congress|senate|passes|passed|repeal\w*|amend\w*|supreme court|high court|court rul\w*|ruling|regulat\w*|ban|bans|banned|decree|referendum|constitution\w*)\b/i },
    { id: 'econ', label: 'Economy', re: /\b(budget|tax\w*|tariff\w*|interest rates?|cash rate|reserve bank|central bank|federal reserve|inflation|gdp|econom\w*|trade|wages?|minimum wage|recession|unemployment|subsid\w*|prices?|deficit|debt|bond|currency|exports?|imports?|pension\w*|benefit|fiscal|monetary)\b/i },
    { id: 'gov', label: 'Government', re: /\b(government|minister\w*|cabinet|policy|policies|reform\w*|election\w*|president|prime minister|premier|coalition|announce[sd]?|resign\w*|sworn|appoint\w*|sanction\w*)\b/i },
  ];

  let cache = readJSON(CACHE_KEY) || {};
  let loading = false;
  let lastTry = 0;
  const ui = { allEvents: false, asking: false, askErr: '' };
  let hooks = { render: () => {}, toast: () => {} };

  function readJSON(k) {
    try {
      return JSON.parse(localStorage.getItem(k) || 'null');
    } catch (e) {
      return null;
    }
  }
  function writeJSON(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch (e) {
      /* storage full or blocked */
    }
  }

  // ---------- fetching ----------
  const viaServer = () => location.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  async function get(url, asText) {
    // Direct first (these sites allow it); serve.py can relay World Bank and OWID if a browser blocks them.
    const tries = [url];
    if (viaServer() && /^https:\/\/(api\.worldbank\.org|ourworldindata\.org)\//.test(url)) tries.push('/sky/fetch?u=' + encodeURIComponent(url));
    let last;
    for (const u of tries) {
      try {
        const r = await fetch(u, { headers: { Accept: asText ? 'text/csv,text/plain,*/*' : 'application/json' } });
        if (r.ok) return asText ? await r.text() : await r.json();
        last = new Error(r.status + ' ' + r.statusText);
      } catch (e) {
        last = e;
      }
    }
    throw last || new Error('failed');
  }
  const wiki = (params) => get('https://en.wikipedia.org/w/api.php?' + new URLSearchParams(Object.assign({ format: 'json', formatversion: '2', origin: '*' }, params)));
  const sparql = (q) => get('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q));

  // Latest non-empty value per country for one indicator.
  async function wbIndicator(cc, id) {
    const j = await get(`https://api.worldbank.org/v2/country/${cc};OED;WLD/indicator/${id}?format=json&date=2000:${new Date().getFullYear()}&per_page=500`);
    if (!Array.isArray(j) || !Array.isArray(j[1])) {
      const m = j && j[0] && j[0].message && j[0].message[0];
      throw new Error(m ? m.value : 'no data');
    }
    const out = {};
    for (const r of j[1]) {
      if (r.value == null) continue;
      const who = r.countryiso3code === 'OED' || (r.country && r.country.id === 'OE') ? 'oecd' : r.countryiso3code === 'WLD' || (r.country && r.country.id === '1W') ? 'world' : 'c';
      const y = Number(r.date);
      if (!out[who] || y > out[who].year) out[who] = { v: r.value, year: y };
      if (who === 'c' && r.countryiso3code) out.iso3 = r.countryiso3code;
      if (who === 'c' && r.country) out.name = r.country.value;
    }
    return out;
  }

  // OWID grapher CSV (all countries): value + rank for this country in its latest year.
  async function owid(slug, iso3) {
    const txt = await get(`https://ourworldindata.org/grapher/${slug}.csv?v=1&csvType=full&useColumnShortNames=true`, true);
    const lines = txt.trim().split(/\r?\n/);
    const head = splitCsv(lines[0]).map((h) => h.toLowerCase());
    const ci = head.indexOf('code'), yi = head.indexOf('year');
    let vi = head.findIndex((h, i) => i > yi && h !== 'owid_region' && !/original_year/.test(h));
    if (ci < 0 || yi < 0 || vi < 0) throw new Error('unexpected file layout');
    const byYear = {};
    let mine = null;
    for (let i = 1; i < lines.length; i++) {
      const c = splitCsv(lines[i]);
      const code = c[ci], y = Number(c[yi]), v = Number(c[vi]);
      if (!code || code.length !== 3 || c[vi] === '' || !isFinite(v)) continue; // skip regions (OWID_…)
      (byYear[y] = byYear[y] || []).push(v);
      if (code === iso3 && (!mine || y > mine.year)) mine = { v, year: y };
    }
    if (!mine) return null;
    const list = byYear[mine.year].slice().sort((a, b) => b - a);
    mine.rank = list.indexOf(mine.v) + 1;
    mine.of = list.length;
    return mine;
  }
  function splitCsv(line) {
    const out = [];
    let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) {
        if (ch === '"' && line[i + 1] === '"') (cur += '"'), i++;
        else if (ch === '"') q = false;
        else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') out.push(cur), (cur = '');
      else cur += ch;
    }
    out.push(cur);
    return out;
  }

  function vals(b, k) {
    return b[k] ? b[k].value : null;
  }
  const qid = (uri) => (uri || '').split('/').pop();

  async function wikidataBasics(cc) {
    const q = `SELECT ?c ?cLabel ?iso3 ?article ?hog ?hogLabel ?hos ?hosLabel ?hogOffice ?hogOfficeLabel ?hosOffice ?hosOfficeLabel ?gov ?govLabel ?leg ?legLabel ?legArticle ?part ?partLabel ?partArticle ?legSeats ?partSeats WHERE {
  ?c wdt:P297 "${cc}". FILTER NOT EXISTS { ?c wdt:P576 ?gone }
  OPTIONAL { ?c wdt:P298 ?iso3 }
  OPTIONAL { ?article schema:about ?c; schema:isPartOf <https://en.wikipedia.org/> }
  OPTIONAL { ?c wdt:P6 ?hog } OPTIONAL { ?c wdt:P1313 ?hogOffice }
  OPTIONAL { ?c wdt:P35 ?hos } OPTIONAL { ?c wdt:P1906 ?hosOffice }
  OPTIONAL { ?c wdt:P122 ?gov }
  OPTIONAL { ?c wdt:P194 ?leg.
    OPTIONAL { ?legArticle schema:about ?leg; schema:isPartOf <https://en.wikipedia.org/> }
    OPTIONAL { ?leg wdt:P1342 ?legSeats }
    OPTIONAL { ?leg wdt:P527 ?part. OPTIONAL { ?partArticle schema:about ?part; schema:isPartOf <https://en.wikipedia.org/> } OPTIONAL { ?part wdt:P1342 ?partSeats } } }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
} LIMIT 200`;
    const j = await sparql(q);
    const rows = (j.results && j.results.bindings) || [];
    if (!rows.length) throw new Error('country not found');
    const uniq = (k, lk) => {
      const seen = new Map();
      for (const r of rows) if (r[k] && !seen.has(r[k].value)) seen.set(r[k].value, lk ? vals(r, lk) : r[k].value);
      return Array.from(seen.values());
    };
    const title = (u) => (u ? decodeURIComponent(u.split('/wiki/').pop()).replace(/_/g, ' ') : '');
    const houses = new Map();
    for (const r of rows) {
      if (r.leg && !houses.has(r.leg.value)) houses.set(r.leg.value, { id: qid(r.leg.value), name: vals(r, 'legLabel'), title: title(vals(r, 'legArticle')), seats: Number(vals(r, 'legSeats')) || null, parts: new Map() });
      if (r.leg && r.part) {
        const h = houses.get(r.leg.value);
        if (!h.parts.has(r.part.value)) h.parts.set(r.part.value, { id: qid(r.part.value), name: vals(r, 'partLabel'), title: title(vals(r, 'partArticle')), seats: Number(vals(r, 'partSeats')) || null });
      }
    }
    const legislature = Array.from(houses.values()).map((h) => Object.assign({}, h, { parts: Array.from(h.parts.values()) }));
    return {
      qid: qid(rows[0].c.value),
      name: vals(rows[0], 'cLabel'),
      iso3: vals(rows[0], 'iso3'),
      article: title(vals(rows[0], 'article')),
      headOfGov: uniq('hog', 'hogLabel'),
      headOfGovOffice: uniq('hogOffice', 'hogOfficeLabel')[0] || '',
      headOfState: uniq('hos', 'hosLabel'),
      headOfStateOffice: uniq('hosOffice', 'hosOfficeLabel')[0] || '',
      government: uniq('gov', 'govLabel'),
      legislature,
    };
  }

  // Seats per party from Wikidata (P1410 with the house as a qualifier). Often lags after elections.
  async function wikidataSeats(houseIds) {
    if (!houseIds.length) return [];
    const q = `SELECT ?body ?party ?partyLabel ?seats ?color ?start ?pit WHERE {
  VALUES ?body { ${houseIds.map((x) => 'wd:' + x).join(' ')} }
  ?party p:P1410 ?st. ?st ps:P1410 ?seats; ?q ?body.
  FILTER(STRSTARTS(STR(?q), "http://www.wikidata.org/prop/qualifier/"))
  FILTER NOT EXISTS { ?st pq:P582 ?end }
  OPTIONAL { ?st pq:P580 ?start } OPTIONAL { ?st pq:P585 ?pit }
  OPTIONAL { ?party wdt:P465 ?color }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
} LIMIT 500`;
    const j = await sparql(q);
    const best = new Map();
    for (const r of (j.results && j.results.bindings) || []) {
      const key = r.body.value + '|' + r.party.value;
      const when = vals(r, 'pit') || vals(r, 'start') || '';
      const prev = best.get(key);
      if (!prev || when > prev.when) best.set(key, { house: qid(r.body.value), name: vals(r, 'partyLabel'), seats: Number(vals(r, 'seats')) || 0, color: vals(r, 'color') ? '#' + vals(r, 'color') : '', when });
    }
    return Array.from(best.values()).filter((p) => p.seats > 0);
  }

  // ---------- Wikipedia infobox parsing ----------
  function infoboxDoc(html) {
    const doc = new DOMParser().parseFromString(html || '', 'text/html');
    return doc.querySelector('table.infobox') || doc.body;
  }
  function clean(s) {
    return (s || '').replace(/\[[^\]]{1,12}\]/g, '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  }
  function rowByHeader(box, re) {
    for (const tr of box.querySelectorAll('tr')) {
      const th = tr.querySelector('th');
      if (th && re.test(clean(th.textContent))) return tr;
    }
    return null;
  }
  // Lines of text in a cell, one per list item or <br>.
  function cellLines(td) {
    const c = td.cloneNode(true);
    c.querySelectorAll('sup, style, .reference').forEach((n) => n.remove());
    c.querySelectorAll('br').forEach((b) => b.replaceWith('\n'));
    c.querySelectorAll('li, p, div').forEach((n) => n.append('\n'));
    c.querySelectorAll('ul, ol').forEach((n) => n.before('\n'));
    return c.textContent.split('\n').map(clean).filter(Boolean);
  }
  // "70.2% European", "European 70.2%", "European (70.2%)"
  function parseShares(lines) {
    const out = [];
    for (const l of lines) {
      let m = l.match(/^(\d+(?:\.\d+)?)\s*%\s*(.+)$/) || null;
      if (m) out.push({ label: m[2].replace(/^[–—-]\s*/, ''), pct: Number(m[1]) });
      else if ((m = l.match(/^(.+?)[\s:(–—-]+(\d+(?:\.\d+)?)\s*%\)?$/))) out.push({ label: m[1], pct: Number(m[2]) });
    }
    return out.filter((x) => x.label && x.pct > 0 && x.pct <= 100).slice(0, 14);
  }
  function shareRow(box, re) {
    const tr = rowByHeader(box, re);
    if (!tr) return null;
    const th = clean(tr.querySelector('th').textContent);
    const td = tr.querySelector('td') || (tr.nextElementSibling && tr.nextElementSibling.querySelector('td'));
    if (!td) return null;
    const year = (th.match(/\((\d{4})\)/) || [])[1] || '';
    // Top-level items only (sub-lists like "10% Catholic" under Christianity would double count).
    const top = td.cloneNode(true);
    top.querySelectorAll('li li').forEach((n) => n.remove());
    const items = parseShares(cellLines(top));
    const year2 = year || (clean(td.textContent).match(/\((\d{4})(?: census)?\)/i) || [])[1] || '';
    return items.length ? { year: year2, items } : null;
  }
  function leadersFromInfobox(box) {
    // Rows like "• Prime Minister | Christopher Luxon" directly under "Government".
    const out = [];
    for (const tr of box.querySelectorAll('tr')) {
      const th = tr.querySelector('th'), td = tr.querySelector('td');
      if (!th || !td) continue;
      const t = clean(th.textContent);
      if (!/^•/.test(t)) continue;
      const role = t.replace(/^•\s*/, '');
      if (!/(president|prime minister|premier|monarch|king|queen|emir|sultan|chancellor|governor|leader|head|speaker|chief justice|vice|deputy|taoiseach|tánaiste|pope|supreme|chairman|general secretary|sovereign|regent)/i.test(role)) continue;
      out.push({ role, name: clean(td.textContent) });
      if (out.length >= 6) break;
    }
    return out;
  }
  function govTypeFromInfobox(box) {
    const tr = rowByHeader(box, /^Government$/i);
    const td = tr && tr.querySelector('td');
    return td ? clean(td.textContent) : '';
  }
  // Legislature infobox "Political groups": "Government (68) National (49) ACT (11) ..."
  const GROUP_RE = /^(government|opposition|official opposition|crossbench\w*|confidence and supply|others?|independents?|vacant|non-?aligned|majority|minority|supported by|coalition|ruling|lords spiritual|lords temporal|supporting|neutral)\b/i;
  function seatsFromInfobox(box) {
    const tr = rowByHeader(box, /^Political groups$/i);
    const td = tr && tr.querySelector('td');
    if (!td) return null;
    // Keep the party colour squares: swap coloured spans for a {{#hex}} marker before reading text.
    const c = td.cloneNode(true);
    c.querySelectorAll('[style]').forEach((n) => {
      const m = (n.getAttribute('style') || '').match(/(?:background(?:-color)?|color)\s*:\s*(#[0-9a-f]{3,8}|rgb\([^)]*\))/i);
      if (m && !clean(n.textContent).replace(/[■●█▉]/g, '')) n.replaceWith(`{{${m[1]}}}`);
    });
    const rows = [];
    for (const raw of cellLines(c)) {
      const color = (raw.match(/\{\{([^}]+)\}\}/) || [])[1] || '';
      const l = raw.replace(/\{\{[^}]+\}\}/g, '').replace(/^[^\p{L}\p{N}(]+/u, '').trim();
      const m = l.match(/^(.+?)\s*\((\d{1,4})\)\s*:?$/) || l.match(/^(.+?):\s*(\d{1,4})$/);
      if (!m) continue;
      const name = m[1].trim();
      rows.push({ name, seats: Number(m[2]), group: GROUP_RE.test(name), color });
    }
    if (!rows.length) return null;
    const seatsTr = rowByHeader(box, /^Seats$/i);
    const total = seatsTr && seatsTr.querySelector('td') ? Number((clean(seatsTr.querySelector('td').textContent).match(/\d+/) || [])[0]) || null : null;
    return { rows, total };
  }

  async function parsePage(title, section) {
    const p = { action: 'parse', page: title, prop: 'text', redirects: '1', disablelimitreport: '1', disableeditsection: '1' };
    if (section != null) p.section = String(section);
    const j = await wiki(p);
    if (j.error) throw new Error(j.error.info || j.error.code);
    return { html: j.parse.text, title: j.parse.title };
  }

  // ---------- "<year> in <country>" events ----------
  function countryPhrase(article) {
    // "United States" → "the United States", per Wikipedia's article titles.
    return /^(United States|United Kingdom|Netherlands|Philippines|Bahamas|Gambia|Czech Republic|Central African Republic|Dominican Republic|Democratic Republic of the Congo|Republic of the Congo|Republic of Ireland|Maldives|Marshall Islands|Solomon Islands|Comoros|Seychelles|United Arab Emirates|Vatican City)$/.test(article) ? 'the ' + article : article;
  }
  function parseEvents(html, year) {
    const doc = new DOMParser().parseFromString(html || '', 'text/html');
    const out = [];
    let inEvents = false, month = -1;
    const nodes = doc.querySelectorAll('h2, h3, h4, li');
    for (const n of nodes) {
      const tag = n.tagName;
      if (tag === 'H2') {
        const t = clean(n.textContent).toLowerCase();
        inEvents = /^(events|incumbents and events)/.test(t);
        month = -1;
        continue;
      }
      if (tag === 'H3' || tag === 'H4') {
        const i = MONTHS.indexOf(clean(n.textContent).toLowerCase());
        if (i >= 0) month = i;
        continue;
      }
      if (!inEvents || month < 0) continue;
      if (n.parentElement && n.parentElement.closest('li')) continue; // nested: handled with its parent
      const sub = Array.from(n.querySelectorAll(':scope > ul > li'));
      const own = n.cloneNode(true);
      own.querySelectorAll('ul, sup, .reference').forEach((x) => x.remove());
      const head = clean(own.textContent);
      const dm = head.match(new RegExp(`^(\\d{1,2})\\s+(${MONTHS.join('|')})|^(${MONTHS.join('|')})\\s+(\\d{1,2})`, 'i'));
      let day = dm ? Number(dm[1] || dm[4]) : null;
      const mi = dm ? MONTHS.indexOf((dm[2] || dm[3]).toLowerCase()) : month;
      const strip = (t) => t.replace(new RegExp(`^(\\d{1,2}\\s+(${MONTHS.join('|')})|(${MONTHS.join('|')})\\s+\\d{1,2})(\\s*[–—-]\\s*\\d{1,2})?\\s*[:–—-]?\\s*`, 'i'), '');
      const texts = [];
      if (sub.length) {
        const rest = strip(head);
        if (rest.length > 20) texts.push(rest);
        for (const s of sub) {
          const c = s.cloneNode(true);
          c.querySelectorAll('sup, .reference, ul').forEach((x) => x.remove());
          texts.push(clean(c.textContent));
        }
      } else texts.push(strip(head));
      for (const t of texts) {
        if (!t || t.length < 12) continue;
        const date = day ? `${year}-${String(mi + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}` : `${year}-${String(mi + 1).padStart(2, '0')}`;
        out.push({ date, text: t.length > 400 ? t.slice(0, 397) + '…' : t, topics: TOPICS.filter((x) => x.re.test(t)).map((x) => x.id) });
      }
    }
    return out;
  }
  async function recentEvents(article) {
    const now = new Date();
    const years = [now.getFullYear()];
    if (now.getMonth() === 0) years.push(now.getFullYear() - 1);
    const from = new Date(now.getTime() - 31 * DAY).toISOString().slice(0, 10);
    const today = now.toISOString().slice(0, 10);
    let all = [], pages = [];
    for (const y of years) {
      const title = `${y} in ${countryPhrase(article)}`;
      try {
        const p = await parsePage(title);
        pages.push(p.title);
        all = all.concat(parseEvents(p.html, y));
      } catch (e) {
        if (y === years[0]) throw new Error(`no “${title}” article on Wikipedia`);
      }
    }
    const recent = all.filter((e) => (e.date.length === 10 ? e.date >= from && e.date <= today : e.date >= from.slice(0, 7) && e.date <= today.slice(0, 7)));
    recent.sort((a, b) => (a.date < b.date ? 1 : -1));
    return { items: recent, pages };
  }

  // ---------- refresh ----------
  function country() {
    const loc = E.location();
    return loc && loc.cc ? loc.cc.toUpperCase() : '';
  }
  function needsRefresh() {
    const cc = country();
    if (!cc) return false;
    if (Date.now() - lastTry < RETRY_MS) return false;
    return cache.cc !== cc || !cache.fetchedAt || Date.now() - cache.fetchedAt > PROFILE_MS || !cache.newsAt || Date.now() - cache.newsAt > NEWS_MS;
  }

  async function refresh(force) {
    const cc = country();
    if (!cc || loading) return;
    if (!force && !needsRefresh()) return;
    loading = true;
    lastTry = Date.now();
    hooks.render();
    const fresh = force || cache.cc !== cc || !cache.fetchedAt || Date.now() - cache.fetchedAt > PROFILE_MS;
    const next = cache.cc === cc ? Object.assign({}, cache) : { cc };
    next.errors = Object.assign({}, cache.cc === cc ? cache.errors : {});
    const fail = (k, e) => (next.errors[k] = (e && e.message) || String(e));
    const ok = (k) => delete next.errors[k];

    try {
      // Wikidata first: names, ISO3 and article titles feed the other lookups.
      try {
        next.wd = await wikidataBasics(cc);
        ok('wd');
      } catch (e) {
        fail('wd', e);
      }
      const jobs = [];
      if (fresh) {
        next.wb = Object.assign({}, cache.cc === cc ? cache.wb : {});
        const wbErr = [];
        jobs.push(
          Promise.allSettled(Object.keys(WB).map((k) => wbIndicator(cc, WB[k].id).then((v) => (next.wb[k] = v), (e) => wbErr.push(WB[k].id + ': ' + e.message)))).then(() => {
            if (wbErr.length === Object.keys(WB).length) fail('wb', new Error(wbErr[0]));
            else ok('wb');
          })
        );
      }
      await Promise.all(jobs);
      const iso3 = (next.wd && next.wd.iso3) || Object.values(next.wb || {}).map((x) => x && x.iso3).find(Boolean) || '';
      next.name = (next.wd && next.wd.name) || Object.values(next.wb || {}).map((x) => x && x.name).find(Boolean) || cc;
      const article = (next.wd && next.wd.article) || next.name;
      const more = [];
      if (fresh && iso3) {
        more.push(owid('happiness-cantril-ladder', iso3).then((v) => ((next.happy = v), ok('whr')), (e) => fail('whr', e)));
        more.push(owid('human-development-index', iso3).then((v) => ((next.hdi = v), ok('hdi')), (e) => fail('hdi', e)));
      }
      // Country infobox: ethnic groups, religion, leaders, form of government.
      more.push(
        parsePage(article, 0).then(
          (p) => {
            const box = infoboxDoc(p.html);
            next.people = { title: p.title, ethnic: shareRow(box, /^Ethnic groups/i), religion: shareRow(box, /^Religion/i), leaders: leadersFromInfobox(box), govType: govTypeFromInfobox(box) };
            ok('wp');
          },
          (e) => fail('wp', e)
        )
      );
      // Legislature: each house's infobox, Wikidata seats as a fallback.
      const houses = [];
      for (const h of (next.wd && next.wd.legislature) || []) {
        if (h.parts && h.parts.length) h.parts.forEach((p) => houses.push(Object.assign({ parent: h.name }, p)));
        else houses.push(h);
      }
      more.push(
        Promise.all(
          houses.slice(0, 3).map((h) =>
            h.title
              ? parsePage(h.title, 0).then(
                  (p) => Object.assign({}, h, { wp: seatsFromInfobox(infoboxDoc(p.html)), wpTitle: p.title }),
                  () => h
                )
              : Promise.resolve(h)
          )
        ).then(async (list) => {
          const need = list.filter((h) => !h.wp).map((h) => h.id);
          let wdSeats = [];
          if (need.length) {
            try {
              wdSeats = await wikidataSeats(need);
            } catch (e) {
              fail('seats', e);
            }
          }
          next.houses = list.map((h) => Object.assign(h, { wdSeats: wdSeats.filter((s) => s.house === h.id).sort((a, b) => b.seats - a.seats) }));
        })
      );
      more.push(
        recentEvents(article).then(
          (r) => {
            next.events = r;
            ok('events');
          },
          (e) => fail('events', e)
        )
      );
      await Promise.all(more);
      next.cc = cc;
      if (fresh) next.fetchedAt = Date.now();
      next.newsAt = Date.now();
      cache = next;
      writeJSON(CACHE_KEY, cache);
    } finally {
      loading = false;
      hooks.render();
    }
  }

  // ---------- Ask Claude for last month's changes ----------
  async function askClaude() {
    const key = window.AI ? AI.getKey() : '';
    if (!key) throw new Error('Add your Anthropic API key in Settings first.');
    const name = cache.name || country();
    const today = new Date().toISOString().slice(0, 10);
    const model = (S.getState().settings || {}).aiModel || 'claude-opus-5-5';
    const messages = [
      {
        role: 'user',
        content: `Today is ${today}. Search the web and list the main changes in law and economic policy in ${name} over the past month (new or passed laws, court rulings with policy effect, tax, budget, interest rate, tariff, wage, benefit or regulation changes). For each give the date, one plain sentence on what changed and who it affects. Group under "Law" and "Economy". Only include things that actually happened in that window; say so if you find little. No preamble.`,
      },
    ];
    let content = [];
    for (let round = 0; round < 4; round++) {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
        body: JSON.stringify({ model, max_tokens: 4000, tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 6 }], messages }),
      }).catch(() => {
        throw new Error('Could not reach Claude. Check your internet connection.');
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(res.status === 401 ? 'Claude rejected the API key. Check it in Settings.' : `Claude error ${res.status}: ${(data.error && data.error.message) || res.statusText}`);
      content = content.concat(data.content || []);
      if (data.stop_reason !== 'pause_turn') break;
      messages.push({ role: 'assistant', content: data.content });
    }
    const text = content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
    const cites = [];
    for (const b of content) for (const c of b.citations || []) if (c.url && !cites.some((x) => x.url === c.url)) cites.push({ url: c.url, title: c.title || c.url });
    return { at: Date.now(), cc: country(), text: text || 'Claude found nothing to report.', cites: cites.slice(0, 12) };
  }

  // ---------- formatting ----------
  function money(v) {
    if (v == null) return '–';
    const a = Math.abs(v);
    if (a >= 1e12) return '$' + (v / 1e12).toFixed(2) + ' trillion';
    if (a >= 1e9) return '$' + (v / 1e9).toFixed(1) + ' billion';
    if (a >= 1e6) return '$' + (v / 1e6).toFixed(1) + ' million';
    return '$' + Math.round(v).toLocaleString();
  }
  function bigNum(v) {
    if (v == null) return '–';
    if (v >= 1e9) return (v / 1e9).toFixed(2) + ' billion';
    if (v >= 1e6) return (v / 1e6).toFixed(1) + ' million';
    return Math.round(v).toLocaleString();
  }
  const pct = (v, d) => (v == null ? '–' : (Math.round(v * 10 ** (d == null ? 1 : d)) / 10 ** (d == null ? 1 : d)) + '%');
  function w(k) {
    return (cache.wb || {})[k] || {};
  }
  function cmp(k, fmt) {
    const x = w(k);
    const bits = [];
    if (x.c && x.c.year) bits.push(String(x.c.year));
    if (x.oecd) bits.push('OECD ' + fmt(x.oecd.v));
    if (x.world) bits.push('world ' + fmt(x.world.v));
    return bits.join(' · ');
  }
  function stat(label, value, sub) {
    return `<div class="env-stat"><span>${label}</span><b>${value}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  }
  function wbStat(k, fmt, label) {
    const x = w(k);
    return stat(esc(label || WB[k].label), x.c ? fmt(x.c.v) : '–', esc(cmp(k, fmt)) || 'no data');
  }
  function srcLine(ids, extra) {
    const links = ids.map((id) => SOURCES[id]).filter(Boolean).map((s) => `<a href="${s.url}" target="_blank" rel="noopener">${esc(s.name)}</a>`);
    return `<p class="src">Source: ${links.join(', ')}${extra ? ' · ' + extra : ''}</p>`;
  }
  function wikiLink(title, text) {
    return `<a href="https://en.wikipedia.org/wiki/${encodeURIComponent((title || '').replace(/ /g, '_'))}" target="_blank" rel="noopener">${esc(text || title)}</a>`;
  }
  function errLine(k, what) {
    const e = (cache.errors || {})[k];
    return e ? `<p class="hint small">${esc(what)} could not be loaded: ${esc(e)}</p>` : '';
  }
  // Pair of bars: country vs OECD average.
  function barPair(label, k) {
    const x = w(k);
    if (!x.c) return '';
    const b = (v, cls) => `<span class="cty-bar ${cls}"><i style="width:${Math.max(0, Math.min(100, v))}%"></i></span>`;
    return `<div class="cty-age"><span>${esc(label)}</span>${b(x.c.v, 'me')}<b>${pct(x.c.v)}</b>${x.oecd ? `${b(x.oecd.v, 'oecd')}<small>${pct(x.oecd.v)}</small>` : '<span></span><small></small>'}</div>`;
  }
  function shareBars(block, overlap) {
    if (!block) return '<p class="empty">Not listed.</p>';
    return `<div class="cty-shares">${block.items
      .map((it, i) => `<div class="cty-share"><span title="${esc(it.label)}">${esc(it.label)}</span><span class="cty-bar"><i style="width:${Math.min(100, it.pct)}%;background:var(--series-${(i % 8) + 1})"></i></span><b>${pct(it.pct)}</b></div>`)
      .join('')}</div>${block.year || overlap ? `<p class="small muted">${block.year ? `As of ${esc(block.year)}.` : ''}${overlap ? ' Groups can add up to more than 100% where people tick more than one.' : ''}</p>` : ''}`;
  }
  function seatBar(rows, total) {
    const parties = rows.filter((r) => !r.group);
    const sum = parties.reduce((a, r) => a + r.seats, 0);
    const of = Math.max(total || 0, sum) || 1;
    const seg = parties.map((r, i) => `<i style="width:${(r.seats / of) * 100}%;background:${r.color || `var(--series-${(i % 8) + 1})`}" title="${esc(r.name)}: ${r.seats}"></i>`).join('');
    const majority = Math.floor(of / 2) + 1;
    return `<div class="cty-seatbar">${seg}<span class="cty-majority" style="left:${(majority / of) * 100}%" title="Majority: ${majority}"></span></div>
      <div class="cty-seatlist">${rows
        .map((r) => {
          const i = parties.indexOf(r);
          return r.group ? `<div class="cty-group">${esc(r.name)} <b>${r.seats}</b></div>` : `<div class="cty-party"><i style="background:${r.color || `var(--series-${(i % 8) + 1})`}"></i>${esc(r.name)} <b>${r.seats}</b></div>`;
        })
        .join('')}</div>
      <p class="small muted">${of} seats · majority ${majority}</p>`;
  }

  // ---------- cards ----------
  function economyCard() {
    return `<section class="card env-card"><header class="card-head"><h3>Economy and jobs${place()}</h3><p class="card-sub">Latest year with data, compared with the OECD average and the world</p></header>
      <div class="env-stats">
        ${wbStat('gdp', money)}
        ${wbStat('gdppc', money)}
        ${wbStat('gdppcppp', money)}
        ${wbStat('growth', (v) => pct(v))}
        ${wbStat('infl', (v) => pct(v))}
        ${wbStat('gini', (v) => (Math.round(v * 10) / 10).toString(), 'Gini (0 equal – 100 unequal)')}
      </div>
      <h4 class="env-sub">Employment by age <span class="muted small">(share of the age group in work; grey = OECD)</span></h4>
      ${barPair('Ages 15–24', 'emp1524')}${barPair('Ages 15+', 'emp15')}
      <h4 class="env-sub">Unemployment by age <span class="muted small">(share of people looking for work)</span></h4>
      ${barPair('Ages 15–24', 'unemp1524')}${barPair('Ages 15+', 'unemp')}
      <p class="small muted">${esc([w('emp15').c && 'Employment ' + w('emp15').c.year, w('unemp').c && 'unemployment ' + w('unemp').c.year].filter(Boolean).join(', '))}. ILO modelled estimates. Finer age bands: <a href="https://ilostat.ilo.org/data/country-profiles/" target="_blank" rel="noopener">ILOSTAT</a>.</p>
      ${errLine('wb', 'World Bank data')}
      ${srcLine(['wb'], 'GDP in current US$; PPP = adjusted for local prices')}
    </section>`;
  }

  function wellbeingCard() {
    const cc = country();
    const h = cache.hdi, hp = cache.happy;
    const oecd = OECD[cc] ? `Member since ${OECD[cc]}` : OECD_CANDIDATES.includes(cc) ? 'Not a member (in accession talks)' : 'Not a member';
    const hdiTier = (v) => (v >= 0.8 ? 'very high' : v >= 0.7 ? 'high' : v >= 0.55 ? 'medium' : 'low');
    return `<section class="card env-card"><header class="card-head"><h3>Wellbeing and development${place()}</h3><p class="card-sub">How people rate their lives, and how the country develops</p></header>
      <div class="env-stats">
        ${stat('HDI', h ? h.v.toFixed(3) : '–', h ? `${hdiTier(h.v)} · rank ${h.rank} of ${h.of} · ${h.year}` : 'Human Development Index, 0–1')}
        ${stat('SWB: life evaluation', hp ? hp.v.toFixed(2) + ' / 10' : '–', hp ? `rank ${hp.rank} of ${hp.of} · ${hp.year}` : 'World Happiness Report ladder')}
        ${stat('GNH', cc === 'BT' ? '0.781' : 'not measured', cc === 'BT' ? 'GNH Index 2022 (2015: 0.756)' : 'Gross National Happiness is only surveyed in Bhutan; the World Happiness score is the nearest comparable')}
        ${stat('OECD', esc(oecd), OECD[cc] ? '38 member countries' : `<a href="${SOURCES.oecd.url}" target="_blank" rel="noopener">members and partners</a>`)}
        ${stat('Population', bigNum(w('pop').c && w('pop').c.v), w('pop').c ? String(w('pop').c.year) : '')}
      </div>
      <p class="small muted">SWB (subjective wellbeing) here is the Cantril ladder: people rate their life from 0 (worst possible) to 10 (best possible), averaged over three years. OECD wellbeing detail: <a href="https://www.oecdbetterlifeindex.org/" target="_blank" rel="noopener">Better Life Index</a>.</p>
      ${errLine('hdi', 'HDI')}${errLine('whr', 'Happiness data')}
      ${srcLine(cc === 'BT' ? ['hdi', 'whr', 'gnh', 'oecd', 'wb'] : ['hdi', 'whr', 'oecd', 'wb'], 'OECD membership list as of 2026')}
    </section>`;
  }

  function politicsCard() {
    const wd = cache.wd || {};
    const ppl = cache.people || {};
    let leaders = (ppl.leaders || []).slice(0, 4);
    if (!leaders.length) {
      if (wd.headOfState && wd.headOfState.length) leaders.push({ role: wd.headOfStateOffice || 'Head of state', name: wd.headOfState.join(', ') });
      if (wd.headOfGov && wd.headOfGov.length) leaders.push({ role: wd.headOfGovOffice || 'Head of government', name: wd.headOfGov.join(', ') });
    }
    let html = `<section class="card env-card"><header class="card-head"><h3>Government${place()}</h3><p class="card-sub">${esc(ppl.govType || (wd.government || []).join(', ') || 'Who is in power')}</p></header>`;
    html += leaders.length ? `<div class="env-stats">${leaders.map((l) => stat(esc(l.role), esc(l.name))).join('')}</div>` : '<p class="empty">Leaders not found.</p>';
    const houses = cache.houses || [];
    let used = ['wp'];
    for (const h of houses) {
      const title = h.wpTitle || h.title;
      const name = h.parent && !new RegExp(h.parent, 'i').test(h.name) ? `${h.name} (${h.parent})` : h.name;
      html += `<h4 class="env-sub">${title ? wikiLink(title, name) : esc(name)}</h4>`;
      if (h.wp) html += seatBar(h.wp.rows, h.wp.total || h.seats);
      else if (h.wdSeats && h.wdSeats.length) {
        used.push('wd');
        html += seatBar(h.wdSeats.map((s) => ({ name: s.name, seats: s.seats, color: s.color })), h.seats) + '<p class="small muted">From Wikidata, which can lag behind recent elections.</p>';
      } else html += `<p class="empty">Seat split not found${title ? '; see ' + wikiLink(title, 'Wikipedia') : ''}.</p>`;
    }
    if (!houses.length && cache.fetchedAt) html += '<p class="empty">No legislature found.</p>';
    html += errLine('wd', 'Wikidata') + errLine('seats', 'Seat data');
    return html + srcLine(used.concat(['wd']).filter((x, i, a) => a.indexOf(x) === i), `country and legislature infoboxes${ppl.title ? ' (' + wikiLink(ppl.title) + ')' : ''}`) + '</section>';
  }

  function changesCard() {
    const ev = cache.events;
    let html = `<section class="card env-card"><header class="card-head"><h3>Changes in the last month${place()}</h3><p class="card-sub">Law, economy and government news from the past 31 days</p></header>`;
    if (ev && ev.items) {
      const policy = ev.items.filter((e) => e.topics.length);
      const list = ui.allEvents ? ev.items : policy;
      if (!list.length) html += `<p class="empty">${ev.items.length ? 'No law or economy items listed this month.' : 'Nothing listed for the last month yet.'}</p>`;
      else
        html += `<ul class="cty-events">${list
          .slice(0, ui.allEvents ? 60 : 14)
          .map((e) => `<li><time>${esc(fmtEventDate(e.date))}</time><span>${esc(e.text)}${e.topics.length ? `<span class="cty-tags">${e.topics.map((t) => `<em class="cty-tag cty-${t}">${esc(TOPICS.find((x) => x.id === t).label)}</em>`).join('')}</span>` : ''}</span></li>`)
          .join('')}</ul>`;
      if (ev.items.length > policy.length) html += `<button class="text-btn" data-action="env-country-all-events">${ui.allEvents ? 'Only law, economy and government' : `Show all ${ev.items.length} events`}</button>`;
    }
    html += errLine('events', 'Events');
    const ai = cache.ai && cache.ai.cc === country() ? cache.ai : null;
    html += `<div class="cty-ai"><div class="button-row"><button class="secondary-btn" data-action="env-country-ask" ${ui.asking ? 'disabled' : ''}>${ui.asking ? 'Claude is searching…' : ai ? 'Ask Claude again' : 'Ask Claude to search for law and economic changes'}</button></div>`;
    if (ui.askErr) html += `<p class="hint overdue">${esc(ui.askErr)}</p>`;
    if (ai)
      html += `<div class="cty-ai-text">${mdLite(ai.text)}</div>${ai.cites.length ? `<p class="src">Sources found by Claude: ${ai.cites.map((c) => `<a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.title)}</a>`).join(' · ')}</p>` : ''}<p class="small muted">Searched ${new Date(ai.at).toLocaleString()}. AI summary, check the sources.</p>`;
    html += '</div>';
    return html + srcLine(['wp'], ev && ev.pages ? ev.pages.map((p) => wikiLink(p)).join(', ') : 'year-in-country articles') + '</section>';
  }
  function fmtEventDate(d) {
    const [y, m, day] = d.split('-').map(Number);
    return new Date(y, m - 1, day || 1).toLocaleDateString(undefined, day ? { day: 'numeric', month: 'short' } : { month: 'short' });
  }
  function mdLite(t) {
    return esc(t)
      .replace(/^#{1,4}\s*(.+)$/gm, '<b>$1</b>')
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/^\s*[-*]\s+/gm, '• ')
      .replace(/\n/g, '<br>');
  }

  function peopleCard() {
    const p = cache.people || {};
    return `<section class="card env-card"><header class="card-head"><h3>People${place()}</h3><p class="card-sub">Ethnic and religious makeup</p></header>
      <h4 class="env-sub">Ethnic groups</h4>${shareBars(p.ethnic, true)}
      <h4 class="env-sub">Religion</h4>${shareBars(p.religion)}
      ${errLine('wp', 'Wikipedia')}
      ${srcLine(['wp'], p.title ? `infobox of ${wikiLink(p.title)}, which cites the national census or survey` : 'country infobox')}
    </section>`;
  }

  function educationCard() {
    const sci = w('gradSci').c, eng = w('gradEng').c, ba = w('bachelor').c;
    const stem = sci && eng ? sci.v + eng.v : null;
    const est = stem != null && ba ? (ba.v * stem) / 100 : null;
    return `<section class="card env-card"><header class="card-head"><h3>Education${place()}</h3><p class="card-sub">Degrees, STEM and reading and writing</p></header>
      <div class="env-stats">
        ${wbStat('bachelor', (v) => pct(v), 'Adults 25+ with a degree')}
        ${stat('STEM share of graduates', stem != null ? pct(stem) : '–', stem != null ? `science/maths ${pct(sci.v)} + engineering ${pct(eng.v)} · ${Math.max(sci.year, eng.year)} · ICT not included` : 'no data')}
        ${stat('Adults with a STEM degree', est != null ? '≈ ' + pct(est) : '–', est != null ? 'estimate: degree holders × STEM share of new graduates' : 'needs both figures')}
        ${wbStat('tertiary', (v) => pct(v, 0), 'University / college enrolment (gross)')}
        ${wbStat('lit', (v) => pct(v), 'Literacy, adults 15+')}
        ${wbStat('lit1524', (v) => pct(v), 'Literacy, ages 15–24')}
        ${wbStat('pisaRead', (v) => String(Math.round(v)), 'PISA reading (age 15)')}
      </div>
      <p class="small muted">Literacy is often not reported for countries where it is near 100%. PISA reading: OECD average is about 476 (2022); higher is better. Adult skills detail: <a href="https://www.oecd.org/en/about/programmes/piaac.html" target="_blank" rel="noopener">OECD PIAAC</a>.</p>
      ${srcLine(['wb'], 'UNESCO Institute for Statistics and OECD PISA series')}
    </section>`;
  }

  // One short line for the page header: when the country figures were loaded.
  function status() {
    const cc = country();
    if (!cc) return '';
    if (loading) return 'loading country figures…';
    if (cache.cc !== cc || !cache.fetchedAt) return '';
    return `country figures ${new Date(cache.fetchedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
  }

  // Which country the cards are about, shown in each card title.
  function place() {
    return cache.name ? ` <span class="muted cty-in">· ${esc(cache.name)}</span>` : '';
  }

  function renderCards() {
    const cc = country();
    if (!cc) return '';
    if (needsRefresh() && !loading) setTimeout(() => refresh(false), 0);
    let html = '';
    if (cache.cc !== cc) return loading ? '<p class="muted small cty-status">Loading country figures…</p>' : '';
    html += '<div class="outside-grid">';
    for (const f of [economyCard, wellbeingCard, politicsCard, changesCard, peopleCard, educationCard]) {
      try {
        html += f();
      } catch (e) {
        html += `<section class="card"><p class="empty">This card failed: ${esc(e.message)}</p></section>`;
      }
    }
    return html + '</div>';
  }

  function init(h) {
    hooks = Object.assign(hooks, h);
  }

  function handleAction(action) {
    switch (action) {
      case 'env-country-refresh':
        refresh(true);
        return true;
      case 'env-country-all-events':
        ui.allEvents = !ui.allEvents;
        hooks.render();
        return true;
      case 'env-country-ask':
        ui.asking = true;
        ui.askErr = '';
        hooks.render();
        askClaude()
          .then((r) => {
            cache.ai = r;
            writeJSON(CACHE_KEY, cache);
          })
          .catch((e) => (ui.askErr = e.message))
          .finally(() => {
            ui.asking = false;
            hooks.render();
          });
        return true;
    }
    return false;
  }

  // Short version for the AI planner's snapshot.
  function summaryForAI() {
    if (!cache.cc || cache.cc !== country()) return null;
    const v = (k) => (w(k).c ? Math.round(w(k).c.v * 10) / 10 : null);
    return {
      country: cache.name,
      gdp_usd: w('gdp').c ? Math.round(w('gdp').c.v) : null,
      gdp_growth_pct: v('growth'),
      inflation_pct: v('infl'),
      unemployment_pct: v('unemp'),
      youth_unemployment_pct: v('unemp1524'),
      hdi: cache.hdi ? cache.hdi.v : null,
      life_evaluation: cache.happy ? cache.happy.v : null,
      leaders: ((cache.people && cache.people.leaders) || []).map((l) => `${l.role}: ${l.name}`),
      recent_policy_events: ((cache.events && cache.events.items) || []).filter((e) => e.topics.length).slice(0, 8).map((e) => `${e.date}: ${e.text}`),
    };
  }

  window.Country = { init, renderCards, status, handleAction, refresh, summaryForAI, needsRefresh, _parse: { parseEvents, seatsFromInfobox, shareRow, infoboxDoc, leadersFromInfobox, owid, splitCsv } };
})();
