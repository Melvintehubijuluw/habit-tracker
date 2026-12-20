import {
  deleteReminder, deleteRemindersFor, enablePush, initSync, pushDeletion, pushHabit, pushState, reminderById,
  remindersFor, remindersReady, renameReminders, saveReminder, signIn, signOut, syncState,
} from './sync.js';
import { WEEKDAYS, describeRepeat, isComplete, nextOccurrence, parseTime } from './schedule.js';

const STORAGE_KEY = 'habit-tracker:habits:v1';
const DELETED_KEY = 'habit-tracker:deleted:v1'; // { habitId: deletedAt }, so a deleted habit is not synced back
const DAYS = 3;
const MAX_STEPS = 4;

const SETUP = {
  habit: { label: 'Habit', prompt: 'Choose a very simple habit with only one action to start.' },
  trigger: { label: 'Trigger', prompt: 'Pick a simple and consistent trigger for your action.' },
};

const STEPS = [
  { label: 'Step 1', prompt: 'Make it very small.' },
  { label: 'Step 2', prompt: 'Keep building.' },
  { label: 'Step 3', prompt: 'Do one more!' },
];

const NOTICE = 'What did you notice? Could you make things easier for yourself?';

// Levels 1–3: the tutorial, one entry per page of the book. `boxes` = boxes per day in the Track column.
const LEVELS = [
  {
    intro: "Let's try this for three days before we move on to Level 2.",
    setupPrompts: true,
    steps: 0,
    boxes: 1,
    reflect: [
      NOTICE,
      'Are you happy with your trigger? If not, how could you tweak it?',
      'When can you best perform your habit: in the morning or evening?',
    ],
  },
  {
    intro: "Let's keep building and try it for another three days!",
    setupPrompts: false,
    steps: 2,
    boxes: 2,
    reflect: [NOTICE, NOTICE, NOTICE],
  },
  {
    intro: "Let's do three more days and finish the tutorial!",
    setupPrompts: false,
    steps: 3,
    boxes: 3,
    reflect: [NOTICE, NOTICE, NOTICE],
  },
];

// Level 4, "Freeway": open-ended. Set up/refine sections and reflection pages can be added without limit.
const FREEWAY = LEVELS.length;
const LEVEL_COUNT = FREEWAY + 1;

// One reflection page = these four blocks, as in the book.
const REFLECT_BLOCKS = [
  [NOTICE, 'Did you pick a good time of day to carry out your habit?'],
  [NOTICE],
  [NOTICE, 'Did you pick a good place to perform your habit?'],
  [NOTICE],
];

const STEP_PROMPT = 'One small action per step. The book advises at most 4 steps per habit.';

const CHECK_SVG = '<svg viewBox="0 0 100 100" aria-hidden="true" focusable="false"><path d="M16 55 L41 78 L86 20" /></svg>';
const BACK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M15 5l-7 7 7 7" /></svg>';
const TICK_SVG = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12.5l4.5 4.5L19 7" /></svg>';
const LOCK_SVG = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>';
const ICON_HABIT = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M19 12a7 7 0 1 1-2.05-4.95" /><path d="M19 4.5V8h-3.5" /></svg>';
const ICON_TRIGGER = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 16v-4.5a5 5 0 0 1 10 0V16l1.5 2h-13z" /><path d="M10.5 20.5a1.6 1.6 0 0 0 3 0" /></svg>';
const ICON_STEPS = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 19h5v-5h5V9h6" /></svg>';
const ICON_CAL = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="5" y="6" width="14" height="13" rx="2" /><path d="M5 10.5h14M9 4v3.5M15 4v3.5" /></svg>';

const app = document.getElementById('app');
const editor = document.getElementById('editor');
const editorTitle = document.getElementById('editor-title');
const editorPrompt = document.getElementById('editor-prompt');
const editorInput = document.getElementById('editor-input');

let habits = loadHabits();
let current = null; // the habit being shown
let isDraft = false; // true until something is filled in for a new habit
let viewLevel = 0; // index of the level being shown (FREEWAY = Level 4)
let viewPage = null; // the Level 4 reflection page being shown
let renderView = () => {}; // redraws the current screen
let trackDay = dayKey(); // the day the Level 4 Track box is showing
let followToday = true; // keep trackDay on today, also after midnight
let editorKey = null; // the field the fullscreen editor is writing to
let editorField = null; // { title, prompt, value, save(value), after() } for that field

/* ---------- Dates ---------- */

function dayKey(date = new Date()) {
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${m}-${d}`;
}

function keyToDate(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function addDays(key, n) {
  const date = keyToDate(key);
  date.setDate(date.getDate() + n);
  return dayKey(date);
}

function lastWeek() {
  const today = dayKey();
  return Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
}

function formatDate(iso) {
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatDay(key, options) {
  return keyToDate(key).toLocaleDateString(undefined, options);
}

/* ---------- Data ---------- */

function makeId() {
  return crypto.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function text(v) {
  return typeof v === 'string' ? v : '';
}

function emptyLevel(cfg) {
  return {
    habit: '',
    trigger: '',
    steps: Array(cfg.steps).fill(''),
    days: Array.from({ length: DAYS }, () => Array(cfg.boxes).fill(false)),
    reflections: Array(DAYS).fill(''),
  };
}

function shapeLevel(raw, cfg) {
  const level = emptyLevel(cfg);
  if (!raw || typeof raw !== 'object') return level;
  level.habit = text(raw.habit);
  level.trigger = text(raw.trigger);
  level.steps = level.steps.map((_, k) => text(raw.steps?.[k]));
  level.days = level.days.map((boxes, d) => boxes.map((_, b) => Boolean(raw.days?.[d]?.[b])));
  level.reflections = level.reflections.map((_, d) => text(raw.reflections?.[d]));
  return level;
}

/** A Level 4 set up/refine section. `log` holds the ticked steps per day: { 'YYYY-MM-DD': [bool, …] }. */
function shapeSetup(raw = {}) {
  const steps = Array.isArray(raw.steps) ? raw.steps.map(text).slice(0, MAX_STEPS) : [];
  if (!steps.length) steps.push('');
  const log = {};
  if (raw.log && typeof raw.log === 'object') {
    for (const [key, boxes] of Object.entries(raw.log)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(key) && Array.isArray(boxes)) log[key] = boxes.map(Boolean);
    }
  }
  return {
    id: String(raw.id ?? makeId()),
    createdAt: raw.createdAt ?? new Date().toISOString(),
    date: typeof raw.date === 'string' ? raw.date : null,
    habit: text(raw.habit),
    trigger: text(raw.trigger),
    steps,
    log,
  };
}

/** A Level 4 reflection page: the answers to REFLECT_BLOCKS. */
function shapePage(raw = {}) {
  return {
    id: String(raw.id ?? makeId()),
    createdAt: raw.createdAt ?? new Date().toISOString(),
    date: typeof raw.date === 'string' ? raw.date : null,
    answers: REFLECT_BLOCKS.map((questions, b) => questions.map((_, q) => text(raw.answers?.[b]?.[q]))),
  };
}

function shapeFreeway(raw) {
  if (!raw || !Array.isArray(raw.setups) || !raw.setups.length) return null;
  const pages = Array.isArray(raw.pages) && raw.pages.length ? raw.pages : [{}];
  return { setups: raw.setups.map(shapeSetup), pages: pages.map(shapePage) };
}

/** Brings any stored habit into the current shape (also the first version, which had only Level 1). */
function normalizeHabit(raw) {
  let levels = raw.levels;
  if (!Array.isArray(levels)) {
    levels = [{
      habit: raw.habit,
      trigger: raw.trigger,
      days: (raw.days ?? []).map((done) => [done]),
      reflections: raw.reflections,
    }];
  }
  const createdAt = typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString();
  return {
    id: String(raw.id ?? makeId()),
    createdAt,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : createdAt,
    levels: LEVELS.map((cfg, i) => shapeLevel(levels[i], cfg)),
    freeway: shapeFreeway(raw.freeway),
  };
}

function loadHabits() {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return Array.isArray(data) ? data.filter((h) => h && typeof h === 'object').map(normalizeHabit) : [];
  } catch {
    return [];
  }
}

function storeHabits() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(habits));
}

function loadDeleted() {
  try {
    const data = JSON.parse(localStorage.getItem(DELETED_KEY));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function storeDeleted(deleted) {
  localStorage.setItem(DELETED_KEY, JSON.stringify(deleted));
}

function sortHabits() {
  habits.sort((a, b) => (b.createdAt > a.createdAt ? 1 : b.createdAt < a.createdAt ? -1 : 0));
}

/** Saves a changed habit on this device and sends it to the cloud. */
function saveHabit(habit) {
  habit.updatedAt = new Date().toISOString();
  storeHabits();
  pushHabit(habit);
  renameReminders(habit.id, habitSummary(habit).habit);
}

function deleteHabit(habit) {
  const deletedAt = new Date().toISOString();
  habits = habits.filter((h) => h.id !== habit.id);
  storeHabits();
  const deleted = loadDeleted();
  deleted[habit.id] = deletedAt;
  storeDeleted(deleted);
  pushDeletion(habit.id, deletedAt);
  deleteRemindersFor(habit.id);
}

function createHabit() {
  return normalizeHabit({ id: makeId(), createdAt: new Date().toISOString(), levels: [] });
}

function hasContent(item) {
  if (item.answers) return item.answers.flat().some(Boolean);
  return Boolean(item.habit || item.trigger || item.steps.some(Boolean));
}

/** The date of a section or page is filled in automatically, the first time it has content. */
function stamp(item) {
  if (!item.date && hasContent(item)) item.date = new Date().toISOString();
}

/* ---------- Progress ---------- */

/** A day counts as followed when every box of that day is ticked. */
function daysFollowed(level) {
  return level.days.filter((boxes) => boxes.every(Boolean)).length;
}

function levelDone(level) {
  return daysFollowed(level) === DAYS;
}

/** The first tutorial level that is not done yet; FREEWAY (Level 4) once all three are done. */
function currentLevel(habit) {
  const i = habit.levels.findIndex((level) => !levelDone(level));
  return i === -1 ? FREEWAY : i;
}

/* ---------- Level 4 ---------- */

/** Level 4 starts with one set up/refine section, filled in from Level 3. */
function ensureFreeway(habit) {
  if (habit.freeway) return false;
  const last = LEVELS.length - 1;
  const steps = STEPS.map((_, k) => fieldValue(habit, last, `step-${k}`)).filter(Boolean);
  const setup = shapeSetup({ habit: fieldValue(habit, last, 'habit'), trigger: fieldValue(habit, last, 'trigger'), steps });
  stamp(setup);
  habit.freeway = { setups: [setup], pages: [shapePage()] };
  return true;
}

function currentSetup() {
  return current.freeway.setups.at(-1);
}

function startKey(setup) {
  return dayKey(new Date(setup.createdAt));
}

/** The section that was current on a given day (null before Level 4 started). */
function sectionFor(freeway, key) {
  for (let i = freeway.setups.length - 1; i >= 0; i--) {
    if (startKey(freeway.setups[i]) <= key) return freeway.setups[i];
  }
  return null;
}

function boxesFor(setup, key) {
  return setup.steps.map((_, i) => Boolean(setup.log[key]?.[i]));
}

function dayState(freeway, key) {
  const setup = sectionFor(freeway, key);
  if (!setup) return 'off';
  const boxes = boxesFor(setup, key);
  if (boxes.every(Boolean)) return 'done';
  return boxes.some(Boolean) ? 'partial' : 'none';
}

function daysFollowedIn(setup) {
  return Object.keys(setup.log).filter((key) => boxesFor(setup, key).every(Boolean)).length;
}

function setStep(setup, k, value) {
  if (k >= setup.steps.length) {
    if (!value || setup.steps.length >= MAX_STEPS) return false;
    setup.steps.push(value);
  } else if (value === setup.steps[k]) {
    return false;
  } else if (!value && setup.steps.length > 1) {
    // An emptied step disappears, together with its ticks.
    setup.steps.splice(k, 1);
    for (const boxes of Object.values(setup.log)) boxes.splice(k, 1);
  } else {
    setup.steps[k] = value;
  }
  stamp(setup);
  return true;
}

/* ---------- Levels 1–3 fields ---------- */
// Keys: 'habit', 'trigger', 'step-<n>', 'reflection-<n>'.

function parseKey(key) {
  const [kind, n] = key.split('-');
  return { kind, n: n === undefined ? null : Number(n) };
}

function ownValue(level, key) {
  const { kind, n } = parseKey(key);
  if (kind === 'reflection') return level.reflections[n];
  if (kind === 'step') return level.steps[n];
  return level[kind];
}

function setOwnValue(level, key, value) {
  const { kind, n } = parseKey(key);
  if (kind === 'reflection') level.reflections[n] = value;
  else if (kind === 'step') level.steps[n] = value;
  else level[kind] = value;
}

/** Habit, trigger and steps carry over from the previous level until you change them. */
function fieldValue(habit, levelIndex, key) {
  const own = ownValue(habit.levels[levelIndex], key) ?? '';
  if (own || key.startsWith('reflection')) return own;
  for (let l = levelIndex - 1; l >= 0; l--) {
    const earlier = ownValue(habit.levels[l], key);
    if (earlier) return earlier;
  }
  return '';
}

/** What the habit currently is: from Level 4 if it got there, else from its current level. */
function habitSummary(habit) {
  const cur = currentLevel(habit);
  if (cur === FREEWAY && habit.freeway) {
    const setup = habit.freeway.setups.at(-1);
    return { habit: setup.habit, trigger: setup.trigger };
  }
  const l = Math.min(cur, LEVELS.length - 1);
  return { habit: fieldValue(habit, l, 'habit'), trigger: fieldValue(habit, l, 'trigger') };
}

/** Saves the current habit; a new habit is added to the list the first time. */
function persistCurrent() {
  if (isDraft) {
    habits.unshift(current);
    isDraft = false;
  }
  saveHabit(current);
  const del = app.querySelector('.delete-habit');
  if (del) del.hidden = false;
}

/** Once a new habit is saved, its address becomes #/habit/<id>. */
function syncUrl() {
  if (!isDraft && current && location.hash === '#/habit/new') {
    history.replaceState(null, '', `#/habit/${current.id}`);
  }
}

function levelHref(i) {
  return isDraft ? '#/habit/new' : `#/habit/${current.id}/level/${i + 1}`;
}

/* ---------- Rendering helpers ---------- */

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function fieldValueHtml(value) {
  return value ? escapeHtml(value) : '<span class="hint">Tap to write</span>';
}

function orDash(value) {
  return value ? escapeHtml(value) : '<span class="hint">—</span>';
}

function backLink(href, label) {
  return `<a class="back" href="${href}">${BACK_SVG}${label}</a>`;
}

/* ---------- Overview ---------- */

function minisHtml(states, extraClass = '') {
  return `<span class="mini-days${extraClass}" aria-hidden="true">${states.map((s) => `<span class="mini${s ? ' done' : ''}"></span>`).join('')}</span>`;
}

function progressHtml(habit) {
  const cur = currentLevel(habit);
  if (cur === FREEWAY) {
    const done = lastWeek().map((key) => (habit.freeway ? dayState(habit.freeway, key) === 'done' : false));
    return `
      <span class="level-tag">Level 4</span>
      ${minisHtml(done, ' mini-week')}
      <span class="days-count">${done.filter(Boolean).length}/7<span class="sr-only"> days this week</span></span>`;
  }
  const level = habit.levels[cur];
  return `
    <span class="level-tag">Level ${cur + 1}</span>
    ${minisHtml(level.days.map((boxes) => boxes.every(Boolean)))}
    <span class="days-count">${daysFollowed(level)}/${DAYS}<span class="sr-only"> days</span></span>`;
}

function renderList() {
  document.title = 'My habits';

  const rows = habits.map((h) => {
    const { habit, trigger } = habitSummary(h);
    const link = habit
      ? `<a class="habit-link" href="#/habit/${h.id}">${escapeHtml(habit)}</a>`
      : `<a class="habit-link untitled" href="#/habit/${h.id}">Untitled habit</a>`;
    return `
      <tr data-href="#/habit/${h.id}">
        <td>${link}${trigger ? `<span class="sub-trigger">${escapeHtml(trigger)}</span>` : ''}</td>
        <td class="col-trigger">${orDash(trigger)}</td>
        <td class="col-progress">${progressHtml(h)}</td>
        <td class="col-started">${formatDate(h.createdAt)}</td>
      </tr>`;
  }).join('');

  const body = habits.length
    ? `<table class="habit-table">
        <thead>
          <tr>
            <th scope="col">Habit</th>
            <th scope="col" class="col-trigger">Trigger</th>
            <th scope="col" class="col-progress">Progress</th>
            <th scope="col" class="col-started">Started</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>`
    : `<div class="empty">
        <p>No habits yet.</p>
        <p>Choose a very simple habit with only one action to start.</p>
      </div>`;

  app.innerHTML = `
    <article class="page list-page">
      <header class="list-head">
        <div>
          <h1>My habits</h1>
          <p class="list-sub">${habits.length} ${habits.length === 1 ? 'habit' : 'habits'}</p>
        </div>
        <a class="btn-add" href="#/habit/new"><span aria-hidden="true">+</span> Add habit</a>
      </header>
      <div class="sync-bar" id="sync-bar" aria-live="polite">${syncBarHtml()}</div>
      ${body}
    </article>`;
}

/* ---------- Levels 1–3 ---------- */

function levelNavHtml() {
  const cur = currentLevel(current);
  return Array.from({ length: LEVEL_COUNT }, (_, i) => {
    if (i > cur) {
      return `<span class="level-tab locked" aria-disabled="true" title="Finish Level ${i} first">${LOCK_SVG}Level ${i + 1}</span>`;
    }
    const done = i < FREEWAY && levelDone(current.levels[i]);
    const active = i === viewLevel;
    return `<a class="level-tab${active ? ' active' : ''}${done ? ' done' : ''}" href="${levelHref(i)}" data-level="${i}"${active ? ' aria-current="page"' : ''}>${done ? TICK_SVG : ''}Level ${i + 1}</a>`;
  }).join('');
}

function setupFieldHtml(key) {
  const { label, prompt } = SETUP[key];
  const value = fieldValue(current, viewLevel, key);
  return `
    <button type="button" class="field setup-field${value ? ' filled' : ''}" data-field="${key}">
      <span class="field-label"><b>${label}</b>${LEVELS[viewLevel].setupPrompts ? prompt : ''}</span>
      <span class="field-value">${fieldValueHtml(value)}</span>
    </button>`;
}

function stepFieldHtml(k) {
  const key = `step-${k}`;
  const value = fieldValue(current, viewLevel, key);
  return `
    <button type="button" class="field setup-field step-field${value ? ' filled' : ''}" data-field="${key}">
      <span class="field-label"><b>${STEPS[k].label}</b>${STEPS[k].prompt}</span>
      <span class="field-value">${fieldValueHtml(value)}</span>
    </button>`;
}

function dayHtml(d) {
  const cfg = LEVELS[viewLevel];
  const level = current.levels[viewLevel];
  const key = `reflection-${d}`;
  const value = level.reflections[d];
  const cells = level.days[d].map((on, b) => `
    <button type="button" class="track-cell c${b + 1}" data-day="${d}" data-box="${b}" aria-pressed="${on}"
      aria-label="Day ${d + 1}${cfg.boxes > 1 ? `, step ${b + 1}` : ''} done">
      ${cfg.boxes > 1 ? `<span class="cell-num" aria-hidden="true">${b + 1}</span>` : ''}${CHECK_SVG}
    </button>`).join('');
  return `
    <div class="day">
      <h3 class="day-label">Day ${d + 1}</h3>
      <div class="track track-${cfg.boxes}">${cells}</div>
      <button type="button" class="field reflect${value ? ' filled' : ''}" data-field="${key}">
        <span class="reflect-prompt">${cfg.reflect[d]}</span>
        <span class="field-value">${fieldValueHtml(value)}</span>
      </button>
    </div>`;
}

function footerHtml() {
  const done = levelDone(current.levels[viewLevel]);
  let note = '';
  let banner = '<div class="banner"><strong>Don\'t stop now</strong><em>Plan your next steps right away.</em></div>';
  if (done) {
    const next = viewLevel + 1;
    note = next === FREEWAY
      ? `<p class="level-done">${TICK_SVG}Tutorial finished: all three levels done!</p>`
      : `<p class="level-done">${TICK_SVG}Level ${viewLevel + 1} complete: three days followed!</p>`;
    banner = `<a class="banner banner-link" href="${levelHref(next)}" data-level="${next}"><strong>Don't stop now</strong><em>On to Level ${next + 1}${next === FREEWAY ? ': Freeway' : ''} →</em></a>`;
  }
  return `${note}<div class="banner-wrap">${banner}</div>`;
}

function renderHabit() {
  const cfg = LEVELS[viewLevel];
  document.title = fieldValue(current, viewLevel, 'habit') || 'New habit';

  app.innerHTML = `
    <article class="page habit-page">
      ${backLink('#/', 'My habits')}

      <nav class="level-nav" id="level-nav" aria-label="Levels">${levelNavHtml()}</nav>

      <header class="page-head">
        <h1>Level ${viewLevel + 1}</h1>
        <p>${cfg.intro}</p>
      </header>

      <section class="setup" aria-labelledby="setup-title">
        <h2 class="step step-setup" id="setup-title"><span class="badge">1</span>Set up</h2>
        <div class="setup-box">
          ${setupFieldHtml('habit')}
          ${setupFieldHtml('trigger')}
          ${cfg.steps ? `<div class="steps steps-${cfg.steps}">${Array.from({ length: cfg.steps }, (_, k) => stepFieldHtml(k)).join('')}</div>` : ''}
        </div>
      </section>

      <section class="tracker${cfg.boxes > 1 ? ' multi' : ''}" aria-label="Track and reflect">
        <div class="tracker-head">
          <h2 class="step"><span class="badge">2</span>Track</h2>
          <h2 class="step"><span class="badge">3</span>Reflect</h2>
        </div>
        ${Array.from({ length: DAYS }, (_, d) => dayHtml(d)).join('')}
      </section>

      <div class="level-footer" id="level-footer">${footerHtml()}</div>

      ${remindersSectionHtml()}

      <button type="button" class="delete-habit"${isDraft ? ' hidden' : ''}>Delete habit</button>
    </article>`;
}

function updateField(key) {
  const el = app.querySelector(`[data-field="${key}"]`);
  if (!el) return;
  const value = fieldValue(current, viewLevel, key);
  el.classList.toggle('filled', Boolean(value));
  el.querySelector('.field-value').innerHTML = fieldValueHtml(value);
  if (key === 'habit') document.title = value || 'New habit';
}

/** Redraws the level tabs and the bottom of the page after progress changed. */
function refreshProgress(justCompleted = false) {
  document.getElementById('level-nav').innerHTML = levelNavHtml();
  const footer = document.getElementById('level-footer');
  footer.innerHTML = footerHtml();
  if (justCompleted) {
    footer.querySelector('.level-done')?.classList.add('pop');
    footer.scrollIntoView({ behavior: smoothScroll(), block: 'nearest' });
  }
}

function smoothScroll() {
  return matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

/* ---------- Level 4: Freeway ---------- */

function dateHtml(iso) {
  return `<span class="fw-date"><span class="fw-icon fw-icon-sm">${ICON_CAL}</span>Date <b>${iso ? formatDate(iso) : '<span class="hint">automatic</span>'}</b></span>`;
}

function fwFieldHtml(kind) {
  const setup = currentSetup();
  const value = setup[kind];
  return `
    <button type="button" class="field fw-field${value ? ' filled' : ''}" data-field="fw-${kind}">
      <span class="fw-icon">${kind === 'habit' ? ICON_HABIT : ICON_TRIGGER}</span>
      <span class="fw-content">
        <span class="fw-label">${kind === 'habit' ? 'Habit' : 'Trigger(s)'}</span>
        <span class="field-value">${fieldValueHtml(value)}</span>
      </span>
    </button>`;
}

function fwStepsHtml() {
  const setup = currentSetup();
  const steps = setup.steps.map((value, k) => `
    <button type="button" class="field fw-step${value ? ' filled' : ''}" data-field="fw-step-${k}">
      <span class="fw-step-num">${k + 1}</span>
      <span class="field-value">${fieldValueHtml(value)}</span>
    </button>`).join('');
  const full = setup.steps.length >= MAX_STEPS;
  const canAdd = setup.steps.every(Boolean);
  const more = full
    ? '<p class="fw-note">The book advises at most 4 steps per habit.</p>'
    : `<button type="button" class="fw-add" data-field="fw-step-${setup.steps.length}"${canAdd ? '' : ' disabled'}>+ Add step</button>`;
  return `
    <div class="fw-field fw-steps-field">
      <span class="fw-icon">${ICON_STEPS}</span>
      <div class="fw-content">
        <span class="fw-label">Step(s)</span>
        <div class="fw-steps">${steps}</div>
        ${more}
      </div>
    </div>`;
}

function fwTrackHtml() {
  const fw = current.freeway;
  const setup = sectionFor(fw, trackDay) ?? currentSetup();
  const boxes = boxesFor(setup, trackDay);
  const n = boxes.length;
  const isToday = trackDay === dayKey();
  const dayText = isToday ? 'Today' : formatDay(trackDay, { weekday: 'long', day: 'numeric', month: 'short' });

  const cells = boxes.map((on, b) => `
    <button type="button" class="track-cell c${b + 1}" data-fw-box="${b}" aria-pressed="${on}"
      aria-label="${n > 1 ? `Step ${b + 1}` : 'Done'}, ${escapeHtml(dayText)}">
      ${n > 1 ? `<span class="cell-num" aria-hidden="true">${b + 1}</span>` : ''}${CHECK_SVG}
    </button>`).join('');

  const week = lastWeek();
  const chips = week.map((key) => {
    const state = dayState(fw, key);
    const selected = key === trackDay;
    return `
      <button type="button" class="day-chip ${state}${selected ? ' selected' : ''}" data-track-day="${key}"
        aria-pressed="${selected}" aria-label="${escapeHtml(formatDay(key, { weekday: 'long', day: 'numeric', month: 'long' }))}"${state === 'off' ? ' disabled' : ''}>
        <span>${escapeHtml(formatDay(key, { weekday: 'narrow' }))}</span><b>${keyToDate(key).getDate()}</b>
      </button>`;
  }).join('');
  const followed = week.filter((key) => dayState(fw, key) === 'done').length;

  return `
    <p class="fw-day">${escapeHtml(dayText)}</p>
    <div class="fw-box n${n}">${cells}</div>
    <div class="day-strip" role="group" aria-label="Last 7 days">${chips}</div>
    <p class="fw-week">${followed} of the last 7 days followed</p>`;
}

function reflectBlocksHtml(page) {
  return REFLECT_BLOCKS.map((questions, b) => `
    <div class="fw-block">
      ${questions.map((prompt, q) => {
        const value = page.answers[b][q];
        return `
          <button type="button" class="field reflect fw-question${value ? ' filled' : ''}" data-field="fw-r-${b}-${q}">
            <span class="reflect-prompt">${prompt}</span>
            <span class="field-value">${fieldValueHtml(value)}</span>
          </button>`;
      }).join('')}
    </div>`).join('');
}

function renderFreeway() {
  const fw = current.freeway;
  const setup = currentSetup();
  viewPage = fw.pages.at(-1);
  document.title = setup.habit || 'Level 4';
  const earlierSetups = fw.setups.length - 1;
  const earlierPages = fw.pages.length - 1;

  app.innerHTML = `
    <article class="page habit-page freeway">
      ${backLink('#/', 'My habits')}

      <nav class="level-nav" id="level-nav" aria-label="Levels">${levelNavHtml()}</nav>

      <header class="page-head">
        <h1>Level 4</h1>
        <p class="kicker">Freeway</p>
      </header>

      <section class="fw-row" aria-label="Set up and track">
        <div class="fw-setup">
          <div class="fw-head fw-head-accent">
            <h2 class="step step-setup"><span class="badge">1</span>Set up/refine</h2>
            ${dateHtml(setup.date)}
          </div>
          ${fwFieldHtml('habit')}
          ${fwFieldHtml('trigger')}
          ${fwStepsHtml()}
          <div class="fw-actions">
            <button type="button" class="btn-outline" data-action="refine">Refine habit</button>
            ${earlierSetups ? `<a class="link-more" href="#/habit/${current.id}/setups">Previous set ups (${earlierSetups}) →</a>` : ''}
          </div>
          ${earlierSetups ? '<button type="button" class="link-quiet" data-action="remove-setup">Remove this version</button>' : ''}
        </div>

        <div class="fw-track-col">
          <div class="fw-head"><h2 class="step"><span class="badge">2</span>Track</h2></div>
          <div id="fw-track">${fwTrackHtml()}</div>
        </div>
      </section>

      <section class="fw-reflect" id="fw-reflect" aria-label="Reflect">
        <div class="fw-head">
          <h2 class="step"><span class="badge">3</span>Reflect</h2>
          ${dateHtml(viewPage.date)}
        </div>
        ${reflectBlocksHtml(viewPage)}
        <div class="fw-actions">
          <button type="button" class="btn-outline" data-action="new-page"${hasContent(viewPage) ? '' : ' disabled title="Fill in this page first"'}>New reflection page</button>
          ${earlierPages ? `<a class="link-more" href="#/habit/${current.id}/reflections">Previous pages (${earlierPages}) →</a>` : ''}
        </div>
      </section>

      ${remindersSectionHtml()}

      <button type="button" class="delete-habit">Delete habit</button>
    </article>`;
}

function renderSetups() {
  const fw = current.freeway;
  document.title = 'Set up/refine';
  const last = fw.setups.length - 1;
  const rows = fw.setups.map((setup, i) => {
    const steps = setup.steps.filter(Boolean);
    const stepsHtml = steps.length
      ? `<ol class="steps-list">${steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol>`
      : '<span class="hint">—</span>';
    return `
      <tr>
        <td class="col-date">${setup.date ? formatDate(setup.date) : '—'}${i === last ? '<span class="tag-current">Current</span>' : ''}</td>
        <td>
          <strong>${orDash(setup.habit)}</strong>
          ${setup.trigger ? `<span class="sub-trigger">${escapeHtml(setup.trigger)}</span>` : ''}
          <div class="sub-steps">${stepsHtml}</div>
        </td>
        <td class="col-trigger">${orDash(setup.trigger)}</td>
        <td class="col-steps">${stepsHtml}</td>
        <td class="col-num">${daysFollowedIn(setup)}</td>
      </tr>`;
  }).reverse().join('');

  app.innerHTML = `
    <article class="page sub-page">
      ${backLink(`#/habit/${current.id}/level/4`, 'Level 4')}
      <header class="list-head">
        <div>
          <h1>Set up/refine</h1>
          <p class="list-sub">Every version of this habit, newest first.</p>
        </div>
      </header>
      <table class="habit-table static">
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Habit</th>
            <th scope="col" class="col-trigger">Trigger(s)</th>
            <th scope="col" class="col-steps">Step(s)</th>
            <th scope="col" class="col-num">Days followed</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </article>`;
}

function renderReflections() {
  const fw = current.freeway;
  document.title = 'Reflection pages';
  const last = fw.pages.length - 1;
  const total = REFLECT_BLOCKS.flat().length;
  const rows = fw.pages.map((page, i) => {
    const first = page.answers.flat().find(Boolean) ?? '';
    const answered = page.answers.flat().filter(Boolean).length;
    return `
      <tr data-href="#/habit/${current.id}/reflection/${page.id}">
        <td class="col-date">
          <a class="habit-link" href="#/habit/${current.id}/reflection/${page.id}">${page.date ? formatDate(page.date) : 'Not filled in yet'}</a>
          ${i === last ? '<span class="tag-current">Current</span>' : ''}
        </td>
        <td><span class="preview">${orDash(first)}</span></td>
        <td class="col-num">${answered}/${total}</td>
      </tr>`;
  }).reverse().join('');

  app.innerHTML = `
    <article class="page sub-page">
      ${backLink(`#/habit/${current.id}/level/4`, 'Level 4')}
      <header class="list-head">
        <div>
          <h1>Reflection pages</h1>
          <p class="list-sub">Newest first. Tap a page to read or change it.</p>
        </div>
      </header>
      <table class="habit-table">
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">What did you notice?</th>
            <th scope="col" class="col-num">Answers</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </article>`;
}

function renderReflectionPage() {
  document.title = 'Reflection page';
  app.innerHTML = `
    <article class="page habit-page freeway">
      ${backLink(`#/habit/${current.id}/reflections`, 'Reflection pages')}
      <header class="page-head">
        <h1>Level 4</h1>
        <p class="kicker">Freeway</p>
      </header>
      <section class="fw-reflect" aria-label="Reflect">
        <div class="fw-head">
          <h2 class="step"><span class="badge">3</span>Reflect</h2>
          ${dateHtml(viewPage.date)}
        </div>
        ${reflectBlocksHtml(viewPage)}
      </section>
    </article>`;
}

function refreshTrack(focusSelector) {
  const el = document.getElementById('fw-track');
  if (!el) return;
  el.innerHTML = fwTrackHtml();
  if (focusSelector) el.querySelector(focusSelector)?.focus({ preventScroll: true });
}

function handleAction(action) {
  if (action === 'sign-in') {
    signIn();
    return;
  }
  if (action === 'sign-out') {
    signOut();
    return;
  }
  if (action === 'enable-push') {
    enablePush().then(updateReminders);
    return;
  }
  if (action === 'delete-reminder') {
    if (!reminderDraft || !confirm('Delete this reminder?')) return;
    deleteReminder(reminderDraft.id);
    leaveReminderForm();
    return;
  }

  const fw = current.freeway;
  if (action === 'refine') {
    // A new version of the set up, starting as a copy of the current one.
    const prev = currentSetup();
    const next = shapeSetup({ habit: prev.habit, trigger: prev.trigger, steps: [...prev.steps] });
    const today = dayKey();
    if (prev.log[today]) {
      next.log[today] = prev.log[today];
      delete prev.log[today];
    }
    stamp(next);
    fw.setups.push(next);
    persistCurrent();
    renderView();
    app.querySelector('.fw-setup')?.classList.add('flash');
  } else if (action === 'remove-setup') {
    if (!confirm('Remove this version of the set up? The previous version becomes current again.')) return;
    const removed = fw.setups.pop();
    const back = currentSetup();
    for (const [key, boxes] of Object.entries(removed.log)) back.log[key] = boxes;
    persistCurrent();
    renderView();
  } else if (action === 'new-page') {
    if (!hasContent(viewPage)) return;
    fw.pages.push(shapePage());
    persistCurrent();
    renderView();
    document.getElementById('fw-reflect')?.scrollIntoView({ behavior: smoothScroll(), block: 'start' });
  }
}

/* ---------- Routing ---------- */
// #/                             overview
// #/habit/new                    new habit (Level 1)
// #/habit/<id>                   habit, opened at its current level
// #/habit/<id>/level/<n>         habit, a specific level (4 = Freeway)
// #/habit/<id>/setups            Level 4: all set up/refine sections
// #/habit/<id>/reflections       Level 4: all reflection pages
// #/habit/<id>/reflection/<pid>  Level 4: one reflection page
// #/habit/<id>/reminder/<rid>    a reminder (new: <rid> = new)

/** `keepPlace`: redraw after a sync without jumping to the top or another day. */
let previousHash = ''; // the screen before this one
let cameFrom = '';

function route({ keepPlace = false } = {}) {
  if (!keepPlace) cameFrom = previousHash;
  if (!editor.hidden) {
    editor.hidden = true;
    document.body.classList.remove('editor-open');
    editorKey = null;
    editorField = null;
  }
  if (!keepPlace) {
    trackDay = dayKey();
    followToday = true;
  }

  const m = /^#\/habit\/([^/]+)(?:\/(level|setups|reflections|reflection|reminder)(?:\/([^/]+))?)?$/.exec(location.hash);
  if (!m) {
    current = null;
    renderView = renderList;
  } else if (m[1] === 'new') {
    current = createHabit();
    isDraft = true;
    viewLevel = 0;
    renderView = renderHabit;
  } else {
    current = habits.find((h) => h.id === m[1]) ?? null;
    isDraft = false;
    if (!current) {
      location.replace('#/');
      return;
    }
    const open = currentLevel(current);
    const view = m[2] ?? 'level';

    if (view === 'reminder') {
      openReminderForm(m[3]);
      renderView = renderReminder;
    } else if (view === 'level') {
      const wanted = m[3] ? Number(m[3]) - 1 : open;
      viewLevel = Number.isInteger(wanted) ? Math.min(Math.max(wanted, 0), open) : open;
      if (m[3] && viewLevel !== wanted) history.replaceState(null, '', levelHref(viewLevel));
      if (viewLevel === FREEWAY) {
        if (ensureFreeway(current)) saveHabit(current);
        renderView = renderFreeway;
      } else {
        renderView = renderHabit;
      }
    } else {
      if (open !== FREEWAY) {
        location.replace(`#/habit/${current.id}`);
        return;
      }
      if (ensureFreeway(current)) saveHabit(current);
      viewLevel = FREEWAY;
      if (view === 'setups') {
        renderView = renderSetups;
      } else if (view === 'reflections') {
        renderView = renderReflections;
      } else {
        viewPage = current.freeway.pages.find((p) => p.id === m[3]) ?? null;
        if (!viewPage) {
          location.replace(`#/habit/${current.id}/reflections`);
          return;
        }
        renderView = renderReflectionPage;
      }
    }
  }
  renderView();
  if (!keepPlace) window.scrollTo(0, 0);
  previousHash = location.hash;
}

/* ---------- Sync ---------- */

let refreshPending = false; // remote changes arrived while the editor was open

const SYNC_LABELS = {
  connecting: 'Connecting…',
  synced: 'Synced',
  pending: 'Saving…',
  offline: 'Offline: changes sync later',
  error: 'Sync problem',
};

function syncBarHtml() {
  const { status, user, errorMessage } = syncState();
  if (status === 'off' || status === 'loading') return '';
  if (status === 'unavailable') {
    return '<p class="sync-note">Sync is not available offline right now. Your habits are saved on this device.</p>';
  }
  const error = status === 'error' ? `<p class="sync-error">${escapeHtml(errorMessage)}</p>` : '';
  if (!user) {
    return `
      <div class="sync-row">
        <button type="button" class="btn-sync" data-action="sign-in">Sign in with Google to sync</button>
        <span class="sync-note">Your habits are only on this device now.</span>
      </div>${error}`;
  }
  return `
    <div class="sync-row">
      <span class="sync-status ${status}"><span class="sync-dot" aria-hidden="true"></span>${SYNC_LABELS[status] ?? ''}</span>
      <span class="sync-user">${escapeHtml(user.name)}</span>
      <button type="button" class="link-quiet" data-action="sign-out">Sign out</button>
    </div>${error}`;
}

function updateSyncBar() {
  const el = document.getElementById('sync-bar');
  if (el) el.innerHTML = syncBarHtml();
}

/** This device's habits and deletions, as records for planMerge(). */
function localRecords() {
  const records = habits.map((h) => ({ id: h.id, updatedAt: h.updatedAt, habit: h }));
  for (const [id, updatedAt] of Object.entries(loadDeleted())) {
    if (!habits.some((h) => h.id === id)) records.push({ id, updatedAt, deleted: true });
  }
  return records;
}

/** Takes in changes from another device. */
function applyRemote({ upserts, deletes }) {
  const deleted = loadDeleted();
  for (const raw of upserts) {
    const habit = normalizeHabit(raw);
    const i = habits.findIndex((h) => h.id === habit.id);
    if (i === -1) habits.push(habit);
    else habits[i] = habit;
    delete deleted[habit.id];
  }
  for (const { id, updatedAt } of deletes) {
    habits = habits.filter((h) => h.id !== id);
    deleted[id] = updatedAt;
  }
  sortHabits();
  storeHabits();
  storeDeleted(deleted);

  if (editorKey) refreshPending = true;
  else refreshFromStore();
}

function refreshFromStore() {
  refreshPending = false;
  if (isDraft) return; // a new, unsaved habit: nothing to redraw
  route({ keepPlace: true });
}

/* ---------- Reminders ---------- */

const BELL_SVG = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6.5 16.5v-5a5.5 5.5 0 0 1 11 0v5l1.5 2h-14z" /><path d="M10.3 20.5a1.9 1.9 0 0 0 3.4 0" /></svg>';
const FREQS = [
  ['daily', 'Daily'],
  ['weekly', 'Weekly'],
  ['monthly', 'Monthly'],
  ['weeks', 'Every few weeks'],
];

let reminderDraft = null; // the reminder being edited on the reminder screen
let reminderDirty = false; // something was changed on that screen
let reminderWanted = null; // id of the reminder to open once the reminders have loaded

function isoWeekdayToday() {
  return ((new Date().getDay() + 6) % 7) + 1;
}

/** "Today 08:00", "Tomorrow 08:00" or "Mon 21 Dec, 08:00" */
function formatNext(date) {
  if (!date) return '';
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const key = dayKey(date);
  if (key === dayKey()) return `Today ${time}`;
  if (key === addDays(dayKey(), 1)) return `Tomorrow ${time}`;
  const day = date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  return `${day}, ${time}`;
}

function pushNoteHtml(hasReminders) {
  switch (pushState()) {
    case 'off':
      return '<p class="rem-note">Push notifications are not set up for this app yet. You can already add reminders.</p>';
    case 'unsupported':
      return '<p class="rem-note">This browser can\'t show notifications. Reminders still go to your other devices.</p>';
    case 'install':
      return '<p class="rem-note">On iPhone or iPad: add this app to your Home Screen first (Share → Add to Home Screen), then open it from there to turn on notifications.</p>';
    case 'denied':
      return '<p class="rem-note">Notifications are blocked for this app. Allow them in your browser or phone settings.</p>';
    case 'ask':
      return `
        <div class="rem-push">
          <button type="button" class="btn-sync" data-action="enable-push">${BELL_SVG}Turn on notifications on this device</button>
          ${hasReminders ? '<span class="rem-note">Do this on every phone, tablet or computer where you want reminders.</span>' : ''}
        </div>`;
    default:
      return `<p class="rem-note rem-on">${TICK_SVG}Notifications are on for this device.</p>`;
  }
}

function remindersInnerHtml() {
  const { status, user } = syncState();
  const head = `
    <div class="rem-head">
      <h2 class="rem-title" id="reminders-title">${BELL_SVG}Reminders</h2>
      ${user ? `<a class="btn-outline rem-add" href="#/habit/${current.id}/reminder/new">+ Add reminder</a>` : ''}
    </div>`;
  if (!user) {
    return `${head}
      <div class="sync-row">
        <button type="button" class="btn-sync" data-action="sign-in">Sign in with Google</button>
        <span class="rem-note">to get reminders for this habit on your phone, tablet or computer.</span>
      </div>`;
  }
  if (!remindersReady()) return `${head}<p class="rem-note">${status === 'offline' ? 'Reminders load when you are online.' : 'Loading reminders…'}</p>`;

  const list = remindersFor(current.id);
  const rows = list.map((r) => `
    <li>
      <a class="rem-row" href="#/habit/${current.id}/reminder/${r.id}">
        <span class="rem-time">${escapeHtml(r.time)}</span>
        <span class="rem-main">
          <span class="rem-repeat">${escapeHtml(describeRepeat(r.repeat))}</span>
          <span class="rem-msg">${r.message ? escapeHtml(r.message) : '<span class="hint">No message</span>'}</span>
        </span>
        <span class="rem-next">${r.nextAt ? `Next: ${escapeHtml(formatNext(r.nextAt))}` : ''}</span>
      </a>
    </li>`).join('');
  const body = list.length
    ? `<ul class="rem-list">${rows}</ul>`
    : '<p class="rem-note">No reminders yet. Add one to start the habit on time, or one to remind you to reflect.</p>';
  return `${head}${body}${pushNoteHtml(list.length > 0)}`;
}

function remindersSectionHtml() {
  if (isDraft) return '';
  const { status } = syncState();
  if (status === 'off' || status === 'loading' || status === 'unavailable') return '';
  return `<section class="reminders" id="reminders" aria-labelledby="reminders-title">${remindersInnerHtml()}</section>`;
}

function updateReminders() {
  if (renderView === renderReminder) {
    if (reminderWanted && remindersReady()) {
      const found = reminderById(reminderWanted);
      if (!found) {
        location.replace(`#/habit/${current.id}`);
        return;
      }
      openReminderForm(reminderWanted);
      renderView();
    }
    return;
  }
  const el = document.getElementById('reminders');
  if (el) el.innerHTML = remindersInnerHtml();
  else if (current && editor.hidden && (renderView === renderHabit || renderView === renderFreeway) && remindersSectionHtml()) renderView();
}

function onSyncChange() {
  updateSyncBar();
  updateReminders();
}

function openReminderForm(id) {
  reminderDirty = false;
  reminderWanted = null;
  const today = dayKey();
  const base = {
    id: makeId(),
    habitId: current.id,
    message: '',
    time: '08:00',
    createdAt: null,
    repeat: { freq: 'daily', days: [isoWeekdayToday()], dates: [new Date().getDate()], interval: 4, start: today },
  };
  if (!id || id === 'new') {
    reminderDraft = base;
    return;
  }
  const saved = reminderById(id);
  if (!saved) {
    reminderDraft = null;
    reminderWanted = id;
    return;
  }
  reminderDraft = {
    ...base,
    id: saved.id,
    message: saved.message ?? '',
    time: saved.time ?? base.time,
    createdAt: saved.createdAt ?? null,
    repeat: { ...base.repeat, ...saved.repeat },
  };
}

function weekdayChipsHtml(days) {
  return `<div class="chips" role="group" aria-label="Days">${WEEKDAYS.map((name, i) => `
    <label class="chip"><input type="checkbox" name="rf-day" value="${i + 1}"${days.includes(i + 1) ? ' checked' : ''}><span>${name}</span></label>`).join('')}
  </div>`;
}

function repeatDetailsHtml() {
  const r = reminderDraft.repeat;
  if (r.freq === 'weekly') {
    return `<p class="rf-sub">On</p>${weekdayChipsHtml(r.days)}`;
  }
  if (r.freq === 'monthly') {
    const dates = Array.from({ length: 31 }, (_, i) => i + 1).map((d) => `
      <label class="chip date"><input type="checkbox" name="rf-date" value="${d}"${r.dates.includes(d) ? ' checked' : ''}><span>${d}</span></label>`).join('');
    return `
      <p class="rf-sub">On these days of the month</p>
      <div class="chips dates" role="group" aria-label="Days of the month">${dates}</div>
      <p class="rem-note">In shorter months, the 29th, 30th and 31st fall on the last day of the month.</p>`;
  }
  if (r.freq === 'weeks') {
    return `
      <p class="rf-sub rf-inline">Every <input type="number" id="rf-interval" min="2" max="52" inputmode="numeric" value="${r.interval}" aria-label="Number of weeks"> weeks, on</p>
      ${weekdayChipsHtml(r.days)}
      <label class="rf-sub rf-inline">Starting the week of <input type="date" id="rf-start" value="${escapeHtml(r.start)}"></label>`;
  }
  return '';
}

function cleanRepeat(r) {
  if (r.freq === 'weekly') return { freq: 'weekly', days: [...r.days].sort((a, b) => a - b) };
  if (r.freq === 'monthly') return { freq: 'monthly', dates: [...r.dates].sort((a, b) => a - b) };
  if (r.freq === 'weeks') return { freq: 'weeks', interval: r.interval, days: [...r.days].sort((a, b) => a - b), start: r.start };
  return { freq: 'daily' };
}

function draftPreview() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const repeat = cleanRepeat(reminderDraft.repeat);
  if (!parseTime(reminderDraft.time)) return 'Choose a time.';
  if (!isComplete(repeat)) return reminderDraft.repeat.freq === 'monthly' ? 'Choose at least one day of the month.' : 'Choose at least one day.';
  const next = nextOccurrence({ time: reminderDraft.time, tz, repeat });
  return next ? `${describeRepeat(repeat)} at ${reminderDraft.time}. Next: ${formatNext(next)}.` : '';
}

function renderReminder() {
  const name = habitSummary(current).habit;
  const back = backLink(`#/habit/${current.id}`, name ? escapeHtml(name) : 'Habit');
  if (!reminderDraft) {
    document.title = 'Reminder';
    app.innerHTML = `<article class="page sub-page reminder-page">${back}<p class="rem-note">${syncState().user ? 'Loading reminder…' : 'Sign in on the overview to see your reminders.'}</p></article>`;
    return;
  }
  const isNew = !reminderById(reminderDraft.id);
  document.title = isNew ? 'New reminder' : 'Reminder';
  const r = reminderDraft.repeat;
  app.innerHTML = `
    <article class="page sub-page reminder-page">
      ${back}
      <header class="list-head">
        <div>
          <h1>${isNew ? 'New reminder' : 'Reminder'}</h1>
          <p class="list-sub">${name ? `For: ${escapeHtml(name)}` : 'For this habit'}</p>
        </div>
      </header>
      <form class="reminder-form" id="reminder-form" novalidate>
        <label class="rf-field">
          <span class="rf-label">Message</span>
          <textarea id="rf-message" rows="3" maxlength="300" placeholder="Something that motivates you, e.g. “Small steps, every day!”">${escapeHtml(reminderDraft.message)}</textarea>
        </label>
        <label class="rf-field rf-time">
          <span class="rf-label">Time</span>
          <input type="time" id="rf-time" value="${escapeHtml(reminderDraft.time)}" required>
        </label>
        <fieldset class="rf-field">
          <legend class="rf-label">Repeat</legend>
          <div class="segmented">${FREQS.map(([value, label]) => `
            <label><input type="radio" name="rf-freq" value="${value}"${r.freq === value ? ' checked' : ''}><span>${label}</span></label>`).join('')}
          </div>
          <div class="rf-details" id="rf-details">${repeatDetailsHtml()}</div>
        </fieldset>
        <p class="rf-next" id="rf-next" aria-live="polite">${escapeHtml(draftPreview())}</p>
        <div class="rf-actions">
          <button type="submit" class="editor-save rf-save">Save reminder</button>
          ${isNew ? '' : '<button type="button" class="link-quiet" data-action="delete-reminder">Delete reminder</button>'}
        </div>
      </form>
    </article>`;
}

/** Reads the form into reminderDraft; redraws the day/date choices when the repeat type changed. */
function readReminderForm(target) {
  const form = document.getElementById('reminder-form');
  if (!form || !reminderDraft) return;
  const r = reminderDraft.repeat;
  reminderDraft.message = form.querySelector('#rf-message').value;
  reminderDraft.time = form.querySelector('#rf-time').value;
  const freq = form.querySelector('input[name="rf-freq"]:checked')?.value ?? 'daily';
  if (form.querySelector('input[name="rf-day"]')) r.days = [...form.querySelectorAll('input[name="rf-day"]:checked')].map((i) => Number(i.value));
  if (form.querySelector('input[name="rf-date"]')) r.dates = [...form.querySelectorAll('input[name="rf-date"]:checked')].map((i) => Number(i.value));
  const interval = Number(form.querySelector('#rf-interval')?.value);
  if (interval) r.interval = Math.min(52, Math.max(2, Math.round(interval)));
  const start = form.querySelector('#rf-start')?.value;
  if (start) r.start = start;
  reminderDirty = true;
  document.getElementById('rf-next').classList.remove('rf-error');
  if (freq !== r.freq) {
    r.freq = freq;
    if (freq === 'weeks' && r.interval < 2) r.interval = 4;
    document.getElementById('rf-details').innerHTML = repeatDetailsHtml();
  }
  if (target?.id === 'rf-interval' && target.value && Number(target.value) !== r.interval && document.activeElement !== target) target.value = r.interval;
  document.getElementById('rf-next').textContent = draftPreview();
}

function leaveReminderForm() {
  reminderDirty = false;
  if (cameFrom.startsWith(`#/habit/${current.id}`) && !cameFrom.includes('/reminder/')) history.back();
  else location.replace(`#/habit/${current.id}`);
}

function submitReminderForm() {
  readReminderForm();
  const repeat = cleanRepeat(reminderDraft.repeat);
  if (!parseTime(reminderDraft.time) || !isComplete(repeat)) {
    document.getElementById('rf-next').textContent = draftPreview();
    document.getElementById('rf-next').classList.add('rf-error');
    return;
  }
  try {
    saveReminder({
      id: reminderDraft.id,
      habitId: current.id,
      habitName: habitSummary(current).habit,
      message: reminderDraft.message.trim(),
      time: reminderDraft.time,
      repeat,
      createdAt: reminderDraft.createdAt,
    });
  } catch (err) {
    document.getElementById('rf-next').textContent = err.message;
    return;
  }
  leaveReminderForm();
}

/* ---------- Fullscreen editor ---------- */

function describeField(key) {
  if (key.startsWith('fw-')) return describeFreewayField(key);

  const { kind, n } = parseKey(key);
  const level = current.levels[viewLevel];
  let title;
  let prompt;
  if (kind === 'reflection') {
    title = `Day ${n + 1} · Reflect`;
    prompt = LEVELS[viewLevel].reflect[n];
  } else if (kind === 'step') {
    title = STEPS[n].label;
    prompt = STEPS[n].prompt;
  } else {
    title = SETUP[kind].label;
    prompt = SETUP[kind].prompt;
  }
  const shown = fieldValue(current, viewLevel, key);
  return {
    title,
    prompt,
    value: shown,
    save(value) {
      if (!ownValue(level, key) && value === shown) return false; // carried over and unchanged
      setOwnValue(level, key, value);
      return true;
    },
    after() {
      updateField(key);
      refreshProgress();
    },
  };
}

function describeFreewayField(key) {
  const parts = key.split('-'); // fw-habit, fw-trigger, fw-step-<k>, fw-r-<block>-<question>
  const after = () => renderView();

  if (parts[1] === 'r') {
    const b = Number(parts[2]);
    const q = Number(parts[3]);
    const page = viewPage;
    return {
      title: 'Reflect',
      prompt: REFLECT_BLOCKS[b][q],
      value: page.answers[b][q],
      save(value) {
        if (value === page.answers[b][q]) return false;
        page.answers[b][q] = value;
        stamp(page);
        return true;
      },
      after,
    };
  }

  const setup = currentSetup();
  if (parts[1] === 'step') {
    const k = Number(parts[2]);
    return { title: `Step ${k + 1}`, prompt: STEP_PROMPT, value: setup.steps[k] ?? '', save: (value) => setStep(setup, k, value), after };
  }

  const kind = parts[1];
  return {
    title: kind === 'habit' ? 'Habit' : 'Trigger(s)',
    prompt: SETUP[kind].prompt,
    value: setup[kind],
    save(value) {
      if (value === setup[kind]) return false;
      setup[kind] = value;
      stamp(setup);
      return true;
    },
    after,
  };
}

function openEditor(key) {
  editorKey = key;
  editorField = describeField(key);
  editorTitle.textContent = editorField.title;
  editorPrompt.textContent = editorField.prompt;
  editorInput.value = editorField.value;

  editor.hidden = false;
  document.body.classList.add('editor-open');
  // An extra history entry, so the phone's back button closes the editor.
  history.pushState({ editor: true }, '', location.href);

  editorInput.focus();
  const end = editorInput.value.length;
  editorInput.setSelectionRange(end, end);
}

function saveEditor() {
  if (!editorField) return;
  if (editorField.save(editorInput.value.trim())) {
    persistCurrent();
    editorField.after();
  }
  history.back(); // closes the editor via popstate
}

function closeEditor() {
  history.back(); // closes the editor via popstate, without saving
}

function hideEditor() {
  const key = editorKey;
  editor.hidden = true;
  document.body.classList.remove('editor-open');
  editorKey = null;
  editorField = null;
  syncUrl();
  if (refreshPending) refreshFromStore();
  app.querySelector(`[data-field="${key}"]`)?.focus({ preventScroll: true });
}

/* ---------- Events ---------- */

app.addEventListener('click', (e) => {
  const field = e.target.closest('[data-field]');
  if (field) {
    openEditor(field.dataset.field);
    return;
  }

  const fwBox = e.target.closest('[data-fw-box]');
  if (fwBox) {
    const b = Number(fwBox.dataset.fwBox);
    const setup = sectionFor(current.freeway, trackDay) ?? currentSetup();
    const boxes = boxesFor(setup, trackDay);
    boxes[b] = !boxes[b];
    if (boxes.some(Boolean)) setup.log[trackDay] = boxes;
    else delete setup.log[trackDay];
    persistCurrent();
    refreshTrack(`[data-fw-box="${b}"]`);
    return;
  }

  const chip = e.target.closest('[data-track-day]');
  if (chip) {
    trackDay = chip.dataset.trackDay;
    followToday = trackDay === dayKey();
    refreshTrack(`[data-track-day="${trackDay}"]`);
    return;
  }

  const cell = e.target.closest('[data-box]');
  if (cell) {
    const d = Number(cell.dataset.day);
    const b = Number(cell.dataset.box);
    const level = current.levels[viewLevel];
    const wasDone = levelDone(level);
    level.days[d][b] = !level.days[d][b];
    cell.setAttribute('aria-pressed', String(level.days[d][b]));
    persistCurrent();
    syncUrl();
    refreshProgress(!wasDone && levelDone(level));
    return;
  }

  const levelLink = e.target.closest('[data-level]');
  if (levelLink) {
    e.preventDefault();
    if (Number(levelLink.dataset.level) !== viewLevel) location.replace(levelLink.getAttribute('href'));
    return;
  }

  const action = e.target.closest('[data-action]');
  if (action) {
    handleAction(action.dataset.action);
    return;
  }

  if (e.target.closest('.delete-habit')) {
    const name = habitSummary(current).habit || 'this habit';
    if (confirm(`Delete "${name}"?`)) {
      deleteHabit(current);
      location.hash = '#/';
    }
    return;
  }

  const row = e.target.closest('tr[data-href]');
  if (row && !e.target.closest('a')) location.hash = row.dataset.href;
});

app.addEventListener('input', (e) => {
  if (e.target.closest('#reminder-form')) readReminderForm(e.target);
});

app.addEventListener('change', (e) => {
  if (e.target.closest('#reminder-form')) readReminderForm(e.target);
});

app.addEventListener('submit', (e) => {
  if (e.target.id !== 'reminder-form') return;
  e.preventDefault();
  submitReminderForm();
});

document.getElementById('editor-save').addEventListener('click', saveEditor);
document.getElementById('editor-cancel').addEventListener('click', closeEditor);

editorInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    saveEditor();
  }
});

editor.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    closeEditor();
  }
});

window.addEventListener('popstate', () => {
  if (!editor.hidden) hideEditor();
});

window.addEventListener('hashchange', route);

// The app stayed open past midnight: the Track box moves on to the new day.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !followToday) return;
  const today = dayKey();
  if (today !== trackDay) {
    trackDay = today;
    refreshTrack();
  }
});

// Another tab changed the data: reload it and redraw the overview.
window.addEventListener('storage', (e) => {
  if (e.key !== STORAGE_KEY) return;
  habits = loadHabits();
  if (!current) renderList();
});

route();

initSync({ getLocal: localRecords, applyRemote, onChange: onSyncChange, onReminders: updateReminders });

if ('serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
