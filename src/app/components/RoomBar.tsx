import { useState } from "react";
import type { Game, RoomInfo } from "../game";
import { ErrorText, nameOf } from "../ui";

/** Room code + share, connection status, and which player this phone is. */
export function RoomBar({ game, room }: { game: Game; room: RoomInfo }) {
  const [copied, setCopied] = useState(false);
  const link = `${window.location.origin}${window.location.pathname}#/room/${room.code}`;
  const me = room.me;
  const playing = me?.playerId && game.state ? nameOf(game.state, me.playerId) : null;

  const share = async () => {
    const text = `Join our poker game: code ${room.code}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: room.name, text, url: link });
        return;
      }
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* share sheet dismissed */
    }
  };

  return (
    <>
    <div className="room-bar">
      <button type="button" className="room-code" onClick={share} aria-label={`Room code ${room.code}. Share link`}>
        <span className="muted small-text">Room</span> <strong>{room.code}</strong>
        <span className="small-text">{copied ? " · link copied" : " · share"}</span>
      </button>
      <span className={`live-dot ${room.live ? "on" : ""}`} title={room.live ? "Live" : "Reconnecting"}>
        {room.live ? "Live" : "Reconnecting…"}
      </span>
      <span className="small-text muted grow right">
        {me?.isHost ? "You're the host" : playing ? `You're ${playing}` : "Watching"}
        {room.backendLabel !== "Supabase" && " · this browser only"}
      </span>
    </div>
    {room.serverProblem && <p className="banner error">{room.serverProblem}</p>}
    {room.hostLost && <HostLost game={game} room={room} claimIn={room.hostLost.claimIn} away={room.hostLost.away} />}
    </>
  );
}

/**
 * Shown on everyone else's phone when the host's phone goes quiet. After a
 * countdown anyone can take over (friends at a table are trusted): about 30
 * seconds if the phone just vanished, 5 minutes if it said it was only
 * locked or in the background (it's probably still at the table).
 */
function HostLost({ game, room, claimIn, away }: { game: Game; room: RoomInfo; claimIn: number; away: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const host = room.members.find((m) => m.isHost);
  const name = host?.playerId && game.state ? nameOf(game.state, host.playerId) : null;
  const wait = claimIn >= 60 ? `${Math.floor(claimIn / 60)}:${String(claimIn % 60).padStart(2, "0")}` : `${claimIn}s`;
  return (
    <div className={`banner host-lost ${away ? "quiet" : "warn"}`} role="status">
      <span>
        {away
          ? `${name ? `${name}'s phone (the host)` : "The host's phone"} is locked or in the background. It reconnects when they open the app. `
          : `Lost connection to ${name ? `${name}'s phone (the host)` : "the host's phone"}. `}
        {claimIn > 0
          ? `${away ? "If needed" : "If it doesn't come back"}, anyone can take over in ${wait}.`
          : "Someone can take over as host."}
      </span>
      {claimIn === 0 && (
        <button type="button" className="small primary" disabled={game.pending} onClick={() => void room.claimHost().then(setError)}>
          Become host
        </button>
      )}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
