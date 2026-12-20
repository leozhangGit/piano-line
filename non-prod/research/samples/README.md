# Test chord piano recordings

Piano Line uses excerpts of the [University of Iowa Electronic Music Studios piano samples](https://theremin.music.uiowa.edu/MISpiano.html), part of the [Musical Instrument Samples collection](https://theremin.music.uiowa.edu/MIS.html) by Lawrence Fritts. The university permits use of the samples in projects without restrictions.

Evan Mazunik played a Steinway & Sons model B. Michael Cash recorded the piano in November 2001. The source files are the mezzo-forte stereo AIFF recordings, named `Piano.mf.<note>.aiff` with flats for black keys. Each WAV filename here is the corresponding MIDI note number (60 is C4).

Each file contains a two-second 44.1 kHz mono excerpt. The channels are averaged and the attack is aligned by keeping 20 ms before the first 8% peak crossing. Short fades prevent clicks at the boundaries. All clips retain their relative levels. The app applies a single gain to the combined chord and plays at the original rate when A4 is 440 Hz. Chords are mixes of separately recorded notes.
