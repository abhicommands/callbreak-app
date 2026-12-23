import { roomPath } from "../../../invitations.js";
import RoomCode from "../../../RoomCode.jsx";
import React, { useState } from "react";
import CopyLinkButton from "../../../CopyLinkButton.jsx";
import { ledgerPath, request } from "../../../api.js";
import { Card, lightBtnStyle } from "./ui.js";

export default function LedgerAccess({ seriesId, editorKey }) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const shareUrl = window.location.origin + roomPath("ledger", seriesId);

  const run = async (action) => {
    setBusy(true);
    setStatus("");
    try {
      await action();
    } catch (error) {
      setStatus(error.message || "Unable to complete the request.");
    } finally {
      setBusy(false);
    }
  };

  const exportLedger = () => run(async () => {
    const backup = await request(`${ledgerPath(seriesId)}/export`, { token: editorKey });
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `callbreak-${seriesId}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  return (
    <Card>
      <RoomCode id={seriesId} />
      <div className="ledger-actions">
        <CopyLinkButton url={shareUrl} style={lightBtnStyle}>Copy ledger link</CopyLinkButton>
        {editorKey && (
          <button style={lightBtnStyle} disabled={busy} onClick={exportLedger}>Export Ledger</button>
        )}
      </div>
      <p className="ledger-note">The table and ledger share one six-digit code. Share it only with friends.
        Anyone with the code or link can read the ledger without taking a seat. Use Play to join or return.
        On unlocked tables, visitors can claim an unprotected name.</p>
      {status && <p role="status">{status}</p>}
    </Card>
  );
}
