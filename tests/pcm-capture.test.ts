import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import test from "node:test";

test("PCM worklet downmixes stereo by the same channel mean used by training", async () => {
  let Processor!: new () => {
    process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
    port: { messages: Float32Array[] };
  };
  const source = await readFile("public/audio-worklets/pcm-capture.js", "utf8");
  runInNewContext(source, {
    AudioWorkletProcessor: class {
      port = {
        messages: [] as Float32Array[],
        postMessage(message: Float32Array) {
          this.messages.push(message);
        },
      };
    },
    registerProcessor: (_name: string, constructor: typeof Processor) => {
      Processor = constructor;
    },
  });
  const processor = new Processor();
  const left = new Float32Array(2048).fill(0.6);
  const right = new Float32Array(2048).fill(-0.2);
  assert.equal(processor.process([[left, right]], [[]]), true);
  assert.equal(processor.port.messages.length, 1);
  const mono = processor.port.messages[0];
  assert.equal(mono.length, 2048);
  assert.ok(mono.every((sample) => Math.abs(sample - 0.2) < 1e-7));
});

test("PCM worklet keeps mono samples exact across arbitrary input block boundaries", async () => {
  let Processor!: new () => {
    process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
    port: { messages: Float32Array[] };
  };
  const source = await readFile("public/audio-worklets/pcm-capture.js", "utf8");
  runInNewContext(source, {
    AudioWorkletProcessor: class {
      port = {
        messages: [] as Float32Array[],
        postMessage(message: Float32Array) {
          this.messages.push(message);
        },
      };
    },
    registerProcessor: (_name: string, constructor: typeof Processor) => {
      Processor = constructor;
    },
  });
  const processor = new Processor();
  const samples = Float32Array.from(
    { length: 2048 },
    (_, index) => index / 4096,
  );
  processor.process([[samples.slice(0, 1000)]], [[]]);
  processor.process([[samples.slice(1000)]], [[]]);
  assert.equal(processor.port.messages.length, 1);
  assert.deepEqual(Array.from(processor.port.messages[0]), Array.from(samples));
});
