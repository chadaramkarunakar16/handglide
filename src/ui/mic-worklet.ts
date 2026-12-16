// Runs in the audio thread: turns the microphone's samples into 16-bit pieces of 100 ms.
declare const AudioWorkletProcessor: { new (): { port: MessagePort } };
declare function registerProcessor(name: string, processor: unknown): void;

class Pcm extends AudioWorkletProcessor {
  private out = new Int16Array(1600);
  private n = 0;

  process(inputs: Float32Array[][]): boolean {
    for (const sample of inputs[0]?.[0] ?? []) {
      this.out[this.n++] = Math.max(-1, Math.min(1, sample)) * 0x7fff;
      if (this.n === this.out.length) {
        const full = this.out.buffer;
        this.port.postMessage(full, [full]);
        this.out = new Int16Array(1600);
        this.n = 0;
      }
    }
    return true;
  }
}

registerProcessor("pcm", Pcm);
