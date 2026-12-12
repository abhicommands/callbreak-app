import React from "react";
import { ThemeSelect } from "../../Appearance.jsx";

const options = [
  ["confirmPlay", "Double-tap to play", "Select a card first, then tap it again."],
  ["effects", "Sound effects", "Cards, turns and winning tricks."],
  ["music", "Music", "Quiet background music."],
];

export default function PlayerSettings({ preferences, live }) {
  const controls = <div className="preferences">
    {live && <label>Appearance<ThemeSelect /></label>}
    {options.map(([field, label, hint]) => <label key={field}>
      <span>{label}<small>{hint}</small></span>
      <input type="checkbox" aria-label={label} checked={preferences.settings[field]}
        onChange={event => preferences.update(field, event.target.checked)} />
    </label>)}
    <p>Saved for your seat on this device. Swipe toward the table to play in either tap mode.</p>
  </div>;
  return live ? <section><h2>My settings</h2>{controls}</section> :
    <details className="online-panel table-controls player-settings"><summary>My settings</summary>{controls}</details>;
}
