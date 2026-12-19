class HrapanetPcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunkSize = 2048;
    this.buffer = new Float32Array(this.chunkSize);
    this.offset = 0;
  }

  process(inputs, outputs) {
    const input = inputs[0]?.[0];
    const output = outputs[0]?.[0];
    if (output) output.fill(0);
    if (input?.length) {
      let sourceOffset = 0;
      while (sourceOffset < input.length) {
        const count = Math.min(
          input.length - sourceOffset,
          this.chunkSize - this.offset,
        );
        this.buffer.set(
          input.subarray(sourceOffset, sourceOffset + count),
          this.offset,
        );
        this.offset += count;
        sourceOffset += count;
        if (this.offset === this.chunkSize) {
          const chunk = this.buffer;
          this.port.postMessage(chunk, [chunk.buffer]);
          this.buffer = new Float32Array(this.chunkSize);
          this.offset = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor("hrapanet-pcm-capture", HrapanetPcmCapture);
