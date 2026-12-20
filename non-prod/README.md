# Piano Line development files

Keep this directory outside public deployments. It contains the previous UI, experimental detectors, personal instrument data, training tools, old benchmarks, tests and developer documentation. The project’s output/musicxml files remain separate and are excluded from production.

## Version mapping

- General Piano Model 1 uses the frozen V7.2 pipeline.
- General Piano Model 2 uses V7.3 with stronger octave filtering. It depends on the first model’s shared weights.
- Production contains two weight assets and one recognition implementation. The shared onset, pitch, reconstruction, harmonic, motion and memory stages are required by the two pipelines. The public selector has no fallback to a historical engine. The voice renderer uses the measured piano timbre from the shared weights.
- The bundled U1-only legacy profile is archived. If the old browser contains valid manually calibrated key shapes, the user can select **My previous piano**. This import estimates tracking bands from those shapes. A new measurement gives direct frequencies. The old storage record is left intact.

## Testing

Run commands from the project root. Packaging refreshes the script and stylesheet versions in index.html. Run it after changing those assets so local previews and the ZIP request the same code. Chrome checks need Playwright and a local Chrome installation. They use simulated microphone input and a temporary browser profile.

~~~sh
python3 non-prod/package.py
node --test non-prod/tests/*.test.js
python3 -m zipfile -e non-prod/Piano-Line-1.0.zip /tmp/piano-line-release
node non-prod/tests/serve-check.cjs /tmp/piano-line-release
node non-prod/tests/serve-check.cjs /tmp/piano-line-release --playback
node non-prod/tests/serve-check.cjs /tmp/piano-line-release /tmp --library
~~~

The playback check renders all 88 keys offline. It verifies the per-key gain table, dynamics, demo and recording levels, chord balance and peak limiting at two sample rates. After changing the piano timbre, review any newly calculated trim values before updating `voice.js`.

The optional second argument is a screenshot directory. The `--library` suite uses a temporary Chrome profile, touch emulation and a simulated share sheet. It covers persistence, immediate refresh after edits, renaming, deletion, limited storage, opening compressed MusicXML, file downloads and tablet rotation. It does not send files or test native iPadOS dialogs.

The MusicXML rhythm tests use jsdom for a browser-compatible XML document. This dependency is for development only. To run them independently from the project root, use a temporary directory.

~~~sh
test_dir=$(mktemp -d)
npm install --prefix "$test_dir" --ignore-scripts jsdom@21.1.2
NODE_PATH="$test_dir/node_modules" node --test non-prod/tests/rhythm-xml.cjs
~~~

The archived project is complete inside research/. Its older guides and scripts are relative to that directory. Check its pre-release manifest and run its historical tests separately.

~~~sh
(cd non-prod/research && shasum -a 256 -c V73-frozen.sha256 && node --test *.test.js)
~~~

The optional command `node non-prod/tests/equivalence.cjs /path/to/private-data` compares the full stream of events against both archived engines with calibration disabled. It reads only the local evaluation files for E, G, H and I and performs no training. These are validation data only.

Run `node non-prod/tests/onset-timing.cjs` to compare both models on scheduled single notes, separate chords and ringing chords. Each passage includes one strike 100 ms early and one 100 ms late. The report separates strike timestamp error, interval error and confirmation delay (median, 95th percentile and maximum, in milliseconds) from exact pitch matches and practice warnings. An optional directory argument containing `D.raw` and `strikes.csv` adds a Yamaha U1 check against estimated acoustic peaks on a 10 ms grid. Those peaks cannot establish the physical time of each key press.

For a separate Practice replay, run `node non-prod/tests/practice-replay.cjs /path/to/private-data /path/to/U1-E-V31-comparison.csv`. It reads the same validation audio plus the pre-existing E reference CSV, G ref and H/I reference.tsv files. The timestamps and pitches are estimates from the recordings. This replay checks warning behavior and score coverage under those estimates. It cannot establish independent feedback precision. No validation data ships in the app.
