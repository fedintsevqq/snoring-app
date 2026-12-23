class AcousticMotionCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.carrierHz = 18000;
    this.frameSize = 2048;
    this.frame = new Float32Array(this.frameSize);
    this.offset = 0;
    this.sampleIndex = 0;
    this.phaseStep = (2 * Math.PI * this.carrierHz) / sampleRate;
  }

  process(inputs, outputs) {
    const input = inputs[0]?.[0];
    const output = outputs[0]?.[0];
    if (output) output.fill(0);
    if (!input) return true;

    for (let i = 0; i < input.length; i += 1) {
      this.frame[this.offset++] = input[i];
      this.sampleIndex += 1;
      if (this.offset !== this.frameSize) continue;

      let real = 0;
      let imaginary = 0;
      for (let j = 0; j < this.frameSize; j += 1) {
        const phase = this.phaseStep * (this.sampleIndex - this.frameSize + j);
        const sample = this.frame[j];
        real += sample * Math.cos(phase);
        imaginary += sample * Math.sin(phase);
      }
      this.port.postMessage({
        amplitude: (2 * Math.hypot(real, imaginary)) / this.frameSize,
        phase: Math.atan2(imaginary, real),
      });
      this.offset = 0;
    }
    return true;
  }
}

registerProcessor("acoustic-motion-capture", AcousticMotionCapture);
