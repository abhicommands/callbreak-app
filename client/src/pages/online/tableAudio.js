import { useEffect, useRef, useState } from "react";

let audio;
export function unlockAudio() {
  if (!window.AudioContext) return;
  audio ??= new AudioContext();
  if (audio.state === "suspended") audio.resume().catch(() => {});
}

function note(hz, length, volume, delay = 0, end = hz) {
  if (audio?.state !== "running" || document.hidden) return;
  const start = audio.currentTime + delay;
  const signal = audio.createOscillator();
  const gain = audio.createGain();
  signal.type = "triangle";
  signal.frequency.setValueAtTime(hz, start);
  signal.frequency.exponentialRampToValueAtTime(end, start + length);
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(volume, start + .008);
  gain.gain.exponentialRampToValueAtTime(.0001, start + length);
  signal.connect(gain).connect(audio.destination);
  signal.start(start);
  signal.stop(start + length);
}

export function usePreference(key, defaultValue) {
  const storage = "callbreak:" + key;
  const [value, setValue] = useState(() => (localStorage.getItem(storage) ?? String(defaultValue)) === "true");
  return [value, (enabled) => {
    localStorage.setItem(storage, String(enabled));
    setValue(enabled);
  }];
}

export function useTableAudio(view, effects, music) {
  const previous = useRef({});
  useEffect(() => {
    if (!music) return;
    let beat = 0;
    const chords = [[146.83, 220, 293.66, 349.23], [116.54, 174.61, 220, 293.66],
      [130.81, 196, 246.94, 329.63], [110, 164.81, 220, 261.63]];
    const play = () => {
      const chord = chords[Math.floor(beat / 8) % 4];
      const index = [0, 1, 2, 3, 1, 2, 3, 2][beat++ % 8];
      note(chord[index], 1.35, index ? .026 : .04);
    };
    play();
    const timer = setInterval(play, 480);
    return () => clearInterval(timer);
  }, [music]);
  useEffect(() => {
    const { phase, turn, seat, trick, lastTrick, hand, round } = view;
    const prior = previous.current;
    const winner = lastTrick?.completedAt;
    if (effects) {
      if (phase === "bidding" && (prior.phase !== phase || prior.round !== round)) {
        for (let i = 0; i < 7; i++) note(900, .055, .04, i * .047, 160);
      } else if (phase === "playing" && (trick.length > prior.cards || winner && winner !== prior.winner)) {
        note(480, .095, .09, 0, 85);
      }
      if (winner && prior.winner !== winner && lastTrick.winner === seat) {
        note(523, .24, .055, .08);
        note(784, .35, .04, .17);
      }
      if (turn === seat && prior.turn !== turn && hand.length) note(659, .25, .05, .04);
      if (phase === "finished" && prior.phase !== phase) {
        [392, 494, 587, 784].forEach((hz, i) => note(hz, .65, .06, i * .13));
      }
    }
    previous.current = { phase, round, turn, cards: trick.length, winner: winner ?? prior.winner };
  }, [effects, view]);
}
