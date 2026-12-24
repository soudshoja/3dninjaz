/** A short key click made in the browser, so there is no sound file to load. */
let ctx: AudioContext | null = null;

export function playClick() {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    const t = ctx.currentTime;
    const length = Math.floor(ctx.sampleRate * 0.03);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.12));
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.playbackRate.value = 0.95 + Math.random() * 0.1;
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = 2600;
    band.Q.value = 0.8;
    const gain = ctx.createGain();
    gain.gain.value = 0.5;
    noise.connect(band).connect(gain).connect(ctx.destination);
    noise.start(t);
  } catch {
    // No sound is fine.
  }
}
