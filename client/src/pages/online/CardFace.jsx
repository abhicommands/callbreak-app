import React from "react";

const paths = {
  S: "M12 .3C10 3.7.7 9.5.7 14.7c0 5.4 6.7 7.4 10.2 2.2-.5 3-1.8 5-4.4 6.5h11c-2.6-1.5-3.9-3.5-4.4-6.5 3.5 5.2 10.2 3.2 10.2-2.2C23.3 9.5 14 3.7 12 .3Z",
  H: "M12 23C10 19 1 14 1 7.8 1 1 9-1 12 5c3-6 11-4 11 2.8C23 14 14 19 12 23Z",
  D: "M12 0 22 12 12 24 2 12Z",
  C: "M10.8 10h2.4v5c0 4 1.3 6.4 4.1 8.5H6.7c2.8-2.1 4.1-4.5 4.1-8.5Z",
};

export function Suit({ suit, ...props }) {
  return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...props}>
    <path d={paths[suit]} />
    {suit === "C" && <>
      <circle cx="12" cy="5.8" r="5.6" />
      <circle cx="6" cy="14.5" r="5.6" />
      <circle cx="18" cy="14.5" r="5.6" />
    </>}
  </svg>;
}

const pair = (y) => [[32, y], [68, y]];
const four = [...pair(14), ...pair(86)];
const six = [...four, ...pair(50)];
const eight = [...four, ...pair(38), ...pair(62)];
const spots = {
  2: [[50, 14], [50, 86]], 3: [[50, 14], [50, 50], [50, 86]],
  4: four, 5: [...four, [50, 50]], 6: six, 7: [...six, [50, 32]],
  8: [...six, [50, 32], [50, 68]], 9: [...eight, [50, 50]], 10: [...eight, [50, 26], [50, 74]],
};

// Mirrored court figures share the same engraved frame and suit ink.
function Court({ rank }) {
  return <svg className="court" viewBox="0 0 48 78" aria-hidden="true">
    <rect x="1" y="1" width="46" height="76" rx="3" fill="#f9efda" stroke="#b58c42" />
    {[0, 180].map(angle => <g key={angle} transform={`rotate(${angle} 24 39)`}>
      <path d="M3 46V32L16 26H28L45 38Z" fill="currentColor" />
      <path d="M6 41 20 27 29 34 39 36 14 41Z" fill="#d4a452" />
      <path d="M12 13H32V19L36 23H32V29H23L18 34 12 25Z" fill="#ffdbad" stroke="#51362e" />
      <path d="M12 11 24 14 17 21 19 28 9 32Z" fill="#243848" />
      <path d="M25 18h5M29 25h4" stroke="#243848" strokeWidth="2" />
      {rank === "K" && <path d="M21 23 28 26H33L30 34 21 29Z" fill="#243848" />}
      <path d={rank === "J" ? "M8 15 Q9 -3 36 11L31 15Z" : "M11 15 7 5 17 10 22 3 28 10 35 5 32 15Z"} fill="#dfb45d" stroke="#754c27" />
      <path d="M18 14 22 9 26 14Z" fill="currentColor" />
      {rank === "Q" && <circle cx="14" cy="23" r="3" fill="#edbb5d" />}
    </g>)}
  </svg>;
}

export default function CardFace({ card }) {
  const suit = card[0];
  const rank = card.slice(1);
  const corner = <span className="card-rank" data-ten={rank === "10" || undefined}><b>{rank}</b><Suit suit={suit} /></span>;
  return <>
    {corner}
    {spots[rank] ? <span className="pip-field" aria-hidden="true">
      {spots[rank].map(([x, y]) => <Suit key={x + "-" + y} suit={suit}
        style={{ left: x + "%", top: y + "%", rotate: y > 50 ? "180deg" : "0deg" }} />)}
    </span> : rank === "A" ? <Suit suit={suit} className="ace" /> : <Court rank={rank} />}
    {corner}
  </>;
}
