// No access to the dashboard's accounts, tokens, preferences or other sites' keys.
// Embedded browsers can deny storage, in which case this tab still works in memory.
const demoStorage = (() => {
  const statistics = new URLSearchParams(location.search).get("example") === "statistics";
  const prefix = statistics ? "runatlas-seeds:v1:" : "runatlas-demo:v1:";
  const values = new Map();
  let storage;
  try {
    storage = window.sessionStorage;
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key.startsWith(prefix)) values.set(key.slice(prefix.length), storage.getItem(key));
    }
  } catch { storage = null; }
  return {
    statistics,
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) {
      values.set(key, String(value));
      try { storage?.setItem(prefix + key, String(value)); } catch { /* quota reached */ }
    },
    removeItem(key) {
      values.delete(key);
      try { storage?.removeItem(prefix + key); } catch { /* storage was disabled */ }
    },
    reset() {
      for (const key of values.keys()) this.removeItem(key);
    }
  };
})();
