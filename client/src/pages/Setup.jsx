import React from "react";

export default function Setup({ title, choices, value, onChange, error, children }) {
  return <main className="setup online-page">
    <header className="setup-title"><div aria-hidden="true">♠</div><h1>{title}</h1></header>
    <div className="setup-card">
      <nav aria-label={title + " options"}>
        {choices.map(choice => <button type="button" key={choice} aria-pressed={choice === value}
          onClick={() => onChange(choice)}>{choice}</button>)}
      </nav>
      {children}
      {error && <p role="alert" className="online-error">{error}</p>}
    </div>
  </main>;
}
