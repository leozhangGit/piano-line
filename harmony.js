'use strict';
// Pitch-class sets are compared independently of octave and inversion.
const chordTypes = [
  ['','major',[0,4,7]], ['m','minor',[0,3,7]], ['dim','diminished',[0,3,6]],
  ['aug','augmented',[0,4,8]], ['sus2','suspended 2nd',[0,2,7]], ['sus4','suspended 4th',[0,5,7]],
  ['7','dominant seventh',[0,4,7,10]], ['maj7','major seventh',[0,4,7,11]],
  ['m7','minor seventh',[0,3,7,10]], ['ø7','half-diminished',[0,3,6,10]],
  ['dim7','diminished seventh',[0,3,6,9]]
];
function identifyChord(midi) {
  const pcs = [...new Set(midi.map(n=>n%12))];
  for (const root of pcs) {
    for (const [suffix,quality,intervals] of chordTypes) {
      if (pcs.length===intervals.length && intervals.every(i=>pcs.includes((root+i)%12))) {
        return {root,suffix,quality,bass:pcs[0]};
      }
    }
  }
  return null;
}

if(typeof module!=='undefined')module.exports={identifyChord};
