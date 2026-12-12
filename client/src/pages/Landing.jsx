import React from "react";
import { Link } from "react-router-dom";
import CardFace from "./online/CardFace.jsx";
import "./landing.css";

export default function Landing() {
  return <main className="welcome">
    <section className="welcome-felt">
      <div className="fan" aria-hidden="true">
        {["C10", "DJ", "SQ", "HK", "SA"].map((card, index) =>
          <span key={card} className="playing-card" style={{ "--index": index - 2,
            color: index % 2 ? "#ba2533" : "#14262c" }}><CardFace card={card} /></span>)}
      </div>
      <div className="welcome-copy">
        <div className="suit-rule" aria-hidden="true">♠ <i>♥</i> ♣ <i>♦</i></div>
        <h1>Callbreak</h1>
        <p>Four players. Five deals. One shared ledger.</p>
      </div>
    </section>
    <nav className="welcome-options" aria-label="Ways to play">
      <Link to="/play">
        <svg viewBox="0 0 32 32" aria-hidden="true"><rect x="11" y="5" width="16" height="23" rx="3" />
          <path d="m7 23-4-15q-.5-2 2-3l9-2m5 8 4 5-4 5-4-5Z"/></svg>
        <div><h2>Callbreak Online</h2><p>Join friends, host a table or practice solo.</p></div><span aria-hidden="true">›</span>
      </Link>
      <Link to="/ledger">
        <svg viewBox="0 0 32 32" aria-hidden="true"><rect x="6" y="4" width="21" height="24" rx="3"/>
          <path d="M3 10h6M3 16h6M3 22h6M14 11h8m-8 5h8m-8 5h5"/></svg>
        <div><h2>Callbreak Ledger</h2><p>Score in person or reopen your group’s games.</p></div><span aria-hidden="true">›</span>
      </Link>
    </nav>
  </main>;
}
