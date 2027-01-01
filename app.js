/* =====================================================================
   Write My Tasks — Vanilla ES6+ Application Logic
   Works directly via file:// on PC AND as an installable PWA over http(s)
   ===================================================================== */

(() => {
  'use strict';

  /* ---------- Constants ---------- */
  const STORAGE_KEY = 'writeMyTasks_v1';
  const HOUR_PX = 72;         // 72px per hour (1.2px / minute)
  const SNAP_MIN = 15;        // Snap drags/resizes to 15-minute intervals
  const MIN_DURATION = 15;    // Minimum scheduled block duration (minutes)
  const DEFAULT_DURATION = 60;// Default block length when dropped from drawer

  // 12 harmonious color-wheel wedges + neutral slate center matching wireframe
  const WHEEL_COLORS = [
    { hex: '#FDE047', name: 'Lemon' },
    { hex: '#FBBF24', name: 'Amber' },
    { hex: '#FB923C', name: 'Tangerine' },
    { hex: '#F87171', name: 'Coral' },
    { hex: '#FB7185', name: 'Rose' },
    { hex: '#E879F9', name: 'Orchid' },
    { hex: '#A78BFA', name: 'Lavender' },
    { hex: '#818CF8', name: 'Periwinkle' },
    { hex: '#60A5FA', name: 'Sky' },
    { hex: '#38BDF8', name: 'Ice Blue' },
    { hex: '#2DD4BF', name: 'Teal' },
    { hex: '#4ADE80', name: 'Mint' }
  ];
  const NEUTRAL_COLOR = '#CBD5E1'; // Wireframe default blue-grey note

  const PRIORITIES = {
    critical: { label: 'REALLY IMPORTANT', short: 'Really Important', rank: 4, icon: 'alert' },
    high:     { label: 'IMPORTANT',        short: 'Important',        rank: 3, icon: 'flag' },
    medium:   { label: 'NORMAL',           short: 'Normal',           rank: 2, icon: 'dot' },
    low:      { label: 'LOW PRIORITY',     short: 'Low Priority',     rank: 1, icon: 'minus' }
  };

  /* ---------- State ---------- */
  let state = loadState();
  let taskTerm = 'short'; // 'short' | 'long'
  let activeTab = 'tasks'; // 'tasks' | 'schedule' | 'overview'
  let scheduleView = 'daily'; // 'daily' | 'weekly' | 'monthly'
  let overviewView = 'daily'; // 'daily' | 'weekly' | 'monthly'
  let scheduleDate = startOfDay(new Date());
  let overviewDate = startOfDay(new Date());
  let drawerFilter = 'unscheduled'; // 'unscheduled' | 'all'
  let taskFilters = { search: '', status: 'all', priority: 'all', sort: 'created-desc' };
  let selectedWheelColor = NEUTRAL_COLOR;
  let draggedTaskId = null; // HTML5 drawer drag
  let undoSnapshot = null;
  let undoTimer = null;
  let resetConfirmArmed = false;
  let resetConfirmTimer = null;
  let scheduleScrollInitialized = false;
  let overviewScrollInitialized = false;
  let activeDropPreview = null;

  /* ---------- DOM Cache ---------- */
  const $ = (id) => document.getElementById(id);

  /* ---------- Initialization ---------- */
  function init() {
    applyTheme(state.theme);
    renderColorWheel();
    bindNavigation();
    bindTasksControls();
    bindScheduleControls();
    bindOverviewControls();
    bindTaskModal();
    bindBackupModal();
    bindGlobalEvents();
    registerServiceWorkerSafely();

    // Respect URL hash shortcuts from PWA manifest
    const hash = location.hash.replace('#', '');
    if (hash === 'schedule' || hash === 'overview' || hash === 'tasks' || hash === 'progress') {
      switchTab(hash);
    } else {
      switchTab('tasks');
    }

    // Refresh current-time indicator line every minute
    setInterval(updateNowLines, 60000);
  }

  function loadState() {
    const fallback = {
      version: 1,
      theme: 'light',
      drawerOpen: true,
      tasks: [],
      blocks: []
    };
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return fallback;
      return {
        version: 1,
        theme: parsed.theme === 'dark' ? 'dark' : 'light',
        drawerOpen: parsed.drawerOpen !== false,
        tasks: Array.isArray(parsed.tasks) ? parsed.tasks.map(sanitizeTask).filter(Boolean) : [],
        blocks: Array.isArray(parsed.blocks) ? parsed.blocks.map(sanitizeBlock).filter(Boolean) : []
      };
    } catch (_) {
      return fallback;
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      showToast('Storage full — consider saving a JSON backup.');
    }
  }

  function sanitizeTask(t) {
    if (!t || typeof t !== 'object' || !t.title) return null;
    return {
      id: String(t.id || uid('t')),
      title: String(t.title).slice(0, 120),
      description: String(t.description || '').slice(0, 3000),
      dueDate: /^\d{4}-\d{2}-\d{2}$/.test(String(t.dueDate || '')) ? String(t.dueDate) : '',
      priority: PRIORITIES[t.priority] ? t.priority : 'medium',
      color: /^#[0-9a-fA-F]{6}$/.test(String(t.color || '')) ? String(t.color).toUpperCase() : NEUTRAL_COLOR,
      completed: Boolean(t.completed),
      type: t.type === 'long' ? 'long' : 'short',
      subtasks: (Array.isArray(t.subtasks) ? t.subtasks : []).filter((s) => s && s.title).slice(0, 50)
        .map((s) => ({ title: String(s.title).slice(0, 120), done: Boolean(s.done) })),
      createdAt: Number(t.createdAt) || Date.now(),
      updatedAt: Number(t.updatedAt) || Date.now()
    };
  }

  function sanitizeBlock(b) {
    if (!b || typeof b !== 'object' || !b.taskId) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.date || ''))) return null;
    const startMin = clamp(Math.round(Number(b.startMin) / 5) * 5 || 0, 0, 1440 - MIN_DURATION);
    const endMin = clamp(Math.round(Number(b.endMin) / 5) * 5 || startMin + 60, startMin + MIN_DURATION, 1440);
    return {
      id: String(b.id || uid('b')),
      taskId: String(b.taskId),
      date: String(b.date),
      startMin,
      endMin
    };
  }

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  /* ---------- Utilities ---------- */
  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function startOfDay(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  function addDays(d, n) {
    const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    copy.setDate(copy.getDate() + n);
    return copy;
  }

  function toISODate(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function parseISODate(iso) {
    if (!iso) return null;
    const [y, m, d] = iso.split('-').map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d);
  }

  function formatDDMMYY(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y.slice(-2)}`;
  }

  function formatLongDate(d) {
    return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  }

  function formatShortDate(d) {
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function getWeekStart(d) {
    // Monday-based week
    const day = d.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    return addDays(d, diff);
  }

  function formatMinutes(totalMin, compact = false) {
    const clamped = clamp(Math.round(totalMin), 0, 1440);
    if (clamped === 1440) return '12:00 AM';
    const h24 = Math.floor(clamped / 60);
    const m = clamped % 60;
    const suffix = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    if (compact && m === 0) return `${h12}${suffix.toLowerCase()}`;
    return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
  }

  function formatHourAxis(h24) {
    if (h24 === 0) return '12AM';
    if (h24 < 12) return `${h24}AM`;
    if (h24 === 12) return '12PM';
    return `${h24 - 12}PM`;
  }

  function formatDuration(mins) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h === 0) return `${m}m`;
    if (m === 0) return `${h}h`;
    return `${h}h ${m}m`;
  }

  function minutesToTimeInput(mins) {
    const h = Math.floor(clamp(mins, 0, 1439) / 60);
    const m = clamp(mins, 0, 1439) % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  function timeInputToMinutes(str) {
    if (!str || !str.includes(':')) return 0;
    const [h, m] = str.split(':').map(Number);
    return clamp((h || 0) * 60 + (m || 0), 0, 1440);
  }

  function isOverdue(task) {
    if (!task.dueDate || task.completed) return false;
    return task.dueDate < toISODate(new Date());
  }

  function getTaskById(id) {
    return state.tasks.find((t) => t.id === id) || null;
  }

  /* ---------- Color Math for Sticky Notes (Light + Dark modes) ---------- */
  function hexToRgb(hex) {
    const clean = hex.replace('#', '');
    const n = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function mixRgb(a, b, weightA) {
    return {
      r: Math.round(a.r * weightA + b.r * (1 - weightA)),
      g: Math.round(a.g * weightA + b.g * (1 - weightA)),
      b: Math.round(a.b * weightA + b.b * (1 - weightA))
    };
  }

  function rgbStr(c) {
    return `rgb(${c.r}, ${c.g}, ${c.b})`;
  }

  function rgbAlpha(c, a) {
    return `rgba(${c.r}, ${c.g}, ${c.b}, ${a})`;
  }

  function getNoteStyle(hex) {
    const base = hexToRgb(hex || NEUTRAL_COLOR);
    const isDark = state.theme === 'dark';
    if (isDark) {
      const darkBase = { r: 36, g: 36, b: 42 };
      const bg = mixRgb(base, darkBase, 0.25);
      const border = rgbAlpha(base, 0.42);
      const accent = rgbStr(mixRgb(base, { r: 255, g: 255, b: 255 }, 0.85));
      return `--note-bg:${rgbStr(bg)};--note-border:${border};--note-accent:${accent};--note-text:#F3F4F6;--note-check:${accent};`;
    }
    // Light mode: crisp soft pastel tint keeping user's chosen hue recognizable
    const white = { r: 255, g: 255, b: 255 };
    const slate = { r: 30, g: 41, b: 59 };
    const bg = mixRgb(base, white, 0.34);
    const border = rgbAlpha(mixRgb(base, slate, 0.72), 0.22);
    const accent = rgbStr(mixRgb(base, slate, 0.72));
    return `--note-bg:${rgbStr(bg)};--note-border:${border};--note-accent:${accent};--note-text:#1E293B;--note-check:${accent};`;
  }

  /* ---------- Priority SVG Icons ---------- */
  function priorityIconSvg(priority) {
    if (priority === 'critical') {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
    }
    if (priority === 'high') {
      return '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 3v18a1 1 0 1 0 2 0v-6h11.2a.8.8 0 0 0 .64-1.28L16.3 10.3l2.54-3.42A.8.8 0 0 0 18.2 5.6H7V3a1 1 0 1 0-2 0z"/></svg>';
    }
    if (priority === 'medium') {
      return '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="5.5"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"><line x1="6" y1="12" x2="18" y2="12"/></svg>';
  }

  function renderPriorityBadge(priority, short = false) {
    const p = PRIORITIES[priority] || PRIORITIES.medium;
    return `<span class="priority-badge priority-${priority}">${priorityIconSvg(priority)}<span>${escapeHtml(short ? p.short : p.label)}</span></span>`;
  }

  /* ---------- Theme ---------- */
  function applyTheme(theme) {
    state.theme = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', state.theme);
    const label = $('themeLabel');
    if (label) label.textContent = state.theme === 'dark' ? 'Light mode' : 'Dark mode';
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', state.theme === 'dark' ? '#17171A' : '#DC4C3E');
  }

  function toggleTheme() {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    saveState();
    rerenderActiveTab();
  }

  /* ---------- Navigation ---------- */
  function bindNavigation() {
    document.querySelectorAll('.nav-item[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
    $('brandBtn').addEventListener('click', () => switchTab('tasks'));
    $('themeToggleBtn').addEventListener('click', toggleTheme);
    $('backupBtn').addEventListener('click', openBackupModal);
  }

  function switchTab(tab) {
    activeTab = tab;
    document.querySelectorAll('.nav-item[data-tab]').forEach((btn) => {
      const isAct = btn.dataset.tab === tab;
      btn.classList.toggle('active', isAct);
      if (isAct) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });

    $('viewTasks').hidden = tab !== 'tasks';
    $('viewSchedule').hidden = tab !== 'schedule';
    $('viewOverview').hidden = tab !== 'overview';
    $('viewProgress').hidden = tab !== 'progress';
    $('stickyArrowFab').hidden = tab !== 'tasks';

    if (history.replaceState) {
      history.replaceState(null, '', `#${tab}`);
    }
    rerenderActiveTab();
  }

  function rerenderActiveTab() {
    updateTasksBadge();
    if (activeTab === 'tasks') renderTasksTab();
    else if (activeTab === 'schedule') renderScheduleTab();
    else if (activeTab === 'overview') renderOverviewTab();
    else if (activeTab === 'progress') renderProgressTab();
  }

  function updateTasksBadge() {
    const activeCount = state.tasks.filter((t) => !t.completed).length;
    const badge = $('tasksBadge');
    badge.textContent = String(activeCount);
    badge.hidden = activeCount === 0;
  }

  /* ---------- Modals & Background Frost ---------- */
  function openModal(id) {
    const el = $(id);
    if (!el) return;
    el.hidden = false;
    document.body.classList.add('modal-open');
  }

  function closeModal(id) {
    const el = $(id);
    if (!el) return;
    el.hidden = true;
    // Keep blur if another modal is still open
    const anyOpen = Array.from(document.querySelectorAll('.modal-backdrop')).some((m) => !m.hidden);
    if (!anyOpen) document.body.classList.remove('modal-open');
    if (id === 'backupModalBackdrop') disarmResetButton();
  }

  function closeAllModals() {
    document.querySelectorAll('.modal-backdrop').forEach((m) => (m.hidden = true));
    document.body.classList.remove('modal-open');
    disarmResetButton();
  }

  /* ---------- Interactive SVG Color Wheel ---------- */
  function renderColorWheel() {
    const mount = $('colorWheelMount');
    const cx = 50, cy = 50, rOuter = 46, rInner = 20;
    const count = WHEEL_COLORS.length;
    const step = (Math.PI * 2) / count;

    let paths = '';
    WHEEL_COLORS.forEach((c, i) => {
      const a0 = i * step - Math.PI / 2;
      const a1 = a0 + step;
      const x1 = cx + rOuter * Math.cos(a0);
      const y1 = cy + rOuter * Math.sin(a0);
      const x2 = cx + rOuter * Math.cos(a1);
      const y2 = cy + rOuter * Math.sin(a1);
      const x3 = cx + rInner * Math.cos(a1);
      const y3 = cy + rInner * Math.sin(a1);
      const x4 = cx + rInner * Math.cos(a0);
      const y4 = cy + rInner * Math.sin(a0);
      const d = `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${rOuter} ${rOuter} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)} L ${x3.toFixed(2)} ${y3.toFixed(2)} A ${rInner} ${rInner} 0 0 0 ${x4.toFixed(2)} ${y4.toFixed(2)} Z`;
      paths += `<path class="wheel-wedge" data-color="${c.hex}" d="${d}" fill="${c.hex}" role="radio" aria-label="${c.name}" aria-checked="false"><title>${c.name}</title></path>`;
    });

    // Center neutral blue-grey swatch (matches wireframe default note color!)
    paths += `<circle class="wheel-wedge" data-color="${NEUTRAL_COLOR}" cx="50" cy="50" r="15.5" fill="${NEUTRAL_COLOR}" role="radio" aria-label="Soft Slate (Default)" aria-checked="true"><title>Soft Slate (Default)</title></circle>`;

    mount.innerHTML = `<svg class="wheel-svg" viewBox="0 0 100 100">${paths}</svg>`;

    mount.querySelectorAll('[data-color]').forEach((el) => {
      el.addEventListener('click', () => setSelectedWheelColor(el.dataset.color));
    });
    setSelectedWheelColor(selectedWheelColor);
  }

  function setSelectedWheelColor(hex) {
    selectedWheelColor = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.toUpperCase() : NEUTRAL_COLOR;
    $('colorPreviewName').textContent = selectedWheelColor;
    $('customColorInput').value = selectedWheelColor;

    document.querySelectorAll('#colorWheelMount [data-color]').forEach((el) => {
      const match = el.dataset.color.toUpperCase() === selectedWheelColor;
      el.classList.toggle('selected', match);
      el.setAttribute('aria-checked', match ? 'true' : 'false');
    });

    // Subtle colored top accent on the frosted sticky modal card!
    const card = $('taskModalCard');
    if (card) card.style.borderTop = `5px solid ${selectedWheelColor}`;
  }

  /* ==================== TASKS TAB ==================== */
  function bindTasksControls() {
    $('addTaskTopBtn').addEventListener('click', () => openTaskModal());
    $('stickyArrowFab').addEventListener('click', () => openTaskModal());
    $('emptyDrawBtn').addEventListener('click', () => openTaskModal());
    $('emptyLoadDemoBtn').addEventListener('click', loadDemoData);

    $('taskSearchInput').addEventListener('input', (e) => {
      taskFilters.search = e.target.value.trim().toLowerCase();
      renderTasksTab();
    });

    document.querySelectorAll('[data-status-filter]').forEach((chip) => {
      chip.addEventListener('click', () => {
        document.querySelectorAll('[data-status-filter]').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        taskFilters.status = chip.dataset.statusFilter;
        renderTasksTab();
      });
    });

    $('priorityFilterSelect').addEventListener('change', (e) => {
      taskFilters.priority = e.target.value;
      renderTasksTab();
    });

    $('sortSelect').addEventListener('change', (e) => {
      taskFilters.sort = e.target.value;
      renderTasksTab();
    });

    $('clearFiltersBtn').addEventListener('click', () => {
      taskFilters = { search: '', status: 'all', priority: 'all', sort: 'created-desc' };
      $('taskSearchInput').value = '';
      $('priorityFilterSelect').value = 'all';
      $('sortSelect').value = 'created-desc';
      document.querySelectorAll('[data-status-filter]').forEach((c) => c.classList.toggle('active', c.dataset.statusFilter === 'all'));
      renderTasksTab();
    });
  }

  function renderTasksTab() {
    const activeCount = state.tasks.filter((t) => !t.completed).length;
    const completedCount = state.tasks.length - activeCount;
    $('tasksSubtitle').textContent = `${activeCount} active · ${completedCount} completed`;

    const fab = $('stickyArrowFab');
    fab.classList.toggle('pulse-attention', state.tasks.length === 0);

    const emptyState = $('tasksEmptyState');
    const filteredEmpty = $('tasksFilteredEmpty');
    const grid = $('tasksGrid');

    if (state.tasks.length === 0) {
      emptyState.hidden = false;
      filteredEmpty.hidden = true;
      grid.innerHTML = '';
      return;
    }

    emptyState.hidden = true;
    const items = getFilteredSortedTasks();
    if (items.length === 0) {
      filteredEmpty.hidden = false;
      grid.innerHTML = '';
      return;
    }
    filteredEmpty.hidden = true;

    const html = items.map((task) => {
      const blocks = state.blocks.filter((b) => b.taskId === task.id);
      const nextBlock = blocks.slice().sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin)[0];
      const overdue = isOverdue(task);
      const dueHtml = task.dueDate
        ? `<span class="meta-pill${overdue ? ' overdue' : ''}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="4" width="18" height="18" rx="3"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
            ${formatDDMMYY(task.dueDate)}${overdue ? ' · Overdue' : ''}
          </span>`
        : '';

      const schedChip = nextBlock
        ? `<span class="scheduled-chip" title="Scheduled on timeline">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 15"/></svg>
            ${formatDDMMYY(nextBlock.date)} · ${formatMinutes(nextBlock.startMin, true)}${blocks.length > 1 ? ` (+${blocks.length - 1})` : ''}
          </span>`
        : '';

      return `
        <article class="note-card${task.completed ? ' is-completed' : ''}" style="${getNoteStyle(task.color)}" data-task-id="${escapeHtml(task.id)}">
          <div class="note-top">
            <button type="button" class="complete-check${task.completed ? ' checked' : ''}" data-action="toggle-complete" aria-label="${task.completed ? 'Mark task incomplete' : 'Mark task completed'}" title="${task.completed ? 'Mark active' : 'Mark done'}">
              <svg viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
            </button>
            <h3 class="note-title">${escapeHtml(task.title)}</h3>
            <div class="note-actions">
              <button type="button" class="note-icon-btn" data-action="schedule" title="Schedule on timeline" aria-label="Schedule task">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="4" width="18" height="18" rx="3"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
              </button>
              <button type="button" class="note-icon-btn" data-action="edit" title="Edit task" aria-label="Edit task">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
              </button>
              <button type="button" class="note-icon-btn" data-action="delete" title="Delete task" aria-label="Delete task">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
              </button>
            </div>
          </div>
          ${task.description ? `<p class="note-desc">${escapeHtml(task.description)}</p>` : '<p class="note-desc" style="opacity:0.45;font-style:italic;">No extra notes</p>'}
          ${subtasksHtml(task)}
          ${schedChip ? `<div>${schedChip}</div>` : ''}
          <div class="note-meta">
            ${dueHtml || '<span class="meta-pill" style="opacity:0.65;">No due date</span>'}
            ${renderPriorityBadge(task.priority)}
          </div>
        </article>
      `;
    }).join('');

    grid.innerHTML = html;

    grid.querySelectorAll('.note-card').forEach((card) => {
      const id = card.dataset.taskId;
      card.querySelector('[data-action="toggle-complete"]').addEventListener('click', (e) => {
        e.stopPropagation();
        toggleTaskComplete(id);
      });
      card.querySelector('[data-action="edit"]').addEventListener('click', (e) => {
        e.stopPropagation();
        openTaskModal(id);
      });
      card.querySelector('[data-action="delete"]').addEventListener('click', (e) => {
        e.stopPropagation();
        deleteTask(id);
      });
      card.querySelector('[data-action="schedule"]').addEventListener('click', (e) => {
        e.stopPropagation();
        const existing = state.blocks.find((b) => b.taskId === id);
        if (existing) {
          scheduleDate = parseISODate(existing.date) || new Date();
        } else {
          state.drawerOpen = true;
          saveState();
        }
        switchTab('schedule');
        showToast('Drag the tile from the right drawer onto your timeline!');
      });
      card.querySelectorAll('[data-sub]').forEach((box) => {
        box.addEventListener('change', () => {
          const task = getTaskById(id);
          pushUndo();
          task.subtasks[Number(box.dataset.sub)].done = box.checked;
          task.completed = task.subtasks.every((s) => s.done);
          task.updatedAt = Date.now();
          saveState();
          rerenderActiveTab();
        });
      });
      card.addEventListener('dblclick', (e) => { if (!e.target.closest('.sub-item')) openTaskModal(id); });
    });
  }

  function getFilteredSortedTasks() {
    return getAllFilteredTasks().filter((t) => (t.type || 'short') === taskTerm);
  }

  function percentOf(t) {
    const subs = t.subtasks || [];
    if (t.type !== 'long' || !subs.length) return t.completed ? 100 : 0;
    return Math.round((subs.filter((s) => s.done).length / subs.length) * 100);
  }

  function barHtml(pct) {
    return `<div class="prog-row"><div class="prog-track" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><div class="prog-fill" style="width:${pct}%;background:hsl(${pct * 1.2},70%,42%)"></div></div><b style="color:hsl(${pct * 1.2},70%,38%)">${pct}%</b></div>`;
  }

  function subtasksHtml(t) {
    if (t.type !== 'long') return '';
    const list = (t.subtasks || []).map((s, i) => `<label class="sub-item"><input type="checkbox" data-sub="${i}"${s.done ? ' checked' : ''}><span>${escapeHtml(s.title)}</span></label>`).join('');
    return barHtml(percentOf(t)) + `<div class="sub-list">${list}</div>`;
  }

  function renderProgressTab() {
    const long = state.tasks.filter((t) => t.type === 'long');
    const short = state.tasks.filter((t) => t.type !== 'long');
    const avg = long.length ? Math.round(long.reduce((n, t) => n + percentOf(t), 0) / long.length) : 0;
    const row = (t) => {
      const subs = t.subtasks || [];
      const note = t.type === 'long' && subs.length ? `${subs.filter((s) => s.done).length} of ${subs.length} subtasks` : (t.completed ? 'Done' : 'Not done');
      return `<div class="prog-card"><div class="prog-head"><span>${escapeHtml(t.title)}</span><small>${note}</small></div>${barHtml(percentOf(t))}</div>`;
    };
    $('progressBody').innerHTML =
      (long.length ? `<div class="prog-card"><div class="prog-head"><span>All long-term projects</span><small>average</small></div>${barHtml(avg)}</div>` : '') +
      `<h2>Long-term</h2>${long.map(row).join('') || '<p>No long-term projects yet.</p>'}` +
      `<h2>Short-term</h2>${short.map(row).join('') || '<p>No short-term tasks yet.</p>'}`;
  }

  function getAllFilteredTasks() {
    let list = state.tasks.slice();
    if (taskFilters.status === 'active') list = list.filter((t) => !t.completed);
    else if (taskFilters.status === 'completed') list = list.filter((t) => t.completed);

    if (taskFilters.priority !== 'all') {
      list = list.filter((t) => t.priority === taskFilters.priority);
    }

    if (taskFilters.search) {
      const q = taskFilters.search;
      list = list.filter((t) => t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q));
    }

    list.sort((a, b) => {
      // Keep incomplete items gently above completed items unless explicitly viewing completed
      if (taskFilters.status === 'all' && a.completed !== b.completed) {
        return a.completed ? 1 : -1;
      }
      switch (taskFilters.sort) {
        case 'due-asc':
          if (!a.dueDate && !b.dueDate) return b.createdAt - a.createdAt;
          if (!a.dueDate) return 1;
          if (!b.dueDate) return -1;
          return a.dueDate.localeCompare(b.dueDate);
        case 'priority-desc':
          return (PRIORITIES[b.priority]?.rank || 0) - (PRIORITIES[a.priority]?.rank || 0) || b.createdAt - a.createdAt;
        case 'title-asc':
          return a.title.localeCompare(b.title);
        default:
          return b.createdAt - a.createdAt;
      }
    });
    return list;
  }

  function toggleTaskComplete(id) {
    const task = getTaskById(id);
    if (!task) return;
    pushUndo();
    task.completed = !task.completed;
    (task.subtasks || []).forEach((s) => { s.done = task.completed; });
    task.updatedAt = Date.now();
    saveState();
    rerenderActiveTab();
    showToast(task.completed ? `Marked "${task.title}" done` : `Reopened "${task.title}"`, true);
  }

  function deleteTask(id) {
    const task = getTaskById(id);
    if (!task) return;
    pushUndo();
    state.tasks = state.tasks.filter((t) => t.id !== id);
    state.blocks = state.blocks.filter((b) => b.taskId !== id);
    saveState();
    closeModal('taskModalBackdrop');
    rerenderActiveTab();
    showToast(`Deleted "${task.title}"`, true);
  }

  /* ==================== CREATE / EDIT STICKY NOTE MODAL ==================== */
  function syncTerm() {
    document.querySelectorAll('[data-term]').forEach((b) => b.classList.toggle('active', b.dataset.term === taskTerm));
  }

  function bindTaskModal() {
    $('taskTypeSelect').addEventListener('change', (e) => { $('subField').hidden = e.target.value !== 'long'; });
    $('stagesBtn').addEventListener('click', () => {
      const box = $('taskSubInput');
      box.value = [box.value.trim(), 'Planning\nMeeting\nDrafting\nMaking\nChecking\nPolishing\nSubmitting'].filter(Boolean).join('\n');
    });
    document.querySelectorAll('[data-term]').forEach((b) => b.addEventListener('click', () => {
      taskTerm = b.dataset.term;
      syncTerm();
      renderTasksTab();
    }));
    const dateInput = $('taskDateInput');
    dateInput.addEventListener('change', syncDateDisplay);
    $('clearDateBtn').addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dateInput.value = '';
      syncDateDisplay();
    });

    document.querySelectorAll('[data-quick-date]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const now = startOfDay(new Date());
        if (btn.dataset.quickDate === 'today') dateInput.value = toISODate(now);
        else if (btn.dataset.quickDate === 'tomorrow') dateInput.value = toISODate(addDays(now, 1));
        else if (btn.dataset.quickDate === 'nextweek') dateInput.value = toISODate(addDays(now, 7));
        syncDateDisplay();
      });
    });

    $('customColorInput').addEventListener('input', (e) => setSelectedWheelColor(e.target.value));

    $('modalDeleteTaskBtn').addEventListener('click', () => {
      const id = $('editingTaskId').value;
      if (id) deleteTask(id);
    });

    $('taskForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const title = $('taskTitleInput').value.trim();
      if (!title) {
        $('taskTitleInput').focus();
        showToast('Please enter a name for your task.');
        return;
      }
      const id = $('editingTaskId').value;
      const payload = {
        title,
        description: $('taskDescInput').value.trim(),
        dueDate: $('taskDateInput').value || '',
        priority: $('taskPrioritySelect').value || 'medium',
        color: selectedWheelColor,
        type: $('taskTypeSelect').value
      };
      const before = (id && getTaskById(id)) || {};
      const pool = (before.subtasks || []).slice();
      payload.subtasks = payload.type === 'long'
        ? $('taskSubInput').value.split('\n').map((x) => x.trim().slice(0, 120)).filter(Boolean).slice(0, 50).map((title) => {
          const i = pool.findIndex((s) => s.title === title);
          return { title, done: i > -1 ? pool.splice(i, 1)[0].done : false };
        })
        : [];
      if (payload.subtasks.length) payload.completed = payload.subtasks.every((s) => s.done);
      taskTerm = payload.type;
      syncTerm();

      if (id) {
        const existing = getTaskById(id);
        if (existing) {
          Object.assign(existing, payload, { updatedAt: Date.now() });
          showToast('Sticky note updated');
        }
      } else {
        state.tasks.unshift({
          id: uid('t'),
          ...payload,
          completed: false,
          createdAt: Date.now(),
          updatedAt: Date.now()
        });
        showToast('Sticky note created');
      }
      saveState();
      closeModal('taskModalBackdrop');
      rerenderActiveTab();
    });
  }

  function syncDateDisplay() {
    const val = $('taskDateInput').value;
    const disp = $('taskDateDisplay');
    const clearBtn = $('clearDateBtn');
    if (val) {
      disp.textContent = formatDDMMYY(val);
      disp.classList.remove('placeholder');
      clearBtn.hidden = false;
    } else {
      disp.textContent = 'DD/MM/YY';
      disp.classList.add('placeholder');
      clearBtn.hidden = true;
    }
  }

  function openTaskModal(taskId = null) {
    const task = taskId ? getTaskById(taskId) : null;
    $('editingTaskId').value = task ? task.id : '';
    $('taskModalTitle').textContent = task ? 'Edit sticky note' : 'Draw a sticky note';
    $('taskTitleInput').value = task ? task.title : '';
    $('taskDescInput').value = task ? task.description : '';
    $('taskDateInput').value = task ? task.dueDate : '';
    $('taskPrioritySelect').value = task ? task.priority : 'medium';
    $('modalDeleteTaskBtn').hidden = !task;
    $('taskTypeSelect').value = task ? task.type || 'short' : taskTerm;
    $('taskSubInput').value = task ? (task.subtasks || []).map((s) => s.title).join('\n') : '';
    $('subField').hidden = $('taskTypeSelect').value !== 'long';
    syncDateDisplay();
    setSelectedWheelColor(task ? task.color : NEUTRAL_COLOR);
    openModal('taskModalBackdrop');
    setTimeout(() => $('taskTitleInput').focus(), 40);
  }

  /* ==================== SCHEDULE TAB ==================== */
  function bindScheduleControls() {
    document.querySelectorAll('[data-sched-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        scheduleView = btn.dataset.schedView;
        updatePillSlider('schedulePillIndicator', 'data-sched-view', scheduleView);
        renderScheduleTab();
      });
    });

    $('schedPrevBtn').addEventListener('click', () => shiftScheduleDate(-1));
    $('schedTodayBtn').addEventListener('click', () => {
      scheduleDate = startOfDay(new Date());
      renderScheduleTab();
    });
    $('schedNextBtn').addEventListener('click', () => shiftScheduleDate(1));

    $('drawerToggleBtn').addEventListener('click', () => {
      state.drawerOpen = !state.drawerOpen;
      saveState();
      syncDrawerState();
    });

    $('drawerAddTaskBtn').addEventListener('click', () => openTaskModal());

    document.querySelectorAll('[data-drawer-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        drawerFilter = btn.dataset.drawerFilter;
        document.querySelectorAll('[data-drawer-filter]').forEach((b) => b.classList.toggle('active', b === btn));
        renderTaskDrawer();
      });
    });
  }

  function shiftScheduleDate(dir) {
    if (scheduleView === 'daily') scheduleDate = addDays(scheduleDate, dir);
    else if (scheduleView === 'weekly') scheduleDate = addDays(scheduleDate, dir * 7);
    else scheduleDate = new Date(scheduleDate.getFullYear(), scheduleDate.getMonth() + dir, 1);
    renderScheduleTab();
  }

  function syncDrawerState() {
    const drawer = $('taskDrawer');
    drawer.classList.toggle('open', state.drawerOpen);
    $('drawerToggleBtn').setAttribute('aria-expanded', state.drawerOpen ? 'true' : 'false');
  }

  function updatePillSlider(indicatorId, attr, value) {
    const order = ['daily', 'weekly', 'monthly'];
    const idx = Math.max(0, order.indexOf(value));
    const indicator = $(indicatorId);
    if (indicator) indicator.style.transform = `translateX(${idx * 100}%)`;
    document.querySelectorAll(`[${attr}]`).forEach((btn) => {
      const act = btn.getAttribute(attr) === value;
      btn.classList.toggle('active', act);
      btn.setAttribute('aria-selected', act ? 'true' : 'false');
    });
  }

  function getPeriodHeading(view, date) {
    if (view === 'daily') {
      const isToday = toISODate(date) === toISODate(new Date());
      return isToday ? `Today · ${formatLongDate(date)}` : formatLongDate(date);
    }
    if (view === 'weekly') {
      const start = getWeekStart(date);
      const end = addDays(start, 6);
      const sameMonth = start.getMonth() === end.getMonth();
      if (sameMonth) {
        return `${start.toLocaleDateString(undefined, { month: 'long' })} ${start.getDate()}–${end.getDate()}, ${end.getFullYear()}`;
      }
      return `${formatShortDate(start)} – ${formatShortDate(end)}, ${end.getFullYear()}`;
    }
    return date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  }

  function renderScheduleTab() {
    syncDrawerState();
    updatePillSlider('schedulePillIndicator', 'data-sched-view', scheduleView);
    $('scheduleHeading').textContent = getPeriodHeading(scheduleView, scheduleDate);
    $('scheduleHint').textContent = scheduleView === 'monthly'
      ? 'Drag tiles onto any date cell · Click a date to view details'
      : 'Drag tiles onto timeline · Resize top/bottom edges to change end time';

    renderTaskDrawer();
    const canvas = $('scheduleCanvas');
    const prevScroll = canvas.scrollTop;

    if (scheduleView === 'daily') {
      renderTimelineInto(canvas, [scheduleDate], { editable: true, isWeekly: false });
      restoreOrInitScroll(canvas, prevScroll, 'schedule');
    } else if (scheduleView === 'weekly') {
      const start = getWeekStart(scheduleDate);
      const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
      renderTimelineInto(canvas, days, { editable: true, isWeekly: true });
      restoreOrInitScroll(canvas, prevScroll, 'schedule');
    } else {
      renderMonthlyInto(canvas, scheduleDate, { editable: true });
    }
  }

  function restoreOrInitScroll(canvas, prevScroll, key) {
    const initialized = key === 'schedule' ? scheduleScrollInitialized : overviewScrollInitialized;
    if (!initialized) {
      // Scroll right to 7AM to match PDF Pages 6–8!
      canvas.scrollTop = Math.max(0, 7 * HOUR_PX - 18);
      if (key === 'schedule') scheduleScrollInitialized = true;
      else overviewScrollInitialized = true;
    } else {
      canvas.scrollTop = prevScroll;
    }
  }

  /* ---------- Right-Side Draggable Task Drawer ---------- */
  function renderTaskDrawer() {
    const listEl = $('drawerList');
    const scheduledIds = new Set(state.blocks.map((b) => b.taskId));
    let tasks = state.tasks.filter((t) => !t.completed);
    if (drawerFilter === 'unscheduled') {
      tasks = tasks.filter((t) => !scheduledIds.has(t.id));
    }

    if (tasks.length === 0) {
      const msg = state.tasks.length === 0
        ? 'No tasks yet. Create a sticky note first!'
        : (drawerFilter === 'unscheduled'
          ? 'All active tasks are scheduled! Switch to "All active" to place another block.'
          : 'No active tasks left — nice work!');
      listEl.innerHTML = `
        <div class="drawer-empty">
          <p style="margin:0;">${msg}</p>
          <button class="btn btn-primary btn-sm" id="drawerEmptyNewBtn">+ Draw sticky note</button>
        </div>
      `;
      $('drawerEmptyNewBtn').addEventListener('click', () => openTaskModal());
      return;
    }

    listEl.innerHTML = tasks.map((task) => `
      <div class="drawer-tile" draggable="true" data-task-id="${escapeHtml(task.id)}" style="${getNoteStyle(task.color)}" title="Drag onto timeline or click + to quick-schedule">
        <div class="drawer-tile-head">
          <span class="drawer-tile-title">${escapeHtml(task.title)}</span>
          <button type="button" class="drawer-quick-add" data-quick-schedule="${escapeHtml(task.id)}" title="Quick schedule on current date">+</button>
        </div>
        <div class="drawer-tile-meta">
          ${task.dueDate ? `<span>${formatDDMMYY(task.dueDate)}</span>` : '<span style="opacity:0.6;">Any date</span>'}
          ${renderPriorityBadge(task.priority, true)}
        </div>
      </div>
    `).join('');

    listEl.querySelectorAll('.drawer-tile').forEach((tile) => {
      const id = tile.dataset.taskId;
      tile.addEventListener('dragstart', (e) => {
        draggedTaskId = id;
        tile.classList.add('dragging');
        e.dataTransfer.setData('text/plain', id);
        e.dataTransfer.effectAllowed = 'copyMove';
      });
      tile.addEventListener('dragend', () => {
        tile.classList.remove('dragging');
        draggedTaskId = null;
        clearDropPreviews();
      });
      tile.addEventListener('dblclick', () => quickScheduleTask(id));
      tile.querySelector('[data-quick-schedule]').addEventListener('click', (e) => {
        e.stopPropagation();
        quickScheduleTask(id);
      });
    });
  }

  function findFreeSlot(dateStr, preferredStart = 540, duration = 60) {
    const dayBlocks = state.blocks
      .filter((b) => b.date === dateStr)
      .sort((a, b) => a.startMin - b.startMin);
    let candidate = preferredStart;
    while (candidate + duration <= 1440) {
      const hit = dayBlocks.find((b) => candidate < b.endMin && candidate + duration > b.startMin);
      if (!hit) return { startMin: candidate, endMin: candidate + duration };
      candidate = Math.ceil(hit.endMin / SNAP_MIN) * SNAP_MIN;
    }
    return { startMin: clamp(preferredStart, 0, 1440 - duration), endMin: clamp(preferredStart + duration, duration, 1440) };
  }

  function quickScheduleTask(taskId) {
    const dateStr = toISODate(scheduleDate);
    const slot = findFreeSlot(dateStr, 7 * 60, DEFAULT_DURATION);
    const block = { id: uid('b'), taskId, date: dateStr, ...slot };
    state.blocks.push(block);
    saveState();
    rerenderActiveTab();
    showToast(`Scheduled ${formatMinutes(slot.startMin)} – ${formatMinutes(slot.endMin)}`);
  }

  /* ==================== TIMELINE RENDERER (SHARED FOR SCHEDULE & OVERVIEW) ==================== */
  function renderTimelineInto(container, days, { editable, isWeekly }) {
    const todayStr = toISODate(new Date());
    const gridClass = isWeekly ? 'is-weekly' : 'is-daily';

    const headerCells = days.map((d) => {
      const dStr = toISODate(d);
      const isToday = dStr === todayStr;
      return `
        <div class="day-col-header${isToday ? ' is-today' : ''}">
          <span class="day-col-name">${d.toLocaleDateString(undefined, { weekday: isWeekly ? 'short' : 'long' })}</span>
          <span class="day-col-num">${d.getDate()}</span>
        </div>
      `;
    }).join('');

    let hourLabelsHtml = '';
    for (let h = 0; h < 24; h++) {
      if (h === 0) continue; // Keep top edge super clean
      hourLabelsHtml += `<span class="hour-label" style="top:${h * HOUR_PX}px;">${formatHourAxis(h)}</span>`;
    }

    const columnsHtml = days.map((d) => {
      const dStr = toISODate(d);
      const isToday = dStr === todayStr;
      const blocksHtml = renderDayBlocksHtml(dStr, editable);
      return `<div class="day-column${isToday ? ' is-today' : ''}" data-date="${dStr}">${blocksHtml}</div>`;
    }).join('');

    container.innerHTML = `
      <div class="timeline-wrapper">
        <div class="timeline-day-headers ${gridClass}">
          <div class="time-gutter-corner"></div>
          ${headerCells}
        </div>
        <div class="timeline-body ${gridClass}">
          <div class="time-gutter">${hourLabelsHtml}</div>
          ${columnsHtml}
        </div>
      </div>
    `;

    updateNowLines();

    // Wire events per column & block
    container.querySelectorAll('.day-column').forEach((col) => {
      const dateStr = col.dataset.date;

      if (editable) {
        // HTML5 Drag & Drop from right drawer onto timeline
        col.addEventListener('dragover', (e) => {
          if (!draggedTaskId) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          const startMin = pointerYToSnappedMin(e.clientY, col);
          const endMin = clamp(startMin + DEFAULT_DURATION, startMin + MIN_DURATION, 1440);
          showDropPreview(col, startMin, endMin);
          col.classList.add('drag-over');
        });
        col.addEventListener('dragleave', (e) => {
          if (!col.contains(e.relatedTarget)) {
            col.classList.remove('drag-over');
            if (activeDropPreview && activeDropPreview.parentElement === col) clearDropPreviews();
          }
        });
        col.addEventListener('drop', (e) => {
          e.preventDefault();
          const taskId = e.dataTransfer.getData('text/plain') || draggedTaskId;
          clearDropPreviews();
          col.classList.remove('drag-over');
          if (!taskId || !getTaskById(taskId)) return;
          const startMin = clamp(pointerYToSnappedMin(e.clientY, col), 0, 1440 - DEFAULT_DURATION);
          const endMin = clamp(startMin + DEFAULT_DURATION, startMin + MIN_DURATION, 1440);
          state.blocks.push({ id: uid('b'), taskId, date: dateStr, startMin, endMin });
          saveState();
          renderScheduleTab();
          showToast(`Scheduled ${formatMinutes(startMin)} – ${formatMinutes(endMin)}`);
        });

        // Attach pointer move + resize to every editable block
        col.querySelectorAll('.sched-block').forEach((el) => {
          attachBlockInteractions(el, container);
        });
      } else {
        // Overview: strictly read-only click for details
        col.querySelectorAll('.sched-block').forEach((el) => {
          el.addEventListener('click', () => openOverviewDetailModal(el.dataset.blockId));
        });
      }
    });
  }

  function renderDayBlocksHtml(dateStr, editable) {
    const blocks = state.blocks
      .filter((b) => b.date === dateStr && getTaskById(b.taskId))
      .sort((a, b) => a.startMin - b.startMin || (b.endMin - b.startMin) - (a.endMin - a.startMin));

    const layout = computeOverlapLayout(blocks);

    return blocks.map((b) => {
      const task = getTaskById(b.taskId);
      const pos = layout.get(b.id) || { col: 0, total: 1 };
      const top = (b.startMin / 60) * HOUR_PX;
      const height = Math.max(((b.endMin - b.startMin) / 60) * HOUR_PX, 22);
      const dur = b.endMin - b.startMin;
      const isCompact = dur < 40;
      const showMeta = dur >= 58;
      const showDesc = dur >= 105 && task.description;
      const widthPct = 100 / pos.total;
      const leftPct = pos.col * widthPct;

      return `
        <div class="sched-block ${editable ? 'editable' : 'readonly'}${isCompact ? ' compact' : ''}${task.completed ? ' is-completed' : ''}"
             data-block-id="${escapeHtml(b.id)}"
             style="top:${top}px;height:${height}px;left:calc(${leftPct}% + 3px);width:calc(${widthPct}% - 6px);${getNoteStyle(task.color)}">
          ${editable ? '<div class="resize-handle top" data-resize="top" title="Drag to change start time"></div>' : ''}
          ${task.completed && !isCompact ? '<span class="sb-check-dot" title="Completed">&#10003;</span>' : ''}
          <div class="sb-title">${escapeHtml(task.title)}</div>
          <div class="sb-time">${formatMinutes(b.startMin, isCompact)} – ${formatMinutes(b.endMin, isCompact)}</div>
          ${showMeta ? `
            <div class="sb-meta">
              ${task.dueDate ? `<span>${formatDDMMYY(task.dueDate)}</span>` : ''}
              ${renderPriorityBadge(task.priority, true)}
            </div>
          ` : ''}
          ${showDesc ? `<div class="sb-desc">${escapeHtml(task.description)}</div>` : ''}
          ${editable ? '<div class="resize-handle bottom" data-resize="bottom" title="Drag to resize end time"></div>' : ''}
        </div>
      `;
    }).join('');
  }

  /* Smart interval-packing for overlapping schedule blocks */
  function computeOverlapLayout(blocks) {
    const map = new Map();
    let cluster = [];
    let clusterEnd = -1;

    const flush = () => {
      if (!cluster.length) return;
      const colsEnd = [];
      cluster.forEach((b) => {
        let placed = colsEnd.findIndex((end) => b.startMin >= end);
        if (placed === -1) {
          placed = colsEnd.length;
          colsEnd.push(b.endMin);
        } else {
          colsEnd[placed] = b.endMin;
        }
        map.set(b.id, { col: placed, total: 1 });
      });
      const total = Math.max(1, colsEnd.length);
      cluster.forEach((b) => {
        map.get(b.id).total = total;
      });
      cluster = [];
      clusterEnd = -1;
    };

    blocks.forEach((b) => {
      if (cluster.length && b.startMin >= clusterEnd) flush();
      cluster.push(b);
      clusterEnd = Math.max(clusterEnd, b.endMin);
    });
    flush();
    return map;
  }

  function pointerYToSnappedMin(clientY, colEl) {
    const rect = colEl.getBoundingClientRect();
    const y = clamp(clientY - rect.top, 0, 24 * HOUR_PX);
    const rawMin = (y / HOUR_PX) * 60;
    return clamp(Math.floor(rawMin / SNAP_MIN) * SNAP_MIN, 0, 1440 - MIN_DURATION);
  }

  function showDropPreview(col, startMin, endMin) {
    if (!activeDropPreview) {
      activeDropPreview = document.createElement('div');
      activeDropPreview.className = 'drop-preview-slot';
    }
    if (activeDropPreview.parentElement !== col) col.appendChild(activeDropPreview);
    activeDropPreview.style.top = `${(startMin / 60) * HOUR_PX}px`;
    activeDropPreview.style.height = `${Math.max(((endMin - startMin) / 60) * HOUR_PX, 24)}px`;
    activeDropPreview.textContent = `${formatMinutes(startMin)} – ${formatMinutes(endMin)}`;
  }

  function clearDropPreviews() {
    if (activeDropPreview && activeDropPreview.parentElement) {
      activeDropPreview.parentElement.removeChild(activeDropPreview);
    }
    document.querySelectorAll('.day-column.drag-over, .month-cell.drag-over').forEach((el) => el.classList.remove('drag-over'));
  }

  function updateNowLines() {
    document.querySelectorAll('.now-indicator').forEach((el) => el.remove());
    const now = new Date();
    const todayStr = toISODate(now);
    const topPx = ((now.getHours() * 60 + now.getMinutes()) / 60) * HOUR_PX;
    document.querySelectorAll(`.day-column[data-date="${todayStr}"]`).forEach((col) => {
      const line = document.createElement('div');
      line.className = 'now-indicator';
      line.style.top = `${topPx}px`;
      col.appendChild(line);
    });
  }

  /* ---------- Pointer-Based Move & Resize (Smooth + 15-min Snap + Figma Tooltip) ---------- */
  function attachBlockInteractions(el, timelineContainer) {
    const blockId = el.dataset.blockId;
    const resizeTooltip = $('resizeTooltip');

    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const block = state.blocks.find((b) => b.id === blockId);
      if (!block) return;

      const handle = e.target.closest('[data-resize]');
      const mode = handle ? `resize-${handle.dataset.resize}` : 'move';
      e.preventDefault();
      e.stopPropagation();

      el.setPointerCapture(e.pointerId);
      const startY = e.clientY;
      const startX = e.clientX;
      const origStart = block.startMin;
      const origEnd = block.endMin;
      const origDate = block.date;
      const dur = origEnd - origStart;
      let moved = false;
      let curStart = origStart;
      let curEnd = origEnd;
      let curDate = origDate;
      let hoverDrawer = false;

      const drawerEl = $('taskDrawer');

      const updateTooltip = (clientX, clientY) => {
        const rect = el.getBoundingClientRect();
        resizeTooltip.hidden = false;
        resizeTooltip.innerHTML = hoverDrawer
          ? '<span>Release to unschedule</span>'
          : `<span>${formatMinutes(curStart)} – ${formatMinutes(curEnd)} (${formatDuration(curEnd - curStart)})</span><span class="dim-tag">w: ${Math.round(rect.width)} h: ${Math.round(rect.height)}</span>`;
        const left = clamp(clientX + 14, 12, window.innerWidth - 260);
        const top = clamp(clientY - 34, 12, window.innerHeight - 40);
        resizeTooltip.style.left = `${left}px`;
        resizeTooltip.style.top = `${top}px`;
      };

      const onMove = (ev) => {
        const dy = ev.clientY - startY;
        const dx = ev.clientX - startX;
        if (!moved && Math.hypot(dx, dy) < 5) return;
        moved = true;
        el.classList.add('is-interacting');

        const deltaMin = Math.round(((dy / HOUR_PX) * 60) / SNAP_MIN) * SNAP_MIN;

        if (mode === 'resize-bottom') {
          curEnd = clamp(origEnd + deltaMin, origStart + MIN_DURATION, 1440);
          el.style.height = `${Math.max(((curEnd - curStart) / 60) * HOUR_PX, 22)}px`;
        } else if (mode === 'resize-top') {
          curStart = clamp(origStart + deltaMin, 0, origEnd - MIN_DURATION);
          el.style.top = `${(curStart / 60) * HOUR_PX}px`;
          el.style.height = `${Math.max(((curEnd - curStart) / 60) * HOUR_PX, 22)}px`;
        } else {
          curStart = clamp(origStart + deltaMin, 0, 1440 - dur);
          curEnd = curStart + dur;
          el.style.top = `${(curStart / 60) * HOUR_PX}px`;

          // Check if pointer hovers over the right-side drawer to unschedule
          const drRect = drawerEl.getBoundingClientRect();
          hoverDrawer = state.drawerOpen && ev.clientX >= drRect.left && ev.clientY >= drRect.top && ev.clientY <= drRect.bottom;
          drawerEl.classList.toggle('unschedule-hover', hoverDrawer);

          // Check horizontal day column switch in Weekly view
          if (!hoverDrawer) {
            const cols = Array.from(timelineContainer.querySelectorAll('.day-column'));
            const hitCol = cols.find((c) => {
              const r = c.getBoundingClientRect();
              return ev.clientX >= r.left && ev.clientX <= r.right;
            });
            if (hitCol && hitCol.dataset.date !== curDate) {
              curDate = hitCol.dataset.date;
              hitCol.appendChild(el);
            }
          }
        }

        const timeLabel = el.querySelector('.sb-time');
        if (timeLabel) timeLabel.textContent = `${formatMinutes(curStart, curEnd - curStart < 40)} – ${formatMinutes(curEnd, curEnd - curStart < 40)}`;
        updateTooltip(ev.clientX, ev.clientY);
      };

      const onUp = (ev) => {
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerup', onUp);
        el.removeEventListener('pointercancel', onUp);
        el.classList.remove('is-interacting');
        resizeTooltip.hidden = true;
        drawerEl.classList.remove('unschedule-hover');

        if (!moved) {
          openBlockModal(blockId);
          return;
        }

        if (mode === 'move' && hoverDrawer) {
          pushUndo();
          state.blocks = state.blocks.filter((b) => b.id !== blockId);
          saveState();
          renderScheduleTab();
          showToast('Removed block from schedule', true);
          return;
        }

        if (curStart !== origStart || curEnd !== origEnd || curDate !== origDate) {
          block.startMin = curStart;
          block.endMin = curEnd;
          block.date = curDate;
          saveState();
          renderScheduleTab();
        }
      };

      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onUp);
      el.addEventListener('pointercancel', onUp);
    });
  }

  /* ==================== MONTHLY VIEW (SHARED) ==================== */
  function renderMonthlyInto(container, refDate, { editable }) {
    const year = refDate.getFullYear();
    const month = refDate.getMonth();
    const firstOfMonth = new Date(year, month, 1);
    const startOffset = firstOfMonth.getDay() === 0 ? 6 : firstOfMonth.getDay() - 1; // Monday start
    const gridStart = addDays(firstOfMonth, -startOffset);
    const todayStr = toISODate(new Date());

    const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
      .map((w) => `<div class="month-weekday">${w}</div>`).join('');

    let cells = '';
    for (let i = 0; i < 42; i++) {
      const d = addDays(gridStart, i);
      const dStr = toISODate(d);
      const otherMonth = d.getMonth() !== month;
      const isToday = dStr === todayStr;

      const dayBlocks = state.blocks
        .filter((b) => b.date === dStr && getTaskById(b.taskId))
        .sort((a, b) => a.startMin - b.startMin);
      const scheduledTaskIds = new Set(dayBlocks.map((b) => b.taskId));
      const dueTasks = state.tasks.filter((t) => t.dueDate === dStr && !scheduledTaskIds.has(t.id));

      const combined = [
        ...dayBlocks.map((b) => ({ kind: 'block', block: b, task: getTaskById(b.taskId) })),
        ...dueTasks.map((t) => ({ kind: 'due', task: t }))
      ];

      const maxShow = 3;
      const pills = combined.slice(0, maxShow).map((item) => {
        const t = item.task;
        if (item.kind === 'block') {
          return `<div class="month-event-pill${t.completed ? ' is-completed' : ''}" style="${getNoteStyle(t.color)}" title="${escapeHtml(t.title)} (${formatMinutes(item.block.startMin)}–${formatMinutes(item.block.endMin)})">
            <span class="month-event-time">${formatMinutes(item.block.startMin, true)}</span>
            <span>${escapeHtml(t.title)}</span>
          </div>`;
        }
        return `<div class="month-event-pill due-only${t.completed ? ' is-completed' : ''}" style="${getNoteStyle(t.color)}" title="Due: ${escapeHtml(t.title)}">
          <span>${escapeHtml(t.title)}</span>
        </div>`;
      }).join('');

      const moreHtml = combined.length > maxShow
        ? `<div class="month-more-link">+${combined.length - maxShow} more</div>`
        : '';

      cells += `
        <div class="month-cell${otherMonth ? ' other-month' : ''}${isToday ? ' is-today' : ''}" data-date="${dStr}">
          <div class="month-day-num">${d.getDate()}</div>
          ${pills}
          ${moreHtml}
        </div>
      `;
    }

    container.innerHTML = `
      <div class="month-wrapper">
        <div class="month-weekdays">${weekdays}</div>
        <div class="month-grid">${cells}</div>
      </div>
    `;

    container.querySelectorAll('.month-cell').forEach((cell) => {
      const dateStr = cell.dataset.date;
      cell.addEventListener('click', () => openDaySummaryModal(dateStr, editable));

      if (editable) {
        cell.addEventListener('dragover', (e) => {
          if (!draggedTaskId) return;
          e.preventDefault();
          cell.classList.add('drag-over');
        });
        cell.addEventListener('dragleave', () => cell.classList.remove('drag-over'));
        cell.addEventListener('drop', (e) => {
          e.preventDefault();
          cell.classList.remove('drag-over');
          const taskId = e.dataTransfer.getData('text/plain') || draggedTaskId;
          if (!taskId || !getTaskById(taskId)) return;
          const slot = findFreeSlot(dateStr, 9 * 60, DEFAULT_DURATION);
          state.blocks.push({ id: uid('b'), taskId, date: dateStr, ...slot });
          saveState();
          renderScheduleTab();
          showToast(`Scheduled on ${formatDDMMYY(dateStr)} at ${formatMinutes(slot.startMin)}`);
        });
      }
    });
  }

  /* ==================== QUICK EDIT BLOCK MODAL (SCHEDULE TAB) ==================== */
  function openBlockModal(blockId) {
    const block = state.blocks.find((b) => b.id === blockId);
    if (!block) return;
    const task = getTaskById(block.taskId);
    if (!task) return;

    $('blockModalTitle').textContent = 'Edit scheduled block';
    $('blockModalBody').innerHTML = `
      <div class="detail-note-preview" style="${getNoteStyle(task.color)}">
        <h3>${escapeHtml(task.title)}</h3>
        ${task.description ? `<p>${escapeHtml(task.description)}</p>` : '<p style="opacity:0.55;font-style:italic;">No description</p>'}
      </div>
      <div class="block-time-form">
        <label>Date<input type="date" id="bmDate" value="${block.date}" /></label>
        <label>Start<input type="time" id="bmStart" value="${minutesToTimeInput(block.startMin)}" step="900" /></label>
        <label>End<input type="time" id="bmEnd" value="${minutesToTimeInput(block.endMin === 1440 ? 1439 : block.endMin)}" step="900" /></label>
      </div>
      <div class="modal-actions-spread">
        <div style="display:flex;gap:6px;">
          <button type="button" class="btn btn-danger-ghost btn-sm" id="bmUnschedule">Unschedule</button>
          <button type="button" class="btn btn-ghost btn-sm" id="bmToggleDone">${task.completed ? 'Mark active' : 'Mark done'}</button>
        </div>
        <div style="display:flex;gap:6px;">
          <button type="button" class="btn btn-ghost btn-sm" id="bmEditTask">Edit note</button>
          <button type="button" class="btn btn-confirm btn-sm" id="bmSave">Save time</button>
        </div>
      </div>
    `;

    $('bmUnschedule').addEventListener('click', () => {
      pushUndo();
      state.blocks = state.blocks.filter((b) => b.id !== blockId);
      saveState();
      closeModal('blockModalBackdrop');
      rerenderActiveTab();
      showToast('Removed from schedule', true);
    });

    $('bmToggleDone').addEventListener('click', () => {
      toggleTaskComplete(task.id);
      closeModal('blockModalBackdrop');
    });

    $('bmEditTask').addEventListener('click', () => {
      closeModal('blockModalBackdrop');
      openTaskModal(task.id);
    });

    $('bmSave').addEventListener('click', () => {
      const dateVal = $('bmDate').value || block.date;
      const sMin = timeInputToMinutes($('bmStart').value);
      let eMin = timeInputToMinutes($('bmEnd').value);
      if (eMin <= sMin) eMin = clamp(sMin + DEFAULT_DURATION, sMin + MIN_DURATION, 1440);
      block.date = dateVal;
      block.startMin = sMin;
      block.endMin = clamp(eMin, sMin + MIN_DURATION, 1440);
      saveState();
      closeModal('blockModalBackdrop');
      rerenderActiveTab();
      showToast('Block time updated');
    });

    openModal('blockModalBackdrop');
  }

  /* ==================== OVERVIEW TAB (STRICTLY READ-ONLY) ==================== */
  function bindOverviewControls() {
    document.querySelectorAll('[data-ov-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        overviewView = btn.dataset.ovView;
        updatePillSlider('overviewPillIndicator', 'data-ov-view', overviewView);
        renderOverviewTab();
      });
    });

    $('ovPrevBtn').addEventListener('click', () => shiftOverviewDate(-1));
    $('ovTodayBtn').addEventListener('click', () => {
      overviewDate = startOfDay(new Date());
      renderOverviewTab();
    });
    $('ovNextBtn').addEventListener('click', () => shiftOverviewDate(1));
  }

  function shiftOverviewDate(dir) {
    if (overviewView === 'daily') overviewDate = addDays(overviewDate, dir);
    else if (overviewView === 'weekly') overviewDate = addDays(overviewDate, dir * 7);
    else overviewDate = new Date(overviewDate.getFullYear(), overviewDate.getMonth() + dir, 1);
    renderOverviewTab();
  }

  function getOverviewDateRange() {
    if (overviewView === 'daily') {
      const iso = toISODate(overviewDate);
      return { start: iso, end: iso, days: [overviewDate] };
    }
    if (overviewView === 'weekly') {
      const ws = getWeekStart(overviewDate);
      const days = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
      return { start: toISODate(days[0]), end: toISODate(days[6]), days };
    }
    const first = new Date(overviewDate.getFullYear(), overviewDate.getMonth(), 1);
    const last = new Date(overviewDate.getFullYear(), overviewDate.getMonth() + 1, 0);
    return { start: toISODate(first), end: toISODate(last), days: null };
  }

  function renderOverviewTab() {
    updatePillSlider('overviewPillIndicator', 'data-ov-view', overviewView);
    $('overviewDateSubtitle').textContent = getPeriodHeading(overviewView, overviewDate);

    const range = getOverviewDateRange();
    const periodBlocks = state.blocks.filter((b) => b.date >= range.start && b.date <= range.end && getTaskById(b.taskId));
    const totalMins = periodBlocks.reduce((sum, b) => sum + (b.endMin - b.startMin), 0);
    const uniqueTasks = new Set(periodBlocks.map((b) => b.taskId));
    const periodDueCount = state.tasks.filter((t) => t.dueDate >= range.start && t.dueDate <= range.end).length;
    const completedTotal = state.tasks.filter((t) => t.completed).length;
    const highCount = state.tasks.filter((t) => !t.completed && (t.priority === 'critical' || t.priority === 'high')).length;

    $('overviewStats').innerHTML = `
      <div class="stat-card"><span class="stat-label">Scheduled Blocks</span><span class="stat-value">${periodBlocks.length}</span></div>
      <div class="stat-card"><span class="stat-label">Planned Time</span><span class="stat-value">${formatDuration(totalMins)}</span></div>
      <div class="stat-card"><span class="stat-label">Completed Tasks</span><span class="stat-value">${completedTotal}</span></div>
      <div class="stat-card"><span class="stat-label">High Priority</span><span class="stat-value">${highCount}</span></div>
    `;

    const canvas = $('overviewCanvas');
    // Match PDF Page 1 charming empty state when nothing is scheduled or created yet!
    if (state.tasks.length === 0 || (periodBlocks.length === 0 && periodDueCount === 0 && overviewView !== 'monthly')) {
      const noTasksAtAll = state.tasks.length === 0;
      canvas.innerHTML = `
        <div class="empty-state">
          <svg class="empty-plane-svg" viewBox="0 0 320 220" fill="none" aria-hidden="true">
            <path d="M 152 104 C 206 130, 178 190, 128 176 C 88 164, 96 118, 134 118 C 194 118, 250 156, 286 210"
                  stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="9 9" opacity="0.38"/>
            <g class="plane-float">
              <path d="M 38 38 L 194 64 L 138 92 L 118 134 L 106 86 Z"
                    fill="var(--surface)" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" opacity="0.72"/>
              <path d="M 38 38 L 138 92 L 118 134 Z" fill="currentColor" opacity="0.08"/>
              <line x1="38" y1="38" x2="138" y2="92" stroke="currentColor" stroke-width="2" opacity="0.45"/>
            </g>
          </svg>
          <h2 class="empty-title">Nothing Here~</h2>
          <p class="empty-desc">${noTasksAtAll ? 'Go to tabs to see stuff! Create sticky notes in Tasks and drag them onto Schedule.' : 'No scheduled entries in this ' + overviewView.replace('ly', '') + ' view yet.'}</p>
          <div class="empty-actions">
            <button class="btn btn-primary" id="ovGoTasksBtn">Go to Tasks</button>
            <button class="btn btn-ghost" id="ovGoScheduleBtn">Go to Schedule</button>
          </div>
        </div>
      `;
      $('ovGoTasksBtn').addEventListener('click', () => switchTab('tasks'));
      $('ovGoScheduleBtn').addEventListener('click', () => switchTab('schedule'));
      return;
    }

    const prevScroll = canvas.scrollTop;
    if (overviewView === 'daily') {
      renderTimelineInto(canvas, range.days, { editable: false, isWeekly: false });
      restoreOrInitScroll(canvas, prevScroll, 'overview');
    } else if (overviewView === 'weekly') {
      renderTimelineInto(canvas, range.days, { editable: false, isWeekly: true });
      restoreOrInitScroll(canvas, prevScroll, 'overview');
    } else {
      renderMonthlyInto(canvas, overviewDate, { editable: false });
    }
  }

  function openOverviewDetailModal(blockId) {
    const block = state.blocks.find((b) => b.id === blockId);
    if (!block) return;
    const task = getTaskById(block.taskId);
    if (!task) return;
    const p = PRIORITIES[task.priority] || PRIORITIES.medium;

    $('overviewModalTitle').textContent = 'Task details · View only';
    $('overviewModalBody').innerHTML = `
      <div class="detail-note-preview" style="${getNoteStyle(task.color)}">
        <h3>${escapeHtml(task.title)}</h3>
        <p>${task.description ? escapeHtml(task.description) : 'No description provided.'}</p>
      </div>
      <div class="detail-kv-grid">
        <div class="kv-box"><span>Scheduled Time</span><strong>${formatMinutes(block.startMin)} – ${formatMinutes(block.endMin)} (${formatDuration(block.endMin - block.startMin)})</strong></div>
        <div class="kv-box"><span>Scheduled Date</span><strong>${formatDDMMYY(block.date)}</strong></div>
        <div class="kv-box"><span>Due Date</span><strong>${task.dueDate ? formatDDMMYY(task.dueDate) : 'None'}</strong></div>
        <div class="kv-box"><span>Priority / Status</span><strong>${p.short} · ${task.completed ? 'Completed' : 'Active'}</strong></div>
      </div>
      <div style="display:flex;justify-content:flex-end;">
        <button type="button" class="btn btn-ghost btn-sm" data-close-modal="overviewModalBackdrop">Close</button>
      </div>
    `;
    $('overviewModalBody').querySelector('[data-close-modal]').addEventListener('click', () => closeModal('overviewModalBackdrop'));
    openModal('overviewModalBackdrop');
  }

  function openDaySummaryModal(dateStr, editable) {
    const d = parseISODate(dateStr);
    const dayBlocks = state.blocks.filter((b) => b.date === dateStr && getTaskById(b.taskId)).sort((a, b) => a.startMin - b.startMin);
    const dueIds = new Set(dayBlocks.map((b) => b.taskId));
    const dueTasks = state.tasks.filter((t) => t.dueDate === dateStr && !dueIds.has(t.id));

    $('dayModalTitle').textContent = `${formatLongDate(d)}${editable ? '' : ' · View only'}`;
    if (dayBlocks.length === 0 && dueTasks.length === 0) {
      $('dayModalBody').innerHTML = `
        <p style="color:var(--text-muted);text-align:center;margin:20px 0;">Nothing scheduled on this date.</p>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          ${editable ? `<button class="btn btn-primary btn-sm" id="dmOpenDayBtn">Open in Daily View</button>` : ''}
          <button class="btn btn-ghost btn-sm" id="dmCloseBtn">Close</button>
        </div>
      `;
    } else {
      const itemsHtml = [
        ...dayBlocks.map((b) => {
          const t = getTaskById(b.taskId);
          return `<div class="day-summary-item" data-block-id="${escapeHtml(b.id)}" style="${getNoteStyle(t.color)}">
            <div><strong>${escapeHtml(t.title)}</strong><div style="font-size:11.5px;opacity:0.78;">${formatMinutes(b.startMin)} – ${formatMinutes(b.endMin)}</div></div>
            ${renderPriorityBadge(t.priority, true)}
          </div>`;
        }),
        ...dueTasks.map((t) => `<div class="day-summary-item" style="${getNoteStyle(t.color)}">
            <div><strong>${escapeHtml(t.title)}</strong><div style="font-size:11.5px;opacity:0.78;">Due date only (unscheduled)</div></div>
            ${renderPriorityBadge(t.priority, true)}
          </div>`)
      ].join('');

      $('dayModalBody').innerHTML = `
        <div class="day-summary-list">${itemsHtml}</div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button class="btn btn-primary btn-sm" id="dmOpenDayBtn">Open in Daily View</button>
          <button class="btn btn-ghost btn-sm" id="dmCloseBtn">Close</button>
        </div>
      `;

      $('dayModalBody').querySelectorAll('[data-block-id]').forEach((row) => {
        row.addEventListener('click', () => {
          closeModal('dayModalBackdrop');
          if (editable) openBlockModal(row.dataset.blockId);
          else openOverviewDetailModal(row.dataset.blockId);
        });
      });
    }

    const openDayBtn = $('dmOpenDayBtn');
    if (openDayBtn) {
      openDayBtn.addEventListener('click', () => {
        closeModal('dayModalBackdrop');
        if (editable) {
          scheduleDate = d;
          scheduleView = 'daily';
          renderScheduleTab();
        } else {
          overviewDate = d;
          overviewView = 'daily';
          renderOverviewTab();
        }
      });
    }
    $('dmCloseBtn').addEventListener('click', () => closeModal('dayModalBackdrop'));
    openModal('dayModalBackdrop');
  }

  /* ==================== BACKUP / RESTORE / ICS / DEMO ==================== */
  function bindBackupModal() {
    $('exportJsonBtn').addEventListener('click', exportBackupJson);
    $('importJsonInput').addEventListener('change', handleImportJson);
    $('exportIcsBtn').addEventListener('click', exportIcsCalendar);
    $('loadDemoDataBtn').addEventListener('click', () => {
      loadDemoData();
      closeModal('backupModalBackdrop');
    });
    $('resetAllDataBtn').addEventListener('click', handleResetClick);
  }

  function openBackupModal() {
    $('backupSummary').textContent = `Currently storing ${state.tasks.length} task${state.tasks.length === 1 ? '' : 's'} and ${state.blocks.length} scheduled block${state.blocks.length === 1 ? '' : 's'} locally in this browser.`;
    openModal('backupModalBackdrop');
  }

  function triggerDownload(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportBackupJson() {
    const dateStamp = toISODate(new Date());
    const data = JSON.stringify({ exportedAt: new Date().toISOString(), app: 'Write My Tasks', ...state }, null, 2);
    triggerDownload(`write-my-tasks-backup-${dateStamp}.json`, data, 'application/json');
    showToast('Backup JSON downloaded!');
  }

  function handleImportJson(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!Array.isArray(parsed.tasks)) throw new Error('Invalid backup format');
        pushUndo();
        const tasks = parsed.tasks.map(sanitizeTask).filter(Boolean);
        const validIds = new Set(tasks.map((t) => t.id));
        const blocks = (Array.isArray(parsed.blocks) ? parsed.blocks : [])
          .map(sanitizeBlock)
          .filter((b) => b && validIds.has(b.taskId));
        state.tasks = tasks;
        state.blocks = blocks;
        if (parsed.theme === 'dark' || parsed.theme === 'light') applyTheme(parsed.theme);
        saveState();
        closeModal('backupModalBackdrop');
        rerenderActiveTab();
        showToast(`Restored ${tasks.length} tasks & ${blocks.length} blocks`, true);
      } catch (_) {
        showToast('Could not read backup file — make sure it is valid JSON.');
      }
    };
    reader.readAsText(file);
  }

  function exportIcsCalendar() {
    if (state.blocks.length === 0) {
      showToast('No scheduled blocks to export yet.');
      return;
    }
    const pad = (n) => String(n).padStart(2, '0');
    const toIcsDT = (isoDate, mins) => {
      const [y, m, d] = isoDate.split('-');
      const hh = Math.floor(mins / 60);
      const mm = mins % 60;
      return `${y}${m}${d}T${pad(hh)}${pad(mm)}00`;
    };
    const escIcs = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, '\\$&');
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Write My Tasks//EN',
      'CALSCALE:GREGORIAN',
      'X-WR-CALNAME:Write My Tasks'
    ];
    state.blocks.forEach((b) => {
      const t = getTaskById(b.taskId);
      if (!t) return;
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:${b.id}@writemytasks.local`);
      lines.push(`DTSTART:${toIcsDT(b.date, b.startMin)}`);
      lines.push(`DTEND:${toIcsDT(b.date, b.endMin === 1440 ? 1439 : b.endMin)}`);
      lines.push(`SUMMARY:${escIcs(t.title)}`);
      if (t.description) lines.push(`DESCRIPTION:${escIcs(t.description)}`);
      lines.push(`STATUS:${t.completed ? 'COMPLETED' : 'CONFIRMED'}`);
      lines.push('END:VEVENT');
    });
    lines.push('END:VCALENDAR');
    triggerDownload(`write-my-tasks-${toISODate(new Date())}.ics`, lines.join('\r\n'), 'text/calendar;charset=utf-8');
    showToast('Calendar (.ics) exported!');
  }

  function loadDemoData() {
    const today = startOfDay(new Date());
    const todayIso = toISODate(today);
    const tChem = {
      id: uid('t'),
      title: 'Review for chemistry test',
      description: 'Chemistry is on stoichiometry, gas laws, and molarity practice problems. Re-do worksheet #4.',
      dueDate: toISODate(addDays(today, 3)),
      priority: 'critical',
      color: '#CBD5E1',
      completed: false,
      createdAt: Date.now() - 4000,
      updatedAt: Date.now()
    };
    const tSlides = {
      id: uid('t'),
      title: 'Finish English presentation slides',
      description: 'Trim slide 6 text, add speaker notes, and run through the 5-minute timer once.',
      dueDate: toISODate(addDays(today, 1)),
      priority: 'high',
      color: '#FDE047',
      completed: false,
      createdAt: Date.now() - 3000,
      updatedAt: Date.now()
    };
    const tGroceries = {
      id: uid('t'),
      title: 'Pick up notebooks & pens',
      description: 'Dot-grid A5 notebook, black gel pens (0.5mm), and sticky index tabs.',
      dueDate: todayIso,
      priority: 'medium',
      color: '#4ADE80',
      completed: false,
      createdAt: Date.now() - 2000,
      updatedAt: Date.now()
    };
    const tWorkout = {
      id: uid('t'),
      title: 'Evening walk & stretch',
      description: '30-minute walk around the neighborhood + shoulders/hip mobility routine.',
      dueDate: todayIso,
      priority: 'low',
      color: '#38BDF8',
      completed: true,
      createdAt: Date.now() - 1000,
      updatedAt: Date.now()
    };

    state.tasks.unshift(tChem, tSlides, tGroceries, tWorkout);
    state.blocks.push(
      { id: uid('b'), taskId: tChem.id, date: todayIso, startMin: 7 * 60, endMin: 9 * 60 },
      { id: uid('b'), taskId: tSlides.id, date: todayIso, startMin: 10 * 60, endMin: 11 * 60 + 30 }
    );
    saveState();
    rerenderActiveTab();
    showToast('Loaded 4 example tasks! Try dragging & resizing on Schedule.');
  }

  function handleResetClick() {
    const btn = $('resetAllDataBtn');
    if (!resetConfirmArmed) {
      resetConfirmArmed = true;
      btn.textContent = 'Click again to confirm reset';
      btn.style.background = 'var(--danger)';
      btn.style.color = '#FFFFFF';
      resetConfirmTimer = setTimeout(disarmResetButton, 4500);
      return;
    }
    pushUndo();
    state.tasks = [];
    state.blocks = [];
    saveState();
    disarmResetButton();
    closeModal('backupModalBackdrop');
    rerenderActiveTab();
    showToast('All data cleared', true);
  }

  function disarmResetButton() {
    resetConfirmArmed = false;
    clearTimeout(resetConfirmTimer);
    const btn = $('resetAllDataBtn');
    if (btn) {
      btn.textContent = 'Reset all data';
      btn.style.background = '';
      btn.style.color = '';
    }
  }

  /* ---------- Undo & Toast ---------- */
  function pushUndo() {
    undoSnapshot = JSON.stringify({ tasks: state.tasks, blocks: state.blocks });
  }

  function performUndo() {
    if (!undoSnapshot) return;
    try {
      const snap = JSON.parse(undoSnapshot);
      state.tasks = snap.tasks || [];
      state.blocks = snap.blocks || [];
      undoSnapshot = null;
      saveState();
      rerenderActiveTab();
      showToast('Undone!');
    } catch (_) {
      // noop
    }
  }

  function showToast(message, withUndo = false) {
    const container = $('toastContainer');
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.innerHTML = `<span>${escapeHtml(message)}</span>${withUndo ? '<button type="button" class="toast-undo">Undo</button>' : ''}`;
    if (withUndo) {
      toast.querySelector('.toast-undo').addEventListener('click', () => {
        performUndo();
        toast.remove();
      });
    }
    container.appendChild(toast);
    clearTimeout(undoTimer);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.2s ease';
      setTimeout(() => toast.remove(), 220);
    }, withUndo ? 4500 : 2800);
  }

  /* ---------- Global Events & Shortcuts ---------- */
  function bindGlobalEvents() {
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });

    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closeModal(backdrop.id);
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeAllModals();
        return;
      }
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.ctrlKey || e.metaKey || e.altKey) return;

      const anyModalOpen = document.body.classList.contains('modal-open');
      if (anyModalOpen) return;

      if (e.key === '1') switchTab('tasks');
      else if (e.key === '2') switchTab('schedule');
      else if (e.key === '3') switchTab('overview');
      else if (e.key.toLowerCase() === 'n') {
        e.preventDefault();
        openTaskModal();
      } else if (e.key.toLowerCase() === 'd') {
        toggleTheme();
      }
    });
  }

  /* ---------- Safe Service Worker Registration (only over http/https) ---------- */
  function registerServiceWorkerSafely() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.protocol === 'http:')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  // Boot!
  document.addEventListener('DOMContentLoaded', init);
})();
