/*
 * "Latest in the world" on the Outside page: the most recent Nobel prizes,
 * inventions and diseases cured.
 *
 *   Nobel prizes   live from the Nobel Prize API (api.nobelprize.org), with a
 *                  built-in copy of the 2026 prizes if it can't be reached
 *   Inventions     built-in list (checked 2026-10-29)
 *   Cures          built-in list (checked 2026-10-29)
 * Optional: "Update with Claude" searches the web for anything newer, using the
 * Anthropic key from Settings, and keeps the answer in this browser.
 */
(function () {
  'use strict';
  const S = window.Store;
  const esc = window.Charts.esc;
  const CACHE_KEY = 'minimal-tracker-world-cache';
  const DAY = 86400000;
  const NOBEL_MS = 3 * DAY;
  const RETRY_MS = 10 * 60000;
  const CHECKED = '2026-10-29';

  const CATS = { phy: 'Physics', che: 'Chemistry', med: 'Physiology or Medicine', lit: 'Literature', pea: 'Peace', eco: 'Economic Sciences' };
  const CAT_ORDER = ['phy', 'che', 'med', 'lit', 'pea', 'eco'];

  // Used when the Nobel API can't be reached. Summaries from the AP list of
  // 2026 laureates (12 Oct 2026), not the committee's official wording.
  const NOBEL_2026 = [
    { cat: 'med', date: '2026-10-05', who: ['Karl Deisseroth', 'Peter Hegemann', 'Georg Nagel'], why: 'Optogenetics: combining light and genes to switch neurons on and off in living brains.' },
    { cat: 'phy', date: '2026-10-06', who: ['Francis Halzen'], why: 'Work to understand a rare group of cosmic neutrinos, which carry clues to how the universe evolved.' },
    { cat: 'che', date: '2026-10-07', who: ['Henri B. Kagan', 'Kenso Soai'], why: 'Untangling mirror-image molecules, a discovery used to develop countless drugs.' },
    { cat: 'lit', date: '2026-10-08', who: ['Anne Carson'], why: 'Bold and inventive works that fuse the classical and the modern and blur the line between poetry and prose.' },
    { cat: 'pea', date: '2026-10-09', who: ['Navi Pillay'], why: 'Promoting international law as it comes under attack (South African jurist, former UN human rights chief).' },
    { cat: 'eco', date: '2026-10-12', who: ['Robert E. Hall', 'Michael Woodford'], why: 'Models that help governments and central banks manage economic swings such as energy crises and inflation.' },
  ];
  const NOBEL_2026_SRC = { name: 'AP list of 2026 Nobel laureates (via KIRO 7)', url: 'https://www.kiro7.com/news/list-this-years/IN4PXTEHNQ3IVEOMMMYZOUFRXE/' };

  const WIKI_2026 = 'https://en.wikipedia.org/wiki/2026_in_science';
  const TIME_2025 = 'https://time.com/collections/best-inventions-2025/';
  const INVENTIONS = [
    { date: '2026-06-05', title: 'Vaccine against the whole SARS-like virus family', what: 'A pan-sarbecovirus vaccine (pEVAC-PS) built around a machine-learning-designed antigen was safe and triggered immunity in a first trial of 39 people.', who: 'University of Cambridge and DIOSynVax', url: WIKI_2026 },
    { date: '2026-06-01', title: 'First base editing of early human embryos', what: 'Single-letter DNA changes made without the large chromosome damage linked to standard CRISPR cuts (preprint).', who: 'Columbia University', url: WIKI_2026 },
    { date: '2026-05-27', title: 'Solar desalination with no salty waste water', what: 'Laser-etched “superwicking” black metal turns real seawater into fresh water and leaves the salt as a solid.', who: 'Published in Light: Science & Applications', url: WIKI_2026 },
    { date: '2026-04-08', title: 'Oxygen from melted Moon soil', what: 'The “Air Pioneer” reactor made medical- and rocket-grade oxygen from lunar soil simulant.', who: 'Blue Origin', url: WIKI_2026 },
    { date: '2026-04-06', title: 'India’s fast breeder reactor goes critical', what: 'The 500 MWe Prototype Fast Breeder Reactor, which makes more fuel than it burns, reached first criticality.', who: 'India’s nuclear energy programme', url: WIKI_2026 },
    { date: '2026-03-24', title: 'Antimatter moved by road', what: 'About 100–1,000 antiprotons carried 5 km by truck in a magnetic trap in Switzerland, a first.', who: 'CERN researchers', url: WIKI_2026 },
    { date: '2026-03-20', title: 'Lab-grown oesophagus', what: 'Replaced a full section of the food pipe and restored swallowing in a growing animal, with no anti-rejection drugs.', who: 'Great Ormond Street Hospital and UCL', url: WIKI_2026 },
    { date: '2026-02-12', title: 'Smaller design for a code-breaking quantum computer', what: '“Pinnacle” architecture using qLDPC error-correcting codes: 2048-bit RSA with under 100,000 physical qubits on paper.', who: 'Iceberg Quantum', url: WIKI_2026 },
    { date: '2026-01-28', title: 'AlphaGenome', what: 'AI model that predicts what a DNA change does from long stretches of genetic code.', who: 'Google DeepMind', url: WIKI_2026 },
    { date: '2026-01-19', title: 'Spectrometer on a chip', what: 'Machine-learning chip that sees colour spectra from visible to near-infrared in real time.', who: 'UC Davis', url: WIKI_2026 },
    { date: '2025', title: 'Figure 03 household robot', what: 'A humanoid robot built for chores at home (TIME Best Inventions 2025).', who: 'Figure AI', url: TIME_2025 },
    { date: '2025', title: 'Hollow-core optical fibre', what: 'Light travels through air instead of glass, so data moves faster with less loss (TIME Best Inventions 2025).', who: 'Microsoft', url: TIME_2025 },
    { date: '2025', title: 'BlueBird satellites', what: 'Broadband beamed from space straight to ordinary phones (TIME Best Inventions 2025).', who: 'AST SpaceMobile', url: TIME_2025 },
    { date: '2025', title: 'Live translation earbuds', what: 'AirPods Pro 3 translate speech into your ear as people talk (TIME Best Inventions 2025).', who: 'Apple', url: TIME_2025 },
  ];

  // kind: cure (a treatment that removes the disease), elim (a country rid of
  // a disease, certified by WHO), first (first treatment of its kind), trial.
  const CURES = [
    { date: '2026-04-23', kind: 'cure', disease: 'Inherited deafness (OTOF gene)', what: 'US FDA approved Otarmeni (lunsotogene parvec), the first gene therapy for hearing loss: 16 of 20 children in the trial gained meaningful hearing within about 5 months.', who: 'Regeneron', url: 'https://en.wikipedia.org/wiki/Lunsotogene_parvec' },
    { date: '2025-09-24', kind: 'first', disease: 'Huntington’s disease', what: 'AMT-130 gene therapy slowed the disease by about 75% over 3 years, the first treatment shown to slow it.', who: 'uniQure', url: 'https://www.uniqure.com/' },
    { date: '2025-07', kind: 'elim', disease: 'Trachoma in Senegal and Burundi', what: 'WHO validated both countries as having eliminated trachoma, the leading infectious cause of blindness, as a public health problem.', who: 'WHO', url: 'https://www.who.int/news-room/fact-sheets/detail/trachoma' },
    { date: '2025-06-30', kind: 'elim', disease: 'Malaria in Suriname', what: 'WHO certified Suriname malaria-free, the first country in the Amazon region.', who: 'WHO', url: 'https://www.who.int/teams/global-malaria-programme/elimination/countries-and-territories-certified-malaria-free-by-who' },
    { date: '2025-05', kind: 'elim', disease: 'Trachoma in Mauritania and Papua New Guinea', what: 'WHO validated both countries as having eliminated trachoma as a public health problem.', who: 'WHO', url: 'https://www.who.int/news-room/fact-sheets/detail/trachoma' },
    { date: '2025-05-15', kind: 'first', disease: 'CPS1 deficiency (rare liver disorder)', what: 'Baby KJ Muldoon was the first person treated with a custom-made CRISPR base-editing therapy, designed for his own mutation in about 6 months.', who: 'Children’s Hospital of Philadelphia and Penn Medicine', url: 'https://www.nejm.org/doi/full/10.1056/NEJMoa2504747' },
    { date: '2025-04-29', kind: 'first', disease: 'Recessive dystrophic epidermolysis bullosa (“butterfly skin”)', what: 'US FDA approved Zevaskyn, gene-corrected skin grafts that heal chronic wounds.', who: 'Abeona Therapeutics', url: 'https://en.wikipedia.org/wiki/Prademagene_zamikeracel' },
    { date: '2025-04', kind: 'trial', disease: 'Mismatch-repair-deficient rectal cancer', what: 'Dostarlimab immunotherapy alone cleared the tumour in every patient who finished treatment, many avoiding surgery, some cancer-free for years.', who: 'Memorial Sloan Kettering', url: 'https://en.wikipedia.org/wiki/Dostarlimab' },
    { date: '2025-01-20', kind: 'elim', disease: 'Malaria in Georgia', what: 'WHO certified Georgia malaria-free.', who: 'WHO', url: 'https://www.who.int/teams/global-malaria-programme/elimination/countries-and-territories-certified-malaria-free-by-who' },
  ];
  const KIND = { cure: 'Cure approved', elim: 'Eliminated', first: 'First treatment', trial: 'Trial result' };

  let cache = readCache();
  let loading = false;
  let lastTry = 0;
  const ui = { asking: false, askErr: '' };
  let hooks = { render: () => {}, toast: () => {} };

  function readCache() {
    try {
      return JSON.parse(localStorage.getItem(CACHE_KEY) || 'null') || {};
    } catch (e) {
      return {};
    }
  }
  function writeCache() {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
    } catch (e) {
      /* full or blocked: keep in memory */
    }
  }

  // ---------- Nobel API ----------
  async function nobelYear(y) {
    const r = await fetch(`https://api.nobelprize.org/2.1/nobelPrizes?nobelPrizeYear=${y}&format=json`);
    if (!r.ok) throw new Error(r.status + ' ' + r.statusText);
    const j = await r.json();
    const en = (o) => (o && (o.en || o.no || o.se)) || '';
    const catId = (name) => Object.keys(CATS).find((k) => CATS[k].toLowerCase() === name.toLowerCase()) || name.slice(0, 3).toLowerCase();
    return (j.nobelPrizes || []).map((p) => ({
      cat: catId(en(p.category)),
      date: p.dateAwarded || '',
      who: (p.laureates || []).map((l) => en(l.knownName) || en(l.fullName) || en(l.orgName)).filter(Boolean),
      why: ((p.laureates || [])[0] && en(p.laureates[0].motivation)) || '',
    }));
  }
  function needsRefresh() {
    return !cache.nobelAt || Date.now() - cache.nobelAt > NOBEL_MS;
  }
  async function refresh(force) {
    if (loading || (!force && !needsRefresh()) || (!force && Date.now() - lastTry < RETRY_MS)) return;
    loading = true;
    lastTry = Date.now();
    try {
      // Prizes are announced in October; before that, the newest are last year's.
      let y = new Date().getFullYear();
      let list = await nobelYear(y);
      if (!list.filter((p) => p.who.length).length) list = await nobelYear(--y);
      if (!list.length) throw new Error('no prizes listed');
      cache.nobel = { year: y, list };
      cache.nobelAt = Date.now();
      delete cache.nobelErr;
    } catch (e) {
      cache.nobelErr = e.message || 'failed';
    } finally {
      loading = false;
      writeCache();
      hooks.render();
    }
  }
  function nobel() {
    const live = cache.nobel && cache.nobel.list && cache.nobel.list.length ? cache.nobel : null;
    // The built-in 2026 list wins over an older live year.
    if (live && live.year >= 2026) return { year: live.year, list: live.list, live: true };
    return { year: 2026, list: NOBEL_2026, live: false };
  }

  // ---------- Ask Claude for anything newer ----------
  async function askClaude() {
    const key = window.AI ? AI.getKey() : '';
    if (!key) throw new Error('Add your Anthropic API key in Settings first.');
    const today = new Date().toISOString().slice(0, 10);
    const model = (S.getState().settings || {}).aiModel || 'claude-opus-5-5';
    const messages = [
      {
        role: 'user',
        content: `Today is ${today}. Search the web for (1) the most notable new inventions and technology firsts of the last 3 months and (2) diseases cured in the last 12 months: newly approved cures or first-ever treatments, strong trial results that clear a disease, and WHO certifications of a country eliminating a disease. Reply with only a JSON object, no other text: {"inventions":[{"date":"YYYY-MM-DD","title":"...","what":"one plain sentence","who":"maker","url":"source"}],"cures":[{"date":"YYYY-MM-DD","kind":"cure|elim|first|trial","disease":"...","what":"one plain sentence","who":"...","url":"source"}]}. Up to 8 of each, newest first. Only things that really happened in that window.`,
      },
    ];
    let content = [];
    for (let round = 0; round < 4; round++) {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
        body: JSON.stringify({ model, max_tokens: 4000, tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 8 }], messages }),
      }).catch(() => {
        throw new Error('Could not reach Claude. Check your internet connection.');
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(res.status === 401 ? 'Claude rejected the API key. Check it in Settings.' : `Claude error ${res.status}: ${(data.error && data.error.message) || res.statusText}`);
      content = content.concat(data.content || []);
      if (data.stop_reason !== 'pause_turn') break;
      messages.push({ role: 'assistant', content: data.content });
    }
    const text = content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const m = /\{[\s\S]*\}/.exec(text);
    if (!m) throw new Error('Claude did not return a list. Try again.');
    let j;
    try {
      j = JSON.parse(m[0]);
    } catch (e) {
      throw new Error('Claude’s answer could not be read. Try again.');
    }
    const clean = (a) => (Array.isArray(a) ? a.filter((x) => x && (x.title || x.disease) && x.what).slice(0, 8) : []);
    return { at: Date.now(), inventions: clean(j.inventions), cures: clean(j.cures) };
  }

  // ---------- drawing ----------
  function fmtDate(d) {
    if (!d) return '';
    if (/^\d{4}$/.test(d)) return d;
    if (/^\d{4}-\d{2}$/.test(d)) return new Date(d + '-15T12:00:00Z').toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
    const t = Date.parse(d.length === 10 ? d + 'T12:00:00Z' : d);
    return isFinite(t) ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : String(d);
  }
  function link(url, text) {
    return url && /^https?:\/\//.test(url) ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(text)}</a>` : esc(text);
  }
  // Newest first, Claude's finds merged in front of the built-in list.
  function merged(builtin, extra, keyOf) {
    const seen = new Set();
    return (extra || []).map((x) => Object.assign({ ai: true }, x)).concat(builtin).filter((x) => {
      const k = keyOf(x).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }

  function nobelCard() {
    if (needsRefresh()) setTimeout(() => refresh(false), 0);
    const n = nobel();
    const list = CAT_ORDER.map((k) => n.list.find((p) => p.cat === k)).filter(Boolean);
    let h = `<section class="card env-card world-card"><header class="card-head"><h3>Nobel prizes ${n.year}</h3><p class="card-sub">The most recent laureates and what they were honoured for</p></header>
      <ul class="world-list">${list.map((p) => `<li><span class="world-tag">${esc(CATS[p.cat] || p.cat)}</span><div><b>${esc(p.who.join(', '))}</b><small class="muted">${esc(p.why)}${p.date ? ` · ${esc(fmtDate(p.date))}` : ''}</small></div></li>`).join('')}</ul>`;
    h += n.live
      ? `<p class="src">Source: <a href="https://www.nobelprize.org/prizes/lists/all-nobel-prizes/" target="_blank" rel="noopener">Nobel Prize API</a> (official motivations)</p>`
      : `<p class="src">Source: ${link(NOBEL_2026_SRC.url, NOBEL_2026_SRC.name)}, summaries rather than official wording${cache.nobelErr ? ` · live list not reachable (${esc(cache.nobelErr)})` : ''} · <a href="https://www.nobelprize.org/all-nobel-prizes-2026/" target="_blank" rel="noopener">nobelprize.org</a></p>`;
    return h + '</section>';
  }

  function inventionsCard() {
    const list = merged(INVENTIONS, cache.ai && cache.ai.inventions, (x) => x.title || '').slice(0, 10);
    return `<section class="card env-card world-card"><header class="card-head"><h3>Latest inventions</h3><p class="card-sub">New technology and firsts, newest first</p></header>
      <ul class="world-list">${list.map((x) => `<li><span class="world-tag">${esc(fmtDate(x.date))}</span><div><b>${link(x.url, x.title)}</b>${x.ai ? ' <span class="pill">found by Claude</span>' : ''}<small class="muted">${esc(x.what)}${x.who ? ` · ${esc(x.who)}` : ''}</small></div></li>`).join('')}</ul>
      <p class="src">Sources: <a href="${WIKI_2026}" target="_blank" rel="noopener">2026 in science (Wikipedia)</a> · <a href="${TIME_2025}" target="_blank" rel="noopener">TIME Best Inventions 2025</a>${cache.ai ? ' · web search by Claude' : ''}. Built-in list checked ${esc(fmtDate(CHECKED))}.</p>
    </section>`;
  }

  function curesCard() {
    const list = merged(CURES, cache.ai && cache.ai.cures, (x) => x.disease || '').slice(0, 10);
    return `<section class="card env-card world-card"><header class="card-head"><h3>Diseases cured</h3><p class="card-sub">Recent cures, first-ever treatments and countries rid of a disease</p></header>
      <ul class="world-list">${list.map((x) => `<li><span class="world-tag">${esc(fmtDate(x.date))}</span><div><b>${link(x.url, x.disease)}</b> <span class="pill world-kind-${esc(x.kind || 'first')}">${esc(KIND[x.kind] || 'Milestone')}</span>${x.ai ? ' <span class="pill">found by Claude</span>' : ''}<small class="muted">${esc(x.what)}${x.who ? ` · ${esc(x.who)}` : ''}</small></div></li>`).join('')}</ul>
      <p class="muted small">“Eliminated” means WHO certified the country free of the disease (or of it as a public health problem); the disease still exists elsewhere. Trial results are not yet approved treatments.</p>
      <p class="src">Sources: linked per item (WHO, FDA, NEJM, company releases)${cache.ai ? ' · web search by Claude' : ''}. Built-in list checked ${esc(fmtDate(CHECKED))}.</p>
    </section>`;
  }

  function renderCards() {
    let h = `<div class="world-head"><h3>Latest in the world</h3>
      <button class="text-btn" data-action="env-world-ask" ${ui.asking ? 'disabled' : ''}>${ui.asking ? 'Searching the web…' : 'Update with Claude'}</button>
      ${cache.ai ? `<span class="muted small">Claude searched ${new Date(cache.ai.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>` : '<span class="muted small">Looks for newer inventions and cures (uses your Anthropic key)</span>'}</div>`;
    if (ui.askErr) h += `<p class="hint overdue small">${esc(ui.askErr)}</p>`;
    h += '<div class="outside-grid world-grid">';
    for (const f of [nobelCard, inventionsCard, curesCard]) {
      try {
        h += f();
      } catch (e) {
        h += `<section class="card"><p class="empty">This card failed: ${esc(e.message)}</p></section>`;
      }
    }
    return h + '</div>';
  }

  function init(h) {
    hooks = Object.assign(hooks, h);
  }
  function handleAction(action) {
    if (action !== 'env-world-ask') return false;
    ui.asking = true;
    ui.askErr = '';
    hooks.render();
    askClaude()
      .then((r) => {
        cache.ai = r;
        writeCache();
      })
      .catch((e) => (ui.askErr = e.message))
      .finally(() => {
        ui.asking = false;
        hooks.render();
      });
    return true;
  }

  function summaryForAI() {
    const n = nobel();
    return {
      nobel_prizes: `${n.year}: ` + n.list.map((p) => `${CATS[p.cat] || p.cat}: ${p.who.join(', ')}`).join('; '),
      latest_inventions: merged(INVENTIONS, cache.ai && cache.ai.inventions, (x) => x.title || '').slice(0, 5).map((x) => `${x.date} ${x.title}`),
      diseases_cured: merged(CURES, cache.ai && cache.ai.cures, (x) => x.disease || '').slice(0, 5).map((x) => `${x.date} ${x.disease}: ${KIND[x.kind] || 'milestone'}`),
    };
  }

  window.World = { init, renderCards, refresh, needsRefresh, handleAction, summaryForAI, NOBEL_2026, INVENTIONS, CURES };
})();
