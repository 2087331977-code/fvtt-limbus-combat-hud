export class LimbusSoundFX {
  constructor() { this.context = null; }
  getContext() {
    try {
      this.context ??= new (globalThis.AudioContext || globalThis.webkitAudioContext)();
      if (this.context.state === "suspended") this.context.resume().catch(() => {});
      return this.context;
    } catch { return null; }
  }
  tone(frequency, duration, volume, type = "triangle", delay = 0, endFrequency = null) {
    const ctx = this.getContext();
    if (!ctx || volume <= 0) return;
    try {
      const oscillator = ctx.createOscillator(), gain = ctx.createGain();
      const start = ctx.currentTime + delay;
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, start);
      if (endFrequency) oscillator.frequency.exponentialRampToValueAtTime(endFrequency, start + duration);
      gain.gain.setValueAtTime(Math.max(0.0001, volume), start);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      oscillator.connect(gain).connect(ctx.destination);
      oscillator.start(start); oscillator.stop(start + duration + 0.01);
    } catch { /* Browser audio policy may block playback. */ }
  }
  playTurnStart(volume = 0.45) {
    this.tone(1150, 0.045, volume * 0.12, "square");
    this.tone(145, 0.32, volume * 0.16, "triangle", 0.035, 72);
    this.tone(440, 0.16, volume * 0.07, "sine", 0.07, 290);
  }
  playDamageHit(tier = 1, volume = 0.45) {
    this.tone(820 + tier * 95, 0.055, volume * 0.13, "sawtooth", 0, 180);
    this.tone(100 + tier * 12, 0.18, volume * (0.13 + tier * 0.014), "triangle", 0.018, 52);
  }
  playEndTurn(volume = 0.45) {
    this.tone(670, 0.045, volume * 0.11, "square");
    this.tone(320, 0.09, volume * 0.09, "triangle", 0.065, 140);
  }
}
