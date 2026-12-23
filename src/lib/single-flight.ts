export function createSingleFlight<T>(fallback: T) {
  let pending = false;

  return async (task: () => Promise<T>): Promise<T> => {
    if (pending) return fallback;
    pending = true;
    try {
      return await task();
    } finally {
      pending = false;
    }
  };
}
