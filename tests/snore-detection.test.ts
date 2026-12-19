import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, join } from "node:path";
import { test } from "node:test";
import {
  SnoreEventTracker,
  StreamingResampler,
  YAMNET_HOP_SAMPLES,
  YAMNET_RATE,
  YAMNET_SCORE_THRESHOLD,
  YAMNET_WINDOW_SAMPLES,
} from "../src/lib/snore-detection";

test("streaming resampler keeps phase continuous across audio worklet blocks", () => {
  const sourceRate = 48_000;
  const input = Float32Array.from(
    { length: sourceRate },
    (_, index) => index / sourceRate,
  );
  const oneBlock = new StreamingResampler(sourceRate);
  const expected = oneBlock.process(input);
  const splitBlock = new StreamingResampler(sourceRate);
  const first = splitBlock.process(input.slice(0, 17_003));
  const second = splitBlock.process(input.slice(17_003));
  const actual = Float32Array.from([...first, ...second]);

  assert.equal(actual.length, YAMNET_RATE);
  assert.deepEqual(actual, expected);
  assert.ok(Math.abs(actual[1] - 3 / sourceRate) < 1e-7);
});

test("event tracker requires consecutive windows and merges one sound into one marker", () => {
  const events: Array<{
    id: string;
    startSecond: number;
    endSecond: number;
    score: number;
    model: string;
  }> = [];
  let nextId = 0;
  const tracker = new SnoreEventTracker(
    (event) => events.push(event),
    YAMNET_SCORE_THRESHOLD,
    () => `event-${++nextId}`,
  );
  const hopSeconds = YAMNET_HOP_SAMPLES / YAMNET_RATE;

  tracker.add(0.29, 0);
  tracker.add(0.42, hopSeconds);
  tracker.add(0.47, hopSeconds * 2);
  tracker.add(0.1, hopSeconds * 3);
  assert.equal(events.length, 0, "one quiet window should not split a sound");
  tracker.add(0.1, hopSeconds * 4);

  assert.equal(events.length, 1);
  assert.equal(events[0].startSecond, hopSeconds);
  assert.equal(events[0].score, 0.47);
  assert.equal(events[0].model, "yamnet-tfjs-v1");
  assert.ok(events[0].endSecond > events[0].startSecond);
  assert.equal(YAMNET_WINDOW_SAMPLES, 15_600);
});

test("bundled YAMNet runs locally and returns the expected sound-class scores", async () => {
  const directory = join(process.cwd(), "public", "models", "yamnet");
  const server = createServer(async (request, response) => {
    try {
      const file = basename(
        new URL(request.url ?? "/", "http://localhost").pathname,
      );
      const data = await readFile(join(directory, file));
      response.setHeader(
        "Content-Type",
        file.endsWith(".json")
          ? "application/json"
          : "application/octet-stream",
      );
      response.end(data);
    } catch {
      response.statusCode = 404;
      response.end();
    }
  });
  server.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  try {
    const tf = await import("@tensorflow/tfjs");
    await tf.setBackend("cpu");
    await tf.ready();
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const model = await tf.loadGraphModel(
      `http://127.0.0.1:${address.port}/model.json`,
    );
    const input = tf.zeros([YAMNET_WINDOW_SAMPLES]);
    const output = model.execute(input, ["Identity"]);
    const scores = Array.isArray(output) ? output[0] : output;
    assert.ok(scores);
    assert.deepEqual(scores.shape, [1, 521]);
    const values = await scores.data();
    const labels = JSON.parse(
      await readFile(join(directory, "labels.json"), "utf8"),
    ) as string[];
    const snoring = labels.indexOf("Snoring");
    assert.ok(snoring >= 0);
    assert.ok(values.every(Number.isFinite));
    assert.ok(values[snoring] < YAMNET_SCORE_THRESHOLD);
    input.dispose();
    if (Array.isArray(output)) output.forEach((tensor) => tensor.dispose());
    else output.dispose();
    model.dispose();
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("bundled YAMNet files match their pinned SHA-256 provenance", async () => {
  const directory = join(process.cwd(), "public", "models", "yamnet");
  const provenance = JSON.parse(
    await readFile(join(directory, "provenance.json"), "utf8"),
  ) as { files: Record<string, { sha256: string }> };
  for (const [file, expected] of Object.entries(provenance.files)) {
    const data = await readFile(join(directory, file));
    const actual = createHash("sha256").update(data).digest("hex");
    assert.equal(actual, expected.sha256, `${file} must match provenance`);
  }
});
