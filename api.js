/* Capa de conexión desacoplada a Google Apps Script + cola offline en localStorage */
(function () {
  const KEYS = {
    CREDS: 'rg27_creds_v1',
    DATA: 'rg27_data_v1',
    QUEUE: 'rg27_queue_v1',
    DRAFTS: 'rg27_drafts_v1',
    THEME: 'rg27_theme_v1'
  };

  function safeParse(str, fallback) {
    try { return str ? JSON.parse(str) : fallback; } catch { return fallback; }
  }

  const Api = {
    KEYS,

    getCreds() {
      return safeParse(localStorage.getItem(KEYS.CREDS), { scriptUrl: '', pin: '' });
    },
    saveCreds(scriptUrl, pin) {
      const clean = {
        scriptUrl: String(scriptUrl || '').trim(),
        pin: String(pin || '').trim()
      };
      localStorage.setItem(KEYS.CREDS, JSON.stringify(clean));
      return clean;
    },
    isConfigured() {
      const c = this.getCreds();
      return Boolean(c.scriptUrl && c.pin);
    },

    loadLocalData() {
      const raw = safeParse(localStorage.getItem(KEYS.DATA), null);
      if (raw && Array.isArray(raw.rutina)) return raw;
      return JSON.parse(JSON.stringify(window.DEFAULT_SEED));
    },
    saveLocalData(data) {
      localStorage.setItem(KEYS.DATA, JSON.stringify(data));
    },

    getQueue() {
      return safeParse(localStorage.getItem(KEYS.QUEUE), []);
    },
    saveQueue(q) {
      localStorage.setItem(KEYS.QUEUE, JSON.stringify(q));
    },
    enqueue(op) {
      const q = this.getQueue();
      // Coalesce duplicate session/config/rutina ops by opKey
      const key = op.opKey || null;
      const filtered = key ? q.filter((item) => item.opKey !== key) : q;
      filtered.push({ ...op, queuedAt: new Date().toISOString() });
      this.saveQueue(filtered);
      return filtered.length;
    },
    clearQueue() {
      this.saveQueue([]);
    },

    loadDrafts() {
      return safeParse(localStorage.getItem(KEYS.DRAFTS), {});
    },
    saveDrafts(d) {
      localStorage.setItem(KEYS.DRAFTS, JSON.stringify(d));
    },

    async getAllRemote() {
      const { scriptUrl, pin } = this.getCreds();
      if (!scriptUrl || !pin) throw new Error('Falta configurar URL y PIN en Ajustes.');
      const sep = scriptUrl.includes('?') ? '&' : '?';
      const url = `${scriptUrl}${sep}action=getAll&pin=${encodeURIComponent(pin)}&t=${Date.now()}`;
      const res = await fetch(url, { method: 'GET', redirect: 'follow' });
      if (!res.ok) throw new Error(`Error HTTP ${res.status}`);
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || 'Respuesta inválida del script.');
      return json.data;
    },

    async postRemote(action, payload) {
      const { scriptUrl, pin } = this.getCreds();
      if (!scriptUrl || !pin) throw new Error('Falta configurar URL y PIN en Ajustes.');
      // text/plain evita preflight CORS en Google Apps Script
      const res = await fetch(scriptUrl, {
        method: 'POST',
        redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, pin, payload })
      });
      if (!res.ok) throw new Error(`Error HTTP ${res.status}`);
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || 'No se pudo guardar en Sheets.');
      return json;
    },

    async flushQueue() {
      if (!this.isConfigured() || !navigator.onLine) {
        return { synced: 0, remaining: this.getQueue().length, offline: !navigator.onLine };
      }
      const q = this.getQueue();
      if (!q.length) return { synced: 0, remaining: 0 };
      const remaining = [];
      let synced = 0;
      let lastError = null;
      for (const item of q) {
        try {
          await this.postRemote(item.action, item.payload);
          synced++;
        } catch (err) {
          lastError = err.message || 'Error de conexión';
          remaining.push(item);
        }
      }
      this.saveQueue(remaining);
      return { synced, remaining: remaining.length, lastError };
    }
  };

  window.GymAPI = Api;
})();
