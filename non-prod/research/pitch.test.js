const assert = require('node:assert/strict');
const test = require('node:test');
const detect = require('./pitch');

for (const rate of [44100, 48000, 96000]) {
  test('Harmonic tones at ' + rate + ' Hz', () => {
    for (const hz of [65.41, 82.41, 110, 146.83, 220, 440, 466.16, 660, 880, 1046.5]) {
      const data = Float32Array.from({length: rate > 48000 ? 4096 : 2048}, (_, i) => {
        const a = 2 * Math.PI * hz * i / rate;
        return .3 * Math.sin(a) + .4 * Math.sin(2*a) + .2 * Math.sin(3*a);
      });
      const result = detect(data, rate);
      assert.ok(Math.abs(1200 * Math.log2(result / hz)) < 2, hz + ' returned ' + result);
    }
  });
}
test('Ignore silence and unpitched noise', () => {
  let seed = 42;
  const noise = Float32Array.from({length:2048}, () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647 - .5;
  });
  assert.equal(detect(noise, 48000), null);
  assert.equal(detect(new Float32Array(2048), 48000), null);
});
