(() => {
  const api = window.notchAPI;

  const FEATURE_TABS = ['media', 'pomodoro', 'todo'];

  // State
  let settings = {};
  let todos = [];
  let media = { hasMedia: false };
  let isExpanded = false;
  let isPinned = false;
  let currentTab = 'media';
  let lastFeatureTab = 'media';
  let activeReminderTodoId = null;
  let reminderCloseTimer = null;
  let audioCtx = null;

  // Media interpolation
  let mediaLastSync = Date.now();
  let mediaSyncedPos = 0;
  let lastArtKey = '';

  // Pomodoro state
  const RING_CIRCUMFERENCE = 2 * Math.PI * 46;
  let pomoMode = 'focus';
  let pomoRound = 1;
  let pomoRemainingSec = 25 * 60;
  let pomoTotalSec = 25 * 60;
  let pomoRunning = false;
  let pomoInterval = null;

  // DOM refs
  const shell = document.getElementById('notch-shell');
  const idleBar = document.getElementById('idle-bar');
  const triggerPreview = document.getElementById('trigger-preview');
  const dwellBar = document.getElementById('dwell-bar');

  const navPrev = document.getElementById('nav-prev');
  const navNext = document.getElementById('nav-next');
  const pageDots = document.querySelectorAll('.pdot');
  const headerPomoPill = document.getElementById('header-pomo-pill');
  const btnSettings = document.getElementById('btn-settings');
  const btnPin = document.getElementById('btn-pin');

  // Reminder Banner
  const reminderBanner = document.getElementById('reminder-banner');
  const reminderText = document.getElementById('reminder-text');
  const reminderTime = document.getElementById('reminder-time');
  const reminderCustomToggle = document.getElementById('reminder-custom-toggle');
  const reminderCustomRow = document.getElementById('reminder-custom-row');
  const snoozeCustomTime = document.getElementById('snooze-custom-time');
  const snoozeCustomBtn = document.getElementById('snooze-custom-btn');
  const reminderDoneBtn = document.getElementById('reminder-done-btn');

  // Media DOM
  const mediaSourcesEl = document.getElementById('media-sources');
  const mediaEmpty = document.getElementById('media-empty');
  const mediaContent = document.getElementById('media-content');
  const mediaArt = document.getElementById('media-art');
  const mediaArtFallback = document.getElementById('media-art-fallback');
  const mediaSource = document.getElementById('media-source');
  const mediaEq = document.getElementById('media-eq');
  const mediaTitle = document.getElementById('media-title');
  const mediaArtist = document.getElementById('media-artist');
  const mediaPos = document.getElementById('media-pos');
  const mediaDur = document.getElementById('media-dur');
  const mediaProgressFill = document.getElementById('media-progress-fill');
  const iconPlay = document.getElementById('icon-play');
  const iconPause = document.getElementById('icon-pause');

  // Pomodoro DOM
  const pomoModeBtns = document.querySelectorAll('.mode-pill[data-mode]');
  const pomoConfigToggle = document.getElementById('pomo-config-toggle');
  const pomoMainView = document.getElementById('pomo-main-view');
  const pomoConfigView = document.getElementById('pomo-config-view');
  const pomoRingFg = document.getElementById('pomo-ring-fg');
  const pomoTimeEl = document.getElementById('pomo-time');
  const pomoRoundEl = document.getElementById('pomo-round');
  const pomoStartBtn = document.getElementById('pomo-start-btn');
  const pomoResetBtn = document.getElementById('pomo-reset-btn');
  const pomoSkipBtn = document.getElementById('pomo-skip-btn');

  const cfgFocus = document.getElementById('cfg-focus');
  const cfgShort = document.getElementById('cfg-short');
  const cfgLong = document.getElementById('cfg-long');
  const cfgRounds = document.getElementById('cfg-rounds');
  const cfgAutostart = document.getElementById('cfg-autostart');
  const cfgPomoSound = document.getElementById('cfg-pomo-sound');

  // To-Do DOM
  const todoInput = document.getElementById('todo-input');
  const todoPreset = document.getElementById('todo-remind-preset');
  const todoCustomTime = document.getElementById('todo-custom-time');
  const todoAddBtn = document.getElementById('todo-add-btn');
  const todoListEl = document.getElementById('todo-list');
  const todoSummary = document.getElementById('todo-summary');
  const todoClearDone = document.getElementById('todo-clear-done');

  // Settings DOM
  const segBtns = document.querySelectorAll('#activation-mode-seg .seg-btn');
  const presetChips = document.querySelectorAll('.preset-chip');
  const setTrigW = document.getElementById('set-trig-w');
  const setTrigWNum = document.getElementById('set-trig-w-num');
  const setTrigH = document.getElementById('set-trig-h');
  const setTrigHNum = document.getElementById('set-trig-h-num');
  const setDwell = document.getElementById('set-dwell');
  const setDwellNum = document.getElementById('set-dwell-num');
  const setOffset = document.getElementById('set-offset');
  const setOffsetNum = document.getElementById('set-offset-num');
  const setBuffer = document.getElementById('set-buffer');
  const setBufferNum = document.getElementById('set-buffer-num');
  const setOpacity = document.getElementById('set-opacity');
  const setOpacityNum = document.getElementById('set-opacity-num');
  const setStartup = document.getElementById('set-startup');
  const setPreview = document.getElementById('set-preview');
  const setFullscreen = document.getElementById('set-fullscreen');
  const setTodoSound = document.getElementById('set-todo-sound');
  const setHotkey = document.getElementById('set-hotkey');
  const btnQuit = document.getElementById('btn-quit');

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${r < 10 ? '0' : ''}${r}`;
  }

  function formatDueLabel(ts) {
    if (!ts) return '';
    const diffMs = ts - Date.now();
    if (diffMs <= 0) return 'Due now';
    const diffMin = Math.ceil(diffMs / 60000);
    if (diffMin < 60) return `in ${diffMin}m`;
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function playChime(type = 'pomo') {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!audioCtx || audioCtx.state === 'closed') {
        audioCtx = new AudioCtx();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume();
      }
      const notes = type === 'todo' ? [659.25, 880] : [523.25, 659.25, 783.99];
      notes.forEach((freq, idx) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.001, audioCtx.currentTime + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.12, audioCtx.currentTime + idx * 0.14 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + idx * 0.14 + 0.35);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(audioCtx.currentTime + idx * 0.14);
        osc.stop(audioCtx.currentTime + idx * 0.14 + 0.36);
      });
    } catch {}
  }

  document.addEventListener('focusin', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) {
      api.setInputFocused(true);
    }
  });
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      const active = document.activeElement;
      const focused = !!(active && (active.tagName === 'INPUT' || active.tagName === 'SELECT'));
      api.setInputFocused(focused);
    }, 50);
  });

  // Feature Cycling via Left/Right Arrows
  function switchTab(tab) {
    currentTab = tab;
    if (FEATURE_TABS.includes(tab)) {
      lastFeatureTab = tab;
    }
    btnSettings.classList.toggle('active', tab === 'settings');
    pageDots.forEach((dot) => dot.classList.toggle('active', dot.dataset.tab === tab));
    document.querySelectorAll('.panel').forEach((p) => {
      p.classList.toggle('active', p.id === `panel-${tab}`);
    });
    updateTriggerPreview();
  }

  function cycleFeature(delta) {
    const base = FEATURE_TABS.includes(currentTab) ? currentTab : lastFeatureTab;
    const idx = FEATURE_TABS.indexOf(base);
    const nextIdx = (idx + delta + FEATURE_TABS.length) % FEATURE_TABS.length;
    switchTab(FEATURE_TABS[nextIdx]);
  }

  navPrev.addEventListener('click', () => cycleFeature(-1));
  navNext.addEventListener('click', () => cycleFeature(1));
  pageDots.forEach((dot) => dot.addEventListener('click', () => switchTab(dot.dataset.tab)));

  btnSettings.addEventListener('click', () => {
    switchTab(currentTab === 'settings' ? lastFeatureTab : 'settings');
  });

  btnPin.addEventListener('click', () => {
    isPinned = !isPinned;
    btnPin.classList.toggle('active', isPinned);
    api.setPinned(isPinned);
  });

  idleBar.addEventListener('click', () => {
    if (settings.activationMode === 'click') {
      api.setExpanded(true, 'click');
    }
  });

  document.addEventListener('keydown', (e) => {
    if (!isExpanded) return;
    if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'SELECT')) {
      return;
    }
    if (e.key === 'ArrowLeft') cycleFeature(-1);
    else if (e.key === 'ArrowRight') cycleFeature(1);
    else if (e.key === 'Escape' && !activeReminderTodoId) api.setExpanded(false, 'escape');
  });

  function updateTriggerPreview() {
    const show = !!settings.showTriggerPreview || (isExpanded && currentTab === 'settings');
    triggerPreview.classList.toggle('hidden', !show);
    if (show) {
      triggerPreview.style.width = `${Math.max(1, settings.triggerWidth || 65)}px`;
      triggerPreview.style.height = `${Math.max(1, settings.triggerHeight || 5)}px`;
    }
  }

  // Media
  async function updateMediaUI(data) {
    media = data || { hasMedia: false };
    mediaLastSync = Date.now();
    mediaSyncedPos = media.positionSec || 0;

    if (!media.hasMedia) {
      mediaSourcesEl.classList.add('hidden');
      mediaEmpty.classList.remove('hidden');
      mediaContent.classList.add('hidden');
      lastArtKey = '';
      return;
    }

    const sessions = Array.isArray(media.sessions) ? media.sessions : [];
    if (sessions.length > 1) {
      mediaSourcesEl.classList.remove('hidden');
      mediaSourcesEl.innerHTML = '';
      sessions.forEach((s) => {
        const btn = document.createElement('button');
        btn.className = `source-switch-btn${s.sourceId === media.sourceId ? ' active' : ''}`;
        const dot = document.createElement('span');
        dot.className = `source-dot${s.isPlaying ? ' playing' : ''}`;
        const label = document.createElement('span');
        label.textContent = s.appName || 'Media';
        btn.append(dot, label);
        btn.addEventListener('click', () => api.mediaCommand(`select:${s.sourceId}`));
        mediaSourcesEl.appendChild(btn);
      });
    } else {
      mediaSourcesEl.classList.add('hidden');
    }

    mediaEmpty.classList.add('hidden');
    mediaContent.classList.remove('hidden');

    const appName = media.appName || 'Media';
    mediaSource.textContent = appName;
    mediaSource.classList.toggle('brave', appName.toLowerCase() === 'brave');
    mediaSource.classList.toggle('stremio', appName.toLowerCase() === 'stremio');
    mediaTitle.textContent = media.title || 'Unknown Track';
    mediaArtist.textContent = [media.artist, media.album].filter(Boolean).join(' — ') || appName;

    const playing = !!media.isPlaying;
    iconPlay.classList.toggle('hidden', playing);
    iconPause.classList.toggle('hidden', !playing);
    mediaEq.classList.toggle('hidden', !playing);

    renderMediaProgress();

    const key = `${media.title || ''}|${media.artist || ''}`;
    if (media.thumbnail) {
      lastArtKey = key;
      applyArtwork(media.thumbnail);
    } else if (key !== lastArtKey) {
      lastArtKey = key;
      applyArtwork(null);
      if (appName.toLowerCase() === 'spotify' || appName.toLowerCase() === 'apple music') {
        const art = await api.fetchArtwork(media.title || '', media.artist || '');
        if (lastArtKey === key && art) {
          applyArtwork(art);
        }
      }
    }
  }

  function applyArtwork(url) {
    if (url) {
      mediaArt.src = url;
      mediaArt.classList.remove('hidden');
      mediaArtFallback.classList.add('hidden');
    } else {
      mediaArt.classList.add('hidden');
      mediaArtFallback.classList.remove('hidden');
    }
  }

  function renderMediaProgress() {
    if (!media || !media.hasMedia) return;
    const dur = media.durationSec || 0;
    let pos = mediaSyncedPos;
    if (media.isPlaying && dur > 0) {
      pos += (Date.now() - mediaLastSync) / 1000;
    }
    if (dur > 0) pos = Math.min(dur, pos);
    mediaPos.textContent = formatTime(pos);
    mediaDur.textContent = formatTime(dur);
    const pct = dur > 0 ? Math.min(100, (pos / dur) * 100) : 0;
    mediaProgressFill.style.width = `${pct}%`;
  }

  setInterval(renderMediaProgress, 500);

  document.getElementById('btn-prev').addEventListener('click', () => api.mediaCommand('prev'));
  document.getElementById('btn-playpause').addEventListener('click', () => api.mediaCommand('playpause'));
  document.getElementById('btn-next').addEventListener('click', () => api.mediaCommand('next'));

  // Pomodoro
  function getModeDurationSec(mode) {
    if (mode === 'focus') return Math.max(1, settings.pomoFocusMin || 25) * 60;
    if (mode === 'short') return Math.max(1, settings.pomoShortBreakMin || 5) * 60;
    return Math.max(1, settings.pomoLongBreakMin || 15) * 60;
  }

  function setPomoMode(mode, autoStart = false) {
    stopPomoTimer();
    pomoMode = mode;
    pomoTotalSec = getModeDurationSec(mode);
    pomoRemainingSec = pomoTotalSec;
    pomoModeBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    pomoRingFg.classList.toggle('break-mode', mode !== 'focus');
    renderPomodoro();
    if (autoStart) startPomoTimer();
  }

  function renderPomodoro() {
    const formatted = formatTime(pomoRemainingSec);
    pomoTimeEl.textContent = formatted;
    const totalRounds = Math.max(1, settings.pomoRoundsBeforeLong || 4);
    pomoRoundEl.textContent = `Round ${pomoRound} / ${totalRounds}`;
    const frac = pomoTotalSec > 0 ? pomoRemainingSec / pomoTotalSec : 0;
    pomoRingFg.style.strokeDasharray = `${RING_CIRCUMFERENCE}`;
    pomoRingFg.style.strokeDashoffset = `${RING_CIRCUMFERENCE * (1 - frac)}`;
    pomoStartBtn.textContent = pomoRunning ? 'Pause' : 'Start';

    headerPomoPill.classList.toggle('hidden', !pomoRunning);
    headerPomoPill.textContent = formatted;
    headerPomoPill.classList.toggle('break-mode', pomoMode !== 'focus');
  }

  function startPomoTimer() {
    if (pomoRunning) return;
    pomoRunning = true;
    renderPomodoro();
    pomoInterval = setInterval(() => {
      pomoRemainingSec--;
      if (pomoRemainingSec <= 0) onPomodoroComplete();
      else renderPomodoro();
    }, 1000);
  }

  function stopPomoTimer() {
    pomoRunning = false;
    if (pomoInterval) {
      clearInterval(pomoInterval);
      pomoInterval = null;
    }
    renderPomodoro();
  }

  function onPomodoroComplete() {
    stopPomoTimer();
    if (settings.pomoSoundEnabled) playChime('pomo');
    const totalRounds = Math.max(1, settings.pomoRoundsBeforeLong || 4);
    let nextMode = 'focus';
    if (pomoMode === 'focus') {
      nextMode = pomoRound >= totalRounds ? 'long' : 'short';
    } else {
      pomoRound = pomoMode === 'long' ? 1 : Math.min(totalRounds, pomoRound + 1);
      nextMode = 'focus';
    }
    api.setExpanded(true, 'pomodoro-done');
    switchTab('pomodoro');
    setPomoMode(nextMode, !!settings.pomoAutoStartNext);
  }

  pomoStartBtn.addEventListener('click', () => (pomoRunning ? stopPomoTimer() : startPomoTimer()));
  pomoResetBtn.addEventListener('click', () => setPomoMode(pomoMode, false));
  pomoSkipBtn.addEventListener('click', () => onPomodoroComplete());
  pomoModeBtns.forEach((btn) => btn.addEventListener('click', () => setPomoMode(btn.dataset.mode, false)));

  pomoConfigToggle.addEventListener('click', () => {
    const showingCfg = !pomoConfigView.classList.contains('hidden');
    pomoConfigView.classList.toggle('hidden', showingCfg);
    pomoMainView.classList.toggle('hidden', !showingCfg);
    pomoConfigToggle.classList.toggle('active', !showingCfg);
    pomoConfigToggle.textContent = showingCfg ? 'Config' : 'Done';
  });

  function bindPomoConfig() {
    const savePomoCfg = async () => {
      const partial = {
        pomoFocusMin: Math.max(1, Math.min(180, parseInt(cfgFocus.value, 10) || 25)),
        pomoShortBreakMin: Math.max(1, Math.min(60, parseInt(cfgShort.value, 10) || 5)),
        pomoLongBreakMin: Math.max(1, Math.min(90, parseInt(cfgLong.value, 10) || 15)),
        pomoRoundsBeforeLong: Math.max(1, Math.min(12, parseInt(cfgRounds.value, 10) || 4)),
        pomoAutoStartNext: cfgAutostart.checked,
        pomoSoundEnabled: cfgPomoSound.checked
      };
      settings = await api.saveSettings(partial);
      if (!pomoRunning) {
        pomoTotalSec = getModeDurationSec(pomoMode);
        pomoRemainingSec = pomoTotalSec;
      }
      renderPomodoro();
    };
    [cfgFocus, cfgShort, cfgLong, cfgRounds, cfgAutostart, cfgPomoSound].forEach((el) => {
      el.addEventListener('change', savePomoCfg);
    });
  }

  // To-Do + Snoozeable Reminders
  todoPreset.addEventListener('change', () => {
    todoCustomTime.classList.toggle('hidden', todoPreset.value !== 'custom');
  });

  async function addTodo() {
    const text = todoInput.value.trim();
    if (!text) return;

    let remindAt = null;
    if (todoPreset.value === 'custom' && todoCustomTime.value) {
      const [hh, mm] = todoCustomTime.value.split(':').map(Number);
      const d = new Date();
      d.setHours(hh, mm, 0, 0);
      if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
      remindAt = d.getTime();
    } else if (todoPreset.value !== 'none') {
      const mins = parseInt(todoPreset.value, 10);
      if (!isNaN(mins) && mins > 0) remindAt = Date.now() + mins * 60000;
    }

    todos.unshift({
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      text,
      done: false,
      remindAt,
      triggered: false
    });

    todoInput.value = '';
    todoPreset.value = 'none';
    todoCustomTime.classList.add('hidden');
    await api.saveTodos(todos);
    renderTodos();
  }

  todoAddBtn.addEventListener('click', addTodo);
  todoInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') addTodo(); });

  todoClearDone.addEventListener('click', async () => {
    todos = todos.filter((t) => !t.done);
    await api.saveTodos(todos);
    renderTodos();
  });

  function renderTodos() {
    const pendingCount = todos.filter((t) => !t.done).length;
    todoSummary.textContent = `${pendingCount} remaining · ${todos.length} total`;

    todoListEl.innerHTML = '';
    if (todos.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'muted-text';
      empty.style.textAlign = 'center';
      empty.style.padding = '16px 0';
      empty.textContent = 'No tasks yet. Add one above!';
      todoListEl.appendChild(empty);
      return;
    }

    todos.forEach((item) => {
      const row = document.createElement('div');
      row.className = `todo-item${item.done ? ' done' : ''}`;

      const check = document.createElement('button');
      check.className = 'todo-check';
      check.textContent = item.done ? '✓' : '';
      check.addEventListener('click', async () => {
        item.done = !item.done;
        if (item.done && activeReminderTodoId === item.id) clearActiveReminder();
        await api.saveTodos(todos);
        renderTodos();
      });

      const body = document.createElement('div');
      body.className = 'todo-body';
      const txt = document.createElement('div');
      txt.className = 'todo-text';
      txt.textContent = item.text;
      body.appendChild(txt);

      if (item.remindAt && !item.done) {
        const due = document.createElement('div');
        due.className = 'todo-due';
        due.textContent = `⏰ ${formatDueLabel(item.remindAt)}`;
        body.appendChild(due);
      }

      const actions = document.createElement('div');
      actions.className = 'todo-item-actions';

      if (!item.done) {
        const snoozeTriggerBtn = document.createElement('button');
        snoozeTriggerBtn.className = 'todo-mini-btn';
        snoozeTriggerBtn.title = 'Snooze / Set Reminder';
        snoozeTriggerBtn.textContent = '⏰';
        snoozeTriggerBtn.addEventListener('click', () => showReminderBanner(item));
        actions.appendChild(snoozeTriggerBtn);
      }

      const delBtn = document.createElement('button');
      delBtn.className = 'todo-mini-btn';
      delBtn.title = 'Delete';
      delBtn.textContent = '×';
      delBtn.addEventListener('click', async () => {
        if (activeReminderTodoId === item.id) clearActiveReminder();
        todos = todos.filter((t) => t.id !== item.id);
        await api.saveTodos(todos);
        renderTodos();
      });
      actions.appendChild(delBtn);

      row.append(check, body, actions);
      todoListEl.appendChild(row);
    });
  }

  function showReminderBanner(todo) {
    if (reminderCloseTimer) {
      clearTimeout(reminderCloseTimer);
      reminderCloseTimer = null;
    }
    activeReminderTodoId = todo.id;
    reminderText.textContent = todo.text;
    reminderTime.textContent = todo.remindAt ? formatDueLabel(todo.remindAt) : 'Snooze options';
    reminderCustomRow.classList.add('hidden');
    // Pre-fill custom time picker with current time + 15m
    const def = new Date(Date.now() + 15 * 60000);
    snoozeCustomTime.value = `${String(def.getHours()).padStart(2, '0')}:${String(def.getMinutes()).padStart(2, '0')}`;
    reminderBanner.classList.remove('closing', 'hidden');
    // Restart pop-in animation cleanly
    void reminderBanner.offsetWidth;
    shell.classList.add('has-alert');
    api.setAlertActive(true);
  }

  function clearActiveReminder() {
    if (activeReminderTodoId === null) return;
    activeReminderTodoId = null;
    api.setInputFocused(false);
    reminderBanner.classList.add('closing');
    reminderCloseTimer = setTimeout(() => {
      reminderCloseTimer = null;
      reminderBanner.classList.add('hidden');
      reminderBanner.classList.remove('closing');
      reminderCustomRow.classList.add('hidden');
      shell.classList.remove('has-alert');
      api.setAlertActive(false);
    }, 170);
  }

  async function snoozeActiveReminder(minutes) {
    const mins = Math.max(1, Math.min(1440, parseInt(minutes, 10) || 10));
    const item = todos.find((t) => t.id === activeReminderTodoId);
    if (item) {
      item.remindAt = Date.now() + mins * 60000;
      item.triggered = false;
      await api.saveTodos(todos);
      renderTodos();
    }
    clearActiveReminder();
  }

  async function snoozeActiveToTime(timeStr) {
    if (!timeStr) return;
    const [hh, mm] = timeStr.split(':').map(Number);
    if (isNaN(hh) || isNaN(mm)) return;
    const d = new Date();
    d.setHours(hh, mm, 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    const item = todos.find((t) => t.id === activeReminderTodoId);
    if (item) {
      item.remindAt = d.getTime();
      item.triggered = false;
      await api.saveTodos(todos);
      renderTodos();
    }
    clearActiveReminder();
  }

  document.querySelectorAll('.snooze-chip[data-snooze]').forEach((btn) => {
    btn.addEventListener('click', () => snoozeActiveReminder(btn.dataset.snooze));
  });

  reminderCustomToggle.addEventListener('click', () => {
    reminderCustomRow.classList.toggle('hidden');
    if (!reminderCustomRow.classList.contains('hidden')) {
      snoozeCustomTime.focus();
    }
  });

  snoozeCustomBtn.addEventListener('click', () => {
    snoozeActiveToTime(snoozeCustomTime.value);
  });
  snoozeCustomTime.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') snoozeActiveToTime(snoozeCustomTime.value);
  });

  reminderDoneBtn.addEventListener('click', async () => {
    const item = todos.find((t) => t.id === activeReminderTodoId);
    if (item) {
      item.done = true;
      item.remindAt = null;
      await api.saveTodos(todos);
      renderTodos();
    }
    clearActiveReminder();
  });

  setInterval(async () => {
    if (activeReminderTodoId !== null) return;
    const now = Date.now();
    const dueItem = todos.find((t) => !t.done && t.remindAt && !t.triggered && t.remindAt <= now);
    if (dueItem) {
      dueItem.triggered = true;
      await api.saveTodos(todos);
      if (settings.todoSoundEnabled) playChime('todo');
      showReminderBanner(dueItem);
      renderTodos();
    }
  }, 1000);

  setInterval(() => {
    if (isExpanded && currentTab === 'todo') renderTodos();
  }, 20000);

  // Sensitivity & Settings
  function applyGlassOpacity() {
    const pct = Math.max(30, Math.min(100, settings.glassOpacity ?? 88));
    document.documentElement.style.setProperty('--glass-opacity', (pct / 100).toFixed(2));
  }

  function syncSettingsUI() {
    segBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === settings.activationMode));

    setTrigW.value = settings.triggerWidth;
    setTrigWNum.value = settings.triggerWidth;
    setTrigH.value = settings.triggerHeight;
    setTrigHNum.value = settings.triggerHeight;
    setDwell.value = settings.hoverDelayMs;
    setDwellNum.value = settings.hoverDelayMs;
    setOffset.value = settings.triggerOffsetX;
    setOffsetNum.value = settings.triggerOffsetX;
    const buf = settings.closeBufferPx ?? 5;
    setBuffer.value = buf;
    setBufferNum.value = buf;
    const op = settings.glassOpacity ?? 88;
    setOpacity.value = op;
    setOpacityNum.value = op;
    applyGlassOpacity();

    setStartup.checked = settings.launchAtStartup !== false;
    setPreview.checked = !!settings.showTriggerPreview;
    setFullscreen.checked = !!settings.hideInFullscreen;
    setTodoSound.checked = !!settings.todoSoundEnabled;
    setHotkey.value = settings.hotkey || 'Alt+Space';

    cfgFocus.value = settings.pomoFocusMin || 25;
    cfgShort.value = settings.pomoShortBreakMin || 5;
    cfgLong.value = settings.pomoLongBreakMin || 15;
    cfgRounds.value = settings.pomoRoundsBeforeLong || 4;
    cfgAutostart.checked = !!settings.pomoAutoStartNext;
    cfgPomoSound.checked = settings.pomoSoundEnabled !== false;

    updateTriggerPreview();
  }

  function bindRangePair(rangeEl, numEl, key, min, max) {
    const commit = async (val) => {
      const parsed = parseInt(val, 10);
      const clamped = Math.max(min, Math.min(max, isNaN(parsed) ? min : parsed));
      rangeEl.value = clamped;
      numEl.value = clamped;
      settings = await api.saveSettings({ [key]: clamped });
      applyGlassOpacity();
      updateTriggerPreview();
    };
    rangeEl.addEventListener('input', () => commit(rangeEl.value));
    numEl.addEventListener('change', () => commit(numEl.value));
  }

  function bindSettingsHandlers() {
    segBtns.forEach((btn) => {
      btn.addEventListener('click', async () => {
        settings = await api.saveSettings({ activationMode: btn.dataset.mode });
        syncSettingsUI();
      });
    });

    presetChips.forEach((chip) => {
      chip.addEventListener('click', async () => {
        const p = chip.dataset.preset;
        if (p === 'thin') {
          settings = await api.saveSettings({ triggerWidth: 65, triggerHeight: 5, hoverDelayMs: 180 });
        } else if (p === 'pinpoint') {
          settings = await api.saveSettings({ triggerWidth: 5, triggerHeight: 5, hoverDelayMs: 250 });
        } else if (p === 'wide') {
          settings = await api.saveSettings({ triggerWidth: 100, triggerHeight: 6, hoverDelayMs: 140 });
        }
        syncSettingsUI();
      });
    });

    bindRangePair(setTrigW, setTrigWNum, 'triggerWidth', 1, 250);
    bindRangePair(setTrigH, setTrigHNum, 'triggerHeight', 1, 40);
    bindRangePair(setDwell, setDwellNum, 'hoverDelayMs', 0, 1500);
    bindRangePair(setOffset, setOffsetNum, 'triggerOffsetX', -500, 500);
    bindRangePair(setBuffer, setBufferNum, 'closeBufferPx', 0, 30);
    bindRangePair(setOpacity, setOpacityNum, 'glassOpacity', 30, 100);

    setStartup.addEventListener('change', async () => {
      settings = await api.saveSettings({ launchAtStartup: setStartup.checked });
    });

    setPreview.addEventListener('change', async () => {
      settings = await api.saveSettings({ showTriggerPreview: setPreview.checked });
      updateTriggerPreview();
    });

    setFullscreen.addEventListener('change', async () => {
      settings = await api.saveSettings({ hideInFullscreen: setFullscreen.checked });
    });

    setTodoSound.addEventListener('change', async () => {
      settings = await api.saveSettings({ todoSoundEnabled: setTodoSound.checked });
    });

    setHotkey.addEventListener('change', async () => {
      settings = await api.saveSettings({ hotkey: setHotkey.value.trim() });
    });

    btnQuit.addEventListener('click', () => api.quitApp());
  }

  api.onMediaUpdate((data) => updateMediaUI(data));

  api.onClosing(() => {
    shell.classList.add('closing');
  });

  api.onExpandState(({ expanded, pinned }) => {
    isExpanded = !!expanded;
    isPinned = !!pinned;
    document.body.classList.toggle('is-collapsed', !isExpanded);
    shell.classList.remove('closing');
    shell.classList.toggle('expanded', isExpanded);
    shell.classList.toggle('collapsed', !isExpanded);
    if (isExpanded) {
      // Restart pop-in spring cleanly on every open
      void shell.offsetWidth;
    }
    btnPin.classList.toggle('active', isPinned);
    dwellBar.style.width = '0px';
    updateTriggerPreview();
  });

  api.onSettingsUpdate((newSettings) => {
    settings = newSettings;
    syncSettingsUI();
  });

  api.onOpenTab((tab) => switchTab(tab));

  api.onFullscreenChange((isFs) => {
    document.body.classList.toggle('fullscreen-hidden', !!(isFs && settings.hideInFullscreen && !activeReminderTodoId));
  });

  api.onTriggerHoverProgress((progress) => {
    if (isExpanded || progress <= 0) {
      dwellBar.style.width = '0px';
    } else {
      const w = Math.max(10, settings.triggerWidth || 65);
      dwellBar.style.width = `${Math.round(progress * w)}px`;
    }
  });

  async function init() {
    const initial = await api.getInitialState();
    settings = initial.settings;
    todos = initial.todos || [];
    syncSettingsUI();
    bindPomoConfig();
    bindSettingsHandlers();
    setPomoMode('focus', false);
    renderTodos();
    updateMediaUI(initial.media);
    document.body.classList.add('is-collapsed');
    document.body.classList.toggle('fullscreen-hidden', !!(initial.isFullscreen && settings.hideInFullscreen));
  }

  init();
})();
