import { useEffect, useRef } from "react";
import { FINAL_CARD_INTERVAL_MS, FINAL_TRICK_MS, TRICK_SWEEP_MS } from "../../../../server/src/services/callbreakCards.js";
import { cardSample } from "./cardSounds.js";

let audio;
let cards;
let variant = 0;
export function unlockAudio() {
  if (!window.AudioContext) return;
  try {
    audio ??= new AudioContext();
    if (audio.state !== "running") audio.resume().catch(() => {});
  } catch { /* Audio may be restricted in an embedded or background browser. */ }
}

function card(bus, delay = 0, volume = .54, speed = 1) {
  if (!bus || audio.state !== "running" || document.hidden) return;
  cards ??= Array.from({ length: 7 }, (_, index) => {
    const data = cardSample(audio.sampleRate, index);
    const buffer = audio.createBuffer(1, data.length, audio.sampleRate);
    buffer.copyToChannel(data, 0);
    return buffer;
  });
  const source = audio.createBufferSource();
  const gain = audio.createGain();
  source.buffer = cards[variant++ % cards.length];
  source.playbackRate.value = speed * (.95 + Math.random() * .1);
  gain.gain.value = volume;
  source.connect(gain).connect(bus);
  source.start(audio.currentTime + delay);
}

// A soft plucked key with decaying upper partials. Only turns, wins and music use pitch.
function key(bus, frequency, amplitude, delay = 0, duration = .55) {
  if (!bus || audio.state !== "running" || document.hidden) return;
  for (const [multiple, weight] of [[1, 1], [2.006, .32], [3.01, .09]]) {
    const start = audio.currentTime + delay;
    const end = start + duration / Math.sqrt(multiple);
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.frequency.value = frequency * multiple;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(amplitude * weight, start + .012);
    gain.gain.exponentialRampToValueAtTime(.00001, end);
    oscillator.connect(gain).connect(bus);
    oscillator.start(start);
    oscillator.stop(end);
  }
}

function channel() {
  if (!audio) return;
  const output = audio.createGain();
  output.connect(audio.destination);
  return output;
}

export function useTableAudio(view, effects, music) {
  const previous = useRef({});
  const sounds = useRef(null);
  useEffect(() => {
    if (!effects) return;
    return () => {
      sounds.current?.disconnect();
      sounds.current = null;
    };
  }, [effects]);
  useEffect(() => {
    if (!music) return;
    let beat = 0;
    let output;
    const chords = [[146.83, 220, 329.63, 369.99], [123.47, 185, 293.66, 369.99],
      [98, 196, 293.66, 329.63], [110, 164.81, 277.18, 329.63]];
    const play = () => {
      output ??= channel();
      const chord = chords[Math.floor(beat / 8) % 4];
      const index = [0, 2, 1, 3, 1, 2, 3, 2][beat++ % 8];
      key(output, chord[index], index ? .021 : .037, 0, 2.4);
    };
    play();
    const timer = setInterval(play, 590);
    return () => { clearInterval(timer); output?.disconnect(); };
  }, [music]);

  useEffect(() => {
    const { phase, turn, seat, trick, lastTrick, hand, round } = view;
    const prior = previous.current;
    const completed = lastTrick?.completedAt;
    const dealing = phase === "bidding" && (prior.phase !== phase || prior.round !== round);
    const collected = completed && completed !== prior.completed;
    if (effects && !document.hidden) {
      const bus = sounds.current ??= channel();
      if (dealing) {
        for (let i = 0; i < 6; i++) card(bus, i * .051, .22, 1.4);
      } else if (collected || trick.length > prior.cards) {
        card(bus);
      }
      if (collected) {
        const sweep = TRICK_SWEEP_MS / 1000;
        card(bus, sweep * .54, .33, .72);
        card(bus, sweep * .60, .21, .84);
        if (lastTrick.automatic) {
          for (let i = 0; i < 4; i++) card(bus, sweep + i * FINAL_CARD_INTERVAL_MS / 1000, .43);
          card(bus, sweep + FINAL_TRICK_MS / 1000 * .84, .42, .68);
        }
        const end = lastTrick.automatic ? sweep + FINAL_TRICK_MS / 1000 : .65;
        if (phase === "finished") {
          [293.66, 369.99, 440, 587.33].forEach((hz, i) => key(bus, hz, .045, end + i * .105, 1.45));
        } else if (lastTrick.winner === seat) {
          key(bus, 392, .04, end);
          key(bus, 587.33, .031, end + .085);
        }
      }
      if (!collected && turn === seat && prior.turn !== turn && hand.length && !view.pausedBy) {
        key(bus, 329.63, .033, dealing ? .33 : .085);
      }
    }
    previous.current = { phase, round, turn, cards: trick.length, completed: completed ?? prior.completed };
  }, [effects, view]);
}
