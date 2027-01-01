import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { FINAL_CARD_INTERVAL_MS, FINAL_TRICK_MS, seatPosition, TRICK_SWEEP_MS } from "../../../../server/src/services/callbreakCards.js";
import CardFace from "./CardFace.jsx";
import { PlayedCards, SpectatorBar } from "./Spectating.jsx";
import BotPortrait from "./BotPortrait.jsx";
import { Reaction, ReactionMenu } from "./Reactions.jsx";
import { useTableAudio } from "./tableAudio.js";
import { ScoreTable } from "./Leaderboard.jsx";
import TieSettlement from "../game/components/TieSettlement.jsx";

const EMPTY_HAND = [];
const RANKS = { A: "Ace", K: "King", Q: "Queen", J: "Jack" };
const SUITS = { S: ["♠", "Spades"], H: ["♥", "Hearts"], D: ["♦", "Diamonds"], C: ["♣", "Clubs"] };

function PlayingCard({ card, pending, playable, highlighted, selected, onSelect, onPlay, table, style }) {
  const [, suit] = SUITS[card[0]];
  const rank = card.slice(1);
  const label = `${RANKS[rank] ?? rank} of ${suit}`;
  const drag = useRef(null);
  const buttonRef = useRef(null);
  const suppressClick = useRef(false);
  const className = "playing-card" + (highlighted ? " playing-card-legal" : "");
  const content = <CardFace card={card} />;

  // A timeout, pause or seat change can disable a captured button before
  // its next pointer event. Don't leave it floating over the table.
  useLayoutEffect(() => {
    const button = buttonRef.current;
    if (!button || pending || (playable && drag.current)) return;
    if (drag.current) {
      const { id } = drag.current;
      drag.current = null;
      suppressClick.current = true;
      if (button.hasPointerCapture(id)) button.releasePointerCapture(id);
    }
    resetDrag(button);
  }, [pending, playable]);

  function resetDrag(button) {
    button.classList.remove("playing-card-drag");
    button.style.removeProperty("--drag-x");
    button.style.removeProperty("--drag-y");
  }

  function grab(event) {
    if (!event.isPrimary || event.button !== 0 || drag.current || !playable) return;
    suppressClick.current = false;
    const button = event.currentTarget;
    const area = table.current.getBoundingClientRect();
    const bounds = button.closest(".match-layout").getBoundingClientRect();
    const start = button.getBoundingClientRect();
    const transform = getComputedStyle(button).transform;
    const lift = transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42;
    drag.current = {
      x: event.clientX, y: event.clientY, id: event.pointerId, active: false,
      area, start, bounds, lift,
    };
    button.setPointerCapture(event.pointerId);
  }

  function move(event) {
    const current = drag.current;
    if (event.pointerId !== current?.id) return;
    const { x, y, start, bounds, lift } = current;
    const dx = event.clientX - x, dy = event.clientY - y;
    if (!current.active && Math.hypot(dx, dy) < 9) return;
    current.active = true;
    const button = event.currentTarget;
    button.classList.add("playing-card-drag");
    // Keep the 1.12x drag preview inside the table and preserve the initial lift.
    const padX = start.width * .06, padY = start.height * .06;
    const left = Math.max(bounds.left - start.left + padX, Math.min(bounds.right - start.right - padX, dx));
    const top = lift + Math.max(bounds.top - start.top + padY, Math.min(bounds.bottom - start.bottom - padY, dy));
    button.style.setProperty("--drag-x", left + "px");
    button.style.setProperty("--drag-y", top + "px");
  }

  function finish(event, commit) {
    const current = drag.current;
    if (event.pointerId !== current?.id) return;
    drag.current = null;
    const { x, y, area, bounds } = current;
    const dx = event.clientX - x, dy = event.clientY - y;
    const dragged = current.active || Math.hypot(dx, dy) >= 9;
    const button = event.currentTarget;
    // A rotation can move the hand underneath a captured finger. Never
    // play a card against coordinates from the previous viewport.
    const layout = button.closest(".match-layout")?.getBoundingClientRect();
    if (layout?.width !== bounds.width || layout.height !== bounds.height) commit = false;
    if (!commit || dragged) suppressClick.current = true;
    if (!commit || !dragged || !playable) return resetDrag(button);
    const dropped = event.clientX >= area.left && event.clientX <= area.right &&
      event.clientY >= area.top && event.clientY <= area.bottom;
    if (dropped || (-dy >= 30 && -dy > Math.abs(dx))) {
      // Hold at the release point until the Worker confirms the play.
      onPlay(button.getBoundingClientRect());
    } else resetDrag(button);
  }

  return onPlay
    ? <button ref={buttonRef} className={className} data-suit={card[0]} type="button" aria-label={label} aria-pressed={selected} aria-busy={pending || undefined} disabled={!playable}
      style={style} onPointerDown={grab} onPointerMove={move} onPointerUp={event => finish(event, true)}
      onLostPointerCapture={event => finish(event, false)} onPointerCancel={event => finish(event, false)}
      onClick={(event) => { if (!suppressClick.current || event.detail === 0) onSelect(event.currentTarget.getBoundingClientRect()); }}>{content}</button>
    : <span className={className} style={style} data-card={card} data-suit={card[0]} role="img" aria-label={label}>{content}</span>;
}

function TurnClock({ clock, serverOffset }) {
  const [time, setTime] = useState(() => performance.now());
  const deadline = clock?.deadline;
  useEffect(() => {
    if (!deadline) return;
    const timer = setInterval(() => setTime(performance.now()), 100);
    return () => clearInterval(timer);
  }, [deadline]);
  if (!clock) return null;
  const remaining = Math.max(0, deadline == null ? clock.remainingMs :
    Math.min(clock.limitMs, deadline - (serverOffset + time)));
  const seconds = Math.ceil(remaining / 1000);
  return <span className="turn-clock" data-large={seconds > 99 || undefined} style={{ "--clock": `${remaining / clock.limitMs * 100}%` }}
    aria-label={`${seconds} seconds ${deadline == null ? "paused" : "left"}`}>{seconds}</span>;
}

function MatchSeat({ player, score, reactions, onReact, showBacks, position, mine, dealer, turn, clock, serverOffset, active, lastWon }) {
  const name = player?.vacant ? "Open seat" : player?.name || "Open seat";
  const label = player?.bot ? name.replace(/^Bot /, "") : name;
  const initials = player?.vacant ? "–" : player?.name.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join("") ?? "–";
  return (
    <div className={`match-seat match-seat-${position}${turn ? " match-seat-turn" : ""}${turn && !player?.online ? " match-seat-offline" : ""}`}
      data-player-id={player?.id} data-seat={position} data-online={Boolean(player?.online)} aria-current={turn ? "true" : undefined} title={name}>
      {player && Object.entries(reactions ?? {}).map(([from, reaction]) =>
        (reaction.targetId ?? from) === player.id && <Reaction key={from + ":" + reaction.at} from={from}
          to={player.id} reaction={reaction} serverOffset={serverOffset} />)}
      {player && !player.left && onReact && <ReactionMenu player={player} mine={mine} onChoose={onReact} />}
      <div className="seat-avatar" aria-hidden="true">
        {player?.bot && !player.vacant ? <BotPortrait name={name} /> : initials}
      </div>
      <div className="seat-info">
        <div className="seat-name"><strong>{label}</strong>{dealer && <span className="dealer-chip" aria-label="Dealer">D</span>}</div>
        <span>{mine ? "You" : player?.bot && !player.vacant ? "Bot" : ""}{mine && turn && !player?.online ? " · " : ""}{turn && !player?.online && (player && !player.left ? "Reconnecting" : "Waiting")}</span>
        {active && player && <span className="seat-tally" aria-label={`${player.wins} won, ${player.bid ?? "no"} bid`}>
          {player.wins}<span> / {player.bid ?? "–"}</span></span>}
      </div>
      {score?.points != null && <span className="seat-points" key={score.points}
        aria-label={score.name + " · " + score.points.toFixed(1) + " points"}>{score.points.toFixed(1)}<small> pts</small>
        {score.id !== player?.id && <small className="credit-name">for {score.name}</small>}
      </span>}
      {showBacks && !mine && player?.cards > 0 && !player.left && <span className="seat-card-backs" aria-label={player.cards + " cards remaining"}>
        <i /><i /><i /><b>{player.cards}</b>
      </span>}
      {player?.wins > 0 && (
        <span className={`won-pile${lastWon ? " won-pile-latest" : ""}`}
          role="img" aria-label={`${name}, ${player.wins} tricks won`}>
          <span aria-hidden="true" className="won-pile-cards"><i /><i /></span><span>{player.wins}</span>
        </span>
      )}
      {turn && <TurnClock clock={clock} serverOffset={serverOffset} />}
    </div>
  );
}

function TrickSweep({ trick, winnerPosition, winnerName, position, serverOffset, delay = 0 }) {
  const stage = useRef(null);
  const duration = trick.automatic ? FINAL_TRICK_MS : TRICK_SWEEP_MS;
  const [elapsed] = useState(() => performance.now() + serverOffset - trick.completedAt - delay);
  const [done, setDone] = useState(() => elapsed >= duration);

  useLayoutEffect(() => {
    if (done) return;
    const winner = stage.current?.parentElement?.querySelector(`[data-seat="${winnerPosition}"]`);
    const target = (winner?.querySelector(".won-pile-cards") ?? winner)?.getBoundingClientRect();
    if (target && stage.current) {
      const positions = Array.from(stage.current.children, (card) => ({ card, start: card.getBoundingClientRect() }));
      for (const { card, start } of positions) {
        card.style.setProperty("--collect-x", `${target.x + target.width / 2 - start.x - start.width / 2}px`);
        card.style.setProperty("--collect-y", `${target.y + target.height / 2 - start.y - start.height / 2}px`);
      }
    }
    const timer = setTimeout(() => setDone(true), duration - elapsed);
    return () => clearTimeout(timer);
  }, [done, duration, elapsed, winnerPosition]);

  if (done) return null;
  return (
    <div className={`felt-trick trick-sweep${trick.automatic ? " final-sweep" : ""}`} ref={stage} data-collect-seat={winnerPosition}
      role="group" aria-label={`Collecting trick ${trick.number} for ${winnerName}`}
      style={{ "--sweep-delay": `${-elapsed}ms`, "--sweep-length": `${duration}ms`,
        "--winner-delay": `${(trick.plays.length - 1) * FINAL_CARD_INTERVAL_MS + 230 - elapsed}ms` }}>
      {trick.plays.map(({ seat, card }, index) => (
        <div key={card} className={`trick-card trick-${position(seat)}${seat === trick.winner ? " trick-winner" : ""}`}>
          <div className="sweep-face" style={{ "--face-delay": `${index * FINAL_CARD_INTERVAL_MS - elapsed}ms` }}>
            <PlayingCard card={card} />
          </div>
        </div>
      ))}
    </div>
  );
}

function BidPicker({ ready, command, minimum = 1 }) {
  const [more, setMore] = useState(false);
  const bids = more || minimum > 5 ? [6, 7, 8, 9, 10, 11, 12, 13] : [1, 2, 3, 4, 5];
  return (
    <section className="match-bids" aria-label="Bid">
      <div>
        {bids.map((bid) => (
          <button type="button" key={bid} disabled={!ready || bid < minimum} aria-label={`Bid ${bid}`}
            onClick={() => command("bid", { value: bid })}>{bid}</button>
        ))}
        {minimum <= 5 && <button type="button" className="bid-more" aria-label={more ? "Lower bids" : "More bids"}
          onClick={() => setMore(!more)}>{more ? "‹" : "…"}</button>}
      </div>
    </section>
  );
}

function DealCountdown({ deadline, serverOffset }) {
  const [time, setTime] = useState(() => performance.now());
  useEffect(() => {
    const timer = setInterval(() => setTime(performance.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((deadline - serverOffset - time) / 1000));
  return <span className="deal-countdown" role="timer">{seconds ? "Next deal in " + seconds + "s" : "Dealing…"}</span>;
}

function DealResults({ board, view, next, command, ready, serverOffset, resultLedger }) {
  const finished = view.phase === "finished";
  const tie = finished ? view.scores?.summary.pendingTie ?? [] : [];
  return <section className="match-results" aria-label={finished ? "Game results" : view.side ? "Side game results" : "Deal results"}>
    {board ? <ScoreTable board={board} view={view} /> : <p role="status">Saving scores…</p>}
    {tie.length > 0 ? <TieSettlement players={tie} ready={ready} previews={view.scores.summary.tiePreviews} roster={view.scores.summary.players}
      onSettle={view.host ? (value) => command("settle", { value }) : undefined} /> :
      <div className="match-advance">
        {finished && resultLedger}
        {!view.side && view.scores?.game.roundData[view.round]?.status === "AUTO_AWARDED" &&
          <span className="deal-countdown">Total 9 · Each bid + 0.1</span>}
        {view.nextDealAt && <DealCountdown deadline={view.nextDealAt} serverOffset={serverOffset} />}
        {next}
      </div>}
  </section>;
}

// Close the gaps in the same row without animating across a rotation.
function useHandMotion(cards) {
  const container = useRef(null);
  const previous = useRef(null);
  const signature = cards.join(",");
  useLayoutEffect(() => {
    if (!container.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      previous.current = null;
      return;
    }
    const layout = new Map(Array.from(container.current.children, card =>
      [card, { x: card.offsetLeft, y: card.offsetTop }]));
    const prior = previous.current;
    const width = container.current.clientWidth;
    previous.current = { layout, width };
    if (!prior || prior.width !== width || prior.layout.size !== layout.size + 1) return;
    for (const [card, position] of layout) {
      const start = prior.layout.get(card);
      if (!start || !card.animate) continue;
      const dx = start.x - position.x, dy = start.y - position.y;
      if (!dx && !dy) continue;
      card.animate([{ translate: dx + "px " + dy + "px" }, { translate: "0 0" }],
        { duration: 175, easing: "cubic-bezier(.2,.7,.3,1)" });
    }
  }, [signature]);
  return container;
}

export default function MatchTable({ view, board, openMenu, ready, connected, command, serverOffset, revealing, confirmPlay, effects, music, resultLedger }) {
  useTableAudio(view, effects, music);
  const [pending, setPending] = useState(null);
  const launch = useRef(null);
  function play(card, origin) {
    if (pending || !ready || !view.legal.includes(card)) return;
    launch.current = { card, origin, turn: view.turnVersion };
    setSelection(null);
    setPending(card);
    command("play", { value: card }).finally(() => setPending(null));
  }
  const snapshot = view.scores;
  const felt = useRef(null);
  const { seat, turn, phase, spectating, legal, round, trick, lastTrick, seats,
    penultimate, lastWinnerId, side } = view;
  const shared = spectating && view.watch?.status === "approved" && connected ? view.sharedHand : null;
  const hand = spectating ? shared ?? EMPTY_HAND : view.hand;
  const handRef = useHandMotion(hand);
  useLayoutEffect(() => {
    const move = launch.current;
    if (!move || hand.includes(move.card)) return;
    launch.current = null;
    if (view.turnVersion !== move.turn + 1 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const card = felt.current?.querySelector(`[data-card="${move.card}"]`);
    if (!card?.animate) return;
    // The fourth play is already in the collection layer. Leave the
    // collection animation intact and move just the face in that case.
    const arrival = card.closest(".felt-current-trick .trick-card");
    if (arrival) arrival.style.animation = "none";
    const end = card.getBoundingClientRect();
    const start = move.origin;
    const x = start.left + start.width / 2 - end.left - end.width / 2;
    const y = start.top + start.height / 2 - end.top - end.height / 2;
    card.animate([
      { transform: `translate3d(${x}px,${y}px,0) scale(${start.width / end.width}) rotate(-3deg)` },
      { transform: "translate3d(0,0,0) scale(1)" },
    ], { duration: 230, easing: "cubic-bezier(.16,.76,.3,1)" });
  }, [hand, view.turnVersion]);
  const active = phase === "bidding" || phase === "playing";
  const seatsReady = seats.every((player) => player && player.reserved !== false);
  const [selection, setSelection] = useState(null);
  const selectedCard = confirmPlay && selection?.turn === view.turnVersion && ready ? selection.card : null;
  const yourTurn = !spectating && active && turn === seat;
  const canAct = ready && !view.pausedBy && !view.sleeping && !seats[turn]?.left && yourTurn;
  const choosing = (canAct || Boolean(pending)) && phase === "playing" && legal.length > 0;
  const watchedSeat = shared ? seats.findIndex(player => player?.id === view.watch.playerId) : -1;
  const position = (index) => seatPosition(index, spectating ? Math.max(0, watchedSeat) : seat);
  const trickNumber = seats.reduce((count, player) => count + (player?.wins ?? 0), 0);
  const offset = serverOffset ?? view.serverOffset ?? 0;
  const sweeps = trick.length ? [] : [penultimate, lastTrick].filter(Boolean);
  const prompt = !connected ? "Reconnecting…" : pending ? "Saving move…" : active
    ? view.sleeping ? "Waiting to resume" : view.pausedBy ? `Paused by ${view.pausedBy}`
      : seats[turn]?.vacant ? "Waiting for a player"
      : seats[turn]?.left ? `Waiting for ${seats[turn].name}’s seat`
      : yourTurn ? (phase === "bidding" ? "Your turn to bid" : "Your turn to play")
        : `${seats[turn]?.name} to ${phase === "bidding" ? "bid" : "play"}`
    : revealing ? "Final trick" : phase === "side-result" ? "Side game complete" : phase === "between" ? "Deal complete" : "Game complete";
  const next = view.host && (
    <button className={phase === "finished" ? "online-secondary" : undefined}
      disabled={!ready || (phase !== "finished" && (!seatsReady || view.sleeping)) || Boolean(snapshot?.summary.pendingTie?.length)}
      aria-label={phase === "finished" ? "Play again" : phase === "side-result" ? "Resume regular deal" : "Deal next round"}
      onClick={() => command(phase === "finished" ? "rematch" : "next")}>
      {phase === "finished" ? "Play again" : "Deal now"}
    </button>
  );

  return (
    <>
      {(active || revealing) && <div className={`match-layout${active ? " match-live" : " match-final"}`}>
        <section className="match-surface" aria-label="Table">
          <div className="match-status">
            <span>{snapshot?.game.practice && <b className="practice">Practice</b>}
              {side && <b>{side.bid} bid · {board?.caller.name}</b>}</span>
            <strong data-your-turn={canAct || undefined} role="status">{prompt}</strong>
          </div>

          <div className="card-felt" ref={felt}>
            <div className="felt-mark" aria-hidden="true">
              <svg viewBox="0 0 144 144" fill="none" stroke="currentColor">
                <circle cx="72" cy="72" r="54" strokeWidth=".6" />
                <circle cx="72" cy="72" r="48" strokeDasharray=".7 3.07" strokeWidth="2.5" />
                {[0, 90, 180, 270].map(angle => <g key={angle} transform={`rotate(${angle} 72 72)`}>
                  <path d="M66 12Q46 13 31 30Q16 43 12 66M64 14Q43 29 31 30Q29 43 14 64" />
                  <path fill="currentColor" d="m72 2 3 10-3 9-3-9ZM24 24l9 4-5 5Z" />
                </g>)}
                <path fill="currentColor" fillRule="evenodd" d="M72 36C65 49 43 59 43 76c0 15 18 19 26 6l-7 21h20l-7-21c8 13 26 9 26-6 0-17-22-27-29-40ZM72 51l-6 16 6 14 6-14Z" />
              </svg>
            </div>
            <div className="felt-trick felt-current-trick" aria-label="Current trick">
              {trick.map(({ seat: player, card }) => (
                <div key={`${trickNumber + 1}:${card}`} className={`trick-card trick-${position(player)}`}>
                  <PlayingCard card={card} />
                </div>
              ))}
            </div>
            {sweeps.map((completed) => (
              <TrickSweep key={`${round}:${completed.number}`} trick={completed} winnerPosition={position(completed.winner)}
                winnerName={seats[completed.winner]?.name} position={position} serverOffset={offset}
                delay={completed.automatic ? TRICK_SWEEP_MS : 0} />
            ))}
            {seats.map((player, index) => (
              <MatchSeat key={index} player={player} score={board?.rows.find(row => row.seat === index)} showBacks={view.settings?.showBacks !== false}
                reactions={view.reactions} onReact={!spectating && active && !seats[seat]?.left ?
                  value => command("react", { value, target: player.id }) : null} position={position(index)} mine={!spectating && index === seat}
                dealer={index === view.dealer} turn={active && index === turn} clock={view.clock}
                serverOffset={offset} active={active || revealing} lastWon={Boolean(!revealing && player && lastWinnerId === player.id)} />
            ))}
            {phase === "bidding" && yourTurn && <BidPicker ready={canAct} command={command} minimum={view.minimumCall} />}
          </div>
          {view.autoNotice && <p className="match-notice" role="status">Your last automatic {view.autoNotice.action === "bid"
            ? `bid was ${view.autoNotice.value}` : `card was ${view.autoNotice.value.slice(1)}${SUITS[view.autoNotice.value[0]][0]}`}.</p>}
        </section>
        {active && spectating && !shared && <SpectatorBar view={view} openMenu={openMenu} />}
        {active && (!spectating || shared) && (
          <section className="match-hand" aria-label={spectating ? "Shared hand" : "Your hand"}>
            <div className="match-hand-heading">
              {selectedCard && <h2>Tap again to play</h2>}
              {spectating ? <>
                <span>Spectating · {view.watch.name}’s hand</span>
                <PlayedCards view={view} />
              </> : <span>{hand.length} cards{yourTurn && phase === "playing" ? ` · ${legal.length} playable` : ""}</span>}
            </div>

            <div ref={handRef} className={`match-cards${choosing ? " match-cards-selecting" : ""}`}>
              {hand.map((card, index) => (
                <PlayingCard key={card} card={card} pending={pending === card} playable={canAct && !pending && legal.includes(card)}
                  highlighted={choosing && legal.includes(card)} table={felt} selected={canAct && selectedCard === card}
                  onSelect={origin => {
                    if (!confirmPlay || selectedCard === card) play(card, origin);
                    else setSelection({ turn: view.turnVersion, card });
                  }}
                  style={{ "--offset": index - (hand.length - 1) / 2,
                    "--suit-gap": index && hand[index - 1][0] !== card[0] ? "3px" : "0px",
                    "--entry": `${index * 13}ms` }}
                  onPlay={spectating ? undefined : origin => play(card, origin)} />
              ))}
            </div>
          </section>
        )}
      </div>}
      {!active && !revealing && <DealResults board={board} view={view} next={next}
        command={command} ready={ready} serverOffset={offset} resultLedger={resultLedger} />}
    </>
  );
}
