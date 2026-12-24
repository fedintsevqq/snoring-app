import { performance } from "node:perf_hooks";
import { WorkerRequestRegistry } from "../../src/lib/worker-request-registry";

const iterations = Number(process.env.ITERATIONS ?? 1_000);
if (!Number.isInteger(iterations) || iterations < 1 || iterations > 100_000)
  throw new Error("ITERATIONS must be an integer from 1 to 100000");

async function main() {
  const registry = new WorkerRequestRegistry<number>(5_000);
  const durations: number[] = [];
  const started = performance.now();
  for (let id = 1; id <= iterations; id += 1) {
    const requestStarted = performance.now();
    const pending = registry.request(id, () => {
      queueMicrotask(() => registry.resolve(id, id));
    });
    await pending;
    durations.push(performance.now() - requestStarted);
  }
  const elapsedMs = performance.now() - started;
  durations.sort((left, right) => left - right);
  const percentile = (fraction: number) =>
    durations[
      Math.min(durations.length - 1, Math.floor(durations.length * fraction))
    ];
  console.log(
    JSON.stringify(
      {
        benchmark:
          "mock worker request-registry roundtrip; no model or audio inference",
        iterations,
        elapsedMs: Number(elapsedMs.toFixed(3)),
        operationsPerSecond: Number(
          (iterations / (elapsedMs / 1_000)).toFixed(1),
        ),
        latencyMs: {
          median: Number(percentile(0.5).toFixed(4)),
          p95: Number(percentile(0.95).toFixed(4)),
          max: Number(durations.at(-1)!.toFixed(4)),
        },
        pendingAtEnd: registry.size,
      },
      null,
      2,
    ),
  );
}

void main();
