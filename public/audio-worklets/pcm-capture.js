class HrapanetPcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunkSize = 2048;
    this.buffer = new Float32Array(this.chunkSize);
    this.offset = 0;
  }

  process(inputs, outputs) {
    const channels = inputs[0];
    const output = outputs[0]?.[0];
    if (output) output.fill(0);
    if (channels?.length) {
      const frameCount = Math.min(...channels.map((channel) => channel.length));
      let sourceOffset = 0;
      while (sourceOffset < frameCount) {
        const count = Math.min(
          frameCount - sourceOffset,
          this.chunkSize - this.offset,
        );
        for (let frame = 0; frame < count; frame += 1) {
          let mono = 0;
          for (const channel of channels) mono += channel[sourceOffset + frame];
          this.buffer[this.offset + frame] = mono / channels.length;
        }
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
