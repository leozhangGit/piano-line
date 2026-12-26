# Piano Line 1.0

Piano Line is a static piano transcription and practice app. It runs in the browser. To use the microphone, serve it on HTTPS or localhost with AudioWorklet support. Open the app in a current browser and allow microphone access when prompted.

## Piano recognition

Open **Settings → Piano recognition**. The selected model drives the grand staff, keyboard, recording and Practice. Both models handle up to five new keys at once. The choice is saved in this browser when storage is available.

| Model | When to use it |
| --- | --- |
| General Piano Model 1 | Default for melodies, chords, repeated notes and real octave pairs |
| General Piano Model 2 | Try this if single strikes often produce an extra upper octave. The stronger filter can miss a quiet upper note. |

Both models share the same acoustic analysis and tracking code. The second adds an octave check. Recognition runs locally. Microphone estimates can vary with the piano, room, tuning, dynamics, pedal and device.

Start with **Medium** sensitivity for Record and Practice. Try **High** if quiet strikes are still missed, or **Low** if room noise triggers extra notes. Stop the microphone before changing sensitivity. The browser remembers your sensitivity and **Auto-detect recording tempo** choices when local storage is available.

## Calibrating a piano

1. Position your microphone where you normally practice. In Settings, choose the nearest reference pitch if you know it. The default is A4 at 440 Hz.
2. Choose **Calibrate my piano**. Give the instrument a name such as “Studio upright” or “Living room grand”.
3. Start **Quick setup**. Watch the blue note and keyboard marker. Play middle C, E and G one at a time when prompted. Use a normal touch without pedal. Hold each note until the prompt changes, then release it.
4. Choose **Done**. The profile is active for both models. **Test my piano** lets you record or open a short clip and compare the selected model with and without the profile.
5. To learn more keys, use **Manage or add a piano**. Choose the middle 34 keys or all 88. You can skip a key or stop and resume. Each accepted key saves immediately. A complete range can be measured again.

Use **New piano** for another instrument or microphone setup. Choose **No calibration** to use the unmodified models. Profiles store key frequencies and relative strengths in browser storage. They do not store recordings. If storage is unavailable, profiles last only for this tab.

Measurements tailor the frequency bands used to track energy and note release for each learned key. Three agreeing central keys also adjust the recognition tuning. Other keys keep their standard tracking bands. Playback uses the reference pitch setting. Changing that setting pauses a mismatched profile. Selecting the saved piano again restores its reference. Calibration does not train a new network. If a very low or high note is hard to confirm, check the highlighted key, let previous notes fade and try again or skip it.

## Library and files

With no saved score selected, Piano Line opens with three empty grand staff rows. Choose **Play demo** to try the example, **Record** to start a new take or **Open** to load a score.

Tap **Library** to the left of **Open** in the top toolbar. Choose a score to open it or use the pencil to rename it. Search by name, source filename or type. Each entry shows its version, bar count, playback length, key, meter, tempo and last save time. The trash button asks before deleting that version. Other copies and files on disk stay untouched.

Piano Line saves opened scores, completed transcriptions and applied edits automatically. It reopens your last selected score when you return. The library uses IndexedDB in this browser on this site. The last selection and take counter use localStorage. Microphone recordings are stored as notes and timing only. The demo and practice sessions do not add entries.

Use the same browser and site address to return to your library. It does not sync across devices. Clearing site data, private browsing or a device running low on space can remove local data. If a save fails, the app marks affected entries **This tab only**. Export important scores for backup. Older versions with a take dropdown keep scores only in that tab. Save those as MusicXML before refreshing and open them in the updated app.

### iPad and iPhone

- Choose **Open** or **Library → Open file** and select a partwise MusicXML score from Files. Supported extensions are `.musicxml`, `.xml` and `.mxl`.
- Choose **Export** and select **MusicXML** for an editable copy or **PDF** for sheet music. **Save file** downloads the selected format. **Share** appears when the browser supports sharing that file. Choose a destination such as Save to Files in the system sheet. **Print** opens the print dialog.
- The library name is used for exported filenames. Renaming an entry leaves the title inside an imported MusicXML file unchanged. Original recording timing is kept in the library. Its MusicXML export reflects the notes and durations on the staff.
- For microphone access, open the static app over HTTPS on the tablet. Each device has its own library and piano profiles. On wider desktop browsers without native sharing, the direct Print, Save PDF and Save MusicXML buttons remain beside Playback.

## Playback

The demo, keyboard, bar preview and score playback share one piano sound. Playback brings out quieter notes, evens out adjacent keys and limits peaks from overlapping chords. Start at a moderate device volume.

MusicXML hairpins and common directions such as *cresc.* and *dim.* change the strength of successive notes. Held and tied notes keep ringing naturally. When a hairpin has no target marking, playback moves about one dynamic step and holds the new level. These adjustments leave the saved notes and their markings intact.

A tie can cross staves within the same part and voice. Playback sustains the pitch and Practice follows the staff where the note began. If the beginning of a tie is missing, its ending is treated as a visible, playable note.

## Recording and practice

### Record

**Record** starts at the displayed tempo and transcribes the microphone in real time. Automatic tempo detection adjusts the estimate as you play. Entering a tempo while recording turns off automatic detection. After three or more recognized attacks, stopping opens an **Interpreted** copy by default. Use **Library** to switch between the two versions.

- **Original** keeps the detected onsets and releases for playback, including your timing and tempo changes. The live staff remains a sixteenth-note approximation.
- **Interpreted** looks across a phrase for a steady or gradually changing pulse. It can group near-simultaneous pitches, write dotted rhythms and eighth-note triplets, and reduce clutter from overlapping resonance. The two staves have independent durations. Play, practice, edit, print or export this copy as MusicXML.

The chosen or estimated tempo is a starting point. Rhythm, pedal overlap and articulation are estimates. A very short take, an ambiguous pulse or a rapid arpeggio may need manual edits. The original remains available in Library until deleted.

### Practice

Open MusicXML or choose a take. Scroll to the desired first row, choose **Both hands**, **Right hand** or **Left hand**, then press **Practice**. This uses the written staff for MusicXML, including crossed hands. A microphone take uses its hand split. The starting row stays at the top. Subsequent rows are centered where possible.

| Mode | What happens |
| --- | --- |
| Adaptive | Starts when it recognizes the opening notes and learns your pace over several beats. After a long pause, resume on the blue notes at your learned pace. |
| Fixed | Keeps the chosen tempo, including written tempo changes. If the microphone misses the opening note, the following strikes can establish the beat. A repeating opening may need a distinct pitch or chord to resolve your place. |
| Wait | Holds the cue until the app can confirm each pitch. For chords larger than five notes, play the remaining blue notes individually. If a note stays blue, try it again or use **Skip**. Only strikes after Skip count toward the next position. There are no pitch or timing warnings. |

The library remembers a tempo you set before or during Practice for that score. Adaptive's learned pace lasts only for the session. In Wait, a tempo change applies to playback. The original MusicXML tempo markings stay intact.

Blue shows what to play next. Pausing keeps your place in all three modes. In Fixed and Adaptive, blue can briefly point one note or chord ahead while the app checks a matching strike on the same row. Fast single notes can get this preview as soon as two pitch checks agree. If you scroll away, the next confirmed progress brings your row back into view. If you skip a note, subsequent strikes can establish where you are. Longer skips require more matching strikes.

Green means a pitch matched. Gray means the sound or position was unclear, including a possible missed note. Purple marks an explicit skip. Red suggests a pitch to check and requires strong evidence. **Feedback legend** explains the colors while you practice or review.

Orange arrows show **← Early** or **Late →** for the start of a note or chord. The number beside an arrow estimates the difference in milliseconds, rounded to the nearest 10 ms. In crowded passages, tap an arrow or an orange note to read the number below the staff. This also works after stopping. A clear strike can earn timing feedback even if some pitches are uncertain. Ringing strings, fast passages and uncertain score positions can leave a beat unmarked.

Fixed measures every strike against the beat established at the start. A late strike does not reset the clock. At 60 BPM, a quarter note played 400 ms early or late can show the full difference in either direction. When individual arrows become unreliable, a sustained difference can show as “Playing slower than target” or “Playing faster than target” below the staff. “Behind the beat” or “Ahead of the beat” means the difference persists even at a steady pace. For slower practice, lower the tempo before starting.

After an unclear beat, Fixed can resume timing guidance once four clear, distinct pitches establish a consistent offset. It leaves the uncertain interval ungraded.

Adaptive compares each attack with the beat it predicted before you played it. It makes only a small tempo adjustment after the first interval. Two consistent intervals can establish a new pace. A hesitation of up to about two seconds can still show a late arrow. After a longer pause, a matching strike starts a fresh beat at the learned pace.

For quarter notes at 120 BPM, Fixed checks differences over about 65 ms and Adaptive over about 80 ms. In a fast run, both modes can check smaller differences when the surrounding notes make the position clear. An arrow may appear one note later while the app confirms the timing. When the hands land slightly apart, the app checks for missing chord tones before advancing to a repeated note.

For rhythm practice, use a written score or check the **Interpreted** take first. **Original** uses the timing you played.

Practice leaves the score unchanged, creates no take and saves no practice history. The markers stay on the staff after stopping until you clear them, change scores or start a new session.

### Recognition checks

- **Settings → Piano recognition → Test chord** silently runs both models on 13 chords and 8 passages made from the [included Steinway samples](samples/README.md). It uses the selected sensitivity and a fixed 440 Hz reference, bypassing both microphone and calibration. Your score stays unchanged. Click the selected model’s exact-match count to review all 21 cases side by side. Each chord requires one strike with the correct pitches. Passages must match every strike within 70 ms. Note lengths are excluded.
- To check calibration separately, select your piano profile in Settings and use **Manage or add a piano → Test my piano**. A microphone clip or opened audio file is analyzed with both models and compared with the selected model without calibration.

## Editing a score

After stopping Record or Practice, double-click or double-tap a bar to enlarge it. Aim at a note to start with that pitch selected. A single tap or swipe leaves the editor closed. You can also focus a bar and press Enter or Space. Inside the editor, tap once to select a pitch. Slide a wide bar sideways to see more of it.

- **Select** a notehead or use the RH and LH buttons to pick a specific pitch in a chord. The left and right arrows move to adjacent positions.
- **Move** a note by dragging it vertically or pressing ↑ or ↓. Each step follows the key signature. Shift plus an arrow moves one octave.
- **Accidentals** highlight the sign printed beside the selected note. Tap a highlighted sign to remove it and inherit the pitch from the key signature, an earlier note in that bar or a tie. Tap ♮ to cancel a flat or sharp. If the note already sounds flat or sharp, tapping its unhighlighted sign adds a reminder without changing the sound. Use 𝄫 or 𝄪 for a double flat or double sharp. Each lowers or raises the natural note by two semitones. Other notes keep their pitches and their printed signs update automatically.
- **Add pitch** inserts a note at that same time in the selected hand. Adjust the new note as needed. **Delete pitch** leaves a rest of the same duration when you remove the last pitch. You can add a pitch to a rest.
- **Split** divides one note, rest or chord into two equal parts. It selects the second half so you can change its pitch or turn it into a rest. A split note sounds twice. Use a tie if you want one sustained sound.
- **Merge with previous** replaces the selected event with an extension of the preceding note, rest or chord. For example, selecting D after C and merging two eighth notes produces one quarter-note C. Both events must be adjacent, equal in duration and in the same voice, staff and bar. The other voices keep their timing.
- **Tie to previous** appears at the start of a bar when the matching pitch in the same voice ends at the preceding barline. This sustains that pitch across the line. Select each chord tone you want to hold. **Remove previous tie** restores a separate attack.
- **Markings** includes articulation, dynamics, fingering, slurs, ties and text. Tap a symbol again to remove it. A tie needs the same pitch at the next position in that voice. Slurs connect to the next note. Custom text and symbols are displayed as directions.
- **Play bar** previews your draft. Undo and Redo work until you close the editor. Cancel discards the draft.

The editor shows the selected duration and explains unavailable actions. Rhythm edits support dotted notes and subdivisions within a tuplet down to a written 128th note. Merging across tuplet boundaries, grace notes or clef and octave changes is disabled. Chords with independent note lengths and some special notation require a separate notation editor.

**Apply changes** creates an edited copy in Library the first time. Further edits to that copy update it in place. A corrected recording uses the rhythm written on the staff for playback and Practice. Choose the original take to hear its original timing. Printing and PDF export use the selected score.

## Deployment

Run `python3 non-prod/package.py` from the project folder and extract `non-prod/Piano-Line-1.0.zip` to the static host. The archive includes the application, both production model assets, samples, vendor dependencies and license notices. Use the extracted folder as your server root. Keep personal recordings and the research archive out of the deployed site.

For local development use `python3 -m http.server 8765 --bind 127.0.0.1` from the extracted folder. See [development checks and archives](non-prod/README.md) for test commands.

## License

Piano Line’s original code, documentation and model weights are available under the [MIT License](LICENSE). Third-party libraries, fonts and samples retain their own terms. See the [vendor notices](vendor/) and [piano sample attribution](samples/README.md).
