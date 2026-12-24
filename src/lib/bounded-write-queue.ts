export class WriteQueueCapacityError extends Error {
  constructor() {
    super("Write queue capacity exceeded.");
    this.name = "WriteQueueCapacityError";
  }
}

export function createBoundedWriteQueue(maxPendingBytes: number) {
  if (!Number.isSafeInteger(maxPendingBytes) || maxPendingBytes <= 0)
    throw new Error("Queue capacity must be a positive safe integer.");

  let pendingBytes = 0;
  let tail: Promise<void> = Promise.resolve();

  return {
    enqueue<T>(work: () => Promise<T> | T, byteWeight = 0): Promise<T> {
      if (!Number.isSafeInteger(byteWeight) || byteWeight < 0)
        return Promise.reject(new Error("Queue item size is invalid."));
      if (pendingBytes + byteWeight > maxPendingBytes)
        return Promise.reject(new WriteQueueCapacityError());

      pendingBytes += byteWeight;
      const operation = tail.then(work);
      tail = operation
        .then(
          () => undefined,
          () => undefined,
        )
        .finally(() => {
          pendingBytes = Math.max(0, pendingBytes - byteWeight);
        });
      return operation;
    },
    drain(): Promise<void> {
      return tail;
    },
    get pendingBytes() {
      return pendingBytes;
    },
  };
}
