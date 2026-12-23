import React from "react";
import CopyLinkButton from "./CopyLinkButton.jsx";

export default function RoomCode({ id }) {
  return <div className="room-invite">
    <div><span>Room code</span><code className="share-code" aria-label="Table code">{id}</code></div>
    <CopyLinkButton url={id} className="copy-code">Copy code</CopyLinkButton>
  </div>;
}
