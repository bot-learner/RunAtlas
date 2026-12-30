// No access to the dashboard's accounts, tokens, preferences or other sites' keys.
// Embedded browsers can deny storage, in which case this tab still works in memory.
const demoStorage = (() => {
  const statistics = new URLSearchParams(location.search).get("example") === "statistics";
  const inactivity = new URLSearchParams(location.search).get("example") === "inactivity";
  const prefix = inactivity ? "runatlas-inactivity:v1:" : statistics ? "runatlas-seeds:v1:" : "runatlas-demo:v1:";
  // Both demo views share one persistent language preference. All experiment
  // edits and simulated data remain in this tab.
  const language = "runatlas:language", languageKey = "runatlas-demo:v1:language";
  const values = new Map();
  let storage;
  try {
    storage = window.sessionStorage;
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key.startsWith(prefix)) values.set(key.slice(prefix.length), storage.getItem(key));
    }
  } catch { storage = null; }
  try {
    const saved = window.localStorage.getItem(languageKey);
    if (saved) values.set(language, saved);
  } catch { /* Storage may be restricted in embedded demos. */ }
  return {
    statistics, inactivity,
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) {
      values.set(key, String(value));
      if (key === language) {
        try { window.localStorage.setItem(languageKey, String(value)); return; }
        catch { /* Fall back to the current session. */ }
      }
      try { storage?.setItem(prefix + key, String(value)); } catch { /* quota reached */ }
    },
    removeItem(key) {
      values.delete(key);
      try { storage?.removeItem(prefix + key); } catch { /* storage was disabled */ }
    },
    reset() {
      for (const key of values.keys()) if (key !== language) this.removeItem(key);
    }
  };
})();
