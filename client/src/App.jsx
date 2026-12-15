import React from "react";
import { Routes, Route, Navigate, useParams } from "react-router-dom";
import Appearance from "./Appearance.jsx";
import Home from "./pages/Home.jsx";
import Landing from "./pages/Landing.jsx";
import GamePage from "./pages/game/GamePage.jsx";
import { OnlineHome, OnlineTablePage } from "./pages/online/OnlineTablePage.jsx";

const Analyzer = React.lazy(() => import("./pages/analyzer/Analyzer.jsx"));

function LedgerRoute() {
  const { seriesId } = useParams();
  return <GamePage key={seriesId} seriesId={seriesId} />;
}

function TableRoute() {
  const { tableId } = useParams();
  return <OnlineTablePage key={tableId} tableId={tableId} />;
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
      <Route path="/play/:tableId" element={<TableRoute />} />
      <Route path="/ledger/:seriesId" element={<LedgerRoute />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes></>
  );
}

function LegacyGroupLink() {
  const { id } = useParams();
  return <Navigate replace to={`/ledger/${id}`} />;
}
