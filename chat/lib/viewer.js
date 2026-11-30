// Per-viewer state in localStorage: read positions, pins, mutes and archive.
// Best effort: if storage throws (private mode), an in-memory copy keeps the session working.

export function viewerState(storage, prefix) {
  const mem = new Map();
  const get = (k, d) => {
    if (mem.has(k)) return mem.get(k);
    try { const v = storage?.getItem(`${prefix}:${k}`); return v == null ? d : JSON.parse(v); } catch { return d; }
  };
  const set = (k, v) => { mem.set(k, v); try { storage?.setItem(`${prefix}:${k}`, JSON.stringify(v)); } catch { /* memory only */ } };
  const toggleIn = (k, id) => { const a = get(k, []); const on = !a.includes(id); set(k, on ? [...a, id] : a.filter((x) => x !== id)); return on; };

  const api = {
    get, set,
    // Read state. Unread when the last message is from someone else and newer than my read mark.
    readAt: (id) => get('read', {})[id] || '',
    isUnread(c, me) {
      return !!c.last && c.last.author !== me && c.last.created_at > api.readAt(c.id);
    },
    markRead(id, iso) {
      if (!iso) return;
      const r = get('read', {}); if (!r[id] || r[id] < iso) { r[id] = iso; set('read', r); }
    },
    // Pins (principal ids), mutes and archive (conversation ids).
    pins: () => get('pins', []),
    togglePin: (id) => toggleIn('pins', id),
    isMuted: (id) => get('muted', []).includes(id),
    toggleMute: (id) => toggleIn('muted', id),
    isArchived: (id) => get('archived', []).includes(id),
    toggleArchive: (id) => toggleIn('archived', id),
  };
  return api;
}
