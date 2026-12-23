import React, { useLayoutEffect, useSyncExternalStore } from "react";
import { Link, useLocation } from "react-router-dom";
import InstallApp from "./InstallApp.jsx";

const key = "callbreak:appearance";
const themes = ["light", "dark", "felt"];
function preference() {
  try {
    const saved = localStorage.getItem(key);
    if (themes.includes(saved)) return saved;
  } catch { /* Private browsing can disable storage. */ }
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "felt";
}

let current = preference();
const snapshot = () => current;
function subscribe(update) {
  function sync(event) {
    if (event.key === key || event.key === null) {
      current = preference();
      update();
    }
  }
  window.addEventListener("storage", sync);
  window.addEventListener("appearancechange", update);
  return () => {
    window.removeEventListener("storage", sync);
    window.removeEventListener("appearancechange", update);
  };
}

export function ThemeSelect() {
  const theme = useSyncExternalStore(subscribe, snapshot);
  useLayoutEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  return <select aria-label="Appearance" value={theme} onChange={event => {
    current = event.target.value;
    try { localStorage.setItem(key, current); } catch { /* Apply for this visit. */ }
    window.dispatchEvent(new Event("appearancechange"));
  }}>
    <option value="felt">Green felt</option><option value="light">Light</option><option value="dark">Dark</option>
  </select>;
}

export default function Appearance() {
  const home = useLocation().pathname === "/";
  return <header className="app-bar">
    <Link to="/" aria-label="Callbreak home"><span aria-hidden="true">♠</span> Callbreak</Link>
    {home && <InstallApp />}
    <ThemeSelect />
  </header>;
}
