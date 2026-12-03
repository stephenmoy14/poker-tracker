import { useState, type FormEvent } from "react";
import type { GameState, Player } from "../../engine/types";
import type { Game } from "../game";
import { ConfirmButton, ErrorText, MoneyInput, useAmounts } from "../ui";
import { standardBuyIn } from "../log";
import { isBetweenHands } from "../../engine/hand";
import { avatarOf } from "../../engine/avatar";
import { AvatarIcon, AvatarPicker } from "./Avatar";

/** Seats, stacks and between-hands actions: rebuy, sit out, return, leave. */
export function PlayersPanel({ game, state }: { game: Game; state: GameState }) {
  const { fmt, signed } = useAmounts();
  const players = Object.values(state.players).sort((a, b) => a.seat - b.seat);
  const here = players.filter((p) => p.status !== "left");
  const gone = players.filter((p) => p.status === "left");
  const [open, setOpen] = useState<string | null>(null);

  return (
    <section className="card">
      <h2>Players</h2>
      {here.length === 0 && <p className="muted">No one's sitting yet.</p>}
      {here.length > 0 && (
        <div className="list-head" aria-hidden="true">
          <span className="grow">Player</span>
          <span className="col-stack">Stack</span>
          <span className="col-net">Won/lost</span>
        </div>
      )}
      <ul className="list">
        {here.map((p, i) => (
          <li key={p.id}>
            <button
              type="button"
              className="list-row link"
              aria-expanded={open === p.id}
              disabled={!game.can.host}
              onClick={() => setOpen(open === p.id ? null : p.id)}
            >
              <span className="seat">{p.seat}</span>
              <AvatarIcon avatar={avatarOf(p)} name={p.name} />
              <span className="grow">
                <strong>{p.name}</strong>
                {p.status === "sitting_out" && <span className="badge">sitting out</span>}
                {p.stack === 0 && p.status === "seated" && <span className="badge warn">no chips</span>}
              </span>
              <span className="num col-stack" title="Chips in front of them now">{fmt(p.stack)}</span>
              <span className={`num col-net ${tone(p.stack - p.totalBuyIn)}`} title="Stack minus everything they bought in for">
                {signed(p.stack - p.totalBuyIn)}
              </span>
            </button>
            {open === p.id && game.can.host && (
              <PlayerActions key={game.events.length} game={game} player={p} prev={here[i - 1] ?? here[here.length - 1]!} next={here[i + 1] ?? here[0]!} canMove={here.length > 2 && isBetweenHands(state)} />
            )}
          </li>
        ))}
      </ul>
      {gone.length > 0 && (
        <>
          <h3>Left the game (stack = what they cashed out)</h3>
          <ul className="list">
            {gone.map((p) => (
              <li key={p.id} className="list-row muted">
                <AvatarIcon avatar={avatarOf(p)} name={p.name} />
                <span className="grow">{p.name}</span>
                <span className="num col-stack">{fmt(p.stack)}</span>
                <span className={`num col-net ${tone(p.stack - p.totalBuyIn)}`}>{signed(p.stack - p.totalBuyIn)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

const tone = (net: number) => (net > 0 ? "up" : net < 0 ? "down" : "muted");

function PlayerActions({
  game,
  player,
  prev,
  next,
  canMove,
}: {
  game: Game;
  player: Player;
  prev: Player;
  next: Player;
  canMove: boolean;
}) {
  const { fmt, parse, example } = useAmounts();
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);

  const standard = standardBuyIn(game.events);
  const rebuyFor = (value: number) => void game.dispatch({ type: "rebuy", playerId: player.id, amount: value }).then(setError);
  const rebuy = (e: FormEvent) => {
    e.preventDefault();
    const value = parse(amount);
    if (value === null) return setError(`Enter an amount like ${example}`);
    rebuyFor(value);
  };

  return (
    <div className="drawer">
      {standard !== null && (
        <button type="button" className="primary wide" disabled={game.pending} onClick={() => rebuyFor(standard)}>
          Rebuy {fmt(standard)}
        </button>
      )}
      <form className="row center" onSubmit={rebuy}>
        <MoneyInput value={amount} onChange={setAmount} label={`Other rebuy amount for ${player.name}`} />
        <button type="submit">{standard !== null ? "Rebuy other" : "Rebuy"}</button>
      </form>
      <div className="row">
        {player.status === "sitting_out" ? (
          <button type="button" onClick={() => void game.dispatch({ type: "player_returned", playerId: player.id }).then(setError)}>
            Back in
          </button>
        ) : (
          <button type="button" onClick={() => void game.dispatch({ type: "player_sat_out", playerId: player.id }).then(setError)}>
            Sit out
          </button>
        )}
        <ConfirmButton
          label={`Leave with ${fmt(player.stack)}`}
          confirmLabel="Confirm leave"
          onConfirm={() => void game.dispatch({ type: "player_left", playerId: player.id }).then(setError)}
        />
      </div>
      {canMove && (
        <div className="row move-seat">
          <button type="button" onClick={() => void game.dispatch({ type: "seats_swapped", a: player.id, b: prev.id }).then(setError)}>
            ↑ Swap with {prev.name}
          </button>
          <button type="button" onClick={() => void game.dispatch({ type: "seats_swapped", a: player.id, b: next.id }).then(setError)}>
            ↓ Swap with {next.name}
          </button>
        </div>
      )}
      <ChangeLook game={game} player={player} onError={setError} />
      <p className="hint">Total bought in: {fmt(player.totalBuyIn)}</p>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/** Host: change a player's avatar (for players without their own phone). */
function ChangeLook({ game, player, onError }: { game: Game; player: Player; onError: (e: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [avatar, setAvatar] = useState(() => avatarOf(player));
  if (!open) {
    return (
      <button type="button" className="link small-text" onClick={() => setOpen(true)}>
        Change look
      </button>
    );
  }
  const save = () =>
    void game.dispatch({ type: "player_avatar", playerId: player.id, avatar }).then((reason) => {
      onError(reason);
      if (!reason) setOpen(false);
    });
  return (
    <>
      <AvatarPicker name={player.name} value={avatar} onChange={setAvatar} />
      <div className="row">
        <button type="button" className="primary" disabled={game.pending} onClick={save}>
          Save look
        </button>
        <button type="button" className="link" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </>
  );
}
