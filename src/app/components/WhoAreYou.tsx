import { useState } from "react";
import type { GameState } from "../../engine/types";
import { seatedPlayers } from "../../engine/seats";
import type { Game, RoomInfo } from "../game";
import { ConfirmButton, ErrorText, nameOf } from "../ui";
import type { PlayerId } from "../../engine/types";
import { avatarOf } from "../../engine/avatar";
import { AvatarPicker, PlayerAvatar } from "./Avatar";

/**
 * Links this phone to a player so it can enter that player's actions.
 * Shown until the phone picks someone (or chooses to watch). The host also
 * sees which phones are linked and can free a seat whose phone is gone.
 */
export function WhoAreYou({ game, room, state }: { game: Game; room: RoomInfo; state: GameState }) {
  const me = room.me;
  const [open, setOpen] = useState(!me?.isHost && !me?.playerId);
  const [error, setError] = useState<string | null>(null);
  // Right after picking a seat (or from "Change look"): choose an avatar.
  const [look, setLook] = useState(false);
  if (!me) return null;

  const claimedBy = new Map(room.members.filter((m) => m.playerId).map((m) => [m.playerId!, m.uid]));
  const players = seatedPlayers(state);
  const pick = (playerId: string | null) =>
    void room.claim(playerId).then((reason) => {
      setError(reason);
      if (!reason) {
        setOpen(false);
        if (playerId) setLook(true);
      }
    });

  if (look && me.playerId && state.players[me.playerId]) {
    return <MyLook game={game} state={state} playerId={me.playerId} onDone={() => setLook(false)} />;
  }

  if (!open) {
    return (
      <div className="center-row">
        {me.playerId && state.players[me.playerId] && (
          <button type="button" className="link small-text look-link" onClick={() => setLook(true)}>
            <PlayerAvatar state={state} id={me.playerId} size={20} /> Change look
          </button>
        )}
        <button type="button" className="link small-text" onClick={() => setOpen(true)}>
          {me.isHost ? "Phones & seats" : me.playerId ? `Not ${nameOf(state, me.playerId)}? Change` : "Join as a player"}
        </button>
      </div>
    );
  }

  return (
    <section className="card who">
      <h2>{me.isHost ? "Phones & seats" : "Who are you?"}</h2>
      {players.length === 0 ? (
        <p className="muted">No players yet. {me.isHost ? "Add them on the table." : "The host adds players first."}</p>
      ) : (
        <ul className="list">
          {players.map((p) => {
            const holder = claimedBy.get(p.id);
            const mine = holder === me.uid;
            const taken = !!holder && !mine;
            return (
              <li key={p.id} className="list-row">
                <PlayerAvatar state={state} id={p.id} />
                <span className="grow">
                  <strong>{p.name}</strong>
                  {mine && <span className="badge">you</span>}
                  {taken && <span className="badge">on another phone</span>}
                </span>
                {me.isHost && taken && (
                  <ConfirmButton
                    label="Free"
                    confirmLabel="Free seat?"
                    className="small"
                    onConfirm={() => void room.release(p.id).then(setError)}
                  />
                )}
                {!mine && !taken && (
                  <button type="button" className="small" disabled={game.pending} onClick={() => pick(p.id)}>
                    {me.isHost ? "That's me" : "I'm " + p.name}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {me.isHost && <HandOver game={game} room={room} state={state} onError={setError} />}
      {me.isHost && (
        <div className="delete-room">
          <ConfirmButton
            label="Delete game for everyone"
            confirmLabel="Delete for everyone?"
            className="small"
            disabled={game.pending}
            onConfirm={() => void room.deleteRoom().then(setError)}
          />
        </div>
      )}
      <ErrorText>{error}</ErrorText>
      <div className="row">
        {me.playerId && (
          <button type="button" onClick={() => pick(null)}>
            {me.isHost ? "I'm not playing" : "Just watch"}
          </button>
        )}
        {!me.playerId && !me.isHost && (
          <button type="button" onClick={() => setOpen(false)}>
            Just watch
          </button>
        )}
        <button type="button" className="link" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      <p className="hint">
        {me.isHost
          ? "As host you can enter anything for anyone. Players' phones can only act for their own seat."
          : "You can enter your own actions when it's your turn. The host deals, awards pots and fixes mistakes."}
      </p>
      <p className="hint">Shared games are deleted after 14 days with nobody opening them. Opening the game resets the clock.</p>
    </section>
  );
}

/** Choose how your player looks. Shown right after picking a seat. */
function MyLook({ game, state, playerId, onDone }: { game: Game; state: GameState; playerId: PlayerId; onDone: () => void }) {
  const player = state.players[playerId]!;
  const [avatar, setAvatar] = useState(() => avatarOf(player));
  const [error, setError] = useState<string | null>(null);
  const current = avatarOf(player);
  const changed = avatar.color !== current.color || avatar.emoji !== current.emoji;

  const save = () => {
    if (!changed) return onDone();
    void game.dispatch({ type: "player_avatar", playerId, avatar }).then((reason) => {
      setError(reason);
      if (!reason) onDone();
    });
  };

  return (
    <section className="card who">
      <h2>Pick your look</h2>
      <AvatarPicker name={player.name} value={avatar} onChange={setAvatar} />
      <ErrorText>{error}</ErrorText>
      <div className="row">
        <button type="button" className="primary" disabled={game.pending} onClick={save}>
          {changed ? "Save" : "Looks good"}
        </button>
        <button type="button" className="link" onClick={onDone}>
          Skip
        </button>
      </div>
      <p className="hint">Everyone at the table sees this next to your name.</p>
    </section>
  );
}

/** Host only: give hosting to another phone in the room. */
function HandOver({ game, room, state, onError }: { game: Game; room: RoomInfo; state: GameState; onError: (e: string | null) => void }) {
  const others = room.members.filter((m) => m.uid !== room.me?.uid);
  if (others.length === 0) return null;
  return (
    <>
      <h3>Hand over hosting</h3>
      <ul className="list">
        {others.map((m, i) => (
          <li key={m.uid} className="list-row">
            <span className={`live-dot ${room.online(m.uid) ? "on" : ""}`} title={room.online(m.uid) ? "Online" : "Not connected"} />
            <span className="grow">
              {m.playerId ? <strong>{nameOf(state, m.playerId)}</strong> : <span className="muted">Phone {i + 1} (watching)</span>}
              {!room.online(m.uid) && <span className="badge">{room.away(m.uid) ? "locked" : "offline"}</span>}
            </span>
            <ConfirmButton
              label="Make host"
              confirmLabel="Hand over?"
              className="small"
              disabled={game.pending}
              onConfirm={() => void room.transferHost(m.uid).then(onError)}
            />
          </li>
        ))}
      </ul>
      <p className="hint">There's one host at a time. Handing over makes this phone a player (or watcher) like the others.</p>
    </>
  );
}
