/**
 * Procedural cave soundscape. Every sound is synthesised with Web Audio from
 * noise buffers and oscillators, so the underground adds no downloaded assets.
 *
 * The module is presentation only: it reacts to movement, attacks and health
 * the cave server already reported. It never decides whether anything hit.
 */
export interface CaveAudioState {
  x: number; y: number; hp: number; moving: boolean;
  monsterDistance: number; level: number;
}
export interface CaveAudio {
  update(state: CaveAudioState, time: number): void;
  attack(): void;
  hurt(): void;
  toggle(): boolean;
  get muted(): boolean;
  dispose(): void;
}

const storageKey = 'agent-cave-audio-v1';

export function createCaveAudio(): CaveAudio {
  let muted = false;
  try { muted = localStorage.getItem(storageKey) === 'muted'; } catch { /* storage is optional */ }
  let context: AudioContext | null = null;
  let master: GainNode | null = null;
  let air: GainNode | null = null;
  let airFilter: BiquadFilterNode | null = null;
  let drone: GainNode | null = null;
  let unlocked = false;
  let disposed = false;
  let lastStep = 0, lastDrip = 0, lastCrackle = 0, lastGrowl = 0, lastHp: number | null = null;

  function noiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
    const samples = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < samples.length; i += 1) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.025 * white) / 1.025;
      samples[i] = last * 3.4;
    }
    return buffer;
  }

  function unlock(): void {
    if (unlocked || muted || disposed) return;
    if (!window.AudioContext) return;
    try {
      context = new AudioContext();
      const ctx = context;
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.9;
      master.connect(ctx.destination);
      // Cave air: a low, slowly breathing brown-noise bed.
      const source = ctx.createBufferSource();
      source.buffer = noiseBuffer(ctx, 3);
      source.loop = true;
      airFilter = ctx.createBiquadFilter();
      airFilter.type = 'lowpass';
      airFilter.frequency.value = 420;
      air = ctx.createGain();
      air.gain.value = 0.028;
      source.connect(airFilter).connect(air).connect(master);
      source.start();
      // A sub drone that only appears on deep floors.
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = 47;
      drone = ctx.createGain();
      drone.gain.value = 0;
      osc.connect(drone).connect(master);
      osc.start();
      unlocked = true;
      void ctx.resume().catch(() => {});
    } catch { context = null; }
  }

  const gesture = () => unlock();
  window.addEventListener('pointerdown', gesture, { capture: true });
  window.addEventListener('keydown', gesture, { capture: true });

  function burst(kind: 'step' | 'crackle' | 'swing', volume: number): void {
    if (!context || !master || muted || context.state !== 'running') return;
    const ctx = context, now = ctx.currentTime;
    const length = kind === 'swing' ? 0.22 : kind === 'step' ? 0.12 : 0.16;
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i += 1) samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = kind === 'step' ? 'lowpass' : kind === 'swing' ? 'bandpass' : 'highpass';
    filter.frequency.value = kind === 'step' ? 240 : kind === 'swing' ? 900 : 2600;
    if (kind === 'swing') filter.Q.value = 1.2;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + length);
    source.connect(filter).connect(gain).connect(master);
    source.start(now);
    source.stop(now + length);
  }

  function tone(frequency: number, end: number, volume: number, decay: number, type: OscillatorType = 'sine'): void {
    if (!context || !master || muted || context.state !== 'running') return;
    const ctx = context, now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, end), now + decay);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + decay);
    osc.connect(gain).connect(master);
    osc.start(now);
    osc.stop(now + decay + 0.02);
  }

  return {
    get muted() { return muted; },
    toggle() {
      muted = !muted;
      if (master) master.gain.setTargetAtTime(muted ? 0 : 0.9, context!.currentTime, 0.04);
      try { localStorage.setItem(storageKey, muted ? 'muted' : 'on'); } catch { /* storage is optional */ }
      if (!muted) unlock();
      return muted;
    },
    attack() {
      burst('swing', 0.045);
      if (Math.random() < 0.5) tone(220, 90, 0.02, 0.14, 'triangle');
    },
    hurt() {
      tone(120, 48, 0.07, 0.3, 'sawtooth');
      burst('step', 0.05);
    },
    update(state, time) {
      unlock();
      if (!context || context.state !== 'running') return;
      if (lastHp !== null && state.hp < lastHp) this.hurt();
      lastHp = state.hp;
      if (airFilter && air) {
        airFilter.frequency.setTargetAtTime(Math.max(260, 430 - state.level * 26), context.currentTime, 0.8);
        air.gain.setTargetAtTime(state.moving ? 0.034 : 0.028, context.currentTime, 0.5);
      }
      if (drone) drone.gain.setTargetAtTime(state.level >= 4 ? Math.min(0.03, 0.008 + state.level * 0.002) : 0, context.currentTime, 1.2);
      if (state.moving && time - lastStep > 420) { lastStep = time; burst('step', 0.028); tone(86, 44, 0.02, 0.1); }
      if (time - lastCrackle > 520 + Math.random() * 900) { lastCrackle = time; burst('crackle', 0.008); }
      if (time - lastDrip > 2400 + Math.random() * 3600) { lastDrip = time; tone(880 + Math.random() * 240, 280, 0.018, 0.22); }
      if (state.monsterDistance < 240 && time - lastGrowl > 2800 + Math.random() * 3600) {
        lastGrowl = time;
        const near = Math.max(0.15, 1 - state.monsterDistance / 240);
        tone(74 + Math.random() * 18, 52, 0.02 + near * 0.03, 0.55, 'sawtooth');
      }
    },
    dispose() {
      disposed = true;
      window.removeEventListener('pointerdown', gesture, { capture: true });
      window.removeEventListener('keydown', gesture, { capture: true });
      void context?.close().catch(() => {});
      context = null;
    },
  };
}
