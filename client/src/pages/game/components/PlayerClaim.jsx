import { roomPath } from "../../../invitations.js";
import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ledgerPath, randomHex, request } from "../../../api.js";
import { seatKey } from "../../online/useTable.js";

export default function PlayerClaim({ game, onEditor }) {
  const [claimed, setClaimed] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const navigate = useNavigate();

  async function claim(event) {
    event.preventDefault();
    if (busy) return;
    const name = new FormData(event.currentTarget).get("name");
    const token = localStorage.getItem(seatKey(game.seriesId)) || randomHex(32);
    setBusy(true);
    setError("");
    try {
      const result = await request(ledgerPath(game.seriesId) + "/claim", { token, body: { name } });
      localStorage.setItem(seatKey(game.seriesId), token);
      if (result.owner) onEditor(token, result.playerId);
      setClaimed(name);
      if (result.online) navigate(roomPath("play", game.seriesId));
    } catch (err) {
      setError(err.message);
    } finally { setBusy(false); }
  }

  return claimed ? <p role="status">Joined as {claimed}</p> :
    <form className="player-claim" onSubmit={claim}>
      <label>Your registered name
        <input name="name" required maxLength={80} autoComplete="name" autoCapitalize="none"
          spellCheck="false" placeholder="Match the ledger exactly" />
      </label>
      <button className="ledger-primary" disabled={busy}>{busy ? "Joining…" : "Join as player"}</button>
      <small>Use your exact name. Connected players and recent disconnects keep their seats.</small>
      {error && <p role="alert">{error}</p>}
    </form>;
}
