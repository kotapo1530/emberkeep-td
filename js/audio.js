// Procedural Web Audio API Sound Synthesizer for Dark-Fantasy TD
class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.lastPlay = {};
  }

  unlock() {
    if (this.muted) return;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  canPlay(tag, minGapMs = 45) {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return false;
    const now = performance.now();
    if (this.lastPlay[tag] && now - this.lastPlay[tag] < minGapMs) return false;
    this.lastPlay[tag] = now;
    return true;
  }

  tone(freq, dur, type = 'sine', vol = 0.09, endFreq = null) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + dur);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.01);
  }

  noise(dur, vol = 0.08, cutoff = 1200) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, t);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(t);
  }

  playShot(type) {
    if (!this.canPlay(`shot_${type}`, 65)) return;
    if (type === 'ballista') {
      this.tone(540 + Math.random() * 90, 0.06, 'triangle', 0.045, 220);
    } else if (type === 'inferno') {
      this.noise(0.14, 0.06, 650);
      this.tone(160, 0.14, 'sawtooth', 0.04, 65);
    } else if (type === 'frost') {
      this.tone(1180 + Math.random() * 140, 0.09, 'sine', 0.04, 720);
    } else if (type === 'storm') {
      this.tone(820, 0.07, 'sawtooth', 0.038, 260);
      this.noise(0.06, 0.03, 2800);
    } else if (type === 'sanctuary') {
      this.tone(660, 0.11, 'sine', 0.04, 990);
    } else {
      this.tone(420, 0.07, 'triangle', 0.045, 190);
    }
  }

  playPlace() {
    if (!this.canPlay('place', 30)) return;
    this.tone(240, 0.09, 'triangle', 0.09, 360);
    setTimeout(() => this.tone(480, 0.11, 'sine', 0.07, 620), 45);
  }

  playUpgrade() {
    if (!this.canPlay('upg', 40)) return;
    [440, 554, 659, 880].forEach((f, i) => {
      setTimeout(() => this.tone(f, 0.14, 'triangle', 0.07), i * 50);
    });
  }

  playError() {
    if (!this.canPlay('err', 80)) return;
    this.tone(180, 0.12, 'sawtooth', 0.07, 110);
  }

  playKill() {
    if (!this.canPlay('kill', 55)) return;
    this.tone(320 + Math.random() * 80, 0.08, 'sine', 0.035, 680);
  }

  playSkill() {
    if (!this.canPlay('skill', 200)) return;
    this.noise(0.32, 0.13, 1400);
    this.tone(220, 0.35, 'sawtooth', 0.09, 75);
    setTimeout(() => this.tone(520, 0.25, 'triangle', 0.08, 1040), 70);
  }

  playDraft() {
    if (!this.canPlay('draft', 150)) return;
    [392, 494, 587, 784].forEach((f, i) => {
      setTimeout(() => this.tone(f, 0.22, 'sine', 0.07), i * 65);
    });
  }

  playBossHorn() {
    if (!this.canPlay('boss', 500)) return;
    this.tone(110, 0.65, 'sawtooth', 0.11, 82);
    setTimeout(() => this.tone(82, 0.75, 'sawtooth', 0.10, 65), 220);
  }

  playCampHit() {
    if (!this.canPlay('camphit', 120)) return;
    this.noise(0.18, 0.12, 500);
    this.tone(130, 0.2, 'sawtooth', 0.1, 55);
  }
}

export const sound = new SoundEngine();
