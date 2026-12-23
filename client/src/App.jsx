import React from "react";
import { Routes, Route, Navigate, Link, useParams } from "react-router-dom";
import Appearance from "./Appearance.jsx";
import Home from "./pages/Home.jsx";
import Landing from "./pages/Landing.jsx";
import GamePage from "./pages/game/GamePage.jsx";
import { OnlineHome, OnlineTablePage } from "./pages/online/OnlineTablePage.jsx";

const Analyzer = React.lazy(() => import("./pages/analyzer/Analyzer.jsx"));

function RoomPage({ page }) {
  const { code } = useParams();
  if (!/^[1-9]\d{5}$/.test(code)) {
    return <main className="online-page"><p role="alert">That room link is invalid.</p><Link to="/">Try another code</Link></main>;
  }
  return page === "play" ? <OnlineTablePage key={code} tableId={code} /> : <GamePage key={code} seriesId={code} />;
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
