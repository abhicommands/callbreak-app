import React from "react";

// The three practice players keep their faces when the seats rotate.
export default function BotPortrait({ name }) {
  const fox = name.startsWith("Bot Cedar");
  const owl = name.startsWith("Bot Maple");
  const face = fox ? "#f18b45" : owl ? "#7b649d" : "#fffaf0";
  const ink = "#232638";
  return <svg viewBox="0 0 64 64" aria-hidden="true">
    {owl ? <>
      <path fill="#53436f" d="M9 7q22 12 46 0l-3 20H12Z" />
      <ellipse fill={face} cx="32" cy="38" rx="26" ry="27" />
      <path fill="#f0d9bb" d="M10 24Q32 10 54 24Q47 53 32 54Q17 53 10 24" />
    </> : <>
      {fox ? <path fill={face} stroke="#aa4f2a" strokeWidth="2" strokeLinejoin="round"
        d="M8 33 9 5Q20 8 25 16H39Q44 8 55 5L56 33Z" /> :
        <g fill={ink}><circle cx="14" cy="17" r="11" /><circle cx="50" cy="17" r="11" /></g>}
      <path d="M4 42Q9 12 32 12T60 42Q48 58 32 58T4 42" fill={face} />
      {fox && <path fill="#fff2da" d="M3 39Q24 32 32 47Q40 32 61 39Q50 58 32 58T3 39" />}
      <path fill={ink} d="M27 43Q32 40 37 43Q37 48 32 48T27 43" />
      <path d="M32 47v3q-4 4-7 0m7 0q4 4 7 0" fill="none" stroke={ink} strokeWidth="1.7" strokeLinecap="round" />
    </>}
    {[20, 44].map(x => <g key={x} transform={"translate(" + x + ",32)"}>
      {owl ? <circle r="11.8" fill="#fff9e8" stroke="#bd8847" strokeWidth="1.5" /> :
        !fox && <ellipse rx="8.5" ry="10" fill={ink} transform={x === 20 ? "rotate(30)" : "rotate(-30)"} />}
      <circle r={owl ? 6.4 : 3.7} fill={ink} />
      <circle cx="-1" cy="-1.6" r={owl ? 2 : 1.5} fill="white" />
      <ellipse cy={owl ? 13 : 8.7} rx="4" ry="2" fill="#f18573" fillOpacity=".7"/>
    </g>)}
    {owl && <path fill="#e69b3e" d="M27 41 32 38 37 41 32 48Z" />}
  </svg>;
}
