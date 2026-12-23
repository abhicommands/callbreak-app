import React, { useEffect, useState } from "react";
import { Routes, Route, Navigate, Link, useLocation, useParams } from "react-router-dom";
import { knownRoom, resolveCode, roomCode, roomPath } from "./invitations.js";
import Appearance from "./Appearance.jsx";
import Home from "./pages/Home.jsx";
import Landing from "./pages/Landing.jsx";
import GamePage from "./pages/game/GamePage.jsx";
import { OnlineHome, OnlineTablePage } from "./pages/online/OnlineTablePage.jsx";

const Analyzer = React.lazy(() => import("./pages/analyzer/Analyzer.jsx"));

function RoomRoute({ page, code }) {
  const { search, hash } = useLocation();
  const numeric = /^\d{6}$/.test(code);
  const [result, setResult] = useState(() => numeric && knownRoom(code) ? { id: knownRoom(code) } : null);
  useEffect(() => {
    if (result) return;
    const controller = new AbortController();
    const { signal } = controller;
    // Normalize older bookmarks, keeping the full route usable during a
    // directory outage or if a new code cannot be issued immediately.
    const lookup = numeric ? resolveCode(code, signal) :
      roomCode(code, signal).then(() => ({ redirect: roomPath(page, code) }), () => ({ id: code }));
    lookup.then(value => { if (!signal.aborted) setResult(value); })
      .catch(error => { if (!signal.aborted) setResult({ error: error.message }); });
    return () => controller.abort();
  }, [code, numeric, page, result]);

  if (!result) return <p role="status">Opening room…</p>;
  if (result.error) return <main className="online-page"><p role="alert">{result.error}</p><Link to="/">Try another code</Link></main>;
  if (result.redirect) return <Navigate replace to={{ pathname: result.redirect, search, hash }} />;
  return page === "play" ? <OnlineTablePage tableId={result.id} /> : <GamePage seriesId={result.id} />;
}

function RoomPage({ page }) {
  const { code } = useParams();
  if (!/^(?:\d{6}|[a-f0-9]{32})$/.test(code)) {
    return <main className="online-page"><p role="alert">That room link is invalid.</p><Link to="/">Try another code</Link></main>;
  }
  return <RoomRoute key={page + code} page={page} code={code} />;
}

export default function App() {
  return (
    <><Appearance /><Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/analyzer" element={<React.Suspense fallback={<p role="status">Opening Analyzer…</p>}>
        <Analyzer />
      </React.Suspense>} />
      <Route path="/group/:id" element={<LegacyGroupLink />} />
      <Route path="/ledger" element={<Home />} />
      <Route path="/play" element={<OnlineHome />} />
      <Route path="/play/:code" element={<RoomPage page="play" />} />
      <Route path="/ledger/:code" element={<RoomPage page="ledger" />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes></>
  );
}

function LegacyGroupLink() {
  const { id } = useParams();
  return <Navigate replace to={`/ledger/${id}`} />;
}
