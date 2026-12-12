import { useMemo, useState } from "react";

const defaults = { confirmPlay: false, effects: true, music: false };

export function usePlayerSettings(tableId, playerName) {
  // Lobby IDs are reassigned on the initial shuffle. Registered names stay unique within the table.
  const key = playerName && "callbreak:preferences:" + tableId + ":" + playerName;
  const saved = useMemo(() => {
    try {
      const previous = key && JSON.parse(localStorage.getItem(key));
      return Object.fromEntries(Object.entries(defaults).map(([field, fallback]) =>
        [field, typeof previous?.[field] === "boolean" ? previous[field] : fallback]));
    } catch { return defaults; }
  }, [key]);
  const [change, setChange] = useState(null);
  const settings = change && change.key === key ? change.settings : saved;
  function update(field, enabled) {
    const next = { ...settings, [field]: enabled };
    setChange({ key, settings: next });
    try {
      if (key) localStorage.setItem(key, JSON.stringify(next));
    } catch { /* The setting still works for this visit. */ }
  }
  return { settings, update };
}
