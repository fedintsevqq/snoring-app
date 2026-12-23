type Listener = () => void;

let snapshot = 0;
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<Listener>();

export function getClockSnapshot() {
  return snapshot;
}

export function refreshClockSnapshot(now = Date.now()) {
  snapshot = now;
  listeners.forEach((listener) => listener());
}

export function subscribeClock(listener: Listener) {
  listeners.add(listener);
  if (timer === undefined) {
    refreshClockSnapshot();
    timer = setInterval(() => refreshClockSnapshot(), 60_000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}
