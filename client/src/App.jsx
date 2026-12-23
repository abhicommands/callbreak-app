import React, { useEffect, useState } from "react";
import { Routes, Route, Navigate, Link, useParams } from "react-router-dom";
import { invitationPath } from "./invitations.js";
import Appearance from "./Appearance.jsx";
import Home from "./pages/Home.jsx";
import Landing from "./pages/Landing.jsx";
import GamePage from "./pages/game/GamePage.jsx";
import { OnlineHome, OnlineTablePage } from "./pages/online/OnlineTablePage.jsx";

const Analyzer = React.lazy(() => import("./pages/analyzer/Analyzer.jsx"));

function RoomRedirect({ code, destination }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    let active = true;
    invitationPath(code, destination)
      .then(path => { if (active) setResult({ path }); })
      .catch(error => { if (active) setResult({ error: error.message }); });
    return () => { active = false; };
  }, [code, destination]);
  if (!result) return <p role="status">Opening room…</p>;
  return result.path ? <Navigate replace to={result.path} /> :
    <main className="online-page"><p role="alert">{result.error}</p><Link to="/">Try another code</Link></main>;
}

function LedgerRoute() {
  const { seriesId } = useParams();
  if (/^\d{6}$/.test(seriesId)) return <RoomRedirect key={seriesId} code={seriesId} destination="ledger" />;
  return <GamePage key={seriesId} seriesId={seriesId} />;
}

function TableRoute() {
  const { tableId } = useParams();
  if (/^\d{6}$/.test(tableId)) return <RoomRedirect key={tableId} code={tableId} />;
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
