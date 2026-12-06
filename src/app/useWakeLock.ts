import { useEffect } from "react";

// Keeps the screen on while a game is open, so phones don't lock mid-hand
// (a locked host phone makes everyone else wait). Browsers drop the lock
// whenever the page is hidden, so it's asked for again on coming back.
// Where the browser doesn't support it, nothing happens.

interface WakeLockSentinel {
  release(): Promise<void>;
}
interface WakeLockApi {
  request(type: "screen"): Promise<WakeLockSentinel>;
}

export function useWakeLock(active = true): void {
  useEffect(() => {
    const api = (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock;
    if (!active || !api) return;
    let lock: WakeLockSentinel | null = null;
    let stopped = false;
    const acquire = () => {
      if (stopped || document.visibilityState !== "visible") return;
      api.request("screen").then(
        (l) => {
          if (stopped) void l.release().catch(() => {});
          else lock = l;
        },
        () => {}, // refused (low battery, no permission): the screen just sleeps as usual
      );
    };
    acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", acquire);
      if (lock) void lock.release().catch(() => {});
    };
  }, [active]);
}
