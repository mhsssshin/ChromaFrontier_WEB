// All audio is synthesized with WebAudio at runtime: no audio files, no licensing issues.
type Snd = 'fire' | 'boom' | 'beam' | 'zap' | 'pool' | 'laser' | 'void' | 'merge' | 'fusion' | 'prism' | 'summon' | 'kill'
  | 'coin' | 'core' | 'boss' | 'wave' | 'click' | 'invalid' | 'card' | 'over' | 'revive' | 'execute';

class AudioSys {
  ctx: AudioContext | null = null;
  master!: GainNode;
  sfxBus!: GainNode;
  musicBus!: GainNode;
  noiseBuf!: AudioBuffer;
  sdkMute = false; adMute = false; hidden = false;
  sfxOn = true; musicOn = true;
  intense = false;
  private last: Record<string, number> = {};
  private voices = 0;
  private seqTimer = 0;
  private nextNote = 0;
  private step = 0;

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14; comp.ratio.value = 4;
      this.master.connect(comp); comp.connect(this.ctx.destination);
      this.sfxBus = this.ctx.createGain(); this.sfxBus.gain.value = 0.55; this.sfxBus.connect(this.master);
      this.musicBus = this.ctx.createGain(); this.musicBus.gain.value = 0.16; this.musicBus.connect(this.master);
      const len = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.apply();
      this.startMusic();
    }
    if (this.ctx.state === 'suspended' && !this.hidden) this.ctx.resume().catch(() => { });
  }
  apply() {
    if (!this.ctx) return;
    const silent = this.sdkMute || this.adMute || this.hidden;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(silent ? 0 : 1, now, 0.03);
    this.sfxBus.gain.setTargetAtTime(this.sfxOn ? 0.55 : 0, now, 0.03);
    this.musicBus.gain.setTargetAtTime(this.musicOn ? 0.16 : 0, now, 0.1);
  }
  get muted() { return this.sdkMute || (!this.sfxOn && !this.musicOn); }

  private env(g: GainNode, t: number, a: number, peak: number, dec: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
  }
  private osc(type: OscillatorType, f0: number, f1: number, dur: number, vol: number, t0 = 0, dest?: AudioNode) {
    const c = this.ctx!; const t = c.currentTime + t0;
    const o = c.createOscillator(); const g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    this.env(g, t, 0.005, vol, dur);
    o.connect(g); g.connect(dest || this.sfxBus);
    o.start(t); o.stop(t + dur + 0.05);
    this.voices++; o.onended = () => { this.voices--; };
  }
  private noise(dur: number, vol: number, freq: number, q = 1, type: BiquadFilterType = 'lowpass', t0 = 0, sweepTo = 0) {
    const c = this.ctx!; const t = c.currentTime + t0;
    const s = c.createBufferSource(); s.buffer = this.noiseBuf;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    const g = c.createGain(); this.env(g, t, 0.004, vol, dur);
    s.connect(f); f.connect(g); g.connect(this.sfxBus);
    s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
    this.voices++; s.onended = () => { this.voices--; };
  }

  play(name: Snd, p = 0) {
    if (!this.ctx || !this.sfxOn || this.ctx.state !== 'running') return;
    const now = performance.now();
    const gap: Partial<Record<Snd, number>> = { fire: 70, boom: 60, beam: 70, zap: 70, pool: 120, kill: 35, coin: 60, laser: 150, void: 120, execute: 80 };
    if (now - (this.last[name] || 0) < (gap[name] ?? 30)) return;
    if (this.voices > 40 && !['merge', 'fusion', 'prism', 'boss', 'over', 'wave'].includes(name)) return;
    this.last[name] = now;
    const r = 1 + (Math.random() - 0.5) * 0.08;
    switch (name) {
      case 'fire': this.noise(0.12, 0.12, 1800 * r, 1, 'bandpass', 0, 600); break;
      case 'boom': this.noise(0.28, 0.32, 900 * r, 0.7, 'lowpass', 0, 120); this.osc('sine', 120 * r, 45, 0.25, 0.4); break;
      case 'beam': this.osc('sawtooth', 1400 * r, 500, 0.16, 0.06); this.osc('sine', 880 * r, 660, 0.16, 0.08); break;
      case 'zap': this.osc('square', 1800 * r, 300, 0.09, 0.05); this.noise(0.07, 0.08, 4000, 2, 'highpass'); break;
      case 'pool': this.osc('sine', 300 * r, 700, 0.12, 0.1); this.osc('sine', 420 * r, 900, 0.1, 0.07, 0.06); break;
      case 'laser': this.osc('sine', 1320, 1320, 0.35, 0.08); this.osc('triangle', 1980, 1760, 0.35, 0.05); this.noise(0.3, 0.06, 6000, 1, 'highpass'); break;
      case 'void': this.osc('sine', 220 * r, 55, 0.45, 0.22); this.osc('sawtooth', 110 * r, 40, 0.4, 0.04); break;
      case 'execute': this.osc('sawtooth', 160 * r, 60, 0.2, 0.12); this.noise(0.15, 0.15, 500, 1, 'lowpass'); break;
      case 'merge': {
        const base = 440 * Math.pow(2, (p - 1) / 6);
        [0, 4, 7, 12].forEach((s, i) => this.osc('triangle', base * Math.pow(2, s / 12), base * Math.pow(2, s / 12), 0.18, 0.16, i * 0.045));
        this.noise(0.25, 0.08, 7000, 1, 'highpass', 0.12);
        break;
      }
      case 'fusion': [0, 3, 7, 10, 14].forEach((s, i) => this.osc('triangle', 392 * Math.pow(2, s / 12), 392 * Math.pow(2, s / 12), 0.3, 0.13, i * 0.05)); break;
      case 'prism':
        [0, 4, 7, 11, 14, 19].forEach((s, i) => { this.osc('sine', 330 * Math.pow(2, s / 12), 330 * Math.pow(2, s / 12), 0.9, 0.12, i * 0.06); this.osc('triangle', 660 * Math.pow(2, s / 12), 660 * Math.pow(2, s / 12), 0.6, 0.05, i * 0.06); });
        this.osc('sine', 80, 40, 0.6, 0.35);
        break;
      case 'summon': this.osc('sine', 520 * r, 980, 0.12, 0.18); this.osc('triangle', 780 * r, 1300, 0.1, 0.06, 0.03); break;
      case 'kill': this.osc('triangle', 660 * r * (1 + Math.random() * 0.3), 200, 0.09, 0.09); break;
      case 'coin': this.osc('square', 1318, 1318, 0.06, 0.04); this.osc('square', 1760, 1760, 0.12, 0.04, 0.05); break;
      case 'core': this.osc('sine', 90, 35, 0.4, 0.5); this.noise(0.3, 0.25, 400, 1, 'lowpass'); break;
      case 'boss': this.osc('sawtooth', 70, 50, 1.2, 0.18); this.osc('sawtooth', 73, 52, 1.2, 0.14); this.noise(1.0, 0.12, 300, 1, 'lowpass', 0, 80); break;
      case 'wave': this.osc('triangle', 392, 392, 0.18, 0.14); this.osc('triangle', 587, 587, 0.3, 0.14, 0.16); break;
      case 'click': this.osc('sine', 900, 700, 0.05, 0.08); break;
      case 'invalid': this.osc('square', 140, 110, 0.12, 0.06); break;
      case 'card': [0, 7, 12].forEach((s, i) => this.osc('sine', 880 * Math.pow(2, s / 12), 880 * Math.pow(2, s / 12), 0.2, 0.09, i * 0.04)); break;
      case 'over': [0, -3, -7, -12].forEach((s, i) => this.osc('triangle', 330 * Math.pow(2, s / 12), 330 * Math.pow(2, s / 12), 0.35, 0.15, i * 0.16)); break;
      case 'revive': [0, 4, 7, 12, 16].forEach((s, i) => this.osc('sine', 262 * Math.pow(2, s / 12), 262 * Math.pow(2, s / 12), 0.4, 0.14, i * 0.07)); break;
    }
  }

  // ---- tiny generative music loop (A minor pentatonic) ----
  private startMusic() {
    if (this.seqTimer) return;
    this.nextNote = this.ctx!.currentTime + 0.1;
    this.seqTimer = window.setInterval(() => this.schedule(), 90);
  }
  private schedule() {
    const c = this.ctx; if (!c || c.state !== 'running') return;
    const bpm = this.intense ? 124 : 104;
    const spb = 60 / bpm / 2; // eighth notes
    const prog = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]; // Am F C G
    const pent = [0, 3, 5, 7, 10];
    while (this.nextNote < c.currentTime + 0.3) {
      const t0 = this.nextNote - c.currentTime;
      const bar = Math.floor(this.step / 8) % 4, s = this.step % 8;
      const ch = prog[bar];
      const mf = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
      if (s === 0) ch.forEach(m => this.osc('triangle', mf(m), mf(m), spb * 7.5, 0.05, t0, this.musicBus));
      if (s % 4 === 0) this.osc('sine', mf(ch[0] - 24), mf(ch[0] - 24), spb * 3, 0.32, t0, this.musicBus);
      if (s % 2 === 1 || this.intense) {
        const n = 69 + pent[(this.step * 3 + bar) % 5] + (s > 4 ? 12 : 0);
        this.osc('sine', mf(n), mf(n), spb * 0.9, 0.06, t0, this.musicBus);
      }
      if (this.intense && s % 2 === 0) {
        const src = c.createBufferSource(); src.buffer = this.noiseBuf;
        const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000;
        const g = c.createGain(); const tt = c.currentTime + t0; this.env(g, tt, 0.002, 0.08, 0.04);
        src.connect(f); f.connect(g); g.connect(this.musicBus); src.start(tt); src.stop(tt + 0.08);
      }
      this.nextNote += spb; this.step++;
    }
  }
}
export const AUDIO = new AudioSys();
