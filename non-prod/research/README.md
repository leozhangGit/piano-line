# Piano Line

Serve this directory with `python3 -m http.server 8765 --bind 127.0.0.1` and open [Piano Line](http://127.0.0.1:8765). Microphone input needs localhost or HTTPS. Audio is processed in memory on the device.

## Recognition engines

Choose **Settings → Engine → V7.3 · Octave detection** and try **Test V7.3 → Test octaves**. Protect real octaves is the default V7.3 setting. Stronger filtering corrected one extra octave on the four U1 recordings. Both settings kept all 364 correct pitches V7.2 found there, but missed some genuine upper notes on a separate generated octave test. Keep V7.2 as a reference for octave practice. See the [V7.3 comparison](V73.md).

Choose **Settings → Engine → V7.2 · Generative verification** to check proposed keys against a reconstruction of the notes sounding together. In **Test V7.2 → Test verification**, compare A2 alone with A2 plus C♯5. V7.2 kept V7.1’s 364 of 367 correct pitches and removed one extra pitch on the four U1 recordings. See the [V7.2 results and limitations](V72.md).

Choose **Settings → Engine → V7.1 · Temporal memory** to try rapid repeats and overlapping notes. In **Test V7.1 → Test memory**, compare three E4 strikes over a held C3. V7.1 caught more attacks in fast generated passages. V7.0 remained more precise on the four real U1 validation recordings. Both engines are optional. [V7.1 comparison and reproduction](V71.md).

Choose **Settings → Engine → V7.0 · Harmonic families** for the experimental five-key detector. Open **Test V7.0 → Test harmonic** to compare C3 alone with C3 and G4 played together. V7.0 matched 254 of 278 U1 validation attacks. It reduced false upper notes on those recordings and lost some accuracy on generated five-key chords. [V7.0 measurements, limitations and reproduction](V7.md).

Choose **Settings → Engine → V6.6 · Hybrid octaves** to combine V6.4-B's octave recovery with V6.5-C's overtone filter. In **Test V6.6**, try **Filter overtone** and **Recover octave**. The comparison shows all three engines on the same sound. V6.6 matched 7/9 real J1 octave pairs. V6.5-C had one more exact attack on E, G, H and I. [V6.6 comparison, limitations and reproduction](V66.md).

Choose **Settings → Engine → V6.5 · Octave verification → C · Combined** to check whether the upper note of an octave came from a separate strike. Try **Test V6.5 → Octave check → Compare models**. V6.5-C matched 253 of 278 U1 validation attacks. Those references contain no simultaneous octaves. V6.4-B still did better on the nine J1 octave strikes. [V6.5 results, limitations and reproduction](V65.md).

Choose **Settings → Engine → V6.4 · Octave pairs** to try joint pitch fitting, phase and harmonic analysis, or the short temporal model. **Test V6.4 → Octave check** compares a strong overtone with a real upper note. [V6.4 results and reproduction](V64.md).

Choose **Settings → Engine → V6.3 · Hammer strikes** to check each proposed pitch for a separate attack. **Test V6.3 → Ring vs strike** compares a simulated E5 resonance over E4 with a real E5 sample added to the same sound. [V6.3 validation and limitations](V63.md).

Choose **Settings → Engine → V6.2 · Residual search** to look for missed keys after subtracting the sound of notes already detected. Try **Test V6.2** with F2, B2 and C4 together, then compare the same clip with V6.1. [V6.2 validation and limitations](V62.md).

Choose **Settings → Engine → V6.1 · Predictive acoustics** to check possible chord tones against their later sound. The keyboard previews the initial pitches. Some chord decisions take about 150 ms longer. [V6.1 results and limitations](V61.md) · [Yamaha U1 recording exercises](output/pdf/Piano-Line-U1-J.pdf).

Choose **Settings → Engine → V6.0 · Continuous tracking** for independent note endings, rapid repetitions and overlapping hands. Try **Test V6.0 → Hold + repeat** to see a comparison against V5.1. [V6.0 results and limitations](V6.md).

Choose **Settings → Engine → V5.1 · Harmonics and decay** to try early decay tracking. [V5.1 guide and comparison with V5](V51.md).

Choose **Settings → Engine → V5 · Generative** to try analysis by synthesis for one to five keys. [See the V5 guide and comparison with V4](V5.md).

[Compare V4, Yamaha-only V4.1 and fine-tuned V4.2](V4-comparison.md) on the same audio in the Test dialog.

Choose **Settings → Engine → V4 · Up to five keys** for experimental simultaneous recognition. [V4 guide and benchmark](V4.md).

Choose **Settings → Engine → V3.1 · Two keys** to try pairs. See [V3 instructions, sample import and measurements](V3.md).

For single notes, choose **Settings → Engine → V2 · Single key**. [V2 instructions, training and limitations](V2.md) cover the U1 synthesizer, microphone comparison and WAV export.

Choose **Settings → Piano recognition → Engine** before recording or following. **Standard (DSP)** is the default. **Enhanced (AI)** loads a small neural network locally. Test chord automatically compares Standard and Enhanced on identical frames. Click the result for accuracy and timing. See [measurements and device requirements](BENCHMARK.md).

Deploy the static app with `index.html`, `style.css`, the top-level application scripts, and the complete `models/`, `samples/` and `vendor/` folders. The tests and developer scripts under `tools/` are optional.

## Use the recorded Yamaha U1

**Settings → Source → 88-key recording** is selected by default. Use A4 = 440 Hz, enable **Yamaha U1 profile** and turn on multi-key detection. Both engines use fingerprints in multi-key mode. **Enhanced (AI)** also loads the fine-tuned network. Choose **Compare on my U1** for a live comparison. Turning the profile off restores the general engine.

The static files `models/u1-profile.js` and `models/piano-u1.json` contain the personalized fingerprints and weights. Anyone with access to the deployed site can download them. The original recording and extracted WAV files stay outside the website.

## Calibrate a Yamaha U1 manually

Select **Settings → Source → Manual calibration** to use the separate browser profile.

1. Set the device in the position you will use for playing. Open **Settings → Calibrate or test my U1**. Start with **Quick C major** (C3, E4, G4), or use **G2–E5** to cover both ten-key tests. All 88 keys are also available.
2. Tap **Start calibration**. Wait for the play prompt. Follow the blue note on the grand staff and the matching blue key on the keyboard. A0 is the leftmost white key, C4 is middle C and C8 is the rightmost white key. Strike each indicated key at medium volume without pedal, hold until the prompt changes, then release. Repeat for each key. Skip uncertain notes and retry later. Accepted keys are kept as you go. Continuing fills gaps, and relearning a completed range replaces individual keys as you play them.
3. Under **Live comparison**, choose a chord, tap **Compare on my piano**, wait for the prompt and play the shown notes together for two seconds. Both runs use the same microphone input with the selected engine. Higher correct counts and fewer extras are better. The results assume you played the requested keys correctly. Try several chords at different volumes.
4. Turn **Yamaha U1 profile** on or off in Settings. Multi-key detection must be enabled for the profile to affect microphone transcription and Follow. The built-in Test chord remains an independent Steinway comparison. Use the same A4 reference as during calibration. Repeat setup after changing microphone position, device or piano tuning.

A profile contains relative strengths of spectral peaks for each learned note. The browser stores these values locally per site, with the tuning and enabled state. Raw microphone audio is never saved. **Clear profile** removes learned keys. If site storage is unavailable the profile lasts for this tab only. The matcher fits a mixture of learned notes and falls back to the base engine when the profile poorly explains the sound. It cannot guarantee identification of every key. Strong harmonics, long pedal tails and overlapping notes can still produce errors.

## Try it

- **Play demo** plays the two-measure example at the chosen tempo. The example has a fixed score, including a tied A minor chord, an F sharp and a short E.
- **Test chord** mixes [recorded Steinway Model B notes](samples/README.md) and routes them directly to the same analyser as microphone input. It bypasses the microphone, room and speakers. Multi-key detection is always enabled for this test. Include the local `samples/` folder when deploying. The app fetches each required WAV once per session.
- Click the result beside **Test chord** for played, detected, missed and extra keys. The summary and keyboard show the most frequent complete detector output between 0.25 and 1.65 seconds after playback starts. An empty reading counts. The details also show averages across readings and how often all keys matched with no extras. These are repeated observations of the same sound. Results may vary with device timing and sensitivity. They do not measure acoustic microphone accuracy.
- **Start microphone** listens to live sound. For a first chord test, play C4, E4 and G4 together for about two seconds. Try removing the middle note and listen for the change. With **Detect multiple keys** enabled (the default), the microphone estimates up to ten simultaneous keys, including octaves and combinations without a chord name. Check the highlighted keys and both staves. For an internal test choose **10 keys · two hands** or **10 keys · cluster** and click **Test chord**. A match requires exactly the expected keys. Try holding the notes together without the sustain pedal first.
- **Stop microphone** freezes the score. Scroll the staff or use the arrows beside the measure numbers to review every row. The take selector keeps each microphone transcription available until you reload or close this tab.
- **Playback** synthesizes the written music at the displayed tempo. Pause, resume or seek with the slider. The cursor and keyboard track the score. The original microphone audio is never saved.
- **Print** opens the browser print dialog. **Save PDF** downloads the complete score locally. Both include the selected measures per row and the current note-label setting.
- **Save MusicXML** downloads the complete take as an editable MusicXML 4.0 piano score. On small screens the button reads **MusicXML**. Notation editors can reflow the measures to fit their own page layout.

## Practice with microphone follow

Display a preview, stopped demo, microphone take or imported score. Scroll to put your starting passage in the top visible row. Follow skips earlier rows and starts at the first new attack from that row onward. Choose **Adaptive** or **Fixed** beside **Start microphone follow**, then click the button. Play the first blue note or chord to start the clock. The app listens without playing accompaniment, saving audio or adding any notes to the score.

- **Adaptive** starts from the selected BPM and gradually adjusts to the intervals between matching attacks. The practice strip shows your pace. Silence eventually counts as missed notes.
- **Fixed** keeps the selected pulse and follows written tempo changes in MusicXML. Click **♩ = BPM** to change the starting pace or adjust it during practice. The microphone recording auto-detect checkbox is independent of Follow.
- Open **Feedback legend** during practice or review to see the colors. Blue shows the next target. Green means correct pitch and timing, red means wrong pitch, orange means early or late, and purple means missed. Hover over a mark for details. When possible, a small red notehead beside a mistake shows the pitch heard.
- Follow checks the complete group of keys at each attack with multi-key detection enabled. For single-note practice, turn it off in Settings and play any written chord tone in the indicated octave. Timing is assessed at the start of each note, with tied notes treated as one attack. Give repeated pitches a short separation. Fast runs, sustain pedal and complex overlapping chords can confuse the detector.
- The active row stays centered where possible. **Stop following** leaves the marks on the staff for review, as does reaching the last attack. Scroll or play back the score. **Clear feedback**, starting a new session, changing scores or reloading clears the marks. Feedback is local to this view and excluded from exports.

## Open sheet music

Use **Open MusicXML** (the folder icon on small screens) to choose a local `.musicxml`, `.xml` or compressed `.mxl` file. Press **Playback** to hear it. The score selector lets you return to an earlier import or microphone take until you reload the tab. Files stay on your device.

The reader supports partwise MusicXML and displays a piano part or two separate single-staff parts on the grand staff. It follows the written measure order, timing, chords, independent voices, rests, ties and tempo changes. Complex repeats, grace notes, pedal, lyrics, ornaments and engraved page layout are not reproduced. For ensemble scores with a two-staff part it selects that part. Export a piano reduction for other large ensembles.

Imported key, meter and staff assignments come from the file. Adjust BPM to scale playback speed. **Save MusicXML** keeps the original score XML, including markings outside the live renderer's vocabulary. **Print** and **Save PDF** use the displayed notation.

## Reading the score

Choose the key signature and meter above the staff. The first detected attack starts measure one. Change the hand split in Settings to move lower notes onto the bass staff. Hand labels indicate register assignments. The analyser cannot tell which hand played a note.

Click **♩ = BPM** to enter a tempo or use the − and + buttons for 5 BPM steps. After **Stop demo**, choose a tempo and click **Playback**. Changing BPM during playback or while paused keeps your place in the music. Each microphone take and imported score remembers its playback tempo in this tab.

Enable **Auto-detect tempo** in Settings for microphone input. The estimator looks for a pulse in recent attack intervals. It can hear half or double the intended tempo. New notes land on a fixed sixteenth-note grid. Three grand staff rows fill from top to bottom. When the third row fills, the score slides up one row, leaving a blank row below. Scroll back to review earlier rows. Choose one to six measures per row. The default is four on desktop, two on smaller screens and one on phones. The entire A0–C8 piano stays visible across the width of the page.

During microphone recording, tempo changes apply to new attacks. Setting BPM manually while listening turns off automatic detection. Stopping freezes the last tempo. Changing BPM afterward scales playback while preserving written rhythms and pitches. Gaps between attacks become rests. Sustained notes split across bars use ties.

Dynamics are approximate microphone levels. A short release before the next attack suggests staccato, a stronger attack suggests an accent and closely connected pitches suggest legato. A slur shows this last estimate for adjacent single notes on the same staff. These markings are sensitive to microphone gain, the room and phrasing.

## Scope and tests

Standard uses YIN for solo pitches and spectral peaks for concurrent pitches. The chord vocabulary includes major, minor, diminished, augmented, suspended and several seventh chords. Bass notes can indicate inversions. Some sets have multiple names, such as Csus2 and Gsus4. The detector prefers a bass-rooted match. Overtones, octave doublings, quiet notes, pedals, independent parts and dense mixes can produce missing or incorrect notes. Two frequency windows help resolve close pitches and reject recently released keys. The detector ranks up to ten candidates before checking for a chord name. This is an acoustic estimate. Close bass intervals, quiet octave doubles, changing hand positions and short attacks can still be misread. Notes struck together share one duration in a microphone transcription.

Run `node --test *.test.js` for synthetic waveform, tempo and rhythm tests. The browser includes VexFlow 4.2.5 with Bravura glyphs for offline engraving and pdf-lib 1.17.1 for local PDF generation. Compressed MusicXML support uses fflate 0.8.2. See the licenses in `vendor/`.
