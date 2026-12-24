type PendingRequest<Result> = {
  resolve: (result: Result) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
};

/** Correlate worker replies, enforce a finite inference deadline, and settle all pending promises on failure. */
export class WorkerRequestRegistry<Result> {
  private readonly pending = new Map<number, PendingRequest<Result>>();

  constructor(
    private readonly timeoutMs: number,
    private readonly timeoutMessage = "Локальная модель не ответила вовремя.",
  ) {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
      throw new Error("Worker request timeout must be positive and finite.");
  }

  get size() {
    return this.pending.size;
  }

  request(id: number, send: () => void): Promise<Result> {
    if (!Number.isSafeInteger(id) || id <= 0)
      return Promise.reject(new Error("Worker request id is invalid."));
    if (this.pending.has(id))
      return Promise.reject(new Error("Worker request id is already pending."));

    return new Promise<Result>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.reject(id, new Error(this.timeoutMessage));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timeout });
      try {
        send();
      } catch (error) {
        this.reject(
          id,
          error instanceof Error ? error : new Error(String(error)),
        );
      }
    });
  }

  resolve(id: number, result: Result): boolean {
    const request = this.take(id);
    if (!request) return false;
    request.resolve(result);
    return true;
  }

  reject(id: number, error: Error): boolean {
    const request = this.take(id);
    if (!request) return false;
    request.reject(error);
    return true;
  }

  rejectAll(error: Error): void {
    for (const [id, request] of this.pending) {
      clearTimeout(request.timeout);
      this.pending.delete(id);
      request.reject(error);
    }
  }

  private take(id: number): PendingRequest<Result> | undefined {
    const request = this.pending.get(id);
    if (!request) return undefined;
    this.pending.delete(id);
    clearTimeout(request.timeout);
    return request;
  }
}
