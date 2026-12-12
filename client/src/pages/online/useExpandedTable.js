import { useEffect, useState } from "react";

export default function useExpandedTable(inGame, element) {
  const [expanded, setExpanded] = useState(false);
  const active = Boolean(inGame && expanded);
  useEffect(() => {
    if (!active) return;
    const root = element.current;
    const changed = () => { if (document.fullscreenElement !== root) setExpanded(false); };
    const escape = event => {
      if (event.key === "Escape" && !root.querySelector("dialog[open]")) setExpanded(false);
    };
    document.addEventListener("fullscreenchange", changed);
    window.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("fullscreenchange", changed);
      window.removeEventListener("keydown", escape);
      if (document.fullscreenElement === root) document.exitFullscreen().catch(() => {});
    };
  }, [active, element]);
  function toggle() {
    setExpanded(!active);
    if (!active && document.fullscreenEnabled) {
      element.current?.requestFullscreen?.().catch(() => {
        // Keep the compact controls if this browser denies native fullscreen.
      });
    }
  }
  return { active, toggle };
}
