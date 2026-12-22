// All audio is synthesized with WebAudio at runtime: no audio files, no licensing issues.
// v1.2: the old 3-note arpeggio loop is replaced by a 32-bar (≈68 s) multi-track sequence —
// pad chords, a walking bass line, a pentatonic lead with echo, drums, and a boss layer that
// switches on with the `intense` flag — plus a normalized SFX mix so merge/fusion/prism hits
// sit at the same level. Everything still follows the SDK mute setting through master/musicBus.
type Snd = 'lucky' | 'unlock' | 'reroll' | 'fire' | 'boom' | 'beam' | 'zap' | 'pool' | 'laser' | 'void' | 'merge' | 'fusion' | 'prism' | 'summon' | 'kill'
  | 'coin' | 'core' | 'boss' | 'wave' | 'click' | 'invalid' | 'card' | 'over' | 'revive' | 'execute'
  // v1.8 roulette tick, lucky fanfare, hidden jackpot, merge combo (pitch rises with the chain), new color, boss slain, rank up, counter
  | 'tick' | 'fanfare' | 'jackpot' | 'combo' | 'newcol' | 'slain' | 'rankup' | 'counter';

class AudioSys {
  ctx: AudioContext | null = null;
  master!: GainNode;
  sfxBus!: GainNode;
  musicBus!: GainNode;
  /** echo send for the lead so the loop has space (music only, never the SFX) */
  private leadBus!: GainNode;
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
      comp.threshold.value = -16; comp.ratio.value = 4; comp.knee.value = 12; comp.attack.value = 0.004; comp.release.value = 0.18;
      this.master.connect(comp); comp.connect(this.ctx.destination);
      this.sfxBus = this.ctx.createGain(); this.sfxBus.gain.value = 0.55; this.sfxBus.connect(this.master);
      this.musicBus = this.ctx.createGain(); this.musicBus.gain.value = 0.20; this.musicBus.connect(this.master);
      // music tone shaping: a gentle low-pass keeps the square/saw layers from sounding harsh,
      // a short feedback delay gives the lead a sense of space
      const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 7200; lp.Q.value = 0.4;
      lp.connect(this.musicBus);
      this.leadBus = this.ctx.createGain(); this.leadBus.gain.value = 0.9; this.leadBus.connect(lp);
      const dl = this.ctx.createDelay(1.0); dl.delayTime.value = 0.265;
      const fb = this.ctx.createGain(); fb.gain.value = 0.26;
      const wet = this.ctx.createGain(); wet.gain.value = 0.32;
      dl.connect(fb); fb.connect(dl); dl.connect(wet); wet.connect(lp);
      const send = this.ctx.createGain(); send.gain.value = 0.5; send.connect(dl);
      this.leadBus.connect(send);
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
    this.musicBus.gain.setTargetAtTime(this.musicOn ? 0.20 : 0, now, 0.1);
  }
  get muted() { return this.sdkMute || (!this.sfxOn && !this.musicOn); }

  private env(g: GainNode, t: number, a: number, peak: number, dec: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
  }
  private osc(type: OscillatorType, f0: number, f1: number, dur: number, vol: number, t0 = 0, dest?: AudioNode, attack = 0.005) {
    const c = this.ctx!; const t = c.currentTime + t0;
    const o = c.createOscillator(); const g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    this.env(g, t, attack, vol, dur);
    o.connect(g); g.connect(dest || this.sfxBus);
    o.start(t); o.stop(t + dur + 0.05);
    this.voices++; o.onended = () => { this.voices--; };
  }
  private noise(dur: number, vol: number, freq: number, q = 1, type: BiquadFilterType = 'lowpass', t0 = 0, sweepTo = 0, dest?: AudioNode) {
    const c = this.ctx!; const t = c.currentTime + t0;
    const s = c.createBufferSource(); s.buffer = this.noiseBuf;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    const g = c.createGain(); this.env(g, t, 0.004, vol, dur);
    s.connect(f); f.connect(g); g.connect(dest || this.sfxBus);
    s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
    this.voices++; s.onended = () => { this.voices--; };
  }

  play(name: Snd, p = 0) {
    if (!this.ctx || !this.sfxOn || this.ctx.state !== 'running') return;
    const now = performance.now();
    const gap: Partial<Record<Snd, number>> = { tick: 40, fire: 70, boom: 60, beam: 70, zap: 70, pool: 120, kill: 45, coin: 60, laser: 150, void: 120, execute: 80 };
    if (now - (this.last[name] || 0) < (gap[name] ?? 30)) return;
    if (this.voices > 46 && !['merge', 'fusion', 'prism', 'lucky', 'unlock', 'boss', 'over', 'wave', 'fanfare', 'jackpot', 'slain', 'rankup', 'combo', 'newcol', 'counter'].includes(name)) return;
    this.last[name] = now;
    const r = 1 + (Math.random() - 0.5) * 0.08;
    // levels are intentionally flat: combat chips stay quiet, the reward sounds (merge/fusion/prism)
    // and the boss/wave cues are the loudest things in the mix.
    switch (name) {
      case 'fire': this.noise(0.12, 0.10, 1800 * r, 1, 'bandpass', 0, 600); break;
      case 'boom': this.noise(0.26, 0.24, 900 * r, 0.7, 'lowpass', 0, 120); this.osc('sine', 120 * r, 45, 0.24, 0.30); break;
      case 'beam': this.osc('sawtooth', 1400 * r, 500, 0.16, 0.05); this.osc('sine', 880 * r, 660, 0.16, 0.07); break;
      case 'zap': this.osc('square', 1800 * r, 300, 0.09, 0.04); this.noise(0.07, 0.07, 4000, 2, 'highpass'); break;
      case 'pool': this.osc('sine', 300 * r, 700, 0.12, 0.09); this.osc('sine', 420 * r, 900, 0.1, 0.06, 0.06); break;
      case 'laser': this.osc('sine', 1320, 1320, 0.35, 0.08); this.osc('triangle', 1980, 1760, 0.35, 0.05); this.noise(0.3, 0.06, 6000, 1, 'highpass'); break;
      case 'void': this.osc('sine', 220 * r, 55, 0.45, 0.20); this.osc('sawtooth', 110 * r, 40, 0.4, 0.04); break;
      case 'execute': this.osc('sawtooth', 160 * r, 60, 0.2, 0.11); this.noise(0.15, 0.13, 500, 1, 'lowpass'); break;
      case 'merge': {
        // reward chime: the tier sets the root, an octave sparkle closes it
        const base = 523.25 * Math.pow(2, (p - 1) / 6);
        [0, 4, 7, 12].forEach((s, i) => this.osc('triangle', base * Math.pow(2, s / 12), base * Math.pow(2, s / 12), 0.2, 0.16, i * 0.045));
        this.osc('sine', base * 4, base * 4, 0.28, 0.05, 0.16);
        this.noise(0.2, 0.05, 7000, 1, 'highpass', 0.1);
        break;
      }
      case 'fusion':
        [0, 3, 7, 10, 14].forEach((s, i) => this.osc('triangle', 392 * Math.pow(2, s / 12), 392 * Math.pow(2, s / 12), 0.32, 0.15, i * 0.055));
        this.osc('sine', 98, 98, 0.3, 0.16);
        break;
      case 'prism':
        [0, 4, 7, 11, 14, 19].forEach((s, i) => { this.osc('sine', 330 * Math.pow(2, s / 12), 330 * Math.pow(2, s / 12), 0.9, 0.13, i * 0.06); this.osc('triangle', 660 * Math.pow(2, s / 12), 660 * Math.pow(2, s / 12), 0.6, 0.05, i * 0.06); });
        this.osc('sine', 80, 40, 0.6, 0.24);
        this.noise(0.5, 0.06, 5000, 1, 'highpass', 0.1);
        break;
      // v1.3: Lucky Merge (rising golden arpeggio + shimmer), tile unlock (latch + chime), market reroll (shuffle)
      case 'lucky':
        [0, 4, 7, 12, 16, 19, 24].forEach((s, i) => this.osc('triangle', 523.25 * Math.pow(2, s / 12), 523.25 * Math.pow(2, s / 12), 0.25, 0.13, i * 0.05));
        this.osc('sine', 2093, 2093, 0.5, 0.05, 0.3);
        this.noise(0.45, 0.07, 8000, 1, 'highpass', 0.15);
        break;
      case 'unlock':
        this.noise(0.06, 0.18, 2500, 3, 'bandpass'); this.osc('square', 220, 180, 0.06, 0.06);
        [0, 7, 12].forEach((s, i) => this.osc('sine', 660 * Math.pow(2, s / 12), 660 * Math.pow(2, s / 12), 0.3, 0.11, 0.08 + i * 0.06));
        break;
      case 'reroll':
        for (let i = 0; i < 4; i++) this.osc('triangle', 700 + i * 160, 900 + i * 160, 0.05, 0.06, i * 0.04);
        break;
      case 'summon': this.osc('sine', 520 * r, 980, 0.12, 0.16); this.osc('triangle', 780 * r, 1300, 0.1, 0.06, 0.03); break;
      case 'kill': this.osc('triangle', 660 * r * (1 + Math.random() * 0.3), 200, 0.09, 0.07); break;
      case 'coin': this.osc('square', 1318, 1318, 0.06, 0.035); this.osc('square', 1760, 1760, 0.12, 0.035, 0.05); break;
      case 'core': this.osc('sine', 90, 35, 0.4, 0.42); this.noise(0.3, 0.20, 400, 1, 'lowpass'); break;
      case 'boss': this.osc('sawtooth', 70, 50, 1.2, 0.18); this.osc('sawtooth', 73, 52, 1.2, 0.14); this.noise(1.0, 0.11, 300, 1, 'lowpass', 0, 80); break;
      case 'wave': this.osc('triangle', 392, 392, 0.18, 0.14); this.osc('triangle', 587, 587, 0.3, 0.14, 0.16); break;
      case 'click': this.osc('sine', 900, 700, 0.05, 0.07); break;
      case 'invalid': this.osc('square', 140, 110, 0.12, 0.05); break;
      case 'card': [0, 7, 12].forEach((s, i) => this.osc('sine', 880 * Math.pow(2, s / 12), 880 * Math.pow(2, s / 12), 0.2, 0.09, i * 0.04)); break;
      case 'over': [0, -3, -7, -12].forEach((s, i) => this.osc('triangle', 330 * Math.pow(2, s / 12), 330 * Math.pow(2, s / 12), 0.35, 0.14, i * 0.16)); break;
      case 'revive': [0, 4, 7, 12, 16].forEach((s, i) => this.osc('sine', 262 * Math.pow(2, s / 12), 262 * Math.pow(2, s / 12), 0.4, 0.13, i * 0.07)); break;
      // ---- v1.8 ----
      case 'tick': this.osc('square', 1500 + p * 40, 1400, 0.03, 0.03); break;
      case 'fanfare': // rising fanfare: brass-ish triad stabs, then a held major chord with shimmer
        [0, 4, 7].forEach((s, i) => this.osc('sawtooth', 392 * Math.pow(2, s / 12), 392 * Math.pow(2, s / 12), 0.12, 0.05, i * 0.07));
        [0, 4, 7, 12].forEach(s => this.osc('triangle', 523.25 * Math.pow(2, s / 12), 523.25 * Math.pow(2, s / 12), 0.7, 0.1, 0.24));
        [12, 16, 19, 24].forEach((s, i) => this.osc('sine', 523.25 * Math.pow(2, s / 12), 523.25 * Math.pow(2, s / 12), 0.3, 0.06, 0.26 + i * 0.05));
        this.noise(0.6, 0.06, 8000, 1, 'highpass', 0.24);
        break;
      case 'jackpot': // slot-machine jackpot: fast bell run + low boom + sparkle
        for (let i = 0; i < 10; i++) this.osc('triangle', 660 * Math.pow(2, (i % 5) * 3 / 12 + Math.floor(i / 5)), 660, 0.12, 0.08, i * 0.045);
        this.osc('sine', 110, 40, 0.7, 0.26, 0.05);
        [0, 4, 7, 11, 14].forEach((s, i) => this.osc('sine', 880 * Math.pow(2, s / 12), 880 * Math.pow(2, s / 12), 0.9, 0.06, 0.45 + i * 0.04));
        this.noise(0.8, 0.07, 9000, 1, 'highpass', 0.4);
        break;
      case 'combo': { // a rising scale: every chained merge is one step higher
        const st = [0, 2, 4, 7, 9, 12, 14, 16][Math.max(0, Math.min(7, p - 2))];
        [0, 4, 7].forEach((s, i) => this.osc('square', 523.25 * Math.pow(2, (st + s) / 12), 523.25 * Math.pow(2, (st + s) / 12), 0.1, 0.05, i * 0.035));
        this.osc('sine', 1046.5 * Math.pow(2, st / 12), 1046.5 * Math.pow(2, st / 12), 0.25, 0.06, 0.1);
        break;
      }
      case 'newcol':
        this.osc('sine', 196, 392, 0.5, 0.12);
        [0, 7, 12, 19].forEach((s, i) => this.osc('triangle', 587 * Math.pow(2, s / 12), 587 * Math.pow(2, s / 12), 0.45, 0.09, 0.1 + i * 0.07));
        this.noise(0.5, 0.05, 6000, 1, 'highpass', 0.1);
        break;
      case 'slain':
        this.osc('sine', 70, 30, 0.9, 0.34); this.noise(0.6, 0.18, 700, 0.8, 'lowpass', 0, 90);
        [0, 4, 7, 12, 16, 19].forEach((s, i) => this.osc('triangle', 392 * Math.pow(2, s / 12), 392 * Math.pow(2, s / 12), 0.5, 0.11, 0.25 + i * 0.06));
        for (let i = 0; i < 6; i++) this.osc('square', 1318 + i * 220, 1318 + i * 220, 0.05, 0.025, 0.5 + i * 0.06);
        break;
      case 'rankup':
        [0, 5, 9, 12, 17].forEach((s, i) => this.osc('triangle', 659 * Math.pow(2, s / 12), 659 * Math.pow(2, s / 12), 0.16, 0.1, i * 0.05));
        this.osc('sine', 1318, 2637, 0.3, 0.05, 0.22);
        break;
      case 'counter':
        this.osc('sawtooth', 220, 880, 0.25, 0.07); this.noise(0.3, 0.12, 2000, 1, 'bandpass', 0, 6000);
        [0, 7, 12].forEach((s, i) => this.osc('square', 440 * Math.pow(2, s / 12), 440 * Math.pow(2, s / 12), 0.12, 0.05, 0.15 + i * 0.05));
        break;
    }
  }

  // ---------------------------------------------------------------- music
  //
  // 32 bars of 4/4 at 108 bpm (118 while a boss is up) ≈ 68 s before it repeats.
  // Four 8-bar sections: A (pad + bass), B (lead enters), C (build, octave lead), D (full + fill).
  // The boss layer adds a 16th-note saw bass, brass stabs and a busier hat pattern on top.
  // Progression: Am – F – C – G – Am – Dm – E – Am (i – VI – III – VII – i – iv – V – i in A minor).
  private static PROG: number[][] = [
    [57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62],
    [57, 60, 64], [50, 53, 57], [52, 56, 59], [57, 60, 64],
  ];
  /** lead: semitone offsets from A4 (69) per 16th step; -1 = rest. One line per bar, 8 bars. */
  private static LEAD: number[][] = [
    [12, -1, -1, 10, -1, 7, -1, -1, 10, -1, 12, -1, 15, -1, 12, -1],
    [7, -1, 10, -1, 12, -1, -1, 7, -1, -1, 5, -1, 7, -1, -1, -1],
    [3, -1, 7, -1, 10, -1, 12, -1, 10, -1, 7, -1, 3, -1, -1, -1],
    [7, -1, -1, 12, -1, -1, 10, -1, 7, -1, 5, -1, 7, -1, -1, -1],
    [15, -1, 12, -1, 10, -1, 12, -1, -1, 10, -1, 7, -1, 10, -1, -1],
    [5, -1, 7, -1, 10, -1, -1, 12, -1, 10, -1, 7, -1, 5, -1, -1],
    [4, -1, 7, -1, 11, -1, 12, -1, 11, -1, 7, -1, 4, -1, -1, -1],
    [12, -1, -1, 10, -1, 7, -1, 10, 12, -1, 15, -1, 19, -1, -1, -1],
  ];
  private startMusic() {
    if (this.seqTimer) return;
    this.nextNote = this.ctx!.currentTime + 0.12;
    this.step = 0;
    this.seqTimer = window.setInterval(() => this.schedule(), 80);
  }
  private schedule() {
    const c = this.ctx; if (!c || c.state !== 'running') return;
    const mf = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
    while (this.nextNote < c.currentTime + 0.28) {
      const bpm = this.intense ? 118 : 108;
      const st = 60 / bpm / 4;                // one 16th note
      const t0 = this.nextNote - c.currentTime;
      const bar = Math.floor(this.step / 16) % 32;
      const s = this.step % 16;
      const sec = Math.floor(bar / 8);        // 0..3
      const ch = AudioSys.PROG[bar % 8];
      const root = ch[0];
      // pad: one chord per bar, slow attack
      if (s === 0) {
        ch.forEach((m, i) => this.osc('triangle', mf(m), mf(m), st * 15, 0.035 + 0.004 * i, t0, this.musicBus, 0.09));
        this.osc('sine', mf(root + 12), mf(root + 12), st * 15, 0.022, t0, this.musicBus, 0.12);
      }
      // bass: root on the beat, fifth/octave on the off-beat, walking into the next bar
      if (s % 4 === 0) this.osc('sine', mf(root - 12), mf(root - 12), st * 3.1, 0.30, t0, this.musicBus, 0.008);
      if (s === 6) this.osc('sine', mf(root - 5), mf(root - 5), st * 1.6, 0.16, t0, this.musicBus, 0.006);
      if (s === 10) this.osc('sine', mf(root), mf(root), st * 1.6, 0.14, t0, this.musicBus, 0.006);
      if (s === 14) this.osc('sine', mf(root - 12), mf(root - 12), st * 1.4, 0.18, t0, this.musicBus, 0.006);
      // drums: kick 1 & 3, snare-ish 2 & 4, hats on 8ths (16ths in the second half of the loop)
      if (s === 0 || s === 8) this.osc('sine', 120, 46, st * 3.4, 0.26, t0, this.musicBus, 0.004);
      if (s === 4 || s === 12) this.noise(st * 2.6, 0.05, 2400, 1.1, 'bandpass', t0, 0, this.musicBus);
      if (s % 2 === 0 && (sec >= 1 || this.intense)) this.noise(st * 0.7, 0.020, 8200, 1, 'highpass', t0, 0, this.musicBus);
      // lead from section B on; section C lifts it an octave
      if (sec >= 1) {
        const n = AudioSys.LEAD[bar % 8][s];
        if (n >= 0) {
          const oct = sec === 2 ? 12 : 0;
          const dur = st * (s % 4 === 0 ? 5 : 2.4);
          this.osc('triangle', mf(69 + n + oct), mf(69 + n + oct), dur, 0.085, t0, this.leadBus, 0.012);
          this.osc('sine', mf(69 + n + oct), mf(69 + n + oct), dur * 0.9, 0.05, t0, this.leadBus, 0.012);
        }
      }
      // section D: a soft 16th arpeggio on the chord tones keeps the loop moving
      if (sec === 3 && s % 2 === 1) {
        const m = ch[(s >> 1) % ch.length] + 12;
        this.osc('sine', mf(m), mf(m), st * 1.8, 0.035, t0, this.leadBus, 0.004);
      }
      // ---------------- boss layer ----------------
      if (this.intense) {
        // driving 16th saw bass an octave down
        if (s % 2 === 0) this.osc('sawtooth', mf(root - 24 + (s % 8 === 6 ? 7 : 0)), mf(root - 24), st * 1.7, 0.10, t0, this.musicBus, 0.004);
        // brass stabs on the first beat of every other bar
        if (s === 0 && bar % 2 === 0) ch.forEach(m => this.osc('sawtooth', mf(m + 12), mf(m + 12), st * 2.2, 0.045, t0, this.musicBus, 0.006));
        // tension tick and a busier hat
        if (s % 2 === 1) this.noise(st * 0.6, 0.022, 9000, 1, 'highpass', t0, 0, this.musicBus);
        if (s === 15) this.noise(st * 2.2, 0.05, 1600, 0.9, 'bandpass', t0, 0, this.musicBus);
      }
      this.nextNote += st; this.step++;
    }
  }
}
export const AUDIO = new AudioSys();
