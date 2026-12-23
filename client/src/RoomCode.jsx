import React, { useEffect, useState } from "react";
import { ledgerPath, request } from "./api.js";
import CopyLinkButton from "./CopyLinkButton.jsx";

export default function RoomCode({ id }) {
  const [code, setCode] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request(ledgerPath(id) + "/code", { signal: controller.signal })
      .then(result => setCode(result.code))
      .catch(() => { if (!controller.signal.aborted) setCode(null); });
    return () => controller.abort();
  }, [id, attempt]);

  if (code === null) return <button className="online-secondary" onClick={() => retry(attempt + 1)}>Retry room code</button>;
  return <div className="room-invite">
    <div><span>Room code</span><code className="share-code" aria-label="Table code">{code || "······"}</code></div>
    {code && <CopyLinkButton url={code} className="copy-code">Copy code</CopyLinkButton>}
  </div>;
}
