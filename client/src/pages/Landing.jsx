import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { invitationPath } from "../invitations.js";
import CardFace from "./online/CardFace.jsx";
import "./landing.css";

export default function Landing() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function join(event) {
    event.preventDefault();
    const code = new FormData(event.currentTarget).get("code");
    setBusy(true);
    setError("");
    try { navigate(await invitationPath(code)); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <main className="welcome">
    <section className="welcome-felt">
      <div className="fan" aria-hidden="true">
        {["C10", "DJ", "SQ", "HK", "SA"].map((card, index) =>
          <span key={card} className="playing-card" data-suit={card[0]} style={{ "--index": index - 2 }}><CardFace card={card} /></span>)}
      </div>
      <div className="welcome-copy">
        <div className="suit-rule" aria-hidden="true">♠ <i>♥</i> ♣ <i>♦</i></div>
        <h1>Callbreak</h1>
        <p>Four players. Five deals. One shared ledger.</p>
      </div>
    </section>
    <nav className="welcome-options" aria-label="Ways to play">
      <form className="quick-join" onSubmit={join}>
        <input required name="code" aria-label="Room code" placeholder="6-digit room code"
          inputMode="numeric" autoComplete="off" enterKeyHint="go" onChange={() => setError("")} />
        <button disabled={busy}>{busy ? "Joining…" : "Join"}</button>
      </form>
      {error && <p role="alert">{error}</p>}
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
      <Link to="/analyzer" aria-label="Callbreak Analyzer">
        <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="14" cy="14" r="10"/>
          <path d="m21.5 21.5 7 7M9 17v-3m5 3V9m5 8v-6"/></svg>
        <div><h2>Callbreak Analyzer</h2><p>Review every bid and card in a game or ledger.</p></div><span aria-hidden="true">›</span>
      </Link>
    </nav>
  </main>;
}
