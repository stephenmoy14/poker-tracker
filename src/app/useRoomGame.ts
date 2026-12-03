import { useEffect, useMemo, useReducer, useState } from "react";
import type { SyncBackend } from "../sync/types";
import { RoomClient } from "../sync/roomClient";
import { capabilities, HEARTBEAT_SECONDS, HOST_LOST_AFTER, ROOM_GONE } from "../sync/rules";
import { SERVER_OUTDATED } from "../sync/errors";
import { forgetRoom } from "./storage";
import type { Game } from "./game";
import type { NewEvent } from "./log";

const OFFLINE = "Reconnecting… your entry wasn't sent. Try again in a moment.";

/**
 * A game shared between phones. Everything is drawn from the server's log;
 * nothing is entered while the live connection is down (shared games assume
 * everyone's online).
 */
export function useRoomGame(roomId: string, backend: SyncBackend): Game & { loading: boolean; loadError: string | null } {
  const client = useMemo(() => new RoomClient(backend, roomId), [backend, roomId]);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [live, setLive] = useState(false);
  const [pending, setPending] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [serverProblem, setServerProblem] = useState<string | null>(null);

  useEffect(() => {
    const off = client.onChange(rerender);
    const reload = () =>
      client.refresh().then(
        () => setLoadError(null),
        (err) => setLoadError(err instanceof Error ? err.message : String(err)),
      );
    void reload();
    const unsubscribe = backend.subscribe(roomId, () => void reload(), setLive);
    const goneOffline = () => setLive(false);
    window.addEventListener("offline", goneOffline);
    return () => {
      off();
      unsubscribe();
      window.removeEventListener("offline", goneOffline);
    };
  }, [client, backend, roomId]);

  // "Still here" every few seconds, and straight away when the phone wakes
  // up or reconnects, so a host who just unlocked their phone clears the
  // banner on everyone else's quickly.
  //
  // Going into the background (screen locked, app switched) tells the
  // server "asleep, back soon", so a locked host gets 5 minutes before
  // anyone can take over. Closing the page says "gone" instead.
  useEffect(() => {
    const beat = () => {
      // A hidden page doesn't check in: it said it's away, and a background
      // tab that kept beating would clear that, then look "vanished" (the
      // short takeover wait) once the browser finally freezes it.
      if (document.visibilityState === "hidden") return;
      void client.heartbeat().then(
        () => setServerProblem(null),
        (err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg === SERVER_OUTDATED) setServerProblem(msg);
          else if (msg === ROOM_GONE) setLoadError(msg);
          // anything else just means we're offline for now
        },
      );
    };
    beat();
    const timer = setInterval(beat, HEARTBEAT_SECONDS * 1000);
    // Browsers disagree on the order of these when a tab closes (Chrome
    // fires pagehide first), so once it's closing, "away" is never sent.
    let closing = false;
    const onVisibility = () => {
      if (document.visibilityState === "visible") beat();
      else if (!closing) client.setAway(true);
    };
    const onPageHide = (e: PageTransitionEvent) => {
      if (e.persisted) return; // kept in the back/forward cache: like going to sleep
      closing = true;
      client.setAway(false);
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("online", beat);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("online", beat);
    };
  }, [client]);

  // While the host is missing, redraw every second for the countdown.
  useEffect(() => {
    const timer = setInterval(() => {
      const silent = client.hostSilentFor();
      if (silent !== null && silent > HOST_LOST_AFTER - 1) rerender();
    }, 1000);
    return () => clearInterval(timer);
  }, [client]);

  const snap = client.snapshot;
  const me = client.me;
  const status = client.hostStatus();
  const hostLost =
    snap && me && !me.isHost && live && status && status.silentFor > HOST_LOST_AFTER
      ? { claimIn: status.claimIn, away: status.away }
      : null;
  const { state, error } = client.replayed;
  const events = snap?.events ?? [];

  const send = async (f: () => Promise<string | null>): Promise<string | null> => {
    if (!live) return OFFLINE;
    setPending((n) => n + 1);
    try {
      return await f();
    } finally {
      setPending((n) => n - 1);
    }
  };

  return {
    events,
    state,
    error,
    dispatch: (e: NewEvent) => send(() => client.submit(e)),
    undo: () => send(() => client.undo()),
    replaceEvent: (i, next) => send(() => client.replaceEvent(i, next)),
    deleteEvent: (i) => send(() => client.deleteEvent(i)),
    undoHand: () => send(() => client.undoHand()),
    pending: pending > 0,
    saveFailed: false,
    can: capabilities(client.me, events),
    room: snap
      ? {
          code: snap.code,
          name: snap.name,
          members: snap.members,
          me: client.me,
          live,
          backendLabel: backend.label,
          claim: (playerId) => send(() => client.claim(playerId)),
          release: (playerId) => send(() => client.release(playerId)),
          hostLost,
          online: (uid) => {
            const s = client.secondsSilent(uid);
            return s !== null && s <= HOST_LOST_AFTER;
          },
          away: (uid) => client.isAway(uid),
          serverProblem,
          deleteRoom: () =>
            send(async () => {
              const reason = await client.deleteRoom();
              if (!reason) {
                forgetRoom(snap.code);
                window.location.hash = "#/";
              }
              return reason;
            }),
          transferHost: (uid) => send(() => client.transferHost(uid)),
          claimHost: () => send(() => client.claimHost()),
        }
      : null,
    loading: !snap && !loadError,
    loadError,
  };
}
