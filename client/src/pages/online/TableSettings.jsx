import React, { useState } from "react";
import {
  CURRENCIES, DEFAULT_CURRENCY, DEFAULT_MINIMUM_BID, PACE_OPTIONS, PAYOUT_OPTIONS, payoutAmounts,
} from "../../../../server/src/services/tableSettings.js";
import { payoutLabel } from "./readTableSettings.js";

const sameAmounts = (a, b) => a.every((amount, index) => amount === b[index]);

export function PayoutFields({ settings = {}, currencyLocked = false }) {
  const currency = settings.currency ?? DEFAULT_CURRENCY;
  const initial = settings.weights ? payoutAmounts(settings) : PAYOUT_OPTIONS[1];
  const [preset, setPreset] = useState(initial);
  const [amounts, setAmounts] = useState(initial);
  const options = PAYOUT_OPTIONS.some(option => sameAmounts(option, initial)) ? PAYOUT_OPTIONS : [...PAYOUT_OPTIONS, initial];
  // Keep saved values intact, even when a legacy payout exceeds the direct input's range or precision.
  const saved = preset && settings.weights && sameAmounts(preset, initial);
  return (
    <fieldset className="table-settings">
      <legend>Ledger payouts</legend>
      {currencyLocked && <input type="hidden" name="currency" value={currency} />}
      <label>Currency<select name="currency" defaultValue={currency} disabled={currencyLocked}>
        {Object.entries(CURRENCIES).map(([code, symbol]) =>
          <option key={code} value={code}>{symbol} · {code}</option>)}
      </select></label>
      <div className="setting-presets">
        {options.map(option => <button type="button" key={option.join("/")}
          aria-pressed={Boolean(preset && sameAmounts(preset, option))}
          onClick={() => { setPreset(option); setAmounts(option); }}>{option.join(" / ")}</button>)}
        <button type="button" aria-pressed={!preset} onClick={() => setPreset(null)}>Custom</button>
      </div>
      {preset ? <>
        {(saved ? settings.weights : preset).map((value, index) =>
          <input key={index} type="hidden" name={`weight${index}`} value={value} />)}
        {saved && <input type="hidden" name="stake" value={settings.stake ?? 1} />}
      </> : <div className="setting-fields weights">
        {["2nd place", "3rd place", "4th place"].map((label, index) => (
          <label key={label}>{label}<input name={`weight${index}`} value={amounts[index]} type="number"
            inputMode="decimal" min={0} max={10000} step="0.001" required onChange={(event) =>
              setAmounts(amounts.map((value, offset) => offset === index ? event.target.value : value))} /></label>
        ))}
      </div>}
      <p className="online-muted">2nd, 3rd and 4th pay the winner in order. An 8+ call uses the combined payout. A 10+ call doubles it.</p>
    </fieldset>
  );
}

export function SettingsFields({ settings = {}, online = true, currencyLocked = false }) {
  const [bidSeconds, setBid] = useState(settings.bidSeconds ?? PACE_OPTIONS.Standard.bidSeconds);
  const [playSeconds, setPlay] = useState(settings.playSeconds ?? PACE_OPTIONS.Standard.playSeconds);
  return (
    <>
      <fieldset className="table-settings">
        <legend>{online ? "Game pace" : "Bidding"}</legend>
        {online && <div className="setting-presets">
          {Object.entries(PACE_OPTIONS).map(([label, pace]) => (
            <button key={label} type="button" aria-pressed={Number(bidSeconds) === pace.bidSeconds && Number(playSeconds) === pace.playSeconds}
              onClick={() => { setBid(pace.bidSeconds); setPlay(pace.playSeconds); }}>{label}</button>
          ))}
        </div>}
        <div className="setting-fields">
          {online && <><label>Seconds to bid<input name="bidSeconds" type="number" inputMode="numeric"
            value={bidSeconds} onChange={(event) => setBid(event.target.value)} required min={0} max={120} /></label>
          <label>Seconds to play<input name="playSeconds" type="number" inputMode="numeric"
            value={playSeconds} onChange={(event) => setPlay(event.target.value)} required min={0} max={120} /></label></>}
          <label>Minimum total bid<input name="minimumBid" type="number" inputMode="numeric"
            defaultValue={settings.minimumBid ?? DEFAULT_MINIMUM_BID} min={4} max={13} required /></label>
        </div>
        {online && <div className="setting-fields">
          <input type="hidden" name="showBacks" value={String(settings.showBacks ?? true)} />
          <label className="setup-check" style={{ display: "flex", alignItems: "center", minHeight: 44, gap: 8 }}>
            <input type="checkbox" name="cardCounter" defaultChecked={settings.cardCounter ?? false}
              style={{ width: 22, height: 22, minHeight: 22, accentColor: "var(--action)" }} />
            Card counter
          </label>
          <label>Bot pace<select name="botDelayMs" defaultValue={settings.botDelayMs ?? 650}>
            <option value="100">Quick · 0.1s</option><option value="650">Standard · 0.65s</option>
            <option value="1500">Relaxed · 1.5s</option>
          </select></label>
        </div>}
        {online && <p className="online-muted">Use 0 for an untimed turn. On timeout, the table makes a legal move.</p>}
      </fieldset>
      <PayoutFields settings={settings} currencyLocked={currencyLocked} />
    </>
  );
}

export function RulesSummary({ settings }) {
  if (!settings) return null;
  const pace = Object.entries(PACE_OPTIONS).find(([, option]) =>
    option.bidSeconds === settings.bidSeconds && option.playSeconds === settings.playSeconds)?.[0] ?? "Custom";
  const duration = (seconds) => seconds ? `${seconds}s` : "Untimed";
  return (
    <dl className="online-rules">
      <div><dt>Pace</dt><dd>{pace} · {duration(settings.bidSeconds)} bid / {duration(settings.playSeconds)} play</dd></div>
      <div><dt>Minimum bid</dt><dd>{settings.minimumBid} combined</dd></div>
      <div><dt>Payouts</dt><dd>{payoutLabel(settings)}</dd></div>
      <div><dt>Card counter</dt><dd>{settings.cardCounter ? "On" : "Off"}</dd></div>
    </dl>
  );
}
