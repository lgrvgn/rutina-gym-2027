/* Rutina Gym 2027 - V1 Frontend Logic */
(function () {
  'use strict';

  const API = window.GymAPI;

  // ---------- Helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  function toNum(v) {
    if (v === '' || v === null || v === undefined) return NaN;
    const n = parseFloat(String(v).replace(',', '.').trim());
    return Number.isFinite(n) ? n : NaN;
  }

  function todayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function fmtDateAR(iso) {
    if (!iso) return 'Semana 1 · en curso';
    const parts = String(iso).slice(0, 10).split('-');
    if (parts.length !== 3) return iso;
    return `${parts[2]}/${parts[1]}/${parts[0].slice(2)}`;
  }

  function fmtSecs(sec) {
    const s = Math.max(0, Math.round(sec));
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  }

  function painClass(val, greenMax) {
    const n = Number(val);
    const gm = Number.isFinite(Number(greenMax)) ? Number(greenMax) : 2;
    if (n <= gm) return 'g';
    if (n <= 4) return 'y';
    return 'r';
  }

  function painAdvice(val, greenMax) {
    const c = painClass(val, greenMax);
    if (c === 'g') return 'Seguro continuar dentro del rango tolerable.';
    if (c === 'y') return 'Reducí carga, acortá el rango o usá una alternativa segura.';
    return 'Frená ese ejercicio y consultá con tu kinesiólogo o profesional.';
  }

  let toastTimer = null;
  function toast(msg, ms = 2400) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
  }

  // ---------- Audio beep (iPhone-friendly Web Audio API) ----------
  let audioCtx = null;
  function ensureAudio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch {}
  }

  function playBeep(kind = 'done') {
    if (!state.soundOn) return;
    try {
      ensureAudio();
      if (!audioCtx) return;
      const now = audioCtx.currentTime;
      const tones = kind === 'interval' ? [660, 880] : [784, 988, 1175];
      tones.forEach((freq, idx) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.001, now + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.14 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.12);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + idx * 0.14);
        osc.stop(now + idx * 0.14 + 0.13);
      });
    } catch {}
  }

  // ---------- State ----------
  const state = {
    data: API.loadLocalData(),
    drafts: API.loadDrafts(),
    tab: 'entrenar', // entrenar | rutina | historial
    activeDay: 'Día 1',
    histTab: 'sesiones', // sesiones | progreso | semanas | dolor
    semanasView: 'matriz', // matriz | resumen
    editDay: 'Día 1',
    expandedGuides: new Set(),
    expandedCompleted: new Set(),
    expandedSessions: new Set(),
    activePainZone: null,
    progressEx: '',
    dolorFilter: 'Todas',
    syncStatus: API.isConfigured() ? 'idle' : 'offline',
    soundOn: true,
    // Timestamp-based timer (survives iPhone screen lock!)
    timer: {
      visible: false,
      mode: 'rest', // rest | stopwatch | interval
      running: false,
      label: 'Descanso',
      duration: 90,
      remaining: 90,
      endAt: null,
      swStartAt: null,
      swElapsed: 0,
      // interval fields
      ivPhase: 'work', // work | rest
      ivRound: 1,
      ivTotalRounds: 6,
      ivWork: 30,
      ivRest: 30
    }
  };

  function unitLabel() {
    return (state.data.config && state.data.config.unidad) || 'kg';
  }

  function greenMax() {
    const v = Number(state.data.config && state.data.config.regla_dolor_max);
    return Number.isFinite(v) ? v : 2;
  }

  function getLastWeightFor(exName) {
    const rows = (state.data.historial || []).filter(
      (r) => r.ejercicio === exName && !isNaN(toNum(r.kg))
    );
    if (rows.length) {
      const sorted = [...rows].sort((a, b) => {
        const da = a.fecha || '0000-00-00';
        const db = b.fecha || '0000-00-00';
        if (da !== db) return db.localeCompare(da);
        return Number(b.semana || 0) - Number(a.semana || 0);
      });
      return String(sorted[0].kg);
    }
    const base = (state.data.rutina || []).find((r) => r.ejercicio === exName);
    return base && base.carga_inicial !== '' && base.carga_inicial !== null && base.carga_inicial !== undefined
      ? String(base.carga_inicial)
      : '';
  }

  function getAvailableDays() {
    const days = [...new Set((state.data.rutina || []).map((r) => r.dia))];
    ['Día 1', 'Día 2', 'Día 3', 'Día 4'].forEach((d) => {
      if (!days.includes(d)) days.push(d);
    });
    return days.sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
  }

  function currentWeekSuggestion() {
    const weeks = (state.data.historial || []).map((r) => Number(r.semana) || 0).filter(Boolean);
    return weeks.length ? Math.max(...weeks) : 1;
  }

  function ensureDraft(day) {
    if (state.drafts[day]) return state.drafts[day];
    const exercises = [];
    if (day !== 'Libre') {
      (state.data.rutina || [])
        .filter((r) => r.dia === day && r.activo !== false)
        .forEach((r) => {
          const lastW = getLastWeightFor(r.ejercicio);
          const count = Math.max(1, Number(r.series) || 3);
          const defaultReps = String(r.reps_meta || '').split('-')[0].replace(/[^\d]/g, '') || '';
          const sets = Array.from({ length: count }, () => ({
            kg: lastW,
            reps: defaultReps,
            rir: String(r.rir_meta || '').split('-')[0].replace(/[^\d]/g, '') || '',
            done: false
          }));
          exercises.push({
            uid: r.id + '_' + Math.random().toString(36).slice(2, 6),
            baseId: r.id,
            ejercicio: r.ejercicio,
            originalEjercicio: r.ejercicio,
            patron: r.patron || 'Tracción Superior',
            reps_meta: r.reps_meta || '',
            rir_meta: r.rir_meta || '',
            descanso_seg: Number(r.descanso_seg) || 90,
            guia: r.guia || '',
            alternativa: r.alternativa || '',
            esReemplazo: false,
            motivoReemplazo: '',
            isExtraToday: false,
            sets
          });
        });
    }
    const zones = (state.data.config && Array.isArray(state.data.config.zonas_dolor) && state.data.config.zonas_dolor.length)
      ? state.data.config.zonas_dolor
      : ['Hombro derecho'];
    const dolor = zones.map((z) => ({
      zona: z,
      nivel: 0,
      momento: 'Durante',
      ejercicio: '',
      nota: ''
    }));
    state.drafts[day] = {
      fecha: todayISO(),
      semana: currentWeekSuggestion(),
      tituloLibre: '',
      exercises,
      cardio: [],
      dolor
    };
    API.saveDrafts(state.drafts);
    return state.drafts[day];
  }

  function persistDrafts() {
    API.saveDrafts(state.drafts);
  }

  function persistData() {
    API.saveLocalData(state.data);
  }

  // ---------- Theme ----------
  function applyTheme(theme) {
    const html = document.documentElement;
    html.setAttribute('data-theme', theme);
    const meta = $('#metaThemeColor');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#141a24' : '#ffffff');
    const sw = $('#themeToggle');
    if (sw) sw.setAttribute('aria-checked', String(theme === 'dark'));
  }

  function initTheme() {
    const saved = localStorage.getItem(API.KEYS.THEME);
    if (saved === 'dark' || saved === 'light') {
      applyTheme(saved);
      return;
    }
    const def = (state.data.config && state.data.config.tema_default) || 'auto';
    if (def === 'dark' || def === 'light') {
      applyTheme(def);
    } else {
      const sysDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      applyTheme(sysDark ? 'dark' : 'light');
    }
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    const next = current === 'dark' ? 'light' : 'dark';
    localStorage.setItem(API.KEYS.THEME, next);
    applyTheme(next);
  }

  // ---------- Header & Sync Badge ----------
  function updateHeader() {
    $('#appTitle').textContent = (state.data.config && state.data.config.titulo_app) || 'Rutina Gym 2027';
    $('#appSubtitle').textContent = (state.data.config && state.data.config.subtitulo_perfil) || 'Torso / Pierna';
    const badge = $('#syncBadge');
    const txt = $('#syncText');
    const qLen = API.getQueue().length;
    badge.className = 'sync-badge';
    if (!API.isConfigured()) {
      badge.classList.add('offline');
      txt.textContent = qLen ? `Local (${qLen})` : 'Local · sin Sheet';
    } else if (!navigator.onLine) {
      badge.classList.add('pending');
      txt.textContent = qLen ? `Offline (${qLen} pend.)` : 'Offline';
    } else if (qLen > 0) {
      badge.classList.add('pending');
      txt.textContent = `Pendiente (${qLen})`;
    } else if (state.syncStatus === 'error') {
      badge.classList.add('error');
      txt.textContent = 'Error sync';
    } else {
      badge.classList.add('ok');
      txt.textContent = 'Sincronizado';
    }
  }

  async function trySyncNow(silent = false) {
    if (!API.isConfigured()) {
      if (!silent) openSettingsModal();
      return;
    }
    if (!navigator.onLine) {
      if (!silent) toast('Sin conexión: los cambios quedan guardados en el celular.');
      updateHeader();
      return;
    }
    try {
      const res = await API.flushQueue();
      if (res.remaining > 0) {
        state.syncStatus = 'error';
        if (!silent) toast(`Quedaron ${res.remaining} pendientes (${res.lastError || 'revisá conexión'}).`);
      } else {
        state.syncStatus = 'ok';
        if (!silent && res.synced > 0) toast(`Sincronizado con tu Google Sheet (${res.synced}).`);
        else if (!silent) toast('Todo al día con tu Google Sheet.');
      }
    } catch {
      state.syncStatus = 'error';
      if (!silent) toast('No se pudo sincronizar con Apps Script.');
    }
    updateHeader();
  }

  async function pullFromSheet(showToast = true) {
    if (!API.isConfigured()) {
      if (showToast) toast('Configurá primero tu URL y PIN en Ajustes.');
      return;
    }
    try {
      // Flush pending writes first so remote never overwrites unsent workouts
      if (API.getQueue().length) {
        const flushed = await API.flushQueue();
        if (flushed.remaining > 0) {
          if (showToast) toast('Tenés cambios pendientes sin subir; se mantiene copia local.');
          return;
        }
      }
      const remote = await API.getAllRemote();
      if (remote && Array.isArray(remote.rutina) && remote.rutina.length) {
        state.data = {
          config: { ...window.DEFAULT_SEED.config, ...(remote.config || {}) },
          rutina: remote.rutina,
          historial: Array.isArray(remote.historial) ? remote.historial : [],
          cardio: Array.isArray(remote.cardio) ? remote.cardio : [],
          dolor: Array.isArray(remote.dolor) ? remote.dolor : []
        };
        persistData();
        state.syncStatus = 'ok';
        updateHeader();
        render();
        if (showToast) toast('Datos actualizados desde tu Google Sheet.');
      } else if (showToast) {
        toast('Conectado, pero la pestaña Rutina está vacía.');
      }
    } catch (err) {
      state.syncStatus = 'error';
      updateHeader();
      if (showToast) toast(`Error al traer datos: ${err.message}`);
    }
  }

  // ---------- Timer Engine ----------
  let tickId = null;

  function setFloatingPad() {
    document.documentElement.style.setProperty('--ft-pad', state.timer.visible ? '74px' : '0px');
  }

  function startRestTimer(seconds, label = 'Descanso') {
    ensureAudio();
    const s = Math.max(5, Number(seconds) || 90);
    Object.assign(state.timer, {
      visible: true,
      mode: 'rest',
      running: true,
      label,
      duration: s,
      remaining: s,
      endAt: Date.now() + s * 1000
    });
    updateTimerUI();
    ensureTick();
  }

  function startIntervalTimer(label, workSec, restSec, rounds) {
    ensureAudio();
    const w = Math.max(5, Number(workSec) || 30);
    const r = Math.max(5, Number(restSec) || 30);
    const tot = Math.max(1, Number(rounds) || 4);
    Object.assign(state.timer, {
      visible: true,
      mode: 'interval',
      running: true,
      label: label || 'Intervalos',
      ivPhase: 'work',
      ivRound: 1,
      ivTotalRounds: tot,
      ivWork: w,
      ivRest: r,
      duration: w,
      remaining: w,
      endAt: Date.now() + w * 1000
    });
    updateTimerUI();
    ensureTick();
  }

  function startStopwatch(label = 'Cronómetro') {
    ensureAudio();
    Object.assign(state.timer, {
      visible: true,
      mode: 'stopwatch',
      running: true,
      label,
      swStartAt: Date.now(),
      swElapsed: 0
    });
    updateTimerUI();
    ensureTick();
  }

  function toggleTimerRun() {
    const t = state.timer;
    ensureAudio();
    if (t.mode === 'stopwatch') {
      if (t.running) {
        t.swElapsed += (Date.now() - t.swStartAt) / 1000;
        t.running = false;
        t.swStartAt = null;
      } else {
        t.swStartAt = Date.now();
        t.running = true;
      }
    } else {
      if (t.running) {
        t.remaining = Math.max(0, (t.endAt - Date.now()) / 1000);
        t.running = false;
        t.endAt = null;
      } else {
        if (t.remaining <= 0) t.remaining = t.duration || 90;
        t.endAt = Date.now() + t.remaining * 1000;
        t.running = true;
      }
    }
    updateTimerUI();
    ensureTick();
  }

  function addTimerSeconds(delta) {
    const t = state.timer;
    if (t.mode === 'stopwatch') return;
    if (t.running && t.endAt) {
      t.endAt += delta * 1000;
      t.duration = Math.max(t.duration, (t.endAt - Date.now()) / 1000);
      t.remaining = Math.max(0, (t.endAt - Date.now()) / 1000);
    } else {
      t.remaining = Math.max(0, t.remaining + delta);
      t.duration = Math.max(t.duration, t.remaining);
    }
    updateTimerUI();
  }

  function closeTimer() {
    state.timer.visible = false;
    state.timer.running = false;
    state.timer.endAt = null;
    updateTimerUI();
  }

  function ensureTick() {
    if (tickId) clearInterval(tickId);
    if (!state.timer.visible) return;
    tickId = setInterval(() => {
      const t = state.timer;
      if (!t.visible) { clearInterval(tickId); tickId = null; return; }
      if (!t.running) return;
      if (t.mode === 'stopwatch') {
        updateTimerUI();
        return;
      }
      const rem = (t.endAt - Date.now()) / 1000;
      if (rem <= 0) {
        if (t.mode === 'interval') {
          if (t.ivPhase === 'work') {
            playBeep('interval');
            t.ivPhase = 'rest';
            t.duration = t.ivRest;
            t.remaining = t.ivRest;
            t.endAt = Date.now() + t.ivRest * 1000;
            toast(`Ronda ${t.ivRound}: pausa ${t.ivRest}s`);
          } else if (t.ivRound < t.ivTotalRounds) {
            playBeep('interval');
            t.ivRound++;
            t.ivPhase = 'work';
            t.duration = t.ivWork;
            t.remaining = t.ivWork;
            t.endAt = Date.now() + t.ivWork * 1000;
            toast(`¡Ronda ${t.ivRound}/${t.ivTotalRounds}! Trabajo ${t.ivWork}s`);
          } else {
            playBeep('done');
            t.remaining = 0;
            t.running = false;
            t.endAt = null;
            toast('¡Intervalos completados!');
          }
        } else {
          playBeep('done');
          t.remaining = 0;
          t.running = false;
          t.endAt = null;
          toast('¡Descanso terminado! Siguiente serie.');
        }
      } else {
        t.remaining = rem;
      }
      updateTimerUI();
    }, 250);
  }

  function getDisplayTimerValues() {
    const t = state.timer;
    if (t.mode === 'stopwatch') {
      const elapsed = t.swElapsed + (t.running && t.swStartAt ? (Date.now() - t.swStartAt) / 1000 : 0);
      return {
        text: fmtSecs(elapsed),
        label: t.label || 'Cronómetro',
        sub: t.running ? 'Corriendo · tocá para expandir' : 'Pausado · tocá para expandir',
        ratio: (elapsed % 60) / 60
      };
    }
    const rem = t.running && t.endAt ? Math.max(0, (t.endAt - Date.now()) / 1000) : Math.max(0, t.remaining);
    const ratio = t.duration > 0 ? Math.min(1, rem / t.duration) : 0;
    if (t.mode === 'interval') {
      const phaseTxt = t.ivPhase === 'work' ? 'TRABAJO' : 'PAUSA';
      return {
        text: fmtSecs(rem),
        label: `${phaseTxt} · Ronda ${t.ivRound}/${t.ivTotalRounds}`,
        sub: t.label,
        ratio
      };
    }
    return {
      text: fmtSecs(rem),
      label: t.label || 'Descanso',
      sub: rem === 0 ? '¡Listo!' : 'Tocá para expandir',
      ratio
    };
  }

  function updateTimerUI() {
    const bar = $('#floatingTimer');
    setFloatingPad();
    if (!state.timer.visible) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    const v = getDisplayTimerValues();
    $('#ftTime').textContent = v.text;
    $('#ftLabel').textContent = v.label;
    $('#ftSub').textContent = v.sub;
    $('#ftPlus15').classList.toggle('hidden', state.timer.mode === 'stopwatch');
    $('#ftToggle').textContent = state.timer.running ? 'Pausar' : 'Seguir';

    // Update expanded modal ring if open
    const ringTime = $('#modalTimerTime');
    if (ringTime) {
      ringTime.textContent = v.text;
      const ringSub = $('#modalTimerSub');
      if (ringSub) ringSub.textContent = v.label;
      const arc = $('#modalTimerArc');
      if (arc) {
        const c = 2 * Math.PI * 82;
        arc.style.strokeDasharray = String(c);
        arc.style.strokeDashoffset = String(c * (1 - v.ratio));
      }
      const btn = $('#modalTimerToggle');
      if (btn) btn.textContent = state.timer.running ? 'Pausar' : 'Iniciar / Seguir';
    }
  }

  // ---------- Modal Helper ----------
  function openModal(html, onBind) {
    $('#modalSheet').innerHTML = html;
    $('#modalOverlay').classList.remove('hidden');
    if (typeof onBind === 'function') onBind($('#modalSheet'));
  }

  function closeModal() {
    $('#modalOverlay').classList.add('hidden');
    $('#modalSheet').innerHTML = '';
  }

  $('#modalOverlay').addEventListener('click', (e) => {
    if (e.target === $('#modalOverlay')) closeModal();
  });

  // ---------- Timer Modal ----------
  function openTimerModal() {
    const t = state.timer;
    const v = getDisplayTimerValues();
    const circ = 2 * Math.PI * 82;
    openModal(`
      <div class="modal-head">
        <h2>Cronómetro y descanso</h2>
        <button class="icon-btn" id="closeTimerModal" type="button">×</button>
      </div>
      <div class="seg-tabs two">
        <button class="seg-btn ${t.mode !== 'stopwatch' ? 'active' : ''}" id="tmTabRest" type="button">Temporizador</button>
        <button class="seg-btn ${t.mode === 'stopwatch' ? 'active' : ''}" id="tmTabSw" type="button">Cronómetro libre</button>
      </div>
      <div class="timer-ring-wrap">
        <svg width="200" height="200" viewBox="0 0 200 200">
          <circle cx="100" cy="100" r="82" stroke="var(--surface-3)" stroke-width="12" fill="none"/>
          <circle id="modalTimerArc" cx="100" cy="100" r="82" stroke="var(--primary)" stroke-width="12" fill="none"
            stroke-linecap="round" transform="rotate(-90 100 100)"
            stroke-dasharray="${circ}" stroke-dashoffset="${circ * (1 - v.ratio)}"/>
        </svg>
        <div class="timer-ring-text">
          <div class="timer-big" id="modalTimerTime">${v.text}</div>
          <div class="session-sub" id="modalTimerSub">${esc(v.label)}</div>
        </div>
      </div>
      ${t.mode !== 'stopwatch' ? `
        <div class="preset-row">
          ${[30, 45, 60, 90, 120, 150, 180].map((s) => `<button class="chip-btn" data-preset="${s}" type="button">${s}s</button>`).join('')}
        </div>
      ` : ''}
      <div style="display:flex; gap:8px; margin-bottom:10px;">
        <button class="btn primary full" id="modalTimerToggle" type="button">${t.running ? 'Pausar' : 'Iniciar / Seguir'}</button>
        <button class="btn" id="modalTimerReset" type="button">Reiniciar</button>
      </div>
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <button class="chip-btn" id="modalSoundBtn" type="button">${state.soundOn ? 'Sonido: Activo' : 'Sonido: Silencio'}</button>
        ${t.mode !== 'stopwatch' ? `<button class="chip-btn" id="modalPlus15" type="button">+15 seg</button>` : ''}
      </div>
    `, (root) => {
      $('#closeTimerModal', root).onclick = closeModal;
      $('#tmTabRest', root).onclick = () => {
        startRestTimer(t.mode === 'rest' ? (t.duration || 90) : 90, 'Descanso');
        openTimerModal();
      };
      $('#tmTabSw', root).onclick = () => {
        if (t.mode !== 'stopwatch') startStopwatch('Cronómetro libre');
        openTimerModal();
      };
      root.querySelectorAll('[data-preset]').forEach((b) => {
        b.onclick = () => { startRestTimer(Number(b.dataset.preset), 'Descanso'); openTimerModal(); };
      });
      $('#modalTimerToggle', root).onclick = () => {
        if (!state.timer.visible) state.timer.visible = true;
        toggleTimerRun();
      };
      $('#modalTimerReset', root).onclick = () => {
        if (state.timer.mode === 'stopwatch') startStopwatch('Cronómetro libre');
        else startRestTimer(state.timer.duration || 90, state.timer.label || 'Descanso');
        openTimerModal();
      };
      $('#modalSoundBtn', root).onclick = () => {
        state.soundOn = !state.soundOn;
        $('#modalSoundBtn', root).textContent = state.soundOn ? 'Sonido: Activo' : 'Sonido: Silencio';
      };
      const p15 = $('#modalPlus15', root);
      if (p15) p15.onclick = () => addTimerSeconds(15);
    });
  }

  // ---------- Swap ("⇄ Cambiar hoy") Modal ----------
  function openSwapModal(ex) {
    const alts = String(ex.alternativa || '')
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    const samePattern = (state.data.rutina || [])
      .filter((r) => r.patron === ex.patron && r.ejercicio !== ex.ejercicio)
      .map((r) => r.ejercicio);
    const suggestions = [...new Set([...alts, ...samePattern])].slice(0, 6);

    openModal(`
      <div class="modal-head">
        <h2>Cambiar solo hoy</h2>
        <button class="icon-btn" id="closeSwap" type="button">×</button>
      </div>
      <p class="session-sub" style="margin-bottom:10px;">
        Reemplaza <strong>${esc(ex.originalEjercicio)}</strong> únicamente en la sesión de hoy. Tu plan base no se modifica.
      </p>
      ${suggestions.length ? `
        <div class="field"><label>Alternativas del mismo patrón (${esc(ex.patron)})</label>
          <div style="display:flex; flex-direction:column; gap:6px;">
            ${suggestions.map((s) => `<button class="btn" style="justify-content:flex-start;" data-alt="${esc(s)}" type="button">${esc(s)}</button>`).join('')}
          </div>
        </div>
      ` : ''}
      <div class="field">
        <label>O escribí otro ejercicio</label>
        <input id="swapCustom" type="text" placeholder="Ej: Remo en máquina convergente" />
      </div>
      <div class="field">
        <label>Motivo del cambio</label>
        <select id="swapReason">
          <option value="Máquina ocupada">Máquina ocupada</option>
          <option value="Molestia / dolor">Molestia / dolor</option>
          <option value="Horario pico">Horario pico</option>
          <option value="Variación puntual">Variación puntual</option>
        </select>
      </div>
      <button class="btn primary full" id="applySwapBtn" type="button">Aplicar solo por hoy</button>
    `, (root) => {
      $('#closeSwap', root).onclick = closeModal;
      const apply = (newName) => {
        const clean = String(newName || '').trim();
        if (!clean) return toast('Elegí o escribí un ejercicio.');
        ex.ejercicio = clean;
        ex.esReemplazo = clean !== ex.originalEjercicio;
        ex.motivoReemplazo = $('#swapReason', root).value;
        const lastW = getLastWeightFor(clean);
        if (lastW) ex.sets.forEach((s) => { if (!s.done && !s.kg) s.kg = lastW; });
        persistDrafts();
        closeModal();
        render();
        toast('Reemplazo aplicado solo para hoy.');
      };
      root.querySelectorAll('[data-alt]').forEach((b) => {
        b.onclick = () => apply(b.dataset.alt);
      });
      $('#applySwapBtn', root).onclick = () => apply($('#swapCustom', root).value);
    });
  }

  // ---------- Add Exercise Today / Libre Modal ----------
  function openAddExerciseTodayModal(draft) {
    const library = [...new Set((state.data.rutina || []).map((r) => r.ejercicio))];
    openModal(`
      <div class="modal-head">
        <h2>Sumar ejercicio solo hoy</h2>
        <button class="icon-btn" id="closeAddEx" type="button">×</button>
      </div>
      <div class="field">
        <label>Elegí de tu plan</label>
        <select id="addExPick">
          <option value="">— Seleccionar —</option>
          ${library.map((name) => `<option value="${esc(name)}">${esc(name)}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label>O escribí un ejercicio nuevo</label>
        <input id="addExCustom" type="text" placeholder="Ej: Plancha lateral corta" />
      </div>
      <div class="cardio-grid">
        <div class="field">
          <label>Patrón</label>
          <select id="addExPattern">
            ${window.PATTERN_OPTIONS.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label>Series</label>
          <input id="addExSeries" type="number" min="1" max="10" value="3" />
        </div>
      </div>
      <div class="cardio-grid">
        <div class="field">
          <label>Reps meta</label>
          <input id="addExReps" type="text" value="10-12" />
        </div>
        <div class="field">
          <label>Descanso (seg)</label>
          <input id="addExRest" type="number" min="15" max="300" value="90" />
        </div>
      </div>
      <button class="btn primary full" id="confirmAddEx" type="button">Agregar a esta sesión</button>
    `, (root) => {
      $('#closeAddEx', root).onclick = closeModal;
      $('#confirmAddEx', root).onclick = () => {
        const picked = $('#addExPick', root).value;
        const custom = $('#addExCustom', root).value.trim();
        const name = custom || picked;
        if (!name) return toast('Indicá el nombre del ejercicio.');
        const baseMatch = (state.data.rutina || []).find((r) => r.ejercicio === name);
        const seriesCount = Math.max(1, Math.min(10, Number($('#addExSeries', root).value) || 3));
        const lastW = getLastWeightFor(name);
        draft.exercises.push({
          uid: 'EXT_' + Date.now().toString(36),
          baseId: baseMatch ? baseMatch.id : '',
          ejercicio: name,
          originalEjercicio: name,
          patron: baseMatch ? baseMatch.patron : $('#addExPattern', root).value,
          reps_meta: baseMatch ? baseMatch.reps_meta : $('#addExReps', root).value.trim(),
          rir_meta: baseMatch ? baseMatch.rir_meta : '2',
          descanso_seg: Number($('#addExRest', root).value) || (baseMatch ? baseMatch.descanso_seg : 90),
          guia: baseMatch ? baseMatch.guia : '',
          alternativa: baseMatch ? baseMatch.alternativa : '',
          esReemplazo: false,
          motivoReemplazo: '',
          isExtraToday: true,
          sets: Array.from({ length: seriesCount }, () => ({ kg: lastW, reps: '', rir: '', done: false }))
        });
        persistDrafts();
        closeModal();
        render();
        toast('Ejercicio sumado solo a esta sesión.');
      };
    });
  }

  // ---------- Settings Modal (⚙️) ----------
  function openSettingsModal() {
    const creds = API.getCreds();
    const cfg = state.data.config || {};
    const zones = Array.isArray(cfg.zonas_dolor) ? [...cfg.zonas_dolor] : ['Hombro derecho'];

    openModal(`
      <div class="modal-head">
        <h2>Ajustes</h2>
        <button class="icon-btn" id="closeSettings" type="button">×</button>
      </div>

      <div class="card" style="box-shadow:none; background:var(--surface-2);">
        <h3 style="margin:0 0 6px; font-size:14px;">Conexión con Google Sheets</h3>
        <p class="session-sub" style="margin-bottom:10px;">
          La URL y el PIN se guardan únicamente en este dispositivo (no se suben a GitHub).
        </p>
        <div class="field">
          <label>URL de Web App (Google Apps Script)</label>
          <input id="setUrl" type="url" placeholder="https://script.google.com/macros/s/.../exec" value="${esc(creds.scriptUrl)}" />
        </div>
        <div class="field">
          <label>PIN personal</label>
          <input id="setPin" type="password" inputmode="numeric" placeholder="Tu clave secreta" value="${esc(creds.pin)}" />
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button class="btn primary" style="flex:1;" id="btnSaveAndPull" type="button">Guardar y conectar</button>
          <button class="btn" id="btnSyncQueue" type="button">Sincronizar (${API.getQueue().length})</button>
        </div>
      </div>

      <div class="card" style="box-shadow:none; background:var(--surface-2);">
        <h3 style="margin:0 0 8px; font-size:14px;">Preferencias de perfil</h3>
        <div class="cardio-grid">
          <div class="field">
            <label>Título</label>
            <input id="setTitle" type="text" value="${esc(cfg.titulo_app || 'Rutina Gym 2027')}" />
          </div>
          <div class="field">
            <label>Subtítulo</label>
            <input id="setSubtitle" type="text" value="${esc(cfg.subtitulo_perfil || 'Torso / Pierna')}" />
          </div>
        </div>
        <div class="cardio-grid">
          <div class="field">
            <label>Unidad de carga</label>
            <select id="setUnit">
              <option value="kg" ${(cfg.unidad || 'kg') === 'kg' ? 'selected' : ''}>kg</option>
              <option value="lb" ${cfg.unidad === 'lb' ? 'selected' : ''}>lb</option>
            </select>
          </div>
          <div class="field">
            <label>Tema inicial</label>
            <select id="setTheme">
              <option value="auto" ${(cfg.tema_default || 'auto') === 'auto' ? 'selected' : ''}>Auto (según celular)</option>
              <option value="light" ${cfg.tema_default === 'light' ? 'selected' : ''}>Claro</option>
              <option value="dark" ${cfg.tema_default === 'dark' ? 'selected' : ''}>Oscuro</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label>Zonas activas del semáforo de dolor</label>
          <div class="tag-list" id="setZonesList">
            ${zones.map((z, i) => `<span class="tag-item">${esc(z)} <button type="button" data-del-zone="${i}">×</button></span>`).join('')}
          </div>
          <div style="display:flex; gap:6px;">
            <input id="newZoneInput" type="text" placeholder="Ej: Rodilla izquierda" />
            <button class="btn" id="btnAddZoneCfg" type="button">Sumar</button>
          </div>
        </div>
        <button class="btn primary full" id="btnSaveCfg" type="button">Guardar preferencias</button>
      </div>

      <div class="card" style="box-shadow:none; background:var(--surface-2);">
        <h3 style="margin:0 0 8px; font-size:14px;">Respaldo local</h3>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button class="btn" style="flex:1;" id="btnBackupJson" type="button">Exportar JSON</button>
          <label class="btn" style="flex:1; cursor:pointer;">Importar JSON <input id="inpRestoreJson" type="file" accept=".json" class="hidden" /></label>
        </div>
        ${API.getQueue().length ? `<button class="btn danger full" style="margin-top:8px;" id="btnClearQueue" type="button">Vaciar cola pendiente (${API.getQueue().length})</button>` : ''}
      </div>
    `, (root) => {
      $('#closeSettings', root).onclick = closeModal;

      const renderZones = () => {
        $('#setZonesList', root).innerHTML = zones
          .map((z, i) => `<span class="tag-item">${esc(z)} <button type="button" data-del-zone="${i}">×</button></span>`)
          .join('');
        root.querySelectorAll('[data-del-zone]').forEach((b) => {
          b.onclick = () => {
            if (zones.length <= 1) return toast('Dejá al menos 1 zona.');
            zones.splice(Number(b.dataset.delZone), 1);
            renderZones();
          };
        });
      };
      renderZones();

      $('#btnAddZoneCfg', root).onclick = () => {
        const val = $('#newZoneInput', root).value.trim();
        if (!val) return;
        if (!zones.includes(val)) zones.push(val);
        $('#newZoneInput', root).value = '';
        renderZones();
      };

      $('#btnSaveAndPull', root).onclick = async () => {
        const url = $('#setUrl', root).value.trim();
        const pin = $('#setPin', root).value.trim();
        API.saveCreds(url, pin);
        updateHeader();
        if (url && pin) {
          await pullFromSheet(true);
          closeModal();
        } else {
          toast('Se guardó en modo local (sin Sheet).');
        }
      };

      $('#btnSyncQueue', root).onclick = async () => {
        await trySyncNow(false);
        openSettingsModal();
      };

      $('#btnSaveCfg', root).onclick = async () => {
        const nextCfg = {
          ...state.data.config,
          titulo_app: $('#setTitle', root).value.trim() || 'Rutina Gym 2027',
          subtitulo_perfil: $('#setSubtitle', root).value.trim() || 'Torso / Pierna',
          unidad: $('#setUnit', root).value,
          tema_default: $('#setTheme', root).value,
          zonas_dolor: zones
        };
        state.data.config = nextCfg;
        persistData();
        // Sync active drafts' pain zones list without losing recorded values
        Object.values(state.drafts).forEach((d) => {
          zones.forEach((z) => {
            if (!d.dolor.some((p) => p.zona === z)) {
              d.dolor.push({ zona: z, nivel: 0, momento: 'Durante', ejercicio: '', nota: '' });
            }
          });
        });
        persistDrafts();
        if (nextCfg.tema_default !== 'auto') {
          localStorage.setItem(API.KEYS.THEME, nextCfg.tema_default);
          applyTheme(nextCfg.tema_default);
        }
        if (API.isConfigured()) {
          API.enqueue({ action: 'saveConfig', payload: nextCfg, opKey: 'config' });
          await trySyncNow(true);
        }
        updateHeader();
        closeModal();
        render();
        toast('Preferencias guardadas.');
      };

      $('#btnBackupJson', root).onclick = () => {
        const blob = new Blob([JSON.stringify(state.data, null, 2)], { type: 'application/json' });
        downloadBlob(blob, `rutina-gym-2027-backup-${todayISO()}.json`);
      };

      $('#inpRestoreJson', root).onchange = (ev) => {
        const file = ev.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const parsed = JSON.parse(reader.result);
            if (!Array.isArray(parsed.rutina)) throw new Error('Formato inválido');
            state.data = parsed;
            persistData();
            state.drafts = {};
            persistDrafts();
            closeModal();
            render();
            toast('Backup restaurado.');
          } catch {
            toast('El archivo no es un backup válido.');
          }
        };
        reader.readAsText(file);
      };

      const clearBtn = $('#btnClearQueue', root);
      if (clearBtn) {
        clearBtn.onclick = () => {
          API.clearQueue();
          updateHeader();
          openSettingsModal();
          toast('Cola pendiente vaciada.');
        };
      }
    });
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 250);
  }

  function exportCSV(rows, headers, filename) {
    const escCsv = (v) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [headers.join(',')];
    rows.forEach((r) => lines.push(headers.map((h) => escCsv(r[h])).join(',')));
    downloadBlob(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }), filename);
  }

  // ---------- Save Session ----------
  async function saveCurrentSession() {
    const day = state.activeDay;
    const draft = ensureDraft(day);
    const unit = unitLabel();
    const fecha = draft.fecha || todayISO();
    const semana = Math.max(1, Number(draft.semana) || 1);

    const seriesRows = [];
    draft.exercises.forEach((ex) => {
      ex.sets.forEach((s, idx) => {
        if (!s.done && (s.kg === '' && s.reps === '')) return;
        const kgNum = toNum(s.kg);
        seriesRows.push({
          id_sesion: '', // filled below
          fecha,
          semana,
          dia: day === 'Libre' && draft.tituloLibre ? `Libre · ${draft.tituloLibre}` : day,
          ejercicio: ex.ejercicio,
          serie: idx + 1,
          kg: Number.isFinite(kgNum) ? kgNum : (s.kg || ''),
          reps: s.reps || '',
          rir: s.rir || '',
          es_reemplazo: Boolean(ex.esReemplazo),
          ejercicio_original: ex.esReemplazo ? ex.originalEjercicio : '',
          motivo: ex.esReemplazo ? ex.motivoReemplazo : '',
          nota: ex.isExtraToday ? 'Agregado solo ese día' : ''
        });
      });
    });

    const cardioRows = draft.cardio.map((c) => ({
      id_sesion: '',
      fecha,
      dia: day === 'Libre' && draft.tituloLibre ? `Libre · ${draft.tituloLibre}` : day,
      tipo: c.tipo,
      actividad: c.actividad === 'Otro' && c.actividadCustom ? c.actividadCustom : c.actividad,
      duracion_min: Number(c.duracion_min) || 0,
      nivel_detalle: c.tipo === 'Intervalos'
        ? `${c.rondas || 4}x (${c.trabajo_seg || 30}s/${c.pausa_seg || 30}s)`
        : (c.nivel || ''),
      rpe: Number(c.rpe) || '',
      nota: c.nota || ''
    })).filter((c) => c.duracion_min > 0 || c.actividad);

    const dolorRows = draft.dolor
      .filter((p) => Number(p.nivel) > 0 || (p.nota && p.nota.trim()))
      .map((p) => ({
        id_sesion: '',
        fecha,
        dia: day === 'Libre' && draft.tituloLibre ? `Libre · ${draft.tituloLibre}` : day,
        zona: p.zona,
        nivel: Number(p.nivel) || 0,
        momento: p.momento || 'Durante',
        ejercicio: p.ejercicio || '',
        nota: p.nota || ''
      }));

    if (!seriesRows.length && !cardioRows.length && !dolorRows.length) {
      return toast('Cargá al menos una serie, cardio o molestia antes de guardar.');
    }

    const code = day === 'Libre' ? 'LIB' : day.replace(/\D/g, '') || 'D';
    const sesId = `SES-${fecha.replace(/-/g, '')}-D${code}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    seriesRows.forEach((r) => { r.id_sesion = sesId; });
    cardioRows.forEach((r) => { r.id_sesion = sesId; });
    dolorRows.forEach((r) => { r.id_sesion = sesId; });

    state.data.historial = [...state.data.historial, ...seriesRows];
    state.data.cardio = [...state.data.cardio, ...cardioRows];
    state.data.dolor = [...state.data.dolor, ...dolorRows];
    persistData();

    // Clear draft for this day so next session starts clean with updated weights
    delete state.drafts[day];
    state.expandedCompleted.clear();
    persistDrafts();

    // Enqueue sync to Google Sheets
    if (API.isConfigured()) {
      API.enqueue({
        action: 'saveSession',
        opKey: `ses_${sesId}`,
        payload: { id_sesion: sesId, series: seriesRows, cardio: cardioRows, dolor: dolorRows }
      });
      await trySyncNow(true);
      toast(API.getQueue().length
        ? 'Sesión guardada en el celular (pendiente de subir).'
        : `Sesión guardada y sincronizada en Sheets (${unit}).`);
    } else {
      toast('Sesión guardada en el celular. Conectá tu Sheet en Ajustes cuando quieras.');
    }
    updateHeader();
    render();
  }

  // ---------- Render: ENTRENAR ----------
  function renderEntrenar(container) {
    const days = getAvailableDays();
    const day = state.activeDay;
    const draft = ensureDraft(day);
    const unit = unitLabel();
    const gm = greenMax();

    const totalSets = draft.exercises.reduce((acc, ex) => acc + ex.sets.length, 0);
    const doneSets = draft.exercises.reduce((acc, ex) => acc + ex.sets.filter((s) => s.done).length, 0);

    const pillsHtml = days.map((d) =>
      `<button class="day-pill ${day === d ? 'active' : ''}" data-day="${esc(d)}" type="button">${esc(d)}</button>`
    ).join('') + `<button class="day-pill libre ${day === 'Libre' ? 'active' : ''}" data-day="Libre" type="button">+ Libre</button>`;

    const exCardsHtml = draft.exercises.length ? draft.exercises.map((ex, exIdx) => {
      const exDoneCount = ex.sets.filter((s) => s.done).length;
      const isComplete = ex.sets.length > 0 && exDoneCount === ex.sets.length;
      const isCollapsed = isComplete && !state.expandedCompleted.has(ex.uid);
      const guideOpen = state.expandedGuides.has(ex.uid);

      if (isCollapsed) {
        const bestKg = ex.sets.map((s) => toNum(s.kg)).filter(Number.isFinite);
        const kgTxt = bestKg.length ? ` · ${Math.max(...bestKg)} ${unit}` : '';
        return `
          <div class="card ex-card completed" data-ex-expand="${esc(ex.uid)}">
            <div class="ex-collapsed-row">
              <div class="ex-collapsed-left">
                <span class="check-circle">✓</span>
                <span class="ex-collapsed-title">${esc(ex.ejercicio)}</span>
              </div>
              <span class="ex-collapsed-summary">${exDoneCount}/${ex.sets.length} series${esc(kgTxt)}</span>
            </div>
          </div>`;
      }

      const setsHtml = ex.sets.map((s, si) => `
        <div class="set-row ${s.done ? 'done' : ''}">
          <span class="set-num">#${si + 1}</span>
          <input class="set-input" type="text" inputmode="decimal" placeholder="${esc(unit)}" value="${esc(s.kg)}"
            data-ex="${exIdx}" data-set="${si}" data-field="kg" />
          <input class="set-input" type="text" inputmode="numeric" placeholder="reps" value="${esc(s.reps)}"
            data-ex="${exIdx}" data-set="${si}" data-field="reps" />
          <input class="set-input" type="text" inputmode="numeric" placeholder="RIR" value="${esc(s.rir)}"
            data-ex="${exIdx}" data-set="${si}" data-field="rir" />
          <button class="set-check" type="button" data-check-ex="${exIdx}" data-check-set="${si}" aria-label="Marcar serie">
            ${s.done ? '✓' : '·'}
          </button>
        </div>
      `).join('');

      return `
        <div class="card ex-card ${isComplete ? 'completed' : ''}">
          <div class="ex-head">
            <div>
              <h3 class="ex-title">${esc(ex.ejercicio)}</h3>
              <p class="ex-meta">Meta: <strong>${ex.sets.length} × ${esc(ex.reps_meta || 'libre')}</strong>${ex.rir_meta ? ` · RIR ${esc(ex.rir_meta)}` : ''} · ${esc(ex.patron)}</p>
            </div>
            <button class="rest-badge" type="button" data-start-rest="${ex.descanso_seg}" data-rest-label="${esc(ex.ejercicio)}">
              ⏱ ${ex.descanso_seg}s
            </button>
          </div>
          ${ex.esReemplazo ? `
            <div class="swap-banner">
              <span>⇄ Reemplazo hoy de ${esc(ex.originalEjercicio)} (${esc(ex.motivoReemplazo)})</span>
              <button type="button" data-revert-ex="${exIdx}">Restaurar</button>
            </div>` : ''}
          <div class="ex-actions-row">
            ${ex.guia ? `<button class="chip-btn ${guideOpen ? 'active' : ''}" type="button" data-toggle-guide="${esc(ex.uid)}">${guideOpen ? 'Ocultar guía' : 'Ver guía'}</button>` : ''}
            <button class="chip-btn" type="button" data-swap-ex="${exIdx}">⇄ Cambiar hoy</button>
            ${isComplete ? `<button class="chip-btn active" type="button" data-collapse-ex="${esc(ex.uid)}">Comprimir ✓</button>` : ''}
            ${ex.isExtraToday ? `<button class="chip-btn danger" type="button" data-del-extra="${exIdx}">Quitar</button>` : ''}
          </div>
          ${guideOpen && ex.guia ? `
            <div class="guide-box">
              <span class="guide-label">Cómo hacerlo bien</span>
              <div>${esc(ex.guia)}</div>
              ${ex.alternativa ? `<div class="guide-alt"><strong>Alternativas seguras:</strong> ${esc(ex.alternativa)}</div>` : ''}
            </div>` : ''}
          <div class="sets-grid">
            <div class="set-header"><span>#</span><span>${esc(unit.toUpperCase())}</span><span>REPS</span><span>RIR</span><span>LISTO</span></div>
            ${setsHtml}
          </div>
          <div class="set-footer">
            <button class="chip-btn" type="button" data-add-set="${exIdx}">+ Serie</button>
            ${ex.sets.length > 1 ? `<button class="chip-btn" type="button" data-rem-set="${exIdx}">− Serie</button>` : '<span></span>'}
          </div>
        </div>`;
    }).join('') : `
      <div class="card empty-state">
        ${day === 'Libre'
          ? 'Sesión libre vacía. Sumá los ejercicios que hagas hoy, cardio o un chequeo de dolor.'
          : 'No hay ejercicios activos en este día. Podés sumar uno abajo o desde Editar Rutina.'}
      </div>`;

    // Cardio multi-ítem HTML
    const cardioHtml = draft.cardio.length ? draft.cardio.map((c, ci) => {
      const rpeHint = window.RPE_CARDIO_HINTS[Number(c.rpe)] || '';
      return `
        <div class="cardio-item">
          <div class="cardio-top">
            <div class="seg-tabs two" style="margin:0; flex:1;">
              <button class="seg-btn ${c.tipo === 'Continuo' ? 'active' : ''}" type="button" data-ctype="Continuo" data-ci="${ci}">Continuo</button>
              <button class="seg-btn ${c.tipo === 'Intervalos' ? 'active' : ''}" type="button" data-ctype="Intervalos" data-ci="${ci}">Intervalos</button>
            </div>
            <button class="chip-btn danger" type="button" data-del-cardio="${ci}">Quitar</button>
          </div>
          <div class="field">
            <label>Actividad</label>
            <select data-cfield="actividad" data-ci="${ci}">
              ${window.CARDIO_OPTIONS.map((o) => `<option value="${esc(o)}" ${c.actividad === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}
            </select>
          </div>
          ${c.actividad === 'Otro' ? `
            <div class="field">
              <label>Nombre de la actividad</label>
              <input type="text" data-cfield="actividadCustom" data-ci="${ci}" value="${esc(c.actividadCustom || '')}" placeholder="Ej: Natación suave" />
            </div>` : ''}
          ${c.tipo === 'Continuo' ? `
            <div class="cardio-grid">
              <div class="field">
                <label>Minutos</label>
                <input type="number" min="1" max="180" data-cfield="duracion_min" data-ci="${ci}" value="${esc(c.duracion_min)}" />
              </div>
              <div class="field">
                <label>Nivel / Inclinación</label>
                <input type="text" data-cfield="nivel" data-ci="${ci}" value="${esc(c.nivel || '')}" placeholder="Ej: Nivel 3" />
              </div>
            </div>
          ` : `
            <div class="cardio-grid">
              <div class="field">
                <label>Rondas</label>
                <input type="number" min="1" max="30" data-cfield="rondas" data-ci="${ci}" value="${esc(c.rondas || 5)}" />
              </div>
              <div class="field">
                <label>Minutos totales</label>
                <input type="number" min="1" max="120" data-cfield="duracion_min" data-ci="${ci}" value="${esc(c.duracion_min)}" />
              </div>
              <div class="field">
                <label>Trabajo (seg)</label>
                <input type="number" min="5" max="300" data-cfield="trabajo_seg" data-ci="${ci}" value="${esc(c.trabajo_seg || 30)}" />
              </div>
              <div class="field">
                <label>Pausa (seg)</label>
                <input type="number" min="5" max="300" data-cfield="pausa_seg" data-ci="${ci}" value="${esc(c.pausa_seg || 30)}" />
              </div>
            </div>
            <button class="btn primary full" style="margin-bottom:8px;" type="button" data-run-iv="${ci}">▶ Cronometrar intervalos</button>
          `}
          <div class="field">
            <label>RPE cardio (1–10): <strong>${esc(c.rpe || 5)}</strong> ${rpeHint ? `— ${esc(rpeHint)}` : ''}</label>
            <input type="range" min="1" max="10" step="1" data-cfield="rpe" data-ci="${ci}" value="${esc(c.rpe || 5)}" />
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Nota (opcional)</label>
            <input type="text" data-cfield="nota" data-ci="${ci}" value="${esc(c.nota || '')}" placeholder="Ej: Ritmo cómodo, sin molestias" />
          </div>
        </div>`;
    }).join('') : `<p class="session-sub" style="margin:0 0 8px;">Podés combinar varios bloques (ej. 10 min bici + 10 min elíptico o intervalos).</p>`;

    const totalCardioMin = draft.cardio.reduce((sum, c) => sum + (Number(c.duracion_min) || 0), 0);

    // Semáforo de Dolor multi-zona (ALWAYS AT BOTTOM, after Cardio!)
    const maxPain = draft.dolor.length ? Math.max(...draft.dolor.map((p) => Number(p.nivel) || 0)) : 0;
    const worstZoneObj = draft.dolor.find((p) => (Number(p.nivel) || 0) === maxPain);
    const worstCls = painClass(maxPain, gm);
    const selPain = draft.dolor.find((p) => p.zona === state.activePainZone) || null;

    container.innerHTML = `
      <div class="h-scroll">${pillsHtml}</div>

      <div class="session-meta-card">
        <div>
          <h2 class="session-title">${day === 'Libre' ? 'Sesión Libre' : esc(day)}</h2>
          <p class="session-sub">${esc(window.DAY_LABELS[day] || 'Entrenamiento personalizado')}</p>
        </div>
        <span class="progress-pill ${totalSets > 0 && doneSets === totalSets ? 'done' : ''}">${doneSets}/${totalSets} series</span>
      </div>

      <div class="meta-controls">
        <div class="meta-field">
          <label>Fecha</label>
          <input id="sessFecha" type="date" value="${esc(draft.fecha)}" />
        </div>
        <div class="meta-field" style="max-width:95px;">
          <label>Semana</label>
          <input id="sessSemana" type="number" min="1" max="52" value="${esc(draft.semana)}" />
        </div>
        ${day === 'Libre' ? `
          <div class="meta-field" style="flex:1 1 100%;">
            <label>Nombre opcional de la sesión libre</label>
            <input id="sessLibreTitle" type="text" placeholder="Ej: Solo cardio + core" value="${esc(draft.tituloLibre || '')}" />
          </div>` : ''}
      </div>

      ${exCardsHtml}

      <button class="btn dashed" id="addExTodayBtn" type="button">+ Sumar ejercicio solo hoy</button>

      <!-- Cardio multi-ítem -->
      <div class="card">
        <div class="section-head">
          <h3>Cardio / Aeróbico ${totalCardioMin ? `<span class="badge blue">${totalCardioMin} min</span>` : ''}</h3>
          <button class="chip-btn active" id="addCardioBtn" type="button">+ Agregar cardio</button>
        </div>
        ${cardioHtml}
      </div>

      <!-- Semáforo de Dolor multi-zona (al final de todo, después de Cardio) -->
      <div class="card">
        <div class="section-head">
          <h3>Semáforo de dolor (0–10)</h3>
          <button class="chip-btn" id="addTempZoneBtn" type="button">+ Zona</button>
        </div>
        <p class="session-sub" style="margin:0;">${esc((state.data.config && state.data.config.nota_regla_principal) || '0–2 verde · 3–4 amarillo · 5+ rojo.')}</p>
        <div class="pain-chips">
          ${draft.dolor.map((p) => {
            const cls = painClass(p.nivel, gm);
            return `<button class="pain-chip ${cls}" type="button" data-pain-chip="${esc(p.zona)}">${esc(p.zona)}: ${Number(p.nivel) || 0}/10</button>`;
          }).join('')}
        </div>
        ${selPain ? `
          <div class="pain-editor">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <strong style="font-size:13px;">${esc(selPain.zona)}</strong>
              <button class="chip-btn" type="button" id="closePainEd">Listo</button>
            </div>
            <div class="pain-scale">
              ${Array.from({ length: 11 }, (_, n) => {
                const active = Number(selPain.nivel) === n;
                const sc = active ? `sel-${painClass(n, gm)}` : '';
                return `<button class="scale-btn ${sc}" type="button" data-pain-val="${n}">${n}</button>`;
              }).join('')}
            </div>
            <div class="cardio-grid">
              <div class="field" style="margin-bottom:4px;">
                <label>Momento</label>
                <select id="painMoment">
                  <option value="Durante" ${selPain.momento === 'Durante' ? 'selected' : ''}>Durante</option>
                  <option value="Post 24 hs" ${selPain.momento === 'Post 24 hs' ? 'selected' : ''}>Post 24 hs</option>
                </select>
              </div>
              <div class="field" style="margin-bottom:4px;">
                <label>Ejercicio asociado (opc.)</label>
                <select id="painEx">
                  <option value="">Ninguno / general</option>
                  ${draft.exercises.map((e) => `<option value="${esc(e.ejercicio)}" ${selPain.ejercicio === e.ejercicio ? 'selected' : ''}>${esc(e.ejercicio)}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="field" style="margin-bottom:0;">
              <label>Nota</label>
              <input id="painNote" type="text" value="${esc(selPain.nota || '')}" placeholder="Ej: Molestia leve solo en la última serie" />
            </div>
          </div>` : ''}
        <div class="pain-status ${worstCls}">
          ${worstZoneObj ? `${esc(worstZoneObj.zona)} (${maxPain}/10): ` : ''}${esc(painAdvice(maxPain, gm))}
        </div>
      </div>

      <button class="btn primary full lg" id="saveSessionBtn" type="button">Guardar sesión</button>
      <p class="save-note">Se guarda en tu celular al instante y se sincroniza con tu Google Sheet cuando haya señal.</p>
    `;

    // Bind events
    container.querySelectorAll('[data-day]').forEach((b) => {
      b.onclick = () => { state.activeDay = b.dataset.day; state.activePainZone = null; render(); };
    });
    $('#sessFecha').onchange = (e) => { draft.fecha = e.target.value; persistDrafts(); };
    $('#sessSemana').onchange = (e) => { draft.semana = Math.max(1, Number(e.target.value) || 1); persistDrafts(); };
    const lt = $('#sessLibreTitle');
    if (lt) lt.oninput = (e) => { draft.tituloLibre = e.target.value; persistDrafts(); };

    container.querySelectorAll('[data-ex-expand]').forEach((el) => {
      el.onclick = () => { state.expandedCompleted.add(el.dataset.exExpand); render(); };
    });
    container.querySelectorAll('[data-collapse-ex]').forEach((b) => {
      b.onclick = () => { state.expandedCompleted.delete(b.dataset.collapseEx); render(); };
    });
    container.querySelectorAll('[data-toggle-guide]').forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.toggleGuide;
        if (state.expandedGuides.has(id)) state.expandedGuides.delete(id);
        else state.expandedGuides.add(id);
        render();
      };
    });
    container.querySelectorAll('[data-start-rest]').forEach((b) => {
      b.onclick = () => startRestTimer(Number(b.dataset.startRest), b.dataset.restLabel);
    });
    container.querySelectorAll('[data-swap-ex]').forEach((b) => {
      b.onclick = () => openSwapModal(draft.exercises[Number(b.dataset.swapEx)]);
    });
    container.querySelectorAll('[data-revert-ex]').forEach((b) => {
      b.onclick = () => {
        const ex = draft.exercises[Number(b.dataset.revertEx)];
        ex.ejercicio = ex.originalEjercicio;
        ex.esReemplazo = false;
        ex.motivoReemplazo = '';
        persistDrafts();
        render();
      };
    });
    container.querySelectorAll('[data-del-extra]').forEach((b) => {
      b.onclick = () => {
        draft.exercises.splice(Number(b.dataset.delExtra), 1);
        persistDrafts();
        render();
      };
    });
    container.querySelectorAll('[data-field]').forEach((inp) => {
      inp.oninput = () => {
        const ex = draft.exercises[Number(inp.dataset.ex)];
        ex.sets[Number(inp.dataset.set)][inp.dataset.field] = inp.value;
        persistDrafts();
      };
    });
    container.querySelectorAll('[data-check-ex]').forEach((btn) => {
      btn.onclick = () => {
        const ex = draft.exercises[Number(btn.dataset.checkEx)];
        const s = ex.sets[Number(btn.dataset.checkSet)];
        s.done = !s.done;
        if (s.done) {
          state.expandedCompleted.delete(ex.uid);
          startRestTimer(ex.descanso_seg, ex.ejercicio);
        }
        persistDrafts();
        render();
      };
    });
    container.querySelectorAll('[data-add-set]').forEach((b) => {
      b.onclick = () => {
        const ex = draft.exercises[Number(b.dataset.addSet)];
        const last = ex.sets[ex.sets.length - 1] || { kg: '', reps: '', rir: '' };
        ex.sets.push({ kg: last.kg, reps: last.reps, rir: last.rir, done: false });
        persistDrafts();
        render();
      };
    });
    container.querySelectorAll('[data-rem-set]').forEach((b) => {
      b.onclick = () => {
        const ex = draft.exercises[Number(b.dataset.remSet)];
        if (ex.sets.length > 1) ex.sets.pop();
        persistDrafts();
        render();
      };
    });

    $('#addExTodayBtn').onclick = () => openAddExerciseTodayModal(draft);

    // Cardio events
    $('#addCardioBtn').onclick = () => {
      draft.cardio.push({ tipo: 'Continuo', actividad: 'Bici fija', duracion_min: 10, nivel: '', rondas: 5, trabajo_seg: 30, pausa_seg: 30, rpe: 5, nota: '' });
      persistDrafts();
      render();
    };
    container.querySelectorAll('[data-del-cardio]').forEach((b) => {
      b.onclick = () => { draft.cardio.splice(Number(b.dataset.delCardio), 1); persistDrafts(); render(); };
    });
    container.querySelectorAll('[data-ctype]').forEach((b) => {
      b.onclick = () => { draft.cardio[Number(b.dataset.ci)].tipo = b.dataset.ctype; persistDrafts(); render(); };
    });
    container.querySelectorAll('[data-cfield]').forEach((el) => {
      const evName = el.tagName === 'SELECT' || el.type === 'range' ? 'change' : 'input';
      el.addEventListener(evName, () => {
        const c = draft.cardio[Number(el.dataset.ci)];
        c[el.dataset.cfield] = el.value;
        persistDrafts();
        if (el.dataset.cfield === 'actividad' || el.dataset.cfield === 'rpe') render();
      });
    });
    container.querySelectorAll('[data-run-iv]').forEach((b) => {
      b.onclick = () => {
        const c = draft.cardio[Number(b.dataset.runIv)];
        const name = c.actividad === 'Otro' && c.actividadCustom ? c.actividadCustom : c.actividad;
        startIntervalTimer(name, c.trabajo_seg || 30, c.pausa_seg || 30, c.rondas || 5);
      };
    });

    // Pain events
    container.querySelectorAll('[data-pain-chip]').forEach((b) => {
      b.onclick = () => {
        state.activePainZone = state.activePainZone === b.dataset.painChip ? null : b.dataset.painChip;
        render();
      };
    });
    $('#addTempZoneBtn').onclick = () => {
      const z = prompt('¿Qué zona querés monitorear hoy? (ej: Rodilla izquierda, Cervical, Pie)');
      if (!z || !z.trim()) return;
      const clean = z.trim();
      if (!draft.dolor.some((p) => p.zona.toLowerCase() === clean.toLowerCase())) {
        draft.dolor.push({ zona: clean, nivel: 0, momento: 'Durante', ejercicio: '', nota: '' });
      }
      state.activePainZone = clean;
      persistDrafts();
      render();
    };
    if (selPain) {
      $('#closePainEd').onclick = () => { state.activePainZone = null; render(); };
      container.querySelectorAll('[data-pain-val]').forEach((b) => {
        b.onclick = () => { selPain.nivel = Number(b.dataset.painVal); persistDrafts(); render(); };
      });
      $('#painMoment').onchange = (e) => { selPain.momento = e.target.value; persistDrafts(); };
      $('#painEx').onchange = (e) => { selPain.ejercicio = e.target.value; persistDrafts(); };
      $('#painNote').oninput = (e) => { selPain.nota = e.target.value; persistDrafts(); };
    }

    $('#saveSessionBtn').onclick = saveCurrentSession;
  }

  // ---------- Render: EDITAR RUTINA ----------
  function renderRutina(container) {
    const days = getAvailableDays();
    const list = (state.data.rutina || []).filter((r) => r.dia === state.editDay);

    container.innerHTML = `
      <div class="h-scroll" style="margin-bottom:10px;">
        ${days.map((d) => `<button class="day-pill ${state.editDay === d ? 'active' : ''}" data-eday="${esc(d)}" type="button">${esc(d)}</button>`).join('')}
      </div>
      <div class="card">
        <div class="section-head">
          <h3>${esc(state.editDay)} · ${list.length} ejercicios</h3>
          <button class="btn primary" id="btnNewRutinaEx" type="button">+ Nuevo</button>
        </div>
        <p class="session-sub" style="margin-bottom:6px;">Los cambios acá modifican tu plan base para las próximas semanas.</p>
        ${list.length ? list.map((r) => `
          <div class="edit-row">
            <div style="min-width:0; flex:1;">
              <div style="font-weight:700; font-size:14px;">${esc(r.ejercicio)}</div>
              <div class="session-sub">${r.series} × ${esc(r.reps_meta)} · RIR ${esc(r.rir_meta)} · ${r.descanso_seg}s · ${esc(r.patron)}</div>
            </div>
            <div style="display:flex; gap:6px; flex-shrink:0;">
              <button class="chip-btn" type="button" data-edit-ex="${esc(r.id)}">Editar</button>
              <button class="chip-btn danger" type="button" data-del-ex="${esc(r.id)}">Borrar</button>
            </div>
          </div>`).join('') : `<div class="empty-state">Todavía no hay ejercicios en ${esc(state.editDay)}.</div>`}
      </div>
    `;

    container.querySelectorAll('[data-eday]').forEach((b) => {
      b.onclick = () => { state.editDay = b.dataset.eday; render(); };
    });
    $('#btnNewRutinaEx').onclick = () => openRutinaEditorModal(null);
    container.querySelectorAll('[data-edit-ex]').forEach((b) => {
      b.onclick = () => {
        const item = state.data.rutina.find((x) => x.id === b.dataset.editEx);
        if (item) openRutinaEditorModal(item);
      };
    });
    container.querySelectorAll('[data-del-ex]').forEach((b) => {
      b.onclick = async () => {
        const item = state.data.rutina.find((x) => x.id === b.dataset.delEx);
        if (!item || !confirm(`¿Quitar "${item.ejercicio}" de tu plan base?`)) return;
        state.data.rutina = state.data.rutina.filter((x) => x.id !== item.id);
        delete state.drafts[state.editDay];
        persistData();
        persistDrafts();
        if (API.isConfigured()) {
          API.enqueue({ action: 'saveRutina', opKey: 'rutina', payload: state.data.rutina });
          await trySyncNow(true);
        }
        render();
        toast('Plan base actualizado.');
      };
    });
  }

  function openRutinaEditorModal(item) {
    const isEdit = Boolean(item);
    const v = item || {
      id: 'E' + String(Date.now()).slice(-4),
      dia: state.editDay,
      ejercicio: '',
      patron: 'Tracción Superior',
      series: 3,
      reps_meta: '10-12',
      rir_meta: '2',
      descanso_seg: 90,
      carga_inicial: '',
      guia: '',
      alternativa: '',
      activo: true
    };
    openModal(`
      <div class="modal-head">
        <h2>${isEdit ? 'Editar ejercicio' : 'Nuevo ejercicio'}</h2>
        <button class="icon-btn" id="closeRe" type="button">×</button>
      </div>
      <div class="field"><label>Nombre</label><input id="reName" type="text" value="${esc(v.ejercicio)}" /></div>
      <div class="cardio-grid">
        <div class="field"><label>Día</label>
          <select id="reDia">${getAvailableDays().map((d) => `<option value="${esc(d)}" ${v.dia === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select>
        </div>
        <div class="field"><label>Patrón</label>
          <select id="rePat">${window.PATTERN_OPTIONS.map((p) => `<option value="${esc(p)}" ${v.patron === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>
        </div>
      </div>
      <div class="cardio-grid">
        <div class="field"><label>Series</label><input id="reSeries" type="number" min="1" max="10" value="${esc(v.series)}" /></div>
        <div class="field"><label>Reps meta</label><input id="reReps" type="text" value="${esc(v.reps_meta)}" /></div>
        <div class="field"><label>RIR meta</label><input id="reRir" type="text" value="${esc(v.rir_meta)}" /></div>
        <div class="field"><label>Descanso (seg)</label><input id="reRest" type="number" min="15" max="300" value="${esc(v.descanso_seg)}" /></div>
      </div>
      <div class="field"><label>Carga de referencia (${esc(unitLabel())}, opcional)</label><input id="reKg" type="text" inputmode="decimal" value="${esc(v.carga_inicial)}" /></div>
      <div class="field"><label>Guía técnica (texto claro)</label><textarea id="reGuia">${esc(v.guia)}</textarea></div>
      <div class="field"><label>Alternativas seguras (separadas por ;)</label><input id="reAlt" type="text" value="${esc(v.alternativa)}" /></div>
      <button class="btn primary full" id="btnSaveRe" type="button">Guardar en el plan base</button>
    `, (root) => {
      $('#closeRe', root).onclick = closeModal;
      $('#btnSaveRe', root).onclick = async () => {
        const name = $('#reName', root).value.trim();
        if (!name) return toast('Escribí el nombre del ejercicio.');
        const kgVal = $('#reKg', root).value.trim();
        const updated = {
          id: v.id,
          dia: $('#reDia', root).value,
          ejercicio: name,
          patron: $('#rePat', root).value,
          series: Math.max(1, Number($('#reSeries', root).value) || 3),
          reps_meta: $('#reReps', root).value.trim(),
          rir_meta: $('#reRir', root).value.trim(),
          descanso_seg: Math.max(15, Number($('#reRest', root).value) || 90),
          carga_inicial: kgVal === '' ? '' : (Number.isFinite(toNum(kgVal)) ? toNum(kgVal) : kgVal),
          guia: $('#reGuia', root).value.trim(),
          alternativa: $('#reAlt', root).value.trim(),
          activo: true
        };
        if (isEdit) {
          const idx = state.data.rutina.findIndex((x) => x.id === v.id);
          if (idx >= 0) state.data.rutina[idx] = updated;
        } else {
          state.data.rutina.push(updated);
        }
        delete state.drafts[updated.dia];
        persistData();
        persistDrafts();
        if (API.isConfigured()) {
          API.enqueue({ action: 'saveRutina', opKey: 'rutina', payload: state.data.rutina });
          await trySyncNow(true);
        }
        closeModal();
        render();
        toast('Plan guardado.');
      };
    });
  }

  // ---------- Render: HISTORIAL ----------
  function buildSvgLineChart(points, color = 'var(--primary)', yLabelUnit = '') {
    if (!points.length) return `<div class="empty-state">Todavía no hay suficientes datos para graficar.</div>`;
    const w = 320, h = 150, pl = 34, pr = 14, pt = 14, pb = 26;
    const vals = points.map((p) => p.y);
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = maxV - minV || 1;
    const yMin = Math.max(0, minV - span * 0.15);
    const yMax = maxV + span * 0.15;
    const xPos = (i) => points.length === 1 ? (pl + w - pr) / 2 : pl + (i / (points.length - 1)) * (w - pl - pr);
    const yPos = (v) => pt + (1 - (v - yMin) / (yMax - yMin || 1)) * (h - pt - pb);
    const poly = points.map((p, i) => `${xPos(i).toFixed(1)},${yPos(p.y).toFixed(1)}`).join(' ');
    return `
      <svg viewBox="0 0 ${w} ${h}" style="width:100%; height:auto; display:block;">
        <line x1="${pl}" y1="${pt}" x2="${w - pr}" y2="${pt}" stroke="var(--border)" stroke-dasharray="3,3"/>
        <line x1="${pl}" y1="${h - pb}" x2="${w - pr}" y2="${h - pb}" stroke="var(--border)"/>
        <text x="4" y="${pt + 4}" font-size="10" fill="var(--text-muted)">${maxV}${esc(yLabelUnit)}</text>
        <text x="4" y="${h - pb}" font-size="10" fill="var(--text-muted)">${minV}${esc(yLabelUnit)}</text>
        ${points.length > 1 ? `<polyline points="${poly}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>` : ''}
        ${points.map((p, i) => `
          <circle cx="${xPos(i).toFixed(1)}" cy="${yPos(p.y).toFixed(1)}" r="4.5" fill="${color}" stroke="var(--surface)" stroke-width="2"/>
          <text x="${xPos(i).toFixed(1)}" y="${h - 8}" font-size="9.5" text-anchor="middle" fill="var(--text-muted)">${esc(p.x)}</text>
        `).join('')}
      </svg>`;
  }

  function renderHistorial(container) {
    const unit = unitLabel();
    const gm = greenMax();

    let bodyHtml = '';

    if (state.histTab === 'sesiones') {
      const map = new Map();
      const ensure = (id, fecha, dia) => {
        if (!map.has(id)) map.set(id, { id, fecha: fecha || '', dia: dia || 'Sesión', series: [], cardio: [], dolor: [] });
        return map.get(id);
      };
      (state.data.historial || []).forEach((r) => ensure(r.id_sesion || r.fecha || 'S1', r.fecha, r.dia).series.push(r));
      (state.data.cardio || []).forEach((c) => ensure(c.id_sesion || c.fecha || 'C1', c.fecha, c.dia).cardio.push(c));
      (state.data.dolor || []).forEach((p) => ensure(p.id_sesion || p.fecha || 'D1', p.fecha, p.dia).dolor.push(p));

      const sessions = [...map.values()].sort((a, b) => (b.fecha || '9999').localeCompare(a.fecha || '9999'));
      bodyHtml = sessions.length ? sessions.map((s) => {
        const exp = state.expandedSessions.has(s.id);
        const cardioMin = s.cardio.reduce((sum, c) => sum + (Number(c.duracion_min) || 0), 0);
        const maxP = s.dolor.length ? Math.max(...s.dolor.map((d) => Number(d.nivel) || 0)) : null;
        const pBadge = maxP !== null ? `<span class="badge ${painClass(maxP, gm)}">Dolor ${maxP}/10</span>` : '';
        return `
          <div class="card">
            <div class="session-card-head" data-toggle-ses="${esc(s.id)}">
              <div>
                <div style="font-weight:700; font-size:14px;">${esc(fmtDateAR(s.fecha))} · ${esc(s.dia)}</div>
                <div class="session-sub">${s.series.length} series${cardioMin ? ` · ${cardioMin} min cardio` : ''}</div>
              </div>
              <div style="display:flex; gap:5px; align-items:center; flex-wrap:wrap; justify-content:flex-end;">
                ${pBadge}
                <span class="badge blue">${exp ? '▲' : '▼'}</span>
              </div>
            </div>
            ${exp ? `
              <div class="session-detail-list">
                ${s.series.map((r) => `
                  <div class="detail-row">
                    <span>${r.es_reemplazo ? '⇄ ' : ''}${esc(r.ejercicio)}</span>
                    <strong>${esc(r.kg !== '' ? `${r.kg} ${unit}` : '—')}${r.reps ? ` × ${esc(r.reps)}` : ''}${r.rir ? ` (RIR ${esc(r.rir)})` : ''}</strong>
                  </div>`).join('')}
                ${s.cardio.map((c) => `
                  <div class="detail-row">
                    <span>Cardio: ${esc(c.actividad)} (${esc(c.nivel_detalle || c.tipo)})</span>
                    <strong>${esc(c.duracion_min)} min · RPE ${esc(c.rpe)}</strong>
                  </div>`).join('')}
                ${s.dolor.map((d) => `
                  <div class="detail-row">
                    <span>Dolor ${esc(d.zona)} (${esc(d.momento)})</span>
                    <strong style="color:var(--${painClass(d.nivel, gm) === 'g' ? 'success' : painClass(d.nivel, gm) === 'y' ? 'warn' : 'danger'});">${d.nivel}/10</strong>
                  </div>`).join('')}
                <div style="margin-top:8px; display:flex; justify-content:flex-end;">
                  <button class="chip-btn danger" type="button" data-del-ses="${esc(s.id)}">Eliminar sesión</button>
                </div>
              </div>` : ''}
          </div>`;
      }).join('') : `<div class="card empty-state">Todavía no registraste sesiones.</div>`;
    } else if (state.histTab === 'progreso') {
      const exNames = [...new Set([
        ...(state.data.rutina || []).map((r) => r.ejercicio),
        ...(state.data.historial || []).map((h) => h.ejercicio)
      ])];
      if (!state.progressEx || !exNames.includes(state.progressEx)) state.progressEx = exNames[0] || '';
      const rows = (state.data.historial || []).filter((h) => h.ejercicio === state.progressEx && Number.isFinite(toNum(h.kg)));
      const byWeek = new Map();
      rows.forEach((r) => {
        const w = Number(r.semana) || 1;
        const kg = toNum(r.kg);
        if (!byWeek.has(w) || kg > byWeek.get(w)) byWeek.set(w, kg);
      });
      const points = [...byWeek.entries()].sort((a, b) => a[0] - b[0]).map(([w, kg]) => ({ x: `S${w}`, y: kg }));
      const best = rows.length ? Math.max(...rows.map((r) => toNum(r.kg))) : null;
      const first = points.length ? points[0].y : null;
      const diff = best !== null && first !== null ? (best - first) : null;

      bodyHtml = `
        <div class="card">
          <div class="field">
            <label>Ejercicio</label>
            <select id="progExSel">
              ${exNames.map((n) => `<option value="${esc(n)}" ${n === state.progressEx ? 'selected' : ''}>${esc(n)}</option>`).join('')}
            </select>
          </div>
          <div class="kpi-grid">
            <div class="kpi-box"><div class="kpi-val">${best !== null ? best : '—'}</div><div class="kpi-lbl">Mejor (${esc(unit)})</div></div>
            <div class="kpi-box"><div class="kpi-val">${diff !== null ? (diff > 0 ? `+${diff}` : diff) : '—'}</div><div class="kpi-lbl">vs Semana 1</div></div>
            <div class="kpi-box"><div class="kpi-val">${points.length}</div><div class="kpi-lbl">Semanas</div></div>
          </div>
          ${buildSvgLineChart(points, 'var(--primary)', ` ${unit}`)}
          <p class="session-sub" style="margin-top:8px;">
            Doble progresión: cuando completes el tope de repeticiones 2 semanas seguidas con dolor ≤ ${gm}/10, subí 2,5%–5%.
          </p>
        </div>
        ${rows.length ? `
          <div class="card">
            <h3 style="margin:0 0 8px; font-size:13px;">Registros</h3>
            ${rows.slice().reverse().map((r) => `
              <div class="detail-row">
                <span>S${esc(r.semana)} · ${esc(fmtDateAR(r.fecha))}</span>
                <strong>${esc(r.kg)} ${esc(unit)}${r.reps ? ` × ${esc(r.reps)}` : ''}</strong>
              </div>`).join('')}
          </div>` : ''}
      `;
    } else if (state.histTab === 'semanas') {
      const weeks = [1, 2, 3, 4, 5, 6, 7, 8];
      const byDay = {};
      const byPattern = {};
      let totalPlanned = 0;
      (state.data.rutina || []).filter((r) => r.activo !== false).forEach((r) => {
        const s = Number(r.series) || 0;
        byDay[r.dia] = (byDay[r.dia] || 0) + s;
        byPattern[r.patron] = (byPattern[r.patron] || 0) + s;
        totalPlanned += s;
      });

      const matrixHtml = `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Ejercicio</th>
                ${weeks.map((w) => `<th>S${w}</th>`).join('')}
                <th>Mejor</th>
                <th>vs S1</th>
              </tr>
            </thead>
            <tbody>
              ${(state.data.rutina || []).map((r) => {
                const wVals = weeks.map((w) => {
                  const hits = (state.data.historial || []).filter((h) => h.ejercicio === r.ejercicio && Number(h.semana) === w && Number.isFinite(toNum(h.kg)));
                  return hits.length ? Math.max(...hits.map((h) => toNum(h.kg))) : null;
                });
                const nums = wVals.filter((x) => x !== null);
                const best = nums.length ? Math.max(...nums) : null;
                const diff = best !== null && wVals[0] !== null ? (best - wVals[0]) : null;
                return `
                  <tr>
                    <td><strong>${esc(r.ejercicio)}</strong><div class="session-sub">${esc(r.dia)} · ${r.series}×${esc(r.reps_meta)}</div></td>
                    ${wVals.map((v) => `<td>${v !== null ? v : '·'}</td>`).join('')}
                    <td><strong>${best !== null ? best : '·'}</strong></td>
                    <td>${diff !== null ? (diff > 0 ? `+${diff}` : diff) : '·'}</td>
                  </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>`;

      const summaryHtml = `
        <div class="card">
          <h3 style="margin:0 0 10px; font-size:14px;">Series semanales por día (${totalPlanned} total)</h3>
          ${Object.entries(byDay).map(([d, n]) => `
            <div class="bar-row">
              <div class="bar-label"><span>${esc(d)}</span><span>${n} series</span></div>
              <div class="bar-track"><div class="bar-fill" style="width:${totalPlanned ? (n / totalPlanned) * 100 : 0}%"></div></div>
            </div>`).join('')}
        </div>
        <div class="card">
          <h3 style="margin:0 0 10px; font-size:14px;">Series semanales por patrón</h3>
          ${Object.entries(byPattern).map(([p, n]) => {
            const pct = totalPlanned ? ((n / totalPlanned) * 100).toFixed(1) : '0';
            return `
              <div class="bar-row">
                <div class="bar-label"><span>${esc(p)}</span><span>${n} (${pct}%)</span></div>
                <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
              </div>`;
          }).join('')}
        </div>`;

      bodyHtml = `
        <div class="seg-tabs two">
          <button class="seg-btn ${state.semanasView === 'matriz' ? 'active' : ''}" id="semMatrizBtn" type="button">Matriz S1–S8</button>
          <button class="seg-btn ${state.semanasView === 'resumen' ? 'active' : ''}" id="semResumenBtn" type="button">Por día / patrón</button>
        </div>
        ${state.semanasView === 'matriz' ? matrixHtml : summaryHtml}
      `;
    } else if (state.histTab === 'dolor') {
      const zones = [...new Set([
        ...((state.data.config && state.data.config.zonas_dolor) || []),
        ...(state.data.dolor || []).map((d) => d.zona)
      ])];
      const filtered = (state.data.dolor || []).filter(
        (d) => state.dolorFilter === 'Todas' || d.zona === state.dolorFilter
      );
      const pts = filtered.slice(-10).map((d) => ({ x: fmtDateAR(d.fecha).slice(0, 5), y: Number(d.nivel) || 0 }));

      bodyHtml = `
        <div class="card">
          <div class="field">
            <label>Filtrar por zona</label>
            <select id="dolorFilterSel">
              <option value="Todas" ${state.dolorFilter === 'Todas' ? 'selected' : ''}>Todas las zonas</option>
              ${zones.map((z) => `<option value="${esc(z)}" ${state.dolorFilter === z ? 'selected' : ''}>${esc(z)}</option>`).join('')}
            </select>
          </div>
          ${pts.length ? buildSvgLineChart(pts, 'var(--warn)', '/10') : `<div class="empty-state">Sin molestias registradas todavía.</div>`}
        </div>
        ${filtered.length ? `
          <div class="card">
            ${filtered.slice().reverse().map((d) => `
              <div class="detail-row" style="align-items:flex-start;">
                <div>
                  <strong>${esc(d.zona)}</strong> · ${esc(fmtDateAR(d.fecha))} (${esc(d.momento)})
                  ${d.ejercicio ? `<div class="session-sub">${esc(d.ejercicio)}</div>` : ''}
                  ${d.nota ? `<div class="session-sub">${esc(d.nota)}</div>` : ''}
                </div>
                <span class="badge ${painClass(d.nivel, gm)}">${d.nivel}/10</span>
              </div>`).join('')}
          </div>` : ''}
      `;
    }

    container.innerHTML = `
      <div class="seg-tabs">
        <button class="seg-btn ${state.histTab === 'sesiones' ? 'active' : ''}" data-htab="sesiones" type="button">Sesiones</button>
        <button class="seg-btn ${state.histTab === 'progreso' ? 'active' : ''}" data-htab="progreso" type="button">Progreso</button>
        <button class="seg-btn ${state.histTab === 'semanas' ? 'active' : ''}" data-htab="semanas" type="button">8 sem.</button>
        <button class="seg-btn ${state.histTab === 'dolor' ? 'active' : ''}" data-htab="dolor" type="button">Dolor</button>
      </div>
      ${bodyHtml}
      <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:12px;">
        <button class="chip-btn" id="expSeriesCsv" type="button">Exportar Series CSV</button>
        <button class="chip-btn" id="expCardioCsv" type="button">Exportar Cardio CSV</button>
        <button class="chip-btn" id="expDolorCsv" type="button">Exportar Dolor CSV</button>
      </div>
    `;

    container.querySelectorAll('[data-htab]').forEach((b) => {
      b.onclick = () => { state.histTab = b.dataset.htab; render(); };
    });
    container.querySelectorAll('[data-toggle-ses]').forEach((el) => {
      el.onclick = () => {
        const id = el.dataset.toggleSes;
        if (state.expandedSessions.has(id)) state.expandedSessions.delete(id);
        else state.expandedSessions.add(id);
        render();
      };
    });
    container.querySelectorAll('[data-del-ses]').forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.delSes;
        if (!confirm('¿Eliminar esta sesión de tu historial?')) return;
        state.data.historial = state.data.historial.filter((r) => (r.id_sesion || r.fecha) !== id);
        state.data.cardio = state.data.cardio.filter((r) => (r.id_sesion || r.fecha) !== id);
        state.data.dolor = state.data.dolor.filter((r) => (r.id_sesion || r.fecha) !== id);
        persistData();
        if (API.isConfigured()) {
          API.enqueue({ action: 'deleteSession', opKey: `del_${id}`, payload: { id_sesion: id } });
          await trySyncNow(true);
        }
        render();
        toast('Sesión eliminada.');
      };
    });
    const progSel = $('#progExSel');
    if (progSel) progSel.onchange = (e) => { state.progressEx = e.target.value; render(); };
    const mb = $('#semMatrizBtn');
    const rb = $('#semResumenBtn');
    if (mb) mb.onclick = () => { state.semanasView = 'matriz'; render(); };
    if (rb) rb.onclick = () => { state.semanasView = 'resumen'; render(); };
    const df = $('#dolorFilterSel');
    if (df) df.onchange = (e) => { state.dolorFilter = e.target.value; render(); };

    $('#expSeriesCsv').onclick = () => exportCSV(
      state.data.historial,
      ['id_sesion', 'fecha', 'semana', 'dia', 'ejercicio', 'serie', 'kg', 'reps', 'rir', 'es_reemplazo', 'ejercicio_original', 'motivo', 'nota'],
      `rutina-series-${todayISO()}.csv`
    );
    $('#expCardioCsv').onclick = () => exportCSV(
      state.data.cardio,
      ['id_sesion', 'fecha', 'dia', 'tipo', 'actividad', 'duracion_min', 'nivel_detalle', 'rpe', 'nota'],
      `rutina-cardio-${todayISO()}.csv`
    );
    $('#expDolorCsv').onclick = () => exportCSV(
      state.data.dolor,
      ['id_sesion', 'fecha', 'dia', 'zona', 'nivel', 'momento', 'ejercicio', 'nota'],
      `rutina-dolor-${todayISO()}.csv`
    );
  }

  // ---------- Main Render ----------
  function render() {
    const main = $('#mainContent');
    if (state.tab === 'entrenar') renderEntrenar(main);
    else if (state.tab === 'rutina') renderRutina(main);
    else renderHistorial(main);

    document.querySelectorAll('.nav-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === state.tab);
    });
    updateHeader();
    updateTimerUI();
  }

  // ---------- Global Events ----------
  $('#themeToggle').onclick = toggleTheme;
  $('#openTimerBtn').onclick = openTimerModal;
  $('#openSettingsBtn').onclick = openSettingsModal;
  $('#syncBadge').onclick = () => trySyncNow(false);

  $('#ftExpandTrigger').onclick = openTimerModal;
  $('#ftPlus15').onclick = () => addTimerSeconds(15);
  $('#ftToggle').onclick = toggleTimerRun;
  $('#ftClose').onclick = closeTimer;

  document.querySelectorAll('.nav-btn').forEach((b) => {
    b.onclick = () => {
      state.tab = b.dataset.tab;
      render();
      window.scrollTo({ top: 0, behavior: 'instant' });
    };
  });

  window.addEventListener('online', () => {
    updateHeader();
    if (API.isConfigured() && API.getQueue().length) trySyncNow(false);
  });
  window.addEventListener('offline', () => updateHeader());

  // ---------- Init & Service Worker ----------
  initTheme();
  render();
  if (API.isConfigured() && navigator.onLine) {
    trySyncNow(true).then(() => pullFromSheet(false));
  }
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
})();
