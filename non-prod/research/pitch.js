// YIN normalized difference, using a fixed window across all candidate lags.
function detectPitch(samples, rate, floor = .008) {
  const max = Math.min(Math.ceil(rate / 65), Math.floor(samples.length / 2));
  const window = samples.length - max;
  let energy = 0;
  for (let i = 0; i < samples.length; i++) energy += samples[i] ** 2;
  if (energy < samples.length * floor ** 2) return null;

  const diff = new Float32Array(max + 1);
  let sum = 0;
  for (let lag = 1; lag <= max; lag++) {
    let d = 0;
    for (let i = 0; i < window; i++) {
      const delta = samples[i] - samples[i + lag];
      d += delta * delta;
    }
    sum += d;
    diff[lag] = sum ? lag * d / sum : 1;
    const k = lag - 1;
    if (k >= rate / 1200 && diff[k] < .16 && diff[k] <= diff[k-1] && diff[k] < diff[lag]) {
      const correction = .5 * (diff[k-1] - diff[lag]) / (diff[k-1] + diff[lag] - 2 * diff[k]);
      return rate / (k + correction);
    }
  }
  return null;
}
if (typeof module !== 'undefined') module.exports = detectPitch;
