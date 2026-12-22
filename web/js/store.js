/*
 * Store: all data and the actions that change it.
 *
 * Everything the UI does goes through these functions, so a future
 * Google Calendar sync or AI assistant can drive the app the same way
 * (see window.Tracker at the bottom, and the README).
 *
 * Saving goes through js/persist.js: IndexedDB in this browser, a quick
 * localStorage copy while it fits, and a file on disk through serve.py.
 * Store.ready resolves once the newest copy is loaded (index.html waits for
 * it before loading the rest of the app).
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'minimal-tracker-v1';
  const TYPES = ['daily', 'todo', 'reward'];
  // Daily mood, one pick per day: state.moods['YYYY-MM-DD'] = 1..5
  const MOODS = ['Depressed', 'Sad', 'Content', 'Happy', 'Euphoric'];
  // Parts of the day. Mood, energy and symptoms can be logged once per part
  // (state.moodParts[date] = { morning: 2, evening: 4 }); the day value in
  // state.moods / state.energy is then the rounded average, so everything that
  // reads one value per day keeps working. Entries carry `part` too.
  const PARTS = [
    { id: 'morning', name: 'Morning', short: 'Morn', hint: 'until 11:00' },
    { id: 'midday', name: 'Midday', short: 'Mid', hint: '11:00 to 17:00' },
    { id: 'evening', name: 'Evening', short: 'Eve', hint: 'from 17:00' },
  ];
  const PART_IDS = PARTS.map((p) => p.id);
  const PRIORITIES = ['high', 'normal', 'low'];
  const PRIORITY_RANK = { high: 0, normal: 1, low: 2 };
  // Built-in areas for dailies. '' = Other (no category). The color is a
  // series slot so Today and the graphs use the same color per area.
  const CATEGORIES = [
    { id: 'research', name: 'Research', color: 'var(--series-7)', words: ['research', 'study', 'studying', 'exam', 'learn', 'read', 'reading', 'paper', 'course', 'lecture', 'homework', 'revise', 'revision', 'notes', 'thesis', 'language', 'duolingo', 'anki'] },
    { id: 'work', name: 'Work', color: 'var(--series-1)', words: ['work', 'job', 'email', 'emails', 'inbox', 'meeting', 'client', 'project', 'shift', 'report', 'deep work', 'standup', 'career', 'cv', 'resume'] },
    { id: 'chores', name: 'Chores', color: 'var(--series-4)', words: ['chore', 'chores', 'clean', 'tidy', 'laundry', 'dishes', 'vacuum', 'bins', 'trash', 'groceries', 'shopping', 'make bed', 'bed made', 'cook', 'garden', 'iron', 'wash'] },
    { id: 'diet', name: 'Diet', color: 'var(--series-3)', words: ['diet', 'water', 'drink', 'eat', 'ate', 'food', 'meal', 'breakfast', 'lunch', 'dinner', 'snack', 'junk', 'sugar', 'protein', 'vegetable', 'veg', 'fruit', 'fast', 'fasting', 'calorie', 'alcohol', 'caffeine', 'coffee'] },
    { id: 'fitness', name: 'Fitness', color: 'var(--series-2)', words: ['exercise', 'workout', 'gym', 'run', 'running', 'walk', 'steps', 'yoga', 'stretch', 'stretching', 'swim', 'cycle', 'cycling', 'bike', 'lift', 'push-up', 'pushups', 'squat', 'training', 'sport', 'climb', 'hike', 'fitness', 'cardio', 'pilates'] },
    { id: 'health', name: 'Health', color: 'var(--series-8)', words: ['health', 'sleep', 'bed', 'meditate', 'meditation', 'medication', 'meds', 'vitamin', 'supplement', 'sunscreen', 'floss', 'teeth', 'skincare', 'doctor', 'dentist', 'therapy', 'journal', 'phone', 'screen', 'breath', 'nap'] },
    { id: 'finance', name: 'Finance', color: 'var(--series-6)', words: ['finance', 'money', 'budget', 'spend', 'spending', 'save', 'saving', 'savings', 'invest', 'bank', 'bill', 'bills', 'tax', 'expense', 'expenses', 'pay', 'rent'] },
    { id: 'creativity', name: 'Creativity', color: 'var(--series-5)', words: ['creative', 'creativity', 'draw', 'drawing', 'paint', 'painting', 'sketch', 'write', 'writing', 'music', 'guitar', 'piano', 'sing', 'practice', 'photo', 'photography', 'design', 'craft', 'blog', 'poem', 'compose', 'art'] },
  ];
  const CATEGORY_IDS = CATEGORIES.map((c) => c.id);
  function categoryInfo(id) {
    return CATEGORIES.find((c) => c.id === id) || { id: '', name: 'Other', color: 'var(--muted)', words: [] };
  }
  // Accepts an id or a name ("Fitness", "fitness"); anything else = ''.
  function toCategory(v) {
    const k = String(v == null ? '' : v).trim().toLowerCase();
    const c = CATEGORIES.find((x) => x.id === k || x.name.toLowerCase() === k);
    return c ? c.id : '';
  }
  // Best guess from the title and tags (first whole-word match wins).
  function guessCategory(title, tags) {
    const text = ' ' + [title].concat(tags || []).join(' ').toLowerCase().replace(/[^a-z0-9\- ]+/g, ' ') + ' ';
    const named = CATEGORIES.find((c) => text.includes(' ' + c.name.toLowerCase() + ' '));
    if (named) return named.id;
    let best = '', bestAt = Infinity;
    CATEGORIES.forEach((c) => {
      c.words.forEach((w) => {
        const at = text.search(new RegExp(' ' + w.replace(/[-]/g, '\\-') + 's? '));
        if (at >= 0 && at < bestAt) {
          bestAt = at;
          best = c.id;
        }
      });
    });
    return best;
  }
  const listeners = new Set();

  // ---------- dates (always local "YYYY-MM-DD" keys) ----------

  function dateKey(d) {
    d = d || new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  function parseKey(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function addDays(key, n) {
    const d = parseKey(key);
    d.setDate(d.getDate() + n);
    return dateKey(d);
  }
  function daysBetween(a, b) {
    return Math.round((parseKey(b) - parseKey(a)) / 86400000);
  }
  function todayKey() {
    return dateKey(new Date());
  }

  // ---------- state ----------

  function emptyState() {
    return { version: 4, tasks: [], entries: [], timers: {}, plans: {}, moods: {}, health: {}, env: {}, settings: { theme: 'auto', envLat: null, envLon: null, envPlace: '', envCountry: '', envElev: null, envFly: 'drone', envSwim: 'sea', envAuto: true, longevityKcal: 350, longevitySteps: 3500, longevitySleepH: 7, exerciseTarget: 30, garminLastSync: '', garminAutoSync: true, dayStart: '07:00', dayEnd: '22:00', aiModel: 'claude-opus-5-5', gcalClientId: '', gcalAutoSync: true, gcalBusyIds: null, gcalWriteId: '', gcalCalendars: [] } };
  }

  /** Fill in anything missing from saved data and bring it up to date. */
  function fromParsed(parsed) {
    const base = emptyState();
    const merged = Object.assign(base, parsed);
    merged.settings = Object.assign(emptyState().settings, parsed.settings || {});
    merged.plans = parsed.plans || {};
    merged.moods = parsed.moods || {};
    merged.moodParts = parsed.moodParts || {};
    merged.health = parsed.health || {};
    merged.env = parsed.env || {};
    return migrate(merged);
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return emptyState();
      return fromParsed(JSON.parse(raw));
    } catch (e) {
      console.warn('Could not read saved data, starting fresh', e);
      // Keep a copy so nothing is lost if a future version can read it.
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw && !localStorage.getItem(STORAGE_KEY + '-unreadable')) localStorage.setItem(STORAGE_KEY + '-unreadable', raw);
      } catch (e2) {
        /* ignore */
      }
      return emptyState();
    }
  }

  /*
   * Older data had a "Habits" column with + / − buttons. Those become
   * optional dailies (ticked or not), keeping their history:
   * - "do more" and "both": a + day is a ticked day, − taps are dropped.
   * - "avoid": a − (slip) becomes a tick, so "Junk food" ticked = had junk food.
   */
  function migrate(s) {
    // Ticks logged before a daily's start (older builds hid them): move the start back.
    const first = {};
    (s.entries || []).forEach((e) => {
      if (e.outcome !== 'fail' && (!first[e.taskId] || e.date < first[e.taskId])) first[e.taskId] = e.date;
    });
    (s.tasks || []).forEach((t) => {
      const f = first[t.id];
      if (t.type === 'daily' && !t.optional && f && /^\d{4}-\d{2}-\d{2}$/.test(f) && f < (t.start || t.createdAt)) t.start = f;
    });
    const habits = new Map();
    s.tasks.forEach((t) => {
      if (t.type !== 'habit') return;
      habits.set(t.id, t.direction || 'positive');
      t.type = 'daily';
      t.optional = true;
      delete t.direction;
    });
    if (habits.size) {
      s.entries = s.entries.filter((e) => {
        const dir = habits.get(e.taskId);
        if (!dir) return true;
        if (dir === 'negative') {
          if (e.outcome !== 'fail') return false;
          e.outcome = 'success';
          e.value = null;
          e.minutes = null;
          e.amount = null;
          return true;
        }
        return e.outcome !== 'fail';
      });
    }
    s.tasks.forEach((t) => delete t.direction);
    // Categories (v3): dailies made before them get a best guess.
    s.tasks.forEach((t) => {
      if (t.type === 'daily' && t.category === undefined) t.category = guessCategory(t.title, t.tags);
    });
    // Time and amount (v4): one entry can hold both minutes and an amount.
    const byId = new Map(s.tasks.map((t) => [t.id, t]));
    s.entries.forEach((e) => splitValue(e, byId.get(e.taskId)));
    s.tasks.forEach((t) => (t.measure = normalizeMeasure(t.measure, t.type)));
    s.version = 4;
    return s;
  }

  let state = load();

  // Newest of IndexedDB / localStorage / disk file (see js/persist.js).
  const ready = window.Persist
    ? Persist.boot().then(
        (r) => {
          if (r && r.data) {
            try {
              state = fromParsed(r.data);
            } catch (e) {
              console.error('Could not read the saved data', e);
            }
          }
        },
        (e) => console.error('Could not load saved data', e)
      )
    : Promise.resolve();
  if (window.Persist) {
    // Another tab saved: show its version here too.
    Persist.onRemote((data) => {
      state = fromParsed(data);
      listeners.forEach((fn) => fn(state));
    });
    // Disk copy chosen, backup restored, or "keep this tab": replace and save.
    Persist.onAdopt((data) => {
      if (data) state = fromParsed(data);
      persist(true); // always write: this settles a conflict between copies
      listeners.forEach((fn) => fn(state));
    });
  }

  /** Write the data everywhere (stamped with the time). */
  // What was last written, without the time stamp: saving the same data again
  // is skipped, so timers that save "just in case" don't keep writing (and
  // redrawing other open tabs) when nothing changed.
  var lastBody = null; // var, not let: persist() may run during load, before this line
  function persist(force) {
    const was = state.savedAt;
    delete state.savedAt;
    const body = JSON.stringify(state);
    if (!force && body === lastBody) {
      state.savedAt = was;
      return;
    }
    lastBody = body;
    state.savedAt = Date.now();
    const json = body === '{}' ? `{"savedAt":${state.savedAt}}` : `{"savedAt":${state.savedAt},` + body.slice(1);
    if (window.Persist) Persist.write(json, state.savedAt);
    else
      try {
        localStorage.setItem(STORAGE_KEY, json);
      } catch (e) {
        console.error('Could not save data', e);
      }
  }

  function save() {
    missCache = null;
    persist();
    listeners.forEach((fn) => fn(state));
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  // ---------- tasks ----------

  // Bare "example.com" gets https://; script/data/file links are dropped.
  function cleanLink(v) {
    let u = String(v || '').trim();
    if (!u) return '';
    if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
    return /^(javascript|data|vbscript|file|blob):/i.test(u) ? '' : u;
  }

  function normalizeTask(input, existing) {
    const t = Object.assign(
      {
        id: uid(),
        type: 'daily',
        title: 'Untitled',
        notes: '',
        tags: [],
        createdAt: todayKey(),
        archived: false,
        order: Date.now(),
        // high | normal | low (used by the Plan page and the AI)
        priority: 'normal',
        // daily
        repeat: { kind: 'weekly', days: [0, 1, 2, 3, 4, 5, 6], every: 1 },
        // daily only: situational, ticked when it happens (never "missed")
        optional: false,
        // daily only: one of CATEGORIES ids, or '' for Other
        category: undefined,
        // todo
        due: null,
        done: false,
        // to-do only: id of a reward that stays locked until this is done
        wagerRewardId: null,
        // to-do only: ids of to-dos that must be done before this one unlocks
        afterIds: [],
        doneAt: null,
        // measurement
        // What gets logged each time: time (minutes), an amount (in `unit`), or both.
        // kind and target are derived (kind: none | duration | quantity | both;
        // target = the amount target if an amount is tracked, else the time target).
        measure: { time: false, amount: false, unit: '', timeTarget: null, amountTarget: null, kind: 'none', target: null },
        // scheduling hints (used later by calendar placement)
        schedule: { time: '', durationMin: null, location: '' },
      },
      existing || {},
      input || {}
    );
    if (t.type === 'habit') {
      t.type = 'daily';
      t.optional = true;
    }
    delete t.direction;
    if (!TYPES.includes(t.type)) t.type = 'daily';
    t.optional = t.type === 'daily' && !!t.optional;
    if (!PRIORITIES.includes(t.priority)) t.priority = 'normal';
    t.title = String(t.title || '').trim() || 'Untitled';
    if (typeof t.tags === 'string') t.tags = t.tags.split(',').map((s) => s.trim()).filter(Boolean);
    if (t.type !== 'daily') delete t.category;
    else t.category = t.category === undefined ? guessCategory(t.title, t.tags) : toCategory(t.category);
    t.measure = normalizeMeasure(t.measure, t.type);
    t.repeat = Object.assign({ kind: 'weekly', days: [0, 1, 2, 3, 4, 5, 6], every: 1 }, t.repeat || {});
    t.repeat.every = Math.max(1, Number(t.repeat.every) || 1);
    // Uneven gaps (e.g. [1, 14, 28]) cycle from the start date; one gap = plain "every".
    const gaps = (Array.isArray(t.repeat.gaps) ? t.repeat.gaps : []).map((g) => Math.round(Number(g))).filter((g) => g >= 1);
    if (gaps.length > 1) {
      t.repeat.gaps = gaps;
      t.repeat.every = gaps[0];
    } else delete t.repeat.gaps;
    // Dailies: day the schedule counts from (can be before createdAt).
    if (t.type !== 'daily' || !/^\d{4}-\d{2}-\d{2}$/.test(t.start || '')) delete t.start;
    // Daily: a web or extension page opened from a button on its row.
    t.link = cleanLink(t.type === 'daily' ? t.link : '');
    if (!t.link) delete t.link;
    t.schedule = Object.assign({ time: '', durationMin: null, location: '' }, t.schedule || {});
    if (t.type !== 'todo' || !t.wagerRewardId) t.wagerRewardId = null;
    // to-do only: { type: 'spend'|'earn', cat, amount } — ticking it logs money (money.js)
    // reward: { type: 'spend', cat, amount } — claiming it logs the cost as spending
    if (!t.money || (t.type === 'todo' ? t.money.type !== 'spend' && t.money.type !== 'earn' : t.type === 'reward' ? t.money.type !== 'spend' || !(Number(t.money.amount) > 0) : true)) delete t.money;
    // to-do made from a savings goal on the Money page (id of the pot)
    if (t.type !== 'todo' || !t.savingsPot) delete t.savingsPot;
    // daily: ticks itself once due cards are done. { cards: '*' | deck name }, null = off, undefined = guess from the title
    if (t.type !== 'daily') delete t.auto;
    else if (t.auto !== undefined && !(t.auto && typeof t.auto.cards === 'string')) t.auto = null;
    // outdoors / indoors, and an indoor task to do instead when it rains
    if (t.type === 'reward' || (t.where !== 'out' && t.where !== 'in')) delete t.where;
    if (t.type === 'reward' || !t.rainBackupId || t.rainBackupId === t.id || t.where === 'in') delete t.rainBackupId;
    t.afterIds = t.type === 'todo' && Array.isArray(t.afterIds) ? Array.from(new Set(t.afterIds.filter((x) => x && typeof x === 'string' && x !== t.id))) : [];
    return t;
  }

  function numOrNull(v) {
    return v === '' || v == null || isNaN(Number(v)) || Number(v) <= 0 ? null : Number(v);
  }

  /*
   * Accepts the new shape { time, amount, unit, timeTarget, amountTarget }
   * or the old one { kind: 'duration'|'quantity', unit, target }.
   * Targets only mean something for dailies (to-dos and rewards just log).
   */
  function normalizeMeasure(m, type) {
    m = m || {};
    const kind = m.kind || 'none';
    const time = m.time != null ? !!m.time : kind === 'duration' || kind === 'both';
    const amount = m.amount != null ? !!m.amount : kind === 'quantity' || kind === 'both';
    let timeTarget = 'timeTarget' in m ? m.timeTarget : kind === 'duration' ? m.target : null;
    let amountTarget = 'amountTarget' in m ? m.amountTarget : kind === 'quantity' || kind === 'both' ? m.target : null;
    timeTarget = time && type === 'daily' ? numOrNull(timeTarget) : null;
    amountTarget = amount && type === 'daily' ? numOrNull(amountTarget) : null;
    const unit = amount ? String(m.unit || '').trim() : '';
    const out = { time, amount, unit, timeTarget, amountTarget };
    out.kind = time && amount ? 'both' : time ? 'duration' : amount ? 'quantity' : 'none';
    // Older code reads unit/target as "the main number": the amount if there is one, else minutes.
    if (!amount && time) out.unit = 'min';
    out.target = amount ? amountTarget : timeTarget;
    return out;
  }
  function tracksTime(t) {
    return !!(t && t.measure && t.measure.time);
  }
  function tracksAmount(t) {
    return !!(t && t.measure && t.measure.amount);
  }
  function amountUnit(t) {
    return tracksAmount(t) ? t.measure.unit || '' : '';
  }

  // Old entries had one `value`: minutes for time-tracked tasks, else an amount.
  function splitValue(e, task) {
    if (e.value !== undefined) {
      if (e.value != null && e.minutes == null && e.amount == null) {
        if (task && task.measure && (task.measure.kind === 'duration' || (task.measure.time && !task.measure.amount))) e.minutes = e.value;
        else e.amount = e.value;
      }
      delete e.value;
    }
    if (e.minutes === undefined) e.minutes = null;
    if (e.amount === undefined) e.amount = null;
    return e;
  }

  // Check a to-do's prerequisites: they must be other to-dos, and must not
  // loop back to it (A after B after A would lock both forever).
  function checkAfter(t) {
    if (t.type !== 'todo' || !t.afterIds.length) return;
    t.afterIds.forEach((pid) => {
      const p = getTask(pid);
      if (!p) throw new Error(`No to-do with id ${pid}`);
      if (p.type !== 'todo') throw new Error(`“${p.title}” is not a to-do, so it can't unlock one.`);
    });
    const bad = t.afterIds.find((pid) => pid === t.id || dependsOn(pid, t.id));
    if (bad) throw new Error(`“${getTask(bad).title}” already waits on “${t.title}”, so “${t.title}” can't wait on it too.`);
  }

  function addTask(input) {
    const t = normalizeTask(input);
    checkAfter(t);
    state.tasks.push(t);
    save();
    return t;
  }

  function updateTask(id, patch) {
    const i = state.tasks.findIndex((t) => t.id === id);
    if (i < 0) return null;
    const next = normalizeTask(patch, state.tasks[i]);
    checkAfter(next);
    state.tasks[i] = next;
    save();
    return state.tasks[i];
  }

  function deleteTask(id) {
    const gone = getTask(id);
    state.tasks = state.tasks.filter((t) => t.id !== id);
    state.tasks.forEach((t) => {
      if (t.wagerRewardId === id) t.wagerRewardId = null;
      if (t.rainBackupId === id) delete t.rainBackupId;
      // Deleting a middle step keeps the chain joined: whatever waited on it
      // now waits on what it waited on.
      if (t.afterIds && t.afterIds.includes(id)) {
        const inherit = (gone && gone.afterIds) || [];
        t.afterIds = Array.from(new Set(t.afterIds.filter((x) => x !== id).concat(inherit))).filter((x) => x !== t.id);
      }
    });
    Object.keys(state.plans).forEach((d) => {
      state.plans[d] = state.plans[d].filter((b) => b.taskId !== id);
    });
    state.entries = state.entries.filter((e) => e.taskId !== id);
    delete state.timers[id];
    save();
  }

  function getTask(id) {
    return state.tasks.find((t) => t.id === id) || null;
  }

  function listTasks(filter) {
    filter = filter || {};
    return state.tasks
      .filter((t) => (filter.type ? t.type === filter.type : true))
      .filter((t) => (filter.includeArchived ? true : !t.archived))
      .sort((a, b) => a.order - b.order);
  }

  // ---------- wagers ----------
  // A to-do can wager a reward: the reward can't be claimed while any
  // open (not done, not archived) to-do wagers it.

  function wagersFor(rewardId) {
    return state.tasks.filter((t) => t.type === 'todo' && t.wagerRewardId === rewardId && !t.archived);
  }
  function lockingTodos(rewardId) {
    return wagersFor(rewardId).filter((t) => !t.done);
  }
  function isLocked(rewardId) {
    return lockingTodos(rewardId).length > 0;
  }
  // Rewards no to-do wagers stay hidden on a day until every scheduled
  // (non-optional) daily for that day is done.
  function dailiesDone(key) {
    key = key || todayKey();
    return state.tasks.filter((t) => t.type === 'daily' && !t.archived && isDue(t, key)).every((t) => dayStatus(t, key).status === 'success');
  }
  function isRewardHidden(rewardId, key) {
    const r = getTask(rewardId);
    return !!r && r.type === 'reward' && !wagersFor(rewardId).length && !dailiesDone(key || todayKey());
  }

  // ---------- unlock chains ----------
  // A to-do can wait on one or more other to-dos (afterIds). It stays
  // locked until all of them are done. Chains can branch and merge.

  function prereqsOf(id) {
    const t = getTask(id);
    return ((t && t.afterIds) || []).map(getTask).filter(Boolean);
  }
  // Prerequisites still in the way (archived ones no longer block).
  function blockersOf(id) {
    return prereqsOf(id).filter((p) => !p.done && !p.archived);
  }
  function isTodoLocked(id) {
    return blockersOf(id).length > 0;
  }
  // To-dos that wait directly on this one.
  function dependentsOf(id) {
    return state.tasks.filter((t) => t.type === 'todo' && (t.afterIds || []).includes(id));
  }
  // Does `id` wait on `target`, directly or further down the chain?
  function dependsOn(id, target, seen) {
    seen = seen || new Set();
    if (seen.has(id)) return false;
    seen.add(id);
    return prereqsOf(id).some((p) => p.id === target || dependsOn(p.id, target, seen));
  }
  // Length of the longest chain of prerequisites in front of a to-do (0 = none).
  function chainDepth(id, seen) {
    seen = seen || new Set();
    if (seen.has(id)) return 0;
    seen.add(id);
    const ps = prereqsOf(id);
    return ps.length ? 1 + Math.max(...ps.map((p) => chainDepth(p.id, new Set(seen)))) : 0;
  }

  // Write a whole chain at once: each step unlocks after the one before.
  // steps = titles or task objects; opts.afterIds = what the first step
  // waits on; other opts (priority, tags...) are shared by every step.
  function addChain(steps, opts) {
    opts = Object.assign({}, opts || {});
    const firstAfter = opts.afterIds || [];
    delete opts.afterIds;
    const list = (steps || []).map((x) => (typeof x === 'string' ? { title: x } : x)).filter((x) => x && String(x.title || '').trim());
    if (!list.length) return [];
    const made = [];
    const base = Date.now();
    try {
      list.forEach((step, i) => {
        const t = normalizeTask(Object.assign({}, opts, step, { type: 'todo', order: base + i, afterIds: (i === 0 ? firstAfter : [made[i - 1].id]).concat(i === 0 ? [] : step.afterIds || []) }));
        checkAfter(t);
        state.tasks.push(t);
        made.push(t);
      });
    } catch (e) {
      // all or nothing
      state.tasks = state.tasks.filter((t) => !made.includes(t));
      throw e;
    }
    save();
    return made;
  }

  // Is a daily scheduled on this date? Optional dailies never are: they
  // can be ticked any day but are never expected.
  // First day a task counts: a daily's own start date, else the day it was made.
  function startOf(task) {
    return (task.type === 'daily' && task.start) || task.createdAt;
  }

  function isDue(task, key) {
    if (task.type !== 'daily') return true;
    if (task.optional) return false;
    const start = startOf(task);
    if (key < start) return false;
    const r = task.repeat || {};
    if (r.kind === 'interval') {
      const diff = daysBetween(start, key);
      if (r.gaps && r.gaps.length > 1) {
        const cycle = r.gaps.reduce((a, b) => a + b, 0);
        let d = 0;
        let rest = diff % cycle;
        for (let i = 0; d < rest; i++) d += r.gaps[i % r.gaps.length];
        return d === rest;
      }
      return diff >= 0 && diff % (r.every || 1) === 0;
    }
    const wd = parseKey(key).getDay();
    return (r.days || []).includes(wd);
  }

  // ---------- entries ----------
  // An entry is one logged event: { id, taskId, date, ts, outcome: 'success'|'fail', value }

  // Other parts of the app follow ticks here (money.js logs a reward's cost).
  const entryHooks = [];
  function onEntry(fn) {
    entryHooks.push(fn);
  }
  function fireEntry(kind, e) {
    const task = getTask(e.taskId);
    entryHooks.forEach((fn) => {
      try {
        fn(kind, e, task);
      } catch (err) {
        console.error(err);
      }
    });
  }

  function logEntry(taskId, opts) {
    opts = opts || {};
    const task = getTask(taskId);
    if (!task) return null;
    if (task.type === 'reward' && opts.outcome !== 'fail' && isLocked(taskId)) {
      const names = lockingTodos(taskId).map((t) => `“${t.title}”`).join(', ');
      throw new Error(`“${task.title}” is locked until ${names} ${lockingTodos(taskId).length > 1 ? 'are' : 'is'} done.`);
    }
    if (task.type === 'reward' && opts.outcome !== 'fail' && isRewardHidden(taskId, opts.date || todayKey())) {
      throw new Error(`“${task.title}” opens once today's dailies are done.`);
    }
    if (task.type === 'todo' && opts.outcome !== 'fail' && !task.done && isTodoLocked(taskId)) {
      const bl = blockersOf(taskId);
      throw new Error(`“${task.title}” is locked until ${bl.map((t) => `“${t.title}”`).join(' and ')} ${bl.length > 1 ? 'are' : 'is'} done.`);
    }
    const e = {
      id: uid(),
      taskId,
      date: opts.date || todayKey(),
      ts: Date.now(),
      outcome: opts.outcome === 'fail' ? 'fail' : 'success',
      minutes: numOrNull(opts.minutes),
      amount: opts.amount == null || opts.amount === '' || isNaN(Number(opts.amount)) ? null : Number(opts.amount),
      note: opts.note || '',
    };
    // Part of the day it was done. Default: the part picked on Today, or the clock.
    const part = opts.part !== undefined ? toPart(opts.part) : Store.partHint ? Store.partHint(e.date) : e.date === todayKey() ? partNow() : null;
    if (part) e.part = part;
    // Older callers pass one `value`: minutes if the task only tracks time, else an amount.
    if (opts.value != null && opts.value !== '' && e.minutes == null && e.amount == null) {
      if (tracksTime(task) && !tracksAmount(task)) e.minutes = numOrNull(opts.value);
      else e.amount = Number(opts.value);
    }
    // Ticking a daily before its start date moves the start back to that day,
    // so the tick counts (e.g. logging when a medicine course really began).
    if (task.type === 'daily' && !task.optional && e.outcome === 'success' && e.date < startOf(task) && e.date <= todayKey()) task.start = e.date;
    state.entries.push(e);
    if (task.type === 'todo' && e.outcome === 'success') {
      task.done = true;
      task.doneAt = e.date;
    }
    fireEntry('add', e);
    save();
    return e;
  }

  function removeEntry(entryId) {
    const e = state.entries.find((x) => x.id === entryId);
    state.entries = state.entries.filter((x) => x.id !== entryId);
    if (e) fireEntry('remove', e);
    if (e) {
      const task = getTask(e.taskId);
      if (task && task.type === 'todo' && !state.entries.some((x) => x.taskId === task.id && x.outcome === 'success')) {
        task.done = false;
        task.doneAt = null;
      }
    }
    save();
  }

  // Change the part of day on an entry (null clears it).
  function setEntryPart(entryId, part) {
    const e = state.entries.find((x) => x.id === entryId);
    if (!e) return null;
    const p = toPart(part);
    if (p) e.part = p;
    else delete e.part;
    save();
    return p;
  }
  // Parts of the day a task was done on a date, in day order.
  function entryParts(taskId, date) {
    const got = new Set(entriesFor(taskId, date).filter((e) => e.outcome === 'success' && e.part).map((e) => e.part));
    return PART_IDS.filter((p) => got.has(p));
  }

  function entriesFor(taskId, date) {
    return state.entries.filter((e) => e.taskId === taskId && (date ? e.date === date : true));
  }

  // Remove the most recent entry for a task on a date (used for "undo" / uncheck).
  function undoLast(taskId, date, outcome) {
    const list = entriesFor(taskId, date)
      .filter((e) => (outcome ? e.outcome === outcome : true))
      .sort((a, b) => b.ts - a.ts);
    if (list[0]) removeEntry(list[0].id);
  }

  function clearDay(taskId, date) {
    state.entries.filter((e) => e.taskId === taskId && e.date === date).forEach((e) => fireEntry('remove', e));
    state.entries = state.entries.filter((e) => !(e.taskId === taskId && e.date === date));
    const task = getTask(taskId);
    if (task && task.type === 'todo') {
      task.done = false;
      task.doneAt = null;
    }
    save();
  }

  // ---------- timers (for duration-measured tasks) ----------

  function startTimer(taskId) {
    state.timers[taskId] = Date.now();
    save();
  }
  function stopTimer(taskId) {
    const start = state.timers[taskId];
    delete state.timers[taskId];
    save();
    if (!start) return 0;
    return Math.max(1, Math.round((Date.now() - start) / 60000));
  }
  function timerStart(taskId) {
    return state.timers[taskId] || null;
  }

  // ---------- per-day summaries (used by the board and the stats) ----------

  /*
   * Returns how a task went on one day:
   * { status: 'success'|'fail'|'partial'|'pending'|'none'|'not-due',
   *   score: 1 | 0 | fraction | null   (null = no data for that day),
   *   plus, minus, count, value }
   */
  function dayStatus(task, key, preList) {
    const today = todayKey();
    const list = preList || entriesFor(task.id, key);
    const plus = list.filter((e) => e.outcome === 'success').length;
    const minus = list.filter((e) => e.outcome === 'fail').length;
    const ok = list.filter((e) => e.outcome === 'success');
    const minutes = ok.reduce((s, e) => s + (e.minutes || 0), 0);
    const amount = ok.reduce((s, e) => s + (e.amount || 0), 0);
    // value = the task's main number (amount if it tracks one, else minutes)
    const value = tracksAmount(task) ? amount : minutes;
    const base = { plus, minus, count: plus, value, minutes, amount, entries: list };
    const before = key < startOf(task);
    const future = key > today;

    if (before || future) return Object.assign(base, { status: 'none', score: null });

    // Optional daily: ticked = 1, not ticked = 0 (status 'off', not a miss),
    // so the graphs can compare ticked days with the rest.
    if (task.type === 'daily' && task.optional) {
      if (plus > 0) return Object.assign(base, { status: 'success', score: 1 });
      return Object.assign(base, key === today ? { status: 'pending', score: null } : { status: 'off', score: 0 });
    }

    if (task.type === 'daily') {
      if (!isDue(task, key)) {
        return Object.assign(base, { status: plus > 0 ? 'success' : 'not-due', score: null });
      }
      // With both a time and an amount target, each counts half.
      const parts = [];
      if (task.measure.time && task.measure.timeTarget) parts.push(Math.min(1, minutes / task.measure.timeTarget));
      if (task.measure.amount && task.measure.amountTarget) parts.push(Math.min(1, amount / task.measure.amountTarget));
      if (parts.length) {
        const frac = parts.reduce((s, x) => s + x, 0) / parts.length;
        if (frac >= 1) return Object.assign(base, { status: 'success', score: 1 });
        if (key === today) return Object.assign(base, { status: frac > 0 ? 'partial' : 'pending', score: null, fraction: frac });
        return Object.assign(base, { status: frac > 0 ? 'partial' : 'fail', score: frac, fraction: frac });
      }
      if (plus > 0) return Object.assign(base, { status: 'success', score: 1 });
      return Object.assign(base, key === today ? { status: 'pending', score: null } : { status: 'fail', score: 0 });
    }

    if (task.type === 'todo') {
      return Object.assign(base, plus > 0 ? { status: 'success', score: 1 } : { status: 'none', score: null });
    }

    // reward
    return Object.assign(base, plus > 0 ? { status: 'success', score: 1 } : { status: 'none', score: null });
  }

  // ---------- missed dailies climb in priority ----------
  // 0 = fine, 1 (blue) .. 5 (red). Each missed due day adds 1 (a partial day
  // adds what was left undone), each done day takes 1.5 off. Looks back 45
  // days, so old slips fade out. Ticking it today already counts.
  const MISS_MAX = 5;
  // Sorting calls this a lot, so results are kept until the next save or tick.
  let missCache = null;
  function missLevel(task, key) {
    if (!task || task.type !== 'daily' || task.optional || task.archived) return 0;
    key = key || todayKey();
    if (!missCache) {
      missCache = new Map();
      Promise.resolve().then(() => { missCache = null; });
    }
    const ck = task.id + '|' + key;
    if (!missCache.has(ck)) missCache.set(ck, computeMissLevel(task, key));
    return missCache.get(ck);
  }
  function computeMissLevel(task, key) {
    const byDate = {};
    state.entries.forEach((e) => {
      if (e.taskId === task.id) (byDate[e.date] = byDate[e.date] || []).push(e);
    });
    let level = 0;
    let d = addDays(key, -45);
    if (d < startOf(task)) d = startOf(task);
    for (; d <= key; d = addDays(d, 1)) {
      if (!isDue(task, d)) continue;
      const st = dayStatus(task, d, byDate[d] || []);
      if (st.status === 'success') level = Math.max(0, level - 1.5);
      else if (d === key) continue; // today still open
      else if (st.status === 'fail') level += 1;
      else if (st.status === 'partial') level += 1 - (st.fraction || 0);
      level = Math.min(MISS_MAX, level);
    }
    return Math.min(MISS_MAX, Math.round(level));
  }

  // ---------- parts of the day ----------
  function partNow(d) {
    const h = (d || new Date()).getHours();
    return h < 11 ? 'morning' : h < 17 ? 'midday' : 'evening';
  }
  // 'morning' | 'midday' | 'evening' from loose words ("am", "afternoon", "night").
  function toPart(v) {
    if (v == null || v === '' || v === 'day' || v === 'whole' || v === 'all') return null;
    const k = String(v).trim().toLowerCase();
    if (PART_IDS.includes(k)) return k;
    if (/^(morn|am|early|wake|breakfast|dawn)/.test(k)) return 'morning';
    if (/^(mid|noon|lunch|afternoon|day)/.test(k)) return 'midday';
    if (/^(eve|pm|night|late|dinner|bed|tonight)/.test(k)) return 'evening';
    throw new Error('Part of day must be morning, midday or evening');
  }
  function partName(id) {
    const p = PARTS.find((x) => x.id === id);
    return p ? p.name : '';
  }
  // kind 'mood' | 'energy': day bucket + per-part bucket.
  const PART_KINDS = { mood: ['moods', 'moodParts'], energy: ['energy', 'energyParts'] };
  function partBucket(kind) {
    const name = PART_KINDS[kind][1];
    if (!state[name] || typeof state[name] !== 'object' || Array.isArray(state[name])) state[name] = {};
    return state[name];
  }
  // { morning: n, midday: n, evening: n } for a day ({} for days logged once).
  function getDayParts(kind, date) {
    return Object.assign({}, (state[PART_KINDS[kind][1]] || {})[date] || {});
  }
  function getDayPart(kind, date, part) {
    return getDayParts(kind, date)[part] || null;
  }
  // Exact average of the parts (falls back to the one day value).
  function dayMean(kind, date) {
    const p = getDayParts(kind, date);
    const v = PART_IDS.map((k) => p[k]).filter((x) => x);
    if (v.length) return v.reduce((a, b) => a + b, 0) / v.length;
    return (state[PART_KINDS[kind][0]] || {})[date] || null;
  }
  // Sets one part (n = null clears it) and recomputes the day value.
  // part null = one reading for the whole day (clears the parts).
  function setDayLevel(kind, date, part, n) {
    const day = state[PART_KINDS[kind][0]] || (state[PART_KINDS[kind][0]] = {});
    const parts = partBucket(kind);
    if (!part) {
      delete parts[date];
      if (n == null) delete day[date];
      else day[date] = n;
      return;
    }
    const p = Object.assign({}, parts[date] || {});
    if (n == null) delete p[part];
    else p[part] = n;
    if (Object.keys(p).length) {
      parts[date] = p;
      const v = PART_IDS.map((k) => p[k]).filter((x) => x);
      day[date] = Math.round(v.reduce((a, b) => a + b, 0) / v.length);
    } else {
      delete parts[date];
      delete day[date];
    }
  }

  // ---------- mood ----------
  // level 1..5 (Depressed .. Euphoric), or null to clear.
  // part: 'morning' | 'midday' | 'evening', or leave out for the whole day.

  function setMood(date, level, part) {
    date = date || todayKey();
    if (typeof level === 'string' && isNaN(Number(level))) {
      const i = MOODS.findIndex((m) => m.toLowerCase() === level.trim().toLowerCase());
      if (i < 0) throw new Error(`Mood must be one of ${MOODS.join(', ')}`);
      level = i + 1;
    }
    let n = null;
    if (!(level == null || level === '' || Number(level) === 0)) {
      n = Math.round(Number(level));
      if (!(n >= 1 && n <= 5)) throw new Error('Mood level must be 1 to 5');
    }
    setDayLevel('mood', date, toPart(part), n);
    save();
    return part ? getDayPart('mood', date, toPart(part)) : getMood(date);
  }
  function getMood(date) {
    return (state.moods || {})[date || todayKey()] || null;
  }
  function moodMean(date) {
    return dayMean('mood', date || todayKey());
  }
  function moodName(level) {
    return level ? MOODS[level - 1] : '';
  }


  // ---------- health data (Garmin, file import or typed in) ----------
  // state.health['YYYY-MM-DD'] = { steps, activeKcal, sleepSec, sleepScore,
  //   bbHigh, bbLow, bbCharged, bbDrained, modMin, vigMin, restingHr,
  //   deepSec, remSec, activities: [{ name, type, min, kcal, start }],
  //   src: 'garmin' | 'file' | 'manual', manual: [fields typed by hand] }
  // Sleep belongs to the day you wake up (Garmin does the same).
  const HEALTH_FIELDS = ['steps', 'activeKcal', 'sleepSec', 'sleepScore', 'bbHigh', 'bbLow', 'bbCharged', 'bbDrained', 'modMin', 'vigMin', 'restingHr', 'deepSec', 'remSec'];

  // Merge days in. Fields typed by hand win over synced ones unless force.
  function mergeHealth(days, src, opts) {
    opts = opts || {};
    if (!state.health) state.health = {};
    let n = 0;
    Object.keys(days || {}).forEach((date) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
      const inc = days[date] || {};
      const cur = state.health[date] || {};
      const manual = new Set(cur.manual || []);
      const next = Object.assign({}, cur);
      let changed = false;
      HEALTH_FIELDS.forEach((f) => {
        const v = inc[f];
        if (typeof v !== 'number' || !isFinite(v)) return;
        if (src !== 'manual' && manual.has(f) && !opts.force) return;
        if (next[f] !== v) changed = true;
        next[f] = v;
        if (src === 'manual') manual.add(f);
      });
      if (Array.isArray(inc.activities)) {
        next.activities = inc.activities.slice(0, 20).map((a) => ({ name: String(a.name || ''), type: String(a.type || ''), min: Number(a.min) || 0, kcal: Number(a.kcal) || 0, start: String(a.start || '') }));
        changed = true;
      }
      if (!changed) return;
      next.src = src;
      if (manual.size) next.manual = Array.from(manual);
      state.health[date] = next;
      n++;
    });
    if (n || opts.save) save();
    return n;
  }
  function setHealthDay(date, fields) {
    // Typed in by hand. Empty / null clears that field.
    const cur = Object.assign({}, (state.health || {})[date] || {});
    const manual = new Set(cur.manual || []);
    Object.keys(fields).forEach((f) => {
      if (!HEALTH_FIELDS.includes(f)) return;
      const v = fields[f];
      if (v === '' || v == null || !isFinite(Number(v))) {
        delete cur[f];
        manual.delete(f);
      } else {
        cur[f] = Number(v);
        manual.add(f);
      }
    });
    cur.manual = Array.from(manual);
    if (!cur.manual.length) delete cur.manual;
    const has = HEALTH_FIELDS.some((f) => typeof cur[f] === 'number') || (cur.activities || []).length;
    if (has) state.health[date] = Object.assign(cur, { src: cur.src || 'manual' });
    else delete state.health[date];
    save();
  }
  function getHealth(date) {
    return (state.health || {})[date || todayKey()] || null;
  }
  function hasHealth() {
    return Object.keys(state.health || {}).length > 0;
  }
  function clearHealth() {
    state.health = {};
    state.settings.garminLastSync = '';
    save();
  }
  // Garmin counts vigorous minutes twice, like its weekly intensity goal.
  function exerciseMin(h) {
    if (!h) return null;
    if (h.modMin == null && h.vigMin == null) {
      const acts = h.activities || [];
      return acts.length ? acts.reduce((s, a) => s + (a.min || 0), 0) : null;
    }
    return (h.modMin || 0) + 2 * (h.vigMin || 0);
  }

  /*
   * Longevity score, like the Don't Die app: three parts, each capped at
   * 100% of its target, averaged.
   *   active calories / 350, steps / 3,500, hours slept / 7
   * A day at 100% gets a tick. Missing parts count as 0 so a day with no
   * sleep data can't reach 100%; a day with no data at all is null.
   */
  function longevityTargets() {
    const st = state.settings;
    return { kcal: Number(st.longevityKcal) || 350, steps: Number(st.longevitySteps) || 3500, sleepH: Number(st.longevitySleepH) || 7 };
  }
  function longevity(date) {
    const h = getHealth(date);
    if (!h) return null;
    const t = longevityTargets();
    const sleepH = h.sleepSec != null ? h.sleepSec / 3600 : null;
    if (h.activeKcal == null && h.steps == null && sleepH == null) return null;
    const part = (v, target) => (v == null ? 0 : Math.max(0, Math.min(1, v / target)));
    const parts = { kcal: part(h.activeKcal, t.kcal), steps: part(h.steps, t.steps), sleep: part(sleepH, t.sleepH) };
    const score = (parts.kcal + parts.steps + parts.sleep) / 3;
    const pctVal = Math.floor(score * 100 + 1e-9);
    return {
      score,
      pct: pctVal,
      complete: pctVal >= 100,
      parts,
      values: { kcal: h.activeKcal, steps: h.steps, sleepH },
      targets: t,
      missing: ['kcal', 'steps', 'sleep'].filter((k) => (k === 'sleep' ? sleepH : k === 'kcal' ? h.activeKcal : h.steps) == null),
    };
  }

  // ---------- day plans ----------
  // state.plans['YYYY-MM-DD'] = [{ id, taskId, start: 'HH:MM', end: 'HH:MM',
  //   location, note, gcalId, syncedAt }], kept sorted by start time.
  // The Plan page, the AI and the Google Calendar sync all read and write these.

  const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  function toMin(hhmm) {
    const [h, m] = String(hhmm).split(':').map(Number);
    return h * 60 + m;
  }
  function fromMin(min) {
    min = Math.max(0, Math.min(24 * 60 - 1, Math.round(min)));
    return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
  }

  function normalizeBlock(b, existing) {
    const x = Object.assign({ id: uid(), taskId: null, start: '09:00', end: '09:30', location: '', note: '', gcalId: null, gcalCal: null, syncedAt: null }, existing || {}, b || {});
    if (!timeRe.test(x.start)) throw new Error(`Bad start time "${x.start}" (use HH:MM)`);
    if (!timeRe.test(x.end)) x.end = fromMin(toMin(x.start) + 30);
    if (toMin(x.end) <= toMin(x.start)) x.end = fromMin(toMin(x.start) + 30);
    x.location = String(x.location || '');
    x.note = String(x.note || '');
    return x;
  }

  function sortBlocks(list) {
    return list.sort((a, b) => a.start.localeCompare(b.start));
  }

  function getPlan(date) {
    return (state.plans[date] || []).slice();
  }

  // Replace a whole day's plan. Blocks keep their id (and Google event)
  // when the same task is planned again, so re-planning moves events
  // instead of creating duplicates.
  function setPlan(date, blocks) {
    const old = state.plans[date] || [];
    const used = new Set();
    const next = (blocks || []).map((b) => {
      if (b.taskId && !getTask(b.taskId)) throw new Error(`No task with id ${b.taskId}`);
      let prev = b.id ? old.find((o) => o.id === b.id) : null;
      if (!prev) prev = old.find((o) => o.taskId && o.taskId === b.taskId && !used.has(o.id));
      if (prev) used.add(prev.id);
      return normalizeBlock(Object.assign({}, b, { id: prev ? prev.id : b.id || uid() }), prev);
    });
    state.plans[date] = sortBlocks(next);
    if (!next.length) delete state.plans[date];
    save();
    return getPlan(date);
  }

  function addBlock(date, block) {
    const b = normalizeBlock(block);
    state.plans[date] = sortBlocks((state.plans[date] || []).concat(b));
    save();
    return b;
  }

  function updateBlock(date, id, patch) {
    const list = state.plans[date] || [];
    const i = list.findIndex((b) => b.id === id);
    if (i < 0) return null;
    list[i] = normalizeBlock(patch, list[i]);
    sortBlocks(list);
    save();
    return list[i];
  }

  function removeBlock(date, id) {
    state.plans[date] = (state.plans[date] || []).filter((b) => b.id !== id);
    if (!state.plans[date].length) delete state.plans[date];
    save();
  }

  // Quiet update used by the calendar sync (no re-render storm).
  function patchBlockSilently(date, id, patch) {
    const b = (state.plans[date] || []).find((x) => x.id === id);
    if (b) Object.assign(b, patch);
  }

  // Each missed level lifts a daily by half a priority step, so a red
  // (level 5) daily goes ahead of a high one whatever its own priority.
  function priorityScore(t) {
    return PRIORITY_RANK[t.priority || 'normal'] - (t.type === 'daily' ? missLevel(t) / 2 : 0);
  }
  function byPriority(a, b) {
    return priorityScore(a) - priorityScore(b);
  }

  // ---------- outside conditions (weather, air, pollen; js/env.js) ----------
  // state.env['YYYY-MM-DD'] = { tMax, tMin, rain, rainProb, cloud, wind, gust,
  //   windDir, uv, daylightH, code, aqi, usAqi, pm25, pm10, pollen: { tree,
  //   grass, weed, ragweed }, pollenLevel, water: { level, note }, place }
  // One summary per day, kept so the graphs can compare it with tasks.
  // Water quality is typed in by hand and survives refreshes.
  function mergeEnv(days) {
    if (!state.env) state.env = {};
    let n = 0;
    Object.keys(days || {}).forEach((date) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
      const cur = state.env[date] || {};
      const next = Object.assign({}, days[date]);
      if (cur.water) next.water = cur.water;
      state.env[date] = next;
      n++;
    });
    if (n) save();
    return n;
  }
  function getEnv(date) {
    return (state.env || {})[date || todayKey()] || null;
  }
  function hasEnv() {
    return Object.keys(state.env || {}).some((k) => state.env[k].tMax != null);
  }
  function setWaterQuality(date, level, note) {
    if (!state.env) state.env = {};
    const cur = state.env[date] || {};
    if (level) cur.water = { level, note: note || '' };
    else delete cur.water;
    state.env[date] = cur;
    save();
  }
  function clearEnv() {
    state.env = {};
    save();
  }

  // ---------- import / export ----------

  function exportJSON() {
    return JSON.stringify(state, null, 2);
  }
  function importJSON(text) {
    const parsed = JSON.parse(text);
    if (!parsed || !Array.isArray(parsed.tasks) || !Array.isArray(parsed.entries)) {
      throw new Error('That file does not look like a tracker backup.');
    }
    const s2 = Object.assign(emptyState(), parsed);
    s2.settings = Object.assign(emptyState().settings, parsed.settings || {});
    s2.plans = parsed.plans || {};
    s2.moods = parsed.moods || {};
    s2.moodParts = parsed.moodParts || {};
    s2.health = parsed.health || {};
    s2.env = parsed.env || {};
    state = migrate(s2);
    save();
  }
  function resetAll() {
    const keep = state.settings;
    state = emptyState();
    state.settings = Object.assign(state.settings, { gcalClientId: keep.gcalClientId, aiModel: keep.aiModel, envLat: keep.envLat, envLon: keep.envLon, envPlace: keep.envPlace, envCountry: keep.envCountry, envElev: keep.envElev, envFly: keep.envFly, envSwim: keep.envSwim });
    save();
  }
  function setSetting(k, v) {
    state.settings[k] = v;
    save();
  }
  function saveNow() {
    save();
  }
  // Save without re-rendering the page (Reader: read/star flags, summaries).
  function saveQuiet() {
    persist();
    // Saved without a redraw: sync (js/sync.js) still needs to hear of it.
    document.dispatchEvent(new Event('ht-saved-quiet'));
  }
  function getState() {
    return state;
  }
  // Sync (js/sync.js): data merged with another computer's replaces this one.
  function replaceState(data) {
    state = fromParsed(data);
    save();
  }

  // ---------- sample data (so the graphs have something to show) ----------

  function loadSample() {
    const today = todayKey();
    const start = addDays(today, -62);
    const keepSettings = state.settings;
    state = emptyState();
    state.settings = Object.assign(state.settings, keepSettings);
    const mk = (o) => {
      const t = normalizeTask(Object.assign({ createdAt: start }, o));
      state.tasks.push(t);
      return t;
    };
    const exercise = mk({ type: 'daily', category: 'fitness', title: 'Morning exercise', measure: { kind: 'duration', target: 30 }, schedule: { time: '07:00', durationMin: 30 } });
    const study = mk({ type: 'daily', category: 'research', title: 'Study', priority: 'high', repeat: { kind: 'weekly', days: [1, 2, 3, 4, 5] }, measure: { kind: 'duration', target: 60 }, schedule: { time: '09:00', durationMin: 90, location: 'Library' } });
    const water = mk({ type: 'daily', category: 'diet', title: 'Drink water', measure: { kind: 'quantity', unit: 'glasses', target: 8 } });
    const sleep = mk({ type: 'daily', category: 'health', title: 'In bed by 23:00', schedule: { time: '23:00' } });
    // One daily in each of the other areas, so every spoke of the effort wheel has data.
    const inbox = mk({ type: 'daily', category: 'work', title: 'Inbox zero', repeat: { kind: 'weekly', days: [1, 2, 3, 4, 5] }, schedule: { time: '16:30', durationMin: 20 } });
    const kitchen = mk({ type: 'daily', category: 'chores', title: 'Tidy the kitchen', schedule: { time: '20:00', durationMin: 15, location: 'Home' } });
    const spending = mk({ type: 'daily', category: 'finance', title: 'Check spending', repeat: { kind: 'weekly', days: [0, 3] }, schedule: { durationMin: 10 } });
    const guitar = mk({ type: 'daily', category: 'creativity', title: 'Practise guitar', repeat: { kind: 'weekly', days: [2, 4, 6] }, measure: { kind: 'duration', target: 20 }, schedule: { time: '19:00', durationMin: 20, location: 'Home' } });
    // Time and amount on one entry: "Push-ups, 10 minutes, 36 reps".
    const pushups = mk({ type: 'daily', category: 'fitness', title: 'Push-ups', repeat: { kind: 'weekly', days: [1, 3, 5] }, measure: { time: true, amount: true, unit: 'reps', timeTarget: 10, amountTarget: 36 }, schedule: { durationMin: 10 } });
    // Optional dailies: situational, ticked when they happen.
    const read = mk({ type: 'daily', optional: true, category: 'research', title: 'Read', measure: { kind: 'quantity', unit: 'pages' } });
    const caffeine = mk({ type: 'daily', optional: true, category: 'diet', title: 'Taken caffeine', tags: ['nootropics'] });
    const sunscreen = mk({ type: 'daily', optional: true, category: 'health', title: 'Wore sunscreen outside' });
    const junk = mk({ type: 'daily', optional: true, category: 'diet', title: 'Ate junk food' });
    const phone = mk({ type: 'daily', optional: true, category: 'health', title: 'Phone in bed' });
    mk({ type: 'todo', title: 'Book dentist appointment', due: addDays(today, 3), schedule: { durationMin: 15 } });
    mk({ type: 'todo', title: 'Prepare exam notes for chapter 4', due: addDays(today, 5), priority: 'high', measure: { kind: 'duration' }, schedule: { durationMin: 90, location: 'Library' } });
    mk({ type: 'todo', title: 'Laundry and tidy room', schedule: { durationMin: 45, location: 'Home' }, priority: 'low' });
    const doneTodo = mk({ type: 'todo', title: 'Renew library card' });
    mk({ type: 'reward', title: 'Episode of a show', notes: 'After study is done', measure: { time: true } });
    const manga = mk({ type: 'reward', title: 'Read manga', measure: { time: true, amount: true, unit: 'pages' } });
    const coffee = mk({ type: 'reward', title: 'Coffee out' });
    state.tasks.find((t) => t.title === 'Prepare exam notes for chapter 4').wagerRewardId = coffee.id;
    // An unlock chain that branches: the gliding trial needs the restricted licence (to drive there).
    const lic = ['Learner licence', 'Restricted licence', 'Full licence'].map((title) => mk({ type: 'todo', title, tags: ['driving'] }));
    lic[1].afterIds = [lic[0].id];
    lic[2].afterIds = [lic[1].id];
    const fly = ['Trial lesson flight', 'Join a gliding club', 'Pre-solo training', 'Pass the club theory exams', 'Post-solo & soaring training', 'General flying skills test & certificate'].map((title) => mk({ type: 'todo', title, tags: ['gliding'] }));
    fly.forEach((t, i) => (t.afterIds = i ? [fly[i - 1].id] : [lic[1].id]));

    // Simple random generator with a fixed seed so the sample is the same each time.
    let seed = 42;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let seed3 = 99;
    const rnd3 = () => ((seed3 = (seed3 * 16807) % 2147483647) / 2147483647);
    const pushBoth = (task, date, minutes, amount) => state.entries.push({ id: uid(), taskId: task.id, date, ts: parseKey(date).getTime() + 3600e3 * 18, outcome: 'success', minutes, amount, note: '' });
    let seed2 = 7;
    const rnd2 = () => ((seed2 = (seed2 * 16807) % 2147483647) / 2147483647);
    const push = (task, date, outcome, value) =>
      state.entries.push(splitValue({ id: uid(), taskId: task.id, date, ts: parseKey(date).getTime() + 3600e3 * 12, outcome, value: value == null ? null : value, note: '' }, task));

    let sleptWell = true;
    for (let i = 0; i <= 62; i++) {
      const d = addDays(start, i);
      if (d >= today) break;
      const wd = parseKey(d).getDay();
      const ex = rnd() < (sleptWell ? 0.82 : 0.35);
      if (ex) push(exercise, d, 'success', 20 + Math.round(rnd() * 25));
      const coffee = rnd() < (sleptWell ? 0.45 : 0.6);
      if (coffee) push(caffeine, d, 'success', null);
      let studied = false;
      if (wd >= 1 && wd <= 5) {
        studied = rnd() < (ex ? 0.6 : 0.3) + (coffee ? 0.3 : 0);
        if (studied) push(study, d, 'success', 40 + Math.round(rnd() * 80));
      }
      if (rnd() < (wd === 0 || wd === 6 ? 0.6 : 0.3)) push(sunscreen, d, 'success', null);
      const glasses = Math.round(4 + rnd() * 4 + (ex ? 2 : 0));
      for (let g = 0; g < glasses; g++) push(water, d, 'success', 1);
      if (rnd() < (ex ? 0.7 : 0.45)) push(read, d, 'success', 5 + Math.round(rnd() * 30));
      const ateJunk = rnd() < (ex ? 0.15 : 0.55);
      if (ateJunk) push(junk, d, 'success', null);
      const phoneLate = rnd() < 0.45;
      if (phoneLate) push(phone, d, 'success', null);
      // Mood follows sleep, exercise and study, with some noise.
      const moodRaw = 2.2 + (sleptWell ? 0.8 : -0.3) + (ex ? 0.7 : 0) + (studied ? 0.3 : 0) - (ateJunk ? 0.4 : 0) + (rnd() - 0.5) * 1.6;
      if (rnd() < 0.92) state.moods[d] = Math.max(1, Math.min(5, Math.round(moodRaw)));
      // Watch data: more steps and calories on exercise days, sleep from last night.
      const slept = (sleptWell ? 7.1 : 5.9) + (rnd() - 0.5) * 1.6;
      state.health[d] = {
        steps: Math.round(2200 + rnd() * 3000 + (ex ? 3500 : 0)),
        activeKcal: Math.round(150 + rnd() * 180 + (ex ? 220 : 0)),
        sleepSec: Math.round(slept * 3600),
        sleepScore: Math.max(30, Math.min(97, Math.round(48 + slept * 4 + (sleptWell ? 8 : -6) + (rnd() - 0.5) * 14))),
        bbHigh: Math.max(20, Math.min(100, Math.round(52 + slept * 5 + (rnd() - 0.5) * 16))),
        bbLow: Math.round(5 + rnd() * 25),
        modMin: ex ? 10 + Math.round(rnd() * 20) : Math.round(rnd() * 12),
        vigMin: ex ? Math.round(rnd() * 20) : 0,
        activities: ex ? [{ name: 'Morning run', type: 'running', min: 25 + Math.round(rnd() * 20), kcal: 250 + Math.round(rnd() * 150), start: '07:05' }] : [],
        src: 'garmin',
      };
      sleptWell = rnd() < (phoneLate ? 0.35 : 0.85);
      if (sleptWell) push(sleep, d, 'success', null);
      if (rnd() < 0.12) push(state.tasks.find((t) => t.title === 'Episode of a show'), d, 'success', 25 + Math.round(rnd3() * 30));
      // Areas: their own random stream so the older sample patterns stay the same.
      // Effort drifts over the two months: guitar fades, chores pick up.
      const late = i / 62;
      if (wd >= 1 && wd <= 5 && rnd2() < 0.72) push(inbox, d, 'success', null);
      if (rnd2() < 0.4 + late * 0.35) push(kitchen, d, 'success', null);
      if ((wd === 0 || wd === 3) && rnd2() < 0.35) push(spending, d, 'success', null);
      if ((wd === 2 || wd === 4 || wd === 6) && rnd2() < 0.7 - late * 0.45) push(guitar, d, 'success', 8 + Math.round(rnd2() * 20));
      // Time and amount, on a third stream for the same reason.
      if ((wd === 1 || wd === 3 || wd === 5) && rnd3() < (ex ? 0.8 : 0.45)) {
        const m = 6 + Math.round(rnd3() * 7);
        pushBoth(pushups, d, m, Math.round(m * (2.6 + rnd3() * 1.4)));
      }
      if (rnd3() < (wd === 0 || wd === 6 ? 0.6 : 0.2)) {
        const m = 15 + Math.round(rnd3() * 35);
        pushBoth(manga, d, m, Math.round(m * (0.8 + rnd3() * 0.6)));
      }
    }
    // Outside conditions (own random stream). Rain is likelier on days the
    // morning exercise was skipped, so the graphs have a link to find.
    let seed4 = 97531;
    const rnd4 = () => ((seed4 = (seed4 * 16807) % 2147483647) / 2147483647);
    for (let d = start; d <= today; d = addDays(d, 1)) {
      const doy = daysBetween(d.slice(0, 4) + '-01-01', d);
      const exDone = state.entries.some((e) => e.taskId === exercise.id && e.date === d && e.outcome === 'success');
      const wet = rnd4() < (exDone ? 0.22 : 0.6);
      const base = 15 + 7 * Math.cos(((doy - 200) / 365) * 2 * Math.PI) + (rnd4() - 0.5) * 6;
      const rain = wet ? Math.round((1 + rnd4() * 14) * 10) / 10 : 0;
      const pollen = Math.round(rnd4() * 60);
      state.env[d] = {
        tMax: Math.round((base + 5 - (wet ? 2 : 0)) * 10) / 10, tMin: Math.round((base - 4) * 10) / 10, rain, rainProb: wet ? 60 + Math.round(rnd4() * 40) : Math.round(rnd4() * 25),
        cloud: wet ? 70 + Math.round(rnd4() * 30) : Math.round(rnd4() * 60), wind: Math.round(8 + rnd4() * 30), gust: Math.round(20 + rnd4() * 40), windDir: Math.round(rnd4() * 360),
        uv: Math.round((wet ? 2 : 4) + rnd4() * 3), daylightH: Math.round((12 + 2.5 * Math.cos(((doy - 172) / 365) * 2 * Math.PI)) * 10) / 10, code: wet ? 61 : 2,
        aqi: Math.round(10 + rnd4() * 35), pm25: Math.round((3 + rnd4() * 15) * 10) / 10, pm10: Math.round((6 + rnd4() * 22) * 10) / 10,
        pollen: { grass: pollen }, pollenLevel: pollen >= 20 ? 3 : pollen >= 5 ? 2 : pollen ? 1 : 0, src: 'sample',
      };
    }
    // Energy, symptoms and area timers (js/body.js), on their own random stream.
    if (window.Body) window.Body.addSample(state, { start, today, exerciseId: exercise.id, sleepId: sleep.id, junkId: junk.id, studyId: study.id });
    // Today so far (the watch keeps adding through the day).
    state.health[today] = { steps: 2140, activeKcal: 128, sleepSec: Math.round(7.4 * 3600), sleepScore: 84, bbHigh: 88, bbLow: 61, modMin: 6, vigMin: 0, src: 'garmin' };
    push(doneTodo, addDays(today, -4), 'success', null);
    doneTodo.done = true;
    doneTodo.doneAt = addDays(today, -4);
    save();
  }

  const Store = {
    // dates
    dateKey, parseKey, addDays, daysBetween, todayKey,
    // tasks
    addTask, updateTask, deleteTask, getTask, listTasks, isDue, startOf,
    // wagers
    wagersFor, lockingTodos, isLocked, dailiesDone, isRewardHidden,
    // unlock chains
    prereqsOf, blockersOf, isTodoLocked, dependentsOf, dependsOn, chainDepth, addChain,
    // daily categories
    CATEGORIES, CATEGORY_IDS, categoryInfo, toCategory, guessCategory,
    // mood
    MOODS, setMood, getMood, moodName, moodMean,
    // parts of the day
    PARTS, PART_IDS, partNow, toPart, partName, getDayParts, getDayPart, dayMean, setDayLevel, setEntryPart, entryParts,
    // health (Garmin) + longevity score
    mergeEnv, getEnv, hasEnv, setWaterQuality, clearEnv,
    HEALTH_FIELDS, mergeHealth, setHealthDay, getHealth, hasHealth, clearHealth, exerciseMin, longevity, longevityTargets,
    // entries
    logEntry, removeEntry, entriesFor, onEntry, undoLast, clearDay, dayStatus,
    // time & amount
    normalizeMeasure, tracksTime, tracksAmount, amountUnit,
    // timers
    startTimer, stopTimer, timerStart,
    // plans
    PRIORITIES, byPriority, priorityScore, missLevel, MISS_MAX, toMin, fromMin, getPlan, setPlan, addBlock, updateBlock, removeBlock, patchBlockSilently,
    // misc
    ready, saveNow, saveQuiet, subscribe, exportJSON, importJSON, resetAll, loadSample, setSetting, getState, replaceState,
  };

  window.Store = Store;

  /*
   * window.Tracker: a small, stable API meant for scripts, a future
   * Google Calendar sync, and AI control. Example in the browser console:
   *   Tracker.addTask({ type: 'todo', title: 'Study for exam', due: '2026-10-20',
   *                     schedule: { time: '10:00', durationMin: 90, location: 'Library' } })
   */
  window.Tracker = {
    addTask,
    updateTask,
    deleteTask,
    listTasks,
    // Daily mood: setMood('2026-10-22', 'Happy') or a level 1-5; null clears.
    setMood,
    getMood,
    // Health numbers for a day (Garmin or typed in), and the longevity score:
    // getHealth('2026-10-22'), longevity('2026-10-22') -> { pct, complete, parts, ... }
    getHealth,
    setHealthDay,
    longevity,
    tasksDueOn: (date) => listTasks().filter((t) => (t.type === 'daily' ? isDue(t, date) : t.type === 'todo' ? !t.done && !isTodoLocked(t.id) : false)),
    log: (taskId, opts) => logEntry(taskId, opts),
    dayStatus: (taskId, date) => dayStatus(getTask(taskId), date || todayKey()),
    getPlan,
    setPlan,
    // Wager a reward on a to-do (pass null to remove). The reward stays
    // locked until the to-do is done.
    wager: (todoId, rewardId) => updateTask(todoId, { wagerRewardId: rewardId || null }),
    isLocked,
    dailiesDone: (date) => dailiesDone(date || todayKey()),
    isRewardHidden,
    // Unlock chains. addChain(['Learner licence', 'Restricted licence', 'Full licence'])
    // makes each step wait on the one before; setAfter(todoId, [ids]) sets
    // what a to-do waits on (all must be done), so chains can branch.
    addChain,
    setAfter: (todoId, ids) => updateTask(todoId, { afterIds: ids || [] }),
    isTodoLocked,
    exportJSON,
  };
})();
