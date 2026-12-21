/*
 * AI assistant: talks to Claude straight from the browser with your own
 * Anthropic API key (Settings). Claude gets a snapshot of your tasks, plans
 * and calendar, and changes things only through the tools below, which call
 * the same Store functions as the buttons do.
 *
 * The key is kept in this browser only, in its own storage slot, and is
 * never included in backups.
 */
(function () {
  'use strict';
  const S = window.Store;

  const SECRET_KEY = 'minimal-tracker-secrets';
  const ENDPOINT = 'https://api.anthropic.com/v1/messages';
  const MODELS = [
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (best plans)' },
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (faster, cheaper)' },
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (fastest, cheapest)' },
  ];
  const MAX_ROUNDS = 12;

  // ---------- key storage ----------
  function getKey() {
    try {
      return (JSON.parse(localStorage.getItem(SECRET_KEY) || '{}').anthropicKey || '').trim();
    } catch (e) {
      return '';
    }
  }
  function setKey(k) {
    try {
      const o = JSON.parse(localStorage.getItem(SECRET_KEY) || '{}');
      if (k) o.anthropicKey = k.trim();
      else delete o.anthropicKey;
      localStorage.setItem(SECRET_KEY, JSON.stringify(o));
    } catch (e) {
      /* ignore */
    }
  }

  // ---------- what Claude is told ----------
  const SYSTEM = `You are the planning assistant inside Equerry, a personal, minimalist app for organising one's life (dailies, optional dailies, to-dos, rewards and a daily mood; no gamification). The person types requests like "add a study session today to prepare for my exam" or "move chores to the evening".

How to work:
- Make changes only with the tools. Each request comes with a fresh <app_state> snapshot; task ids in it are the real ids.
- "Plan" means time blocks on a day. Use plan_day to place, move or reorder tasks. plan_day replaces that whole day's plan, so include every block you want to keep, at its old time if it isn't moving.
- Order the day by priority (high first) and by what makes sense: fixed-time dailies stay at their time, focus work goes in the morning or right after an energising routine like exercise, chores and errands later, buffer of about 10 minutes between blocks. Never overlap a busy calendar event or another block, and stay within working hours unless asked. For today, only plan after the current time.
- When the person asks for something new (a study session, an errand), add it as a task with add_task first (a to-do for one-off things, a daily for repeating ones), set a sensible length in schedule.durationMin and a priority, then place it with plan_day.
- Dailies repeat on set days. Optional dailies (optional: true) are situational things that are not expected every day, like "Taken caffeine" or "Wore sunscreen outside": they are ticked when they happen, never count as missed, and are there to compare in the graphs. Use optional: true when the person wants to track something that just happens sometimes. Don't plan optional dailies into time blocks unless asked. There is no separate "habit" type any more.
- Dailies sit in one of eight areas (category): research, work, chores, diet, fitness, health, finance, creativity, or "" for Other. Always set category when adding a daily (pick the closest area), and use update_task to move a daily to another area when asked. The Graphs page compares effort across areas; the snapshot's area_effort shows each area's share of scheduled dailies done over the last 7 days. When the person asks where they're slacking or what to focus on, use it, and favour neglected areas when planning if it fits.
- Watch data: the snapshot may show a day's sleep, sleep score, steps, active calories and Body Battery from Garmin, and a longevity score (active calories / 350, steps / 3,500, hours slept / 7, each capped at 100% and averaged; 100% = ticked day). Use it when it helps, e.g. lighter plans after poor sleep, or a walk when steps are short. You can't change it.
- Time and amount: any daily, to-do or reward can log time (minutes), an amount with a unit (reps, pages, km), or both on the same entry, e.g. "Push-ups 10 min, 36 reps" or a reward "Read manga 30 min, 30 pages". Set it with track_time / track_amount / amount_unit (and time_target_min / amount_target for dailies) on add_task or update_task, and log numbers with log_done minutes / amount. A daily with targets is done once every target is reached. The snapshot's tracks field shows what each task logs, logged_today what is already in, and time_spent the minutes per task over the last 7 days; use that when asked where time goes.
- Outside conditions: the snapshot's outside field (when a location is set) has the place, season, sun times, a 7-day forecast, today's rain chance by hour, air quality, pollen, and safe-to-fly / safe-to-swim verdicts with good hours. Use it when placing things: outdoor tasks (runs, walks, gardening, flying, swimming) go in dry daylight hours with acceptable air; move them indoors or to a better day when it's wet, very windy, smoky or high pollen, and say so briefly. Verdicts are rules of thumb, not official advice; say that if you rely on one for safety.
- Safety near you: safety_near_you lists natural hazards within the chosen distance (earthquakes, volcanoes, tsunamis, storms, floods, fires, heat, cold and more, from USGS, GDACS, NASA EONET, Smithsonian, NOAA and the forecast), incident headlines from the news for the person's country (GDELT, unverified), and WHO outbreak reports. The outside field also has a safe-to-boat verdict. Use them to warn about or move outdoor plans (no hikes in fire weather, no boating in a gale) and say which source you used; headlines are not confirmed incidents.
- Country: country has the person's country's economy (GDP, growth, inflation, unemployment), HDI, life-evaluation score, leaders and recent law/economy events from the past month. Use it when they ask about their country or when news affects their plans.
- Sky and wildlife: sky_and_wildlife has each planet's distance from Earth and where to look, upcoming planet events (closest/farthest, alignments, parades), comets and close asteroid flybys from NASA JPL, and migrations happening now near the person. Use it when asked about stargazing, planets, comets or wildlife, or to suggest a good night or morning for a sky-watching or birding task.
- Parts of the day: mood, energy and symptoms can be logged separately for the morning (until 11:00), midday (11-17) and evening (after 17), because they change during the day (tired at the start, peppy by evening). Pass part on set_mood / set_body when the person says when ("this morning I was tired, now I'm fine" = two calls, morning Tired and the current part Neutral or Peppy). Without part it is one reading for the whole day and replaces the parts. Each daily tick also records the part of the day it was done (log_done part). The snapshot's days show mood_by_part, energy_by_part, symptoms_by_part and done_by_part; the plain mood / energy is the day average. Use these when planning (e.g. hard focus work in the part of the day the person usually has most energy).
- Mood: from Depressed, Sad, Content, Happy, Euphoric (1-5). Use set_mood when the person tells you how they feel or felt on a day. The snapshot shows each day's mood.
- Body: energy (Tired, Lethargic, Neutral, Peppy, Energetic) and day symptoms (Congested nose, Constipated, Diarrhoea, Headache; ticked = had it that day, leaving a later day unticked = resolved). Use set_body when the person mentions them. The snapshot's days show energy, symptoms and area_timer_min (minutes from the lazy per-area timers on Today, separate from each daily's own time). Take low energy or symptoms into account when planning (lighter load, no hard training with diarrhoea). Not medical advice.
- Money: log_spend records something the person bought (transport like a bus, train, taxi or fuel; eating out; going out / hobbies including games; clothes; toiletries; pharmacy; household; tech; books; gifts; one-off fees) with its cost, or one-off money earned with kind earn, e.g. "bought a game for 20" or "bus into town 2.50". The snapshot's money field has income, costs per month by kind (food comes from the Food page), this week's spending, subscriptions, loans with months left, and savings. Use it when asked about money or what they can afford; don't give regulated financial advice.
- Diary: set_diary writes the day's diary (what happened, in the person's own first-person words) and the medical diary (medical_notes, medicines with dose and time, flag_for_doctor). Use it when the person tells you about their day or says they took a medicine or want to remember something for the doctor; also log mood / energy / symptoms with set_mood / set_body when they mention them. The snapshot's days show diary when there is one. Not medical advice.
- Library: set_library_entry adds or changes a book, film, series, comic, video game or tabletop game on the Library page (title, kind, author / director / developer / designer as creator, status ongoing or completed, rating 1-10, progress / total / unit, started and finished dates, the person's own tags such as Sci-Fi or Isekai, characters (their own tiles with a 1-10 rating; the same character name is shared across entries, so a character can appear in several series or franchises), places / plots they like, and link_to other entries with a note on how they connect, e.g. 1984 and Brave New World). An existing title is updated rather than added twice; tags, characters, places and plots are added to what is there. There is no planning or dropped list: something abandoned stays ongoing (or completed) with a low rating. Only set dates the person gives or that follow from what they say ("just finished it" = today). The snapshot's library field lists entries with ids. Use it for reading or watching suggestions too.
- Contacts: set_contact adds or changes a person on the Contacts page (name, relation such as friend, family, employer, colleague, employee, antagonist, estranged (used to be close, haven't talked in years) or the person's own, job, gender, birthday as YYYY-MM-DD or --MM-DD when the year is unknown, age when no birth year, stats scored 1-10, canon events and achievements as dated items, interests and disinterests as tags, distance apart (neighbour, town, city, state, country, abroad), locations as the person's own place tags (a city, region, campus...), and link_to related contacts with how they relate to each other: friend, family, employer, colleague, employee or antagonist). The person's own card has this_is_the_person; every contact with a relation is linked to that card automatically by it (those links show in related). Each contact has a relationship_score (1-10) = sqrt(nice x useful): nice from kindness, EQ, integrity and the like, useful from usefulness, initiative, reliability and the like plus their skills and licences; the person wants friends who are both, and ranks useful people above ones who only show up. An existing name is updated rather than added twice; stats given are set, others kept; events and achievements are added. relation is the full list and replaces what is there. Only score stats the person gives or clearly describes. Each contact has keep_in_touch: how often to get in touch (suggested from the score, relation and uplift unless the person set it), when they last talked and whether it is due or overdue; use it to suggest who to message or to plan a call, and set last_contact when they say they talked to someone. The snapshot's contacts field lists people with ids, stats and birthdays in the next 30 days (useful for planning gifts or calls).
- Cards: add_cards adds flashcards to a deck on the Cards page (spaced repetition, like Anki). Basic cards have a front (question) and back (answer); basic_reversed also makes the reverse card; cloze cards are one text with deletions like "The {{c1::mitochondria}} is the powerhouse of the cell" (c2, c3... make more cards from the same text; {{c1::answer::hint}} adds a hint). Keep each card to one fact, short and unambiguous, and write the answer the person would be checked on. A deck name with :: makes a subdeck (Spanish::Verbs); reuse existing deck names from the snapshot's cards field, which also lists what's new, learning and due per deck and how many cards were reviewed today. When asked to plan study, use the due counts to size the review block (about 8 cards a minute for reviews, 4 for new ones).
- Links between pages: a daily with ticks_itself (e.g. "Review cards") ticks itself once that deck's cards are done for the day, so don't log it by hand. A task can be outdoors or indoors (outside) with an indoor rain_backup_id; on a wet day plan the backup instead of the outdoor task and say so. A reward's cost is logged as spending when it is claimed (cost on add_task / update_task). Savings goals on the Money page show up as to-dos (savings_goal) that tick themselves when the balance reaches the goal; don't plan them. log_meal records what the person ate (snapshot days show meals, people_seen, reading_min, cards_reviewed and spent); use meals next to energy, symptoms and sleep when asked what food might be behind bad days, and keep food suggestions plant-based. People named in the diary get a canon event on their contact by themselves.
- If a place would help (e.g. studying at a library away from home distractions), put it in the block's location and say so briefly.
- Set priorities with update_task when the person tells you what matters, or when asked to prioritise.
- A to-do can wager a reward (wager_reward_id): the reward can't be claimed until that to-do is done. Use it when the person says things like "I can only have X after I finish Y". Create the reward first if it doesn't exist. Locked rewards show locked_by in the snapshot; don't try to claim them.
- To-dos can unlock in steps (after_ids): a to-do stays locked until every to-do in its after_ids is done. Use add_chain when the person lists steps that happen one after another (e.g. learner licence, restricted licence, full licence); each step waits on the one before. Chains can branch: set the first step's after_ids to a to-do from another chain when it depends on it (e.g. a gliding trial lesson after the restricted licence, to be able to drive there), or use update_task to add a prerequisite later. Locked to-dos show locked_until in the snapshot: don't plan them or log them as done.
- If the request is ambiguous, pick the most reasonable option, do it, and mention the assumption. Don't ask questions you can answer with a sensible default.
- Finish with a short plain-language reply (2 to 5 sentences or a short list): what you added or moved and when. No markdown headings. Times in 24h HH:MM.`;

  const TOOLS = [
    {
      name: 'add_task',
      description: 'Create a daily (set optional: true for situational ones), to-do or reward. Returns the new task with its id, which you can use in plan_day straight away.',
      input_schema: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['daily', 'todo', 'reward'] },
          optional: { type: 'boolean', description: 'Dailies only. Situational item, ticked when it happens and never counted as missed (e.g. "Taken caffeine").' },
          category: { type: 'string', enum: ['research', 'work', 'chores', 'diet', 'fitness', 'health', 'finance', 'creativity', ''], description: 'Dailies only. The area it belongs to; "" = Other.' },
          title: { type: 'string' },
          notes: { type: 'string' },
          priority: { type: 'string', enum: ['high', 'normal', 'low'] },
          due: { type: 'string', description: 'To-dos only. YYYY-MM-DD.' },
          repeat_days: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, description: 'Dailies only. Weekdays it repeats on, 0 = Sunday.' },
          repeat_every_days: { type: 'array', items: { type: 'integer', minimum: 1 }, description: 'Dailies only, instead of repeat_days. [14] = every 14 days; several numbers are gaps that cycle, e.g. a medicine course [1, 14, 28].' },
          start_date: { type: 'string', description: 'Dailies only. YYYY-MM-DD the schedule counts from; can be in the past (e.g. when a course was started).' },
          link: { type: 'string', description: 'Dailies only. A web or chrome-extension:// page shown as a button on the daily.' },
          schedule: {
            type: 'object',
            properties: {
              time: { type: 'string', description: 'Usual time of day HH:MM, or empty' },
              durationMin: { type: 'integer' },
              location: { type: 'string' },
            },
          },
          track_time: { type: 'boolean', description: 'Log minutes each time it is done (adds a timer). Works for dailies, to-dos and rewards.' },
          time_target_min: { type: ['number', 'null'], description: 'Dailies only. Minutes per day that count as done.' },
          track_amount: { type: 'boolean', description: 'Log an amount each time (e.g. reps, pages, km). Can be on together with track_time.' },
          amount_unit: { type: 'string', description: 'Unit for the amount, e.g. "reps", "pages".' },
          amount_target: { type: ['number', 'null'], description: 'Dailies only. Amount per day that counts as done.' },
          wager_reward_id: { type: 'string', description: 'To-dos only. Id of a reward that stays locked until this to-do is done.' },
          after_ids: { type: 'array', items: { type: 'string' }, description: 'To-dos only. Ids of to-dos that must all be done before this one unlocks.' },
          outside: { type: 'string', enum: ['outdoors', 'indoors', 'guess'], description: 'Dailies and to-dos. Outdoors tasks are planned in good-weather slots; guess = from the title.' },
          rain_backup_id: { type: ['string', 'null'], description: 'Dailies and to-dos. Id of an indoor task to do instead when it rains all day.' },
          cost: { type: ['number', 'null'], description: 'Rewards only. What claiming it costs; logged as spending on the Money page each time.' },
          cost_kind: { type: 'string', enum: ['transport', 'food', 'fun', 'clothes', 'care', 'health', 'home', 'tech', 'learning', 'gifts', 'bills', 'other'], description: 'Rewards only. Spending kind for the cost (default fun).' },
          ticks_itself: { type: ['string', 'null'], description: 'Dailies only. "all" = ticks itself once every deck\'s cards are done for the day, or a deck name; null = off.' },
        },
        required: ['type', 'title'],
      },
    },
    {
      name: 'add_chain',
      description: 'Create several to-dos that unlock one after another: step 2 stays locked until step 1 is done, and so on. Returns the new to-dos with their ids.',
      input_schema: {
        type: 'object',
        properties: {
          steps: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                notes: { type: 'string' },
                due: { type: 'string', description: 'YYYY-MM-DD, optional' },
                schedule: { type: 'object', properties: { time: { type: 'string' }, durationMin: { type: 'integer' }, location: { type: 'string' } } },
                extra_after_ids: { type: 'array', items: { type: 'string' }, description: 'Other to-dos this step also waits on (for branches that join).' },
              },
              required: ['title'],
            },
          },
          after_ids: { type: 'array', items: { type: 'string' }, description: 'Ids of existing to-dos the first step waits on, if any.' },
          priority: { type: 'string', enum: ['high', 'normal', 'low'] },
        },
        required: ['steps'],
      },
    },
    {
      name: 'update_task',
      description: 'Change an existing task: title, notes, priority, due date, usual time/length/place, wagered reward, what a to-do waits on (after_ids), whether it logs time and/or an amount, or archive it.',
      input_schema: {
        type: 'object',
        properties: {
          task_id: { type: 'string' },
          title: { type: 'string' },
          notes: { type: 'string' },
          priority: { type: 'string', enum: ['high', 'normal', 'low'] },
          due: { type: ['string', 'null'] },
          schedule: { type: 'object', properties: { time: { type: 'string' }, durationMin: { type: 'integer' }, location: { type: 'string' } } },
          archived: { type: 'boolean' },
          link: { type: 'string', description: 'Dailies only. Page opened from a button on the daily; empty removes it.' },
          track_time: { type: 'boolean', description: 'Log minutes each time it is done (adds a timer). Works for dailies, to-dos and rewards.' },
          time_target_min: { type: ['number', 'null'], description: 'Dailies only. Minutes per day that count as done.' },
          track_amount: { type: 'boolean', description: 'Log an amount each time (e.g. reps, pages, km). Can be on together with track_time.' },
          amount_unit: { type: 'string', description: 'Unit for the amount, e.g. "reps", "pages".' },
          amount_target: { type: ['number', 'null'], description: 'Dailies only. Amount per day that counts as done.' },
          optional: { type: 'boolean', description: 'Dailies only. true = situational (never missed), false = back on its repeat days.' },
          category: { type: 'string', enum: ['research', 'work', 'chores', 'diet', 'fitness', 'health', 'finance', 'creativity', ''], description: 'Dailies only. Moves it to this area; "" = Other.' },
          repeat_days: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, description: 'Dailies only. Weekdays it repeats on, 0 = Sunday.' },
          repeat_every_days: { type: 'array', items: { type: 'integer', minimum: 1 }, description: 'Dailies only, instead of repeat_days. [14] = every 14 days; several numbers are gaps that cycle, e.g. a medicine course [1, 14, 28].' },
          start_date: { type: 'string', description: 'Dailies only. YYYY-MM-DD the schedule counts from; can be in the past (e.g. when a course was started).' },
          wager_reward_id: { type: ['string', 'null'], description: 'To-dos only. Reward id to lock until this to-do is done, or null to remove the wager.' },
          after_ids: { type: ['array', 'null'], items: { type: 'string' }, description: 'To-dos only. Replaces the list of to-dos that must be done before this one unlocks; [] or null removes them.' },
          outside: { type: 'string', enum: ['outdoors', 'indoors', 'guess'], description: 'Dailies and to-dos. Outdoors tasks are planned in good-weather slots; guess = from the title.' },
          rain_backup_id: { type: ['string', 'null'], description: 'Dailies and to-dos. Id of an indoor task to do instead when it rains all day.' },
          cost: { type: ['number', 'null'], description: 'Rewards only. What claiming it costs; logged as spending on the Money page each time.' },
          cost_kind: { type: 'string', enum: ['transport', 'food', 'fun', 'clothes', 'care', 'health', 'home', 'tech', 'learning', 'gifts', 'bills', 'other'], description: 'Rewards only. Spending kind for the cost (default fun).' },
          ticks_itself: { type: ['string', 'null'], description: 'Dailies only. "all" = ticks itself once every deck\'s cards are done for the day, or a deck name; null = off.' },
        },
        required: ['task_id'],
      },
    },
    {
      name: 'plan_day',
      description: "Set the full plan (ordered time blocks) for one date. Replaces that date's existing blocks, so include the ones to keep. Blocks for the same task keep their calendar event and are just moved.",
      input_schema: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD' },
          blocks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                task_id: { type: 'string' },
                start: { type: 'string', description: 'HH:MM' },
                end: { type: 'string', description: 'HH:MM' },
                location: { type: 'string' },
                note: { type: 'string', description: 'Short tip shown on the block, optional' },
              },
              required: ['task_id', 'start', 'end'],
            },
          },
        },
        required: ['date', 'blocks'],
      },
    },
    {
      name: 'log_done',
      description: 'Mark a daily or to-do as done (or log progress), or claim a reward, for a date, when the person says they did it. Pass minutes and/or amount when they say how long or how much ("push-ups, 10 minutes, 36 reps"). Each call adds to that day.',
      input_schema: {
        type: 'object',
        properties: {
          task_id: { type: 'string' },
          date: { type: 'string' },
          minutes: { type: 'number', description: 'Time spent, in minutes.' },
          amount: { type: 'number', description: "Amount done, in the task's unit (e.g. 36 reps, 30 pages)." },
          part: { type: 'string', enum: ['morning', 'midday', 'evening'], description: 'When in the day it was done, if the person says ("this morning", "after lunch", "tonight"). Left out: now for today.' },
        },
        required: ['task_id'],
      },
    },
    {
      name: 'set_mood',
      description: 'Set (or clear) the mood for a date, for one part of the day (morning, midday, evening) or the whole day.',
      input_schema: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD, default today' },
          mood: { type: 'string', enum: ['Depressed', 'Sad', 'Content', 'Happy', 'Euphoric', 'clear'], description: '"clear" removes it' },
          part: { type: 'string', enum: ['morning', 'midday', 'evening'], description: 'Part of the day (morning until 11:00, midday 11-17, evening after). Leave out to log it for the whole day.' },
        },
        required: ['mood'],
      },
    },
    {
      name: 'set_body',
      description: 'Set energy and/or tick or untick symptoms for a date, for one part of the day (morning, midday, evening) or the whole day. Untick for the whole day = resolved.',
      input_schema: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD, default today' },
          energy: { type: 'string', enum: ['Tired', 'Lethargic', 'Neutral', 'Peppy', 'Energetic', 'clear'] },
          part: { type: 'string', enum: ['morning', 'midday', 'evening'], description: 'Part of the day (morning until 11:00, midday 11-17, evening after). Leave out to log it for the whole day.' },
          symptoms: { type: 'object', description: 'e.g. {"congested": true, "diarrhoea": false}. Keys: congested, constipated, diarrhoea, headache.', additionalProperties: { type: 'boolean' } },
        },
      },
    },
    {
      name: 'set_diary',
      description: 'Write in the diary for a date: what happened that day, and/or the medical diary (own notes, medicines taken, flag to bring up with a doctor). Text is added to what is there unless replace is true.',
      input_schema: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD, default today' },
          text: { type: 'string', description: 'What happened, in the person\'s words (first person).' },
          medical_notes: { type: 'string', description: 'Medical notes: symptoms in their words, what helped, side effects, appointments.' },
          medicines: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, dose: { type: 'string' }, time: { type: 'string', description: 'HH:MM' } }, required: ['name'] } },
          flag_for_doctor: { type: 'boolean' },
          replace: { type: 'boolean', description: 'true replaces text / medical_notes instead of adding to them' },
        },
      },
    },
    {
      name: 'log_meal',
      description: 'Record something the person ate (Food page → Meals). A recipe name links it to that recipe and its ingredients.',
      input_schema: {
        type: 'object',
        properties: {
          what: { type: 'string', description: 'Recipe name or what they ate, e.g. "lentil soup, bread"' },
          meal: { type: 'string', enum: ['breakfast', 'lunch', 'dinner', 'snack'] },
          date: { type: 'string', description: 'YYYY-MM-DD, default today' },
        },
        required: ['what'],
      },
    },
    {
      name: 'log_spend',
      description: 'Log money on the Money page: something bought (a trip, a game, eating out, clothes, toiletries...) or, with kind earn, one-off money earned.',
      input_schema: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['transport', 'food', 'fun', 'clothes', 'care', 'health', 'home', 'tech', 'learning', 'gifts', 'bills', 'other', 'earn', 'saved'], description: 'saved = money placed in savings (added to the only savings pot if there is one); food = eating out / snacks (the food shop comes from the Food page); fun = going out / hobbies, including games; care = toiletries and personal care; bills = one-off bills or fees; earn = one-off money earned (money in)' },
          what: { type: 'string' },
          amount: { type: 'number', description: 'Cost in the person\'s currency' },
          date: { type: 'string', description: 'YYYY-MM-DD, default today' },
        },
        required: ['kind', 'amount'],
      },
    },
    {
      name: 'set_library_entry',
      description: 'Add a book, film, series, comic, video game or tabletop game to the Library page, or change one (by id, or by exact title). Tags, characters, places and plots are added to what is there. A character with the same name as one already in the library is linked, not duplicated.',
      input_schema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Existing entry id from the snapshot, to change it' },
          title: { type: 'string' },
          kind: { type: 'string', enum: ['book', 'movie', 'series', 'comic', 'videogame', 'tabletop', 'other'], description: 'comic includes manga; tabletop = board, card and tabletop role-playing games' },
          creator: { type: 'string', description: 'Author, director, developer or designer' },
          year: { type: 'number', description: 'Year released' },
          status: { type: 'string', enum: ['ongoing', 'completed'] },
          rating: { type: 'number', description: '1 to 10, or 0 to clear' },
          progress: { type: 'number', description: 'How far they are, e.g. page 120' },
          total: { type: 'number', description: 'Total length, e.g. 328 pages' },
          unit: { type: 'string', enum: ['pages', 'chapters', 'volumes', 'episodes', 'seasons', 'min', 'hours', 'sessions', '%'] },
          started: { type: 'string', description: 'YYYY-MM-DD' },
          finished: { type: 'string', description: 'YYYY-MM-DD' },
          tags: { type: 'array', items: { type: 'string' }, description: 'The person\'s own categories, e.g. Sci-Fi, Isekai. Reuse existing tag names from the snapshot.' },
          characters: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, rating: { type: 'number', description: '1 to 10' }, note: { type: 'string', description: 'Why they like them' }, tags: { type: 'array', items: { type: 'string' }, description: 'Character tags, e.g. Protagonist, Side character, Royalty. Reuse names from the snapshot\'s character_tags.' } }, required: ['name'] }, description: 'Characters in it that they like' },
          places: { type: 'array', items: { type: 'string' }, description: 'Places they like, "Name — why"' },
          plots: { type: 'array', items: { type: 'string' }, description: 'Plots or moments they like, "Name — why"' },
          notes: { type: 'string' },
          cover_url: { type: 'string', description: 'Only if the person gives an image address' },
          link_to: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, id: { type: 'string' }, note: { type: 'string', description: 'How they connect' } } }, description: 'Other library entries to link with (two-way). They must already exist; add them first.' },
        },
      },
    },
    {
      name: 'add_cards',
      description: 'Add flashcards to a deck on the Cards page. The deck is made if it does not exist.',
      input_schema: {
        type: 'object',
        properties: {
          deck: { type: 'string', description: 'Deck name; "Parent::Child" for a subdeck' },
          note_type: { type: 'string', description: 'basic, basic_reversed, type_in, cloze, or the exact name of one of the person\'s note types. Default basic (cloze when cards have text).' },
          tags: { type: 'array', items: { type: 'string' }, description: 'Tags for every card, no spaces inside a tag' },
          cards: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                front: { type: 'string', description: 'Question (basic types)' },
                back: { type: 'string', description: 'Answer (basic types)' },
                text: { type: 'string', description: 'Cloze text with {{c1::...}} deletions' },
                extra: { type: 'string', description: 'Extra shown on the back of a cloze card' },
                fields: { type: 'object', description: 'For the person\'s own note types: field name -> text' },
                tags: { type: 'array', items: { type: 'string' } },
              },
            },
          },
        },
        required: ['deck', 'cards'],
      },
    },
    {
      name: 'set_contact',
      description: 'Add a person to the Contacts page, or change one (by id, or by exact name). Stats given are set (0 clears one); canon events and achievements are added to what is there.',
      input_schema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Existing contact id from the snapshot, to change them' },
          name: { type: 'string' },
          relation: { type: 'array', items: { type: 'string' }, description: 'friend, family, employer, colleague, employee, antagonist, estranged, or the person\'s own relation names. The full list; replaces what is there.' },
          job: { type: 'string' },
          gender: { type: 'string' },
          birthday: { type: 'string', description: 'YYYY-MM-DD, or --MM-DD when the year is unknown' },
          age: { type: 'number', description: 'Only when the birth year is unknown' },
          stats: { type: 'object', description: 'Scores 1-10 (0 clears). eq = emotional intelligence, openness = open-mindedness.', properties: { kindness: { type: 'number' }, usefulness: { type: 'number' }, attraction: { type: 'number' }, sociability: { type: 'number' }, intelligence: { type: 'number' }, eq: { type: 'number' }, initiative: { type: 'number' }, wealth: { type: 'number' }, whimsy: { type: 'number' }, integrity: { type: 'number' }, curiosity: { type: 'number' }, resilience: { type: 'number' }, openness: { type: 'number' }, reliability: { type: 'number' } } },
          canon_events: { type: 'array', items: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD, YYYY-MM or YYYY' }, text: { type: 'string' } }, required: ['text'] }, description: 'Defining moments in their life' },
          achievements: { type: 'array', items: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD, YYYY-MM or YYYY' }, text: { type: 'string' } }, required: ['text'] } },
          emails: { type: 'array', items: { type: 'string' } },
          phones: { type: 'array', items: { type: 'string' } },
          notes: { type: 'string' },
          socials: { type: 'array', items: { type: 'string' }, description: 'Social links to add: a profile or chat link, or platform: handle (discord, instagram, whatsapp, telegram, messenger, x, snapchat, reddit, bluesky, linkedin, signal, steam, email)' },
          last_contact: { type: 'string', description: 'YYYY-MM-DD the person last talked to them (today when they say they just called, met or messaged)' },
          keep_in_touch_days: { type: ['number', 'null'], description: 'Only when the person sets it: days between contacts (7, 14, 30, 60, 90, 180, 365), 0 = no need, null = back to the suggested one' },
          locations: { type: 'array', items: { type: 'string' }, description: 'Place tags for where they live or are found, like Berlin, Bavaria or Uni campus. Replaces the list.' },
          skills: { type: 'array', items: { type: 'string' }, description: 'Useful skills and licences, as short tags (reuse snapshot skill_tags): e.g. Pilot licence, Research math papers, Cosplay making, Up for travel, Driving licence. Added to what is there; each lifts their useful score.' },
          distance: { type: 'string', enum: ['neighbour', 'town', 'city', 'state', 'country', 'abroad'], description: 'How far they live from the person: neighbour, same town, same city, same state, same country, or another country (abroad)' },
          interests: { type: 'array', items: { type: 'string' }, description: 'Things they are into, as short tags (reuse names from the snapshot interest_tags). Added to what is there.' },
          disinterests: { type: 'array', items: { type: 'string' }, description: 'Things they are not into / dislike, as tags. Added to what is there.' },
          link_to: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, id: { type: 'string' }, relation: { type: 'string', description: 'What the OTHER contact is to this one: friend, family, employer, colleague, employee, antagonist, or an own relation name. Employer/employee flip on the other side.' }, note: { type: 'string', description: 'Optional detail, e.g. sister' } } }, description: 'How this contact relates to other contacts (between them, not to the person). Two-way. They must already exist; add them first.' },
        },
      },
    },
    {
      name: 'get_day',
      description: 'Read the plan and Google Calendar events for a date outside the 7 days in the snapshot.',
      input_schema: { type: 'object', properties: { date: { type: 'string' } }, required: ['date'] },
    },
  ];

  // ---------- snapshot ----------
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function taskSummary(t, today) {
    const o = { id: t.id, type: t.type, title: t.title, priority: t.priority };
    if (t.notes) o.notes = t.notes;
    if (t.type === 'daily') o.category = t.category || 'other';
    if (t.type === 'daily' && t.optional) {
      o.optional = true;
      o.today = S.dayStatus(t, today).status === 'success' ? 'ticked' : 'not ticked';
    } else if (t.type === 'daily') {
      o.repeats = t.repeat.kind === 'interval' ? (t.repeat.gaps ? `gaps of ${t.repeat.gaps.join(', ')} days, cycling` : `every ${t.repeat.every} days`) : t.repeat.days.length === 7 ? 'every day' : t.repeat.days.map((d) => WD[d]).join(',');
      if (t.start) o.start_date = t.start;
      if (t.link) o.link = t.link;
      o.today = S.isDue(t, today) ? S.dayStatus(t, today).status : 'not scheduled today';
      const miss = S.missLevel(t, today);
      if (miss) o.missed_level = `${miss}/${S.MISS_MAX} (missed a lot lately, treat as higher priority)`;
    }
    if (t.type === 'todo') {
      if (t.due) o.due = t.due;
      o.done = t.done;
      if (t.wagerRewardId) o.wager_reward_id = t.wagerRewardId;
      if (t.afterIds && t.afterIds.length) o.after_ids = t.afterIds;
      const bl = t.done ? [] : S.blockersOf(t.id);
      if (bl.length) o.locked_until = bl.map((x) => x.id);
    }
    if (t.type === 'reward') {
      const locks = S.lockingTodos(t.id);
      if (locks.length) o.locked_by = locks.map((x) => x.id);
      if (S.isRewardHidden(t.id)) o.hidden_until_dailies_done = true;
    }
    if (t.where) o.outside = t.where === 'out' ? 'outdoors' : 'indoors';
    if (t.rainBackupId) o.rain_backup_id = t.rainBackupId;
    if (t.type === 'reward' && t.money) o.cost = t.money.amount;
    if (t.savingsPot) o.savings_goal = true;
    const ac = window.Links ? Links.autoCards(t) : null;
    if (ac) o.ticks_itself = ac === '*' ? 'when all cards are done' : `when deck ${ac} is done`;
    const sc = {};
    if (t.schedule.time) sc.time = t.schedule.time;
    if (t.schedule.durationMin) sc.durationMin = t.schedule.durationMin;
    if (t.schedule.location) sc.location = t.schedule.location;
    if (Object.keys(sc).length) o.schedule = sc;
    const m = t.measure;
    if (m.kind !== 'none') {
      const tr = [];
      if (m.time) tr.push(`minutes${m.timeTarget ? ' (target ' + m.timeTarget + ')' : ''}`);
      if (m.amount) tr.push(`${m.unit || 'amount'}${m.amountTarget ? ' (target ' + m.amountTarget + ')' : ''}`);
      o.tracks = tr.join(' + ');
      const i = S.dayStatus(t, today);
      const got = [];
      if (m.time && i.minutes) got.push(`${i.minutes} min`);
      if (m.amount && i.amount) got.push(`${i.amount} ${m.unit}`);
      if (got.length) o.logged_today = got.join(', ');
    }
    return o;
  }

  function blockSummary(b) {
    const t = S.getTask(b.taskId);
    const o = { task_id: b.taskId, title: t ? t.title : '(deleted)', start: b.start, end: b.end };
    if (b.location) o.location = b.location;
    if (b.note) o.note = b.note;
    return o;
  }

  async function dayInfo(date) {
    const info = { date, weekday: WD[S.parseKey(date).getDay()], plan: S.getPlan(date).map(blockSummary) };
    const mood = S.getMood(date);
    if (mood) info.mood = S.moodName(mood);
    const mp = S.getDayParts('mood', date);
    if (Object.keys(mp).length) {
      info.mood_by_part = {};
      S.PART_IDS.forEach((p) => mp[p] && (info.mood_by_part[p] = S.moodName(mp[p])));
    }
    // Which dailies were done in which part of the day.
    const byPart = {};
    S.getState().entries.forEach((e) => {
      if (e.date !== date || e.outcome !== 'success' || !e.part) return;
      const t = S.getTask(e.taskId);
      if (!t || t.type !== 'daily') return;
      (byPart[e.part] = byPart[e.part] || []).includes(t.title) || byPart[e.part].push(t.title);
    });
    if (Object.keys(byPart).length) info.done_by_part = byPart;
    if (window.Body) Object.assign(info, Body.dayForAI(date));
    if (window.Diary && Diary.dayForAI(date)) info.diary = Diary.dayForAI(date);
    if (window.Links) Object.assign(info, Links.dayForAI(date));
    // Watch data (Garmin) and the longevity day score, so plans can take sleep and energy into account.
    const h = S.getHealth(date), L = S.longevity(date);
    if (h) {
      info.watch = {};
      if (h.sleepSec != null) info.watch.hours_slept = Math.round((h.sleepSec / 3600) * 10) / 10;
      ['sleepScore', 'steps', 'activeKcal', 'bbHigh', 'bbLow'].forEach((k) => h[k] != null && (info.watch[{ sleepScore: 'sleep_score', steps: 'steps', activeKcal: 'active_kcal', bbHigh: 'body_battery_high', bbLow: 'body_battery_low' }[k]] = h[k]));
    }
    const env = S.getEnv(date);
    if (env && env.tMax != null && date <= S.todayKey()) info.weather = `${env.tMin}-${env.tMax}°C, rain ${env.rain} mm, wind ${env.wind} km/h${env.aqi != null ? ', EU AQI ' + env.aqi : ''}${env.water ? ', water quality ' + env.water.level : ''}`;
    if (L) info.longevity = `${L.pct}%${L.complete ? ' (ticked)' : ''}: active kcal ${Math.round(L.parts.kcal * 100)}%, steps ${Math.round(L.parts.steps * 100)}%, sleep ${Math.round(L.parts.sleep * 100)}%`;
    if (window.GCal && GCal.status() === 'connected') {
      try {
        const ev = await GCal.eventsOn(date);
        info.calendar = ev.filter((e) => !e.ours).map((e) => (e.allDay ? { allDay: true, title: e.title, calendar: e.calName } : { start: e.start, end: e.end, title: e.title, calendar: e.calName, location: e.location || undefined, busy: !e.free }));
      } catch (e) {
        info.calendar = 'could not read: ' + e.message;
      }
    }
    return info;
  }

  // Last 7 days per area: share of scheduled dailies done, and how many things were done.
  function areaEffortSummary(today) {
    if (!window.Stats) return undefined;
    const keys = [];
    for (let i = 7; i >= 1; i--) keys.push(S.addDays(today, -i));
    const out = {};
    Stats.areaEffort(keys).forEach((r) => {
      out[r.cat || 'other'] = r.count ? { dailies: r.count, done_rate: r.rate == null ? null : Math.round(r.rate * 100) + '%', done: Math.round(r.done * 10) / 10 } : 'no dailies';
    });
    return out;
  }

  // Last 7 days: minutes logged per task, and per area.
  function timeSpentSummary(today) {
    if (!window.Stats) return undefined;
    const keys = [];
    for (let i = 6; i >= 0; i--) keys.push(S.addDays(today, -i));
    const out = { by_task: {}, by_area: {} };
    Stats.timeSpent(keys, 'task').filter((g) => g.total).sort((a, b) => b.total - a.total).forEach((g) => (out.by_task[g.title] = g.total + ' min'));
    Stats.timeSpent(keys, 'area').filter((g) => g.total).sort((a, b) => b.total - a.total).forEach((g) => (out.by_area[g.title] = g.total + ' min'));
    return Object.keys(out.by_task).length ? out : 'no time logged in the last 7 days';
  }

  async function snapshot(viewDate) {
    const today = S.todayKey();
    const now = new Date();
    const st = S.getState().settings;
    const days = [];
    const first = viewDate < today ? viewDate : today;
    for (let i = 0; i < 7; i++) days.push(await dayInfo(S.addDays(first, i)));
    if (viewDate > S.addDays(first, 6)) days.push(await dayInfo(viewDate));
    const gstat = window.GCal ? GCal.status() : 'not-set-up';
    return {
      now: `${WD[now.getDay()]} ${today} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      day_on_screen: viewDate,
      working_hours: `${st.dayStart || '07:00'}-${st.dayEnd || '22:00'}`,
      google_calendar: gstat === 'connected' ? 'connected (busy events listed per day)' : 'not connected (plan around the existing blocks only)',
      tasks: S.listTasks().map((t) => taskSummary(t, today)),
      area_effort: areaEffortSummary(today),
      time_spent: timeSpentSummary(today),
      outside: window.Env ? Env.summaryForAI() : undefined,
      sky_and_wildlife: window.Sky ? Sky.summaryForAI() : undefined,
      country: window.Country ? Country.summaryForAI() : undefined,
      safety_near_you: window.Alerts ? Alerts.summaryForAI() : undefined,
      latest_in_the_world: window.World ? World.summaryForAI() : undefined,
      money: window.Money ? Money.snapshot() : undefined,
      food: window.Food && Food.snapshot ? Food.snapshot() : undefined,
      reader: window.Reader ? Reader.summaryForAI() : undefined,
      instagram_likes: window.Likes ? Likes.summaryForAI() : undefined,
      youtube_likes: window.YtLikes ? YtLikes.summaryForAI() : undefined,
      library: window.Library ? Library.summaryForAI() : undefined,
      contacts: window.Contacts ? Contacts.summaryForAI() : undefined,
      cards: window.Cards ? Cards.summaryForAI() : undefined,
      days,
    };
  }

  // ---------- running the tools ----------
  const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');

  function checkWager(type, rewardId) {
    if (!rewardId) return null;
    if (type !== 'todo') throw new Error('Only to-dos can wager a reward.');
    const r = S.getTask(rewardId);
    if (!r || r.type !== 'reward') throw new Error('No reward with id ' + rewardId);
    return r.id;
  }

  // track_* fields -> a measure patch (null = nothing asked). Older track_minutes still works.
  function measureFrom(input, current, type) {
    const keys = ['track_time', 'time_target_min', 'track_amount', 'amount_unit', 'amount_target', 'track_minutes'];
    if (!keys.some((k) => input[k] !== undefined)) return null;
    const m = Object.assign({ time: false, amount: false, unit: '', timeTarget: null, amountTarget: null }, current || {});
    const out = { time: m.time, amount: m.amount, unit: m.unit, timeTarget: m.timeTarget, amountTarget: m.amountTarget };
    if (input.track_minutes !== undefined) out.time = !!input.track_minutes;
    if (input.track_time !== undefined) out.time = !!input.track_time;
    if (input.track_amount !== undefined) out.amount = !!input.track_amount;
    if (input.amount_unit !== undefined) {
      out.unit = input.amount_unit || '';
      if (input.track_amount === undefined && out.unit) out.amount = true;
    }
    if (input.time_target_min !== undefined) {
      out.timeTarget = input.time_target_min;
      if (input.track_time === undefined && input.time_target_min) out.time = true;
    }
    if (input.amount_target !== undefined) {
      out.amountTarget = input.amount_target;
      if (input.track_amount === undefined && input.amount_target) out.amount = true;
    }
    if (!out.amount) out.unit = '';
    else if (!m.amount && out.unit === 'min') out.unit = '';
    return out;
  }

  // outside / rain_backup_id / cost / ticks_itself -> task fields
  function linkFields(input, type, cur) {
    const o = {};
    if (input.outside !== undefined && type !== 'reward') o.where = input.outside === 'outdoors' ? 'out' : input.outside === 'indoors' ? 'in' : null;
    if (input.rain_backup_id !== undefined && type !== 'reward') {
      if (input.rain_backup_id && !S.getTask(input.rain_backup_id)) throw new Error('No task with id ' + input.rain_backup_id);
      o.rainBackupId = input.rain_backup_id || null;
    }
    if ((input.cost !== undefined || input.cost_kind !== undefined) && type === 'reward') {
      const amount = input.cost !== undefined ? Number(input.cost) : cur && cur.money ? cur.money.amount : 0;
      o.money = amount > 0 ? { type: 'spend', cat: input.cost_kind || (cur && cur.money && cur.money.cat) || 'fun', amount } : null;
    }
    if (input.ticks_itself !== undefined && type === 'daily') o.auto = input.ticks_itself ? { cards: input.ticks_itself === 'all' ? '*' : String(input.ticks_itself) } : null;
    return o;
  }

  // repeat_every_days / start_date -> { repeat, start } for a daily.
  function intervalFrom(input) {
    const out = {};
    const gaps = (input.repeat_every_days || []).map(Number).filter((n) => n >= 1);
    if (gaps.length) out.repeat = Object.assign({ kind: 'interval', days: [0, 1, 2, 3, 4, 5, 6], every: gaps[0] }, gaps.length > 1 ? { gaps } : {});
    if (input.start_date !== undefined) out.start = isDate(input.start_date) ? input.start_date : '';
    return out;
  }

  function runTool(name, input, ctx) {
    switch (name) {
      case 'add_task': {
        // Older wording: a "habit" is now an optional daily.
        if (input.type === 'habit') input = Object.assign({}, input, { type: 'daily', optional: true });
        const data = { type: input.type, title: input.title, notes: input.notes || '', priority: input.priority || 'normal' };
        if (input.type === 'daily' && input.optional) data.optional = true;
        if (input.type === 'daily' && input.category !== undefined) data.category = S.toCategory(input.category);
        if (input.type === 'todo' && isDate(input.due)) data.due = input.due;
        if (input.type === 'daily' && Array.isArray(input.repeat_days) && input.repeat_days.length) data.repeat = { kind: 'weekly', days: input.repeat_days };
        if (input.type === 'daily') Object.assign(data, intervalFrom(input));
        if (input.type === 'daily' && input.link) data.link = input.link;
        if (input.schedule) data.schedule = { time: input.schedule.time || '', durationMin: input.schedule.durationMin || null, location: input.schedule.location || '' };
        const ms = measureFrom(input, null, input.type);
        if (ms) data.measure = ms;
        if (input.wager_reward_id) data.wagerRewardId = checkWager(input.type, input.wager_reward_id);
        if (input.type === 'todo' && Array.isArray(input.after_ids)) data.afterIds = input.after_ids;
        Object.assign(data, linkFields(input, input.type));
        const t = S.addTask(data);
        const wr = t.wagerRewardId ? S.getTask(t.wagerRewardId) : null;
        ctx.changes.push(`Added ${t.type === 'todo' ? 'to-do' : t.optional ? 'optional daily' : t.type} “${t.title}”${t.type === 'daily' ? ` in ${S.categoryInfo(t.category).name}` : ''}${wr ? ` (unlocks “${wr.title}”)` : ''}`);
        return taskSummary(t, S.todayKey());
      }
      case 'update_task': {
        const t = S.getTask(input.task_id);
        if (!t) throw new Error('No task with id ' + input.task_id);
        const patch = {};
        ['title', 'notes', 'priority', 'archived', 'link'].forEach((k) => input[k] !== undefined && (patch[k] = input[k]));
        if (input.due !== undefined) patch.due = isDate(input.due) ? input.due : null;
        if (input.schedule) patch.schedule = Object.assign({}, t.schedule, input.schedule);
        const ms = measureFrom(input, t.measure, t.type);
        if (ms) patch.measure = ms;
        if (input.optional !== undefined || input.repeat_days !== undefined || input.category !== undefined) {
          if (t.type !== 'daily') throw new Error('Only dailies can be optional, repeat on days or sit in an area.');
          if (input.category !== undefined) patch.category = S.toCategory(input.category);
          if (input.optional !== undefined) patch.optional = !!input.optional;
          if (Array.isArray(input.repeat_days) && input.repeat_days.length) patch.repeat = { kind: 'weekly', days: input.repeat_days, every: 1 };
        }
        if (input.repeat_every_days !== undefined || input.start_date !== undefined) {
          if (t.type !== 'daily') throw new Error('Only dailies repeat or have a start date.');
          Object.assign(patch, intervalFrom(input));
        }
        if (input.wager_reward_id !== undefined) patch.wagerRewardId = checkWager(t.type, input.wager_reward_id);
        if (input.after_ids !== undefined) {
          if (t.type !== 'todo') throw new Error('Only to-dos can wait on other to-dos.');
          patch.afterIds = input.after_ids || [];
        }
        Object.assign(patch, linkFields(input, t.type, t));
        const u = S.updateTask(t.id, patch);
        const wagerText = () => {
          const r = u.wagerRewardId ? S.getTask(u.wagerRewardId) : null;
          return r ? `wagers “${r.title}”` : 'wager removed';
        };
        const what = Object.keys(patch).map((k) => (k === 'priority' ? `priority → ${u.priority}` : k === 'archived' ? (u.archived ? 'archived' : 'restored') : k === 'optional' ? (u.optional ? 'now optional' : 'back on its schedule') : k === 'repeat' ? 'repeat days' : k === 'category' ? `area → ${S.categoryInfo(u.category).name}` : k === 'measure' ? trackText(u) : k === 'wagerRewardId' ? wagerText() : k === 'afterIds' ? (u.afterIds.length ? `unlocks after ${u.afterIds.map((x) => `“${(S.getTask(x) || {}).title}”`).join(' + ')}` : 'no longer waits on anything') : k)).join(', ');
        ctx.changes.push(`Updated “${u.title}” (${what})`);
        return taskSummary(u, S.todayKey());
      }
      case 'add_chain': {
        const steps = (input.steps || []).map((st) => {
          const d = { title: st.title, notes: st.notes || '' };
          if (isDate(st.due)) d.due = st.due;
          if (st.schedule) d.schedule = { time: st.schedule.time || '', durationMin: st.schedule.durationMin || null, location: st.schedule.location || '' };
          if (Array.isArray(st.extra_after_ids)) d.afterIds = st.extra_after_ids;
          return d;
        });
        if (!steps.length) throw new Error('steps is empty');
        const first = (Array.isArray(input.after_ids) ? input.after_ids : []).concat(steps[0].afterIds || []);
        delete steps[0].afterIds;
        const made = S.addChain(steps, { afterIds: first, priority: input.priority || 'normal' });
        const pre = first.map((x) => S.getTask(x)).filter(Boolean);
        ctx.changes.push(`Added ${made.length} to-dos that unlock in order: ${made.map((x) => `“${x.title}”`).join(' → ')}${pre.length ? ` (starts after ${pre.map((x) => `“${x.title}”`).join(' + ')})` : ''}`);
        return made.map((x) => taskSummary(x, S.todayKey()));
      }
      case 'plan_day': {
        if (!isDate(input.date)) throw new Error('date must be YYYY-MM-DD');
        const blocks = (input.blocks || []).map((b) => ({ taskId: b.task_id, start: b.start, end: b.end, location: b.location || '', note: b.note || '' }));
        for (let i = 0; i < blocks.length; i++)
          for (let j = i + 1; j < blocks.length; j++)
            if (window.Planner.overlaps(blocks[i], blocks[j])) throw new Error(`Blocks overlap: ${blocks[i].start}-${blocks[i].end} and ${blocks[j].start}-${blocks[j].end}. Nothing was changed; send the plan again without overlaps.`);
        const plan = S.setPlan(input.date, blocks);
        ctx.dates.add(input.date);
        ctx.changes.push(`Planned ${plan.length} block${plan.length === 1 ? '' : 's'} on ${fmtDay(input.date)}`);
        return { date: input.date, plan: plan.map(blockSummary) };
      }
      case 'log_done': {
        const t = S.getTask(input.task_id);
        if (!t) throw new Error('No task with id ' + input.task_id);
        const date = isDate(input.date) ? input.date : S.todayKey();
        const o = { date, outcome: 'success', minutes: input.minutes, amount: input.amount, part: input.part || (date === S.todayKey() ? S.partNow() : null) };
        if (input.minutes_or_amount != null && input.minutes == null && input.amount == null) o.value = input.minutes_or_amount;
        const e = S.logEntry(t.id, o);
        const nums = [e.minutes ? `${e.minutes} min` : '', e.amount != null ? `${e.amount} ${S.amountUnit(t) || ''}`.trim() : '', e.part ? S.partName(e.part).toLowerCase() : ''].filter(Boolean).join(', ');
        ctx.changes.push((t.type === 'reward' ? `Claimed “${t.title}”` : t.optional ? `Ticked “${t.title}”` : `Logged “${t.title}” as done`) + (nums ? ` (${nums})` : ''));
        return { ok: true, status: S.dayStatus(S.getTask(t.id), date).status };
      }
      case 'set_mood': {
        const date = isDate(input.date) ? input.date : S.todayKey();
        if (date > S.todayKey()) throw new Error("Can't set a mood for a future day.");
        const part = S.toPart(input.part);
        const lvl = S.setMood(date, !input.mood || input.mood === 'clear' ? null : input.mood, part);
        const when = part ? ` ${S.partName(part).toLowerCase()}` : '';
        ctx.changes.push(lvl ? `Mood ${fmtDay(date)}${when}: ${S.moodName(lvl)}` : `Cleared mood for ${fmtDay(date)}${when}`);
        return { date, part: part || 'whole day', mood: lvl ? S.moodName(lvl) : null, day_mood: S.moodName(S.getMood(date)) || null };
      }
      case 'set_body': {
        const date = isDate(input.date) ? input.date : S.todayKey();
        if (date > S.todayKey()) throw new Error("Can't log energy or symptoms for a future day.");
        const part = S.toPart(input.part);
        const when = part ? ` ${S.partName(part).toLowerCase()}` : '';
        if (input.energy) {
          const e = Body.setEnergy(date, input.energy === 'clear' ? null : input.energy, part);
          ctx.changes.push(e ? `Energy ${fmtDay(date)}${when}: ${Body.energyName(e)}` : `Cleared energy for ${fmtDay(date)}${when}`);
        }
        Object.keys(input.symptoms || {}).forEach((k) => {
          const on = !!input.symptoms[k];
          Body.setSymptom(date, k, on, part);
          const name = Body.SYMPTOMS.find((x) => x.id === Body.symptomId(k)).name;
          ctx.changes.push(`${name} ${fmtDay(date)}${when}: ${on ? 'yes' : part ? 'no' : 'resolved'}`);
        });
        return Object.assign({ date, part: part || 'whole day' }, Body.dayForAI(date));
      }
      case 'log_meal': {
        const r = Links.aiMeal(input);
        ctx.changes.push(`Ate ${r.what} (${r.meal}) ${fmtDay(r.date)}`);
        return r;
      }
      case 'log_spend': {
        const sp = Money.logSpend({ date: input.date, cat: input.kind, name: input.what, amount: input.amount });
        S.saveNow();
        ctx.changes.push(`${sp.cat === 'earn' ? 'Earned' : 'Spent'} ${sp.amount}${sp.name ? (sp.cat === 'earn' ? ' from ' : ' on ') + sp.name : ''}${sp.cat === 'earn' ? '' : ` (${sp.cat})`} ${fmtDay(sp.date)}`);
        return sp;
      }
      case 'set_library_entry': {
        const r = Library.aiSet(input);
        ctx.changes.push(`${r.added ? 'Added' : 'Updated'} “${r.entry.title}” in the Library${r.linked.length ? ', linked to ' + r.linked.map((t) => `“${t}”`).join(', ') : ''}`);
        return r;
      }
      case 'add_cards': {
        const r = Cards.aiAdd(input);
        ctx.cardNotes.push(...r.note_ids);
        if (r.added) ctx.changes.push(`Added ${r.added} card${r.added === 1 ? '' : 's'} to ${r.deck}`);
        return r;
      }
      case 'set_contact': {
        const r = Contacts.aiSet(input);
        ctx.changes.push(`${r.added ? 'Added' : 'Updated'} ${r.contact.name} in Contacts${r.linked.length ? ', linked to ' + r.linked.join(', ') : ''}`);
        return r;
      }
      case 'set_diary': {
        const date = isDate(input.date) ? input.date : S.todayKey();
        if (date > S.todayKey()) throw new Error("Can't write the diary for a future day.");
        const out = Diary.write(date, input);
        ctx.changes.push(`Diary ${fmtDay(date)} updated`);
        return Object.assign({ date }, out);
      }
      default:
        throw new Error('Unknown tool ' + name);
    }
  }

  function trackText(t) {
    const m = t.measure;
    if (m.kind === 'none') return 'no longer tracks time or amount';
    const bits = [];
    if (m.time) bits.push(`time${m.timeTarget ? ' ' + m.timeTarget + ' min' : ''}`);
    if (m.amount) bits.push(`${m.amountTarget ? m.amountTarget + ' ' : ''}${m.unit || 'amount'}`);
    return 'tracks ' + bits.join(' + ');
  }

  function fmtDay(d) {
    return d === S.todayKey() ? 'today' : S.parseKey(d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  }

  // ---------- conversation ----------
  let messages = [];

  function reset() {
    messages = [];
  }

  async function callClaude(body, key) {
    let res;
    try {
      res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
          ...(body.fallbacks ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}),
        },
        body: JSON.stringify(body),
      });
    } catch (e) {
      throw new Error('Could not reach Claude. Check your internet connection.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (data.error && data.error.message) || res.statusText;
      if (res.status === 401) throw new Error('Claude rejected the API key. Check it in Settings.');
      if (res.status === 429) throw new Error('Claude is rate-limiting this key right now. Try again in a minute.');
      const err = new Error(`Claude error ${res.status}: ${msg}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  /*
   * Send one request. Returns { text, changes, dates, snapshot } where
   * snapshot is the data before the run, for Undo.
   */
  async function ask(userText, opts) {
    opts = opts || {};
    const key = getKey();
    if (!key) throw new Error('Add your Anthropic API key in Settings first.');
    const before = S.exportJSON();
    const state = await snapshot(opts.viewDate || S.todayKey());
    if (messages.length > 40) messages = [];
    const startLen = messages.length;
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: `<app_state>\n${JSON.stringify(state)}\n</app_state>` },
        { type: 'text', text: userText },
      ],
    });
    const model = S.getState().settings.aiModel || MODELS[0].id;
    const ctx = { changes: [], dates: new Set(), cardNotes: [] };
    let text = '';
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const body = {
        model,
        max_tokens: 16000,
        system: SYSTEM,
        tools: TOOLS,
        messages,
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium' },
        cache_control: { type: 'ephemeral' },
      };
      if (model !== 'claude-haiku-5-5') body.fallbacks = 'default';
      let data;
      try {
        try {
          data = await callClaude(body, key);
        } catch (e) {
          // If an optional extra (refusal fallback, caching) isn't accepted, retry plainly.
          if (e.status !== 400 || !(body.fallbacks || body.cache_control)) throw e;
          delete body.fallbacks;
          delete body.cache_control;
          data = await callClaude(body, key);
        }
      } catch (e) {
        messages.length = startLen; // keep the history valid for the next try
        if (ctx.changes.length) e.partial = { changes: ctx.changes, dates: Array.from(ctx.dates), snapshot: before, cardNotes: ctx.cardNotes };
        throw e;
      }
      messages.push({ role: 'assistant', content: data.content });
      text = data.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
      if (data.stop_reason === 'refusal') {
        text = text || 'Claude declined this request.';
        break;
      }
      const uses = data.content.filter((b) => b.type === 'tool_use');
      if (data.stop_reason !== 'tool_use' || !uses.length) break;
      const results = uses.map((u) => {
        if (u.name === 'get_day') return null; // async, handled below
        try {
          return { type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(runTool(u.name, u.input || {}, ctx)) };
        } catch (e) {
          return { type: 'tool_result', tool_use_id: u.id, content: e.message, is_error: true };
        }
      });
      for (let i = 0; i < uses.length; i++) {
        if (uses[i].name !== 'get_day') continue;
        const d = (uses[i].input || {}).date;
        results[i] = isDate(d)
          ? { type: 'tool_result', tool_use_id: uses[i].id, content: JSON.stringify(await dayInfo(d)) }
          : { type: 'tool_result', tool_use_id: uses[i].id, content: 'date must be YYYY-MM-DD', is_error: true };
      }
      messages.push({ role: 'user', content: results });
      if (round === MAX_ROUNDS - 1) text = text || 'Stopped after many steps. Here is what was changed so far.';
    }
    // Leave the history ending on an assistant turn.
    if (messages[messages.length - 1].role === 'user') messages.push({ role: 'assistant', content: [{ type: 'text', text: text || 'Done.' }] });
    return { text, changes: ctx.changes, dates: Array.from(ctx.dates), snapshot: before, cardNotes: ctx.cardNotes };
  }

  /*
   * One plain request with no tools and no app data, e.g. the Reader's
   * video summaries. Returns the reply text.
   */
  async function complete(opts) {
    const key = getKey();
    if (!key) throw new Error('Add your Anthropic API key in Settings first.');
    const model = opts.model || S.getState().settings.aiModel || MODELS[0].id;
    const body = {
      model,
      max_tokens: opts.maxTokens || 4000,
      system: opts.system,
      messages: [{ role: 'user', content: opts.text }],
      output_config: { effort: 'low' },
    };
    if (model !== 'claude-haiku-5-5') body.fallbacks = 'default';
    let data;
    try {
      data = await callClaude(body, key);
    } catch (e) {
      if (e.status !== 400) throw e;
      delete body.fallbacks;
      delete body.output_config;
      data = await callClaude(body, key);
    }
    const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    if (data.stop_reason === 'refusal') return text || 'Claude declined to summarise this.';
    return text;
  }

  /*
   * One raw Messages API request (own tools, documents, pictures), e.g. the
   * Cards page's flashcard maker. Returns the whole response.
   */
  async function request(body) {
    const key = getKey();
    if (!key) throw new Error('Add your Anthropic API key in Settings first.');
    body = Object.assign({}, body);
    body.model = body.model || S.getState().settings.aiModel || MODELS[0].id;
    if (body.model !== 'claude-haiku-5-5' && !('fallbacks' in body)) body.fallbacks = 'default';
    try {
      return await callClaude(body, key);
    } catch (e) {
      if (e.status !== 400 || !(body.fallbacks || body.output_config)) throw e;
      delete body.fallbacks;
      delete body.output_config;
      return callClaude(body, key);
    }
  }

  window.AI = { MODELS, getKey, setKey, ask, complete, request, reset, snapshot, TOOLS, SYSTEM };
})();
