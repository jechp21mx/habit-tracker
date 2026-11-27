// Completion feedback: a soft chime and a short vibration.
let audioCtx: AudioContext | null = null;

export function chime() {
  try {
    audioCtx ??= new AudioContext();
    const t = audioCtx.currentTime;
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(880, t);
    o.frequency.exponentialRampToValueAtTime(1320, t + 0.08);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.06, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    o.connect(g).connect(audioCtx.destination);
    o.start(t);
    o.stop(t + 0.3);
  } catch {
    // audio not available
  }
}

export function haptic(enabled: boolean, pattern: number | number[]) {
  // Browsers only allow vibration after the user has interacted with the page
  if (enabled && navigator.userActivation?.hasBeenActive) navigator.vibrate?.(pattern);
}
