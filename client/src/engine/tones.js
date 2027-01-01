// Short confirmation tones, synthesised locally and never transmitted.
// Each step: [frequency Hz, start s, duration s]
const TONES = {
  go: [[880, 0, 0.05]],
  over: [[660, 0, 0.05], [440, 0.06, 0.07]],
  busy: [[300, 0, 0.12], [300, 0.18, 0.12]],
};

export function playTone(ctx, destination, name) {
  for (const [frequency, start, duration] of TONES[name]) {
    const t = ctx.currentTime + start;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.frequency.value = frequency;
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.12, t + 0.005);
    env.gain.setValueAtTime(0.12, t + duration - 0.01);
    env.gain.linearRampToValueAtTime(0, t + duration);
    osc.connect(env).connect(destination);
    osc.start(t);
    osc.stop(t + duration);
  }
}
