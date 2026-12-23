import React, { useEffect, useState } from "react";
import { roomCode } from "./invitations.js";
import CopyLinkButton from "./CopyLinkButton.jsx";

export default function RoomCode({ id }) {
  const [code, setCode] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    roomCode(id, controller.signal)
      .then(result => { if (!controller.signal.aborted) setCode(result); })
      .catch(() => { if (!controller.signal.aborted) setCode(null); });
    return () => controller.abort();
  }, [id, attempt]);

  if (code === null) return <button className="online-secondary" onClick={() => retry(attempt + 1)}>Retry room code</button>;
  return <div className="room-invite">
    <div><span>Room code</span><code className="share-code" aria-label="Table code">{code || "······"}</code></div>
    {code && <CopyLinkButton url={code} className="copy-code">Copy code</CopyLinkButton>}
  </div>;
}
