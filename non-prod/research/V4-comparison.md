# Piano Line · U1 comparison

Select V4, V4.1 or V4.2 in Settings → Engine. Open the Test dialog and expand **Compare V4, V4.1 and V4.2 on this audio**. Select a sample mix, use a microphone or open audio. The engines process the same audio independently. Playback uses the selected engine. The original V4 remains available and no engine preference was changed.

## Experiment

All three models use the same V4 detector and infer one to five simultaneous notes. The original V4 uses general training and Yamaha and Steinway templates. V4.1 uses the 88 Yamaha calibration keys and 76 additional development strikes. It retrains the onset model, verifier and note decision from scratch and uses two Yamaha attack windows. V4.2 keeps the original onset model and template banks. It starts from V4's verifier and shared decision weights and fine-tunes them on the same Yamaha sources. The browser still includes Steinway test clips, which are separate from fitting.

The decision model uses 7,500 mixed trials, 4,500 trials with preceding sound and 2,200 room excerpts. V4.1 fits the pitch verifier for 5,000 steps and the decision model for 3,200. V4.2 uses 1,400 and 1,100 additional steps respectively at smaller learning rates. The two variants share training mix seeds. This compares complete configurations. The changed onset model, second dictionary and training schedule mean the effects cannot be attributed solely to Steinway samples.

## Validation

The weights were frozen before testing E, G, H and I. No audio or labels from those takes entered fitting or threshold selection. The takes have been evaluated in earlier experiments. The references are estimated from audio, with video support for I. Each row gives exact matches to the reference at medium sensitivity within 70 ms, without reusing detections. Extra strikes are counted separately in the report.

| Recording | V4 | V4.1 | V4.2 |
|---|---:|---:|---:|
| E, single notes | 63/108 | 53/108 | 65/108 |
| G, single notes | 76/106 | 73/106 | 77/106 |
| H, pairs | 24/38 | 15/38 | 21/38 |
| I, mostly three notes | 16/26 | 14/26 | 12/26 |

V4.1 recovered 70 of 77 target notes on I and added 21 extra notes. V4 recovered 67 and added 10. V4.2 recovered 68 and added 18. For simultaneous playing, retain V4 among these three engines. The older dedicated V2.2 and V3.1 remain preferable for single notes and pairs respectively. I has no five-key examples, so performance on real five-key strikes remains unknown.

Of 3,600 digitally mixed U1 trials with three to five keys, V4 matched 2,461, V4.1 matched 2,584 and V4.2 matched 2,564. These are development results with overlapping sources. The full separate test includes another 300 Steinway mixtures and 300 U1 controls. The V4 output matched the previous V4 CSV byte for byte.

## Reproduction

Use Node, Python with NumPy, and the private development layout described in V3.md. Set ROOT to the development inputs and OUT to a new, private external directory. The dash below indicates no Steinway training folder. Reuse the original frozen V4 files in models. Only the fitting commands write new model files.

```sh
mkdir -p "$OUT"
python3 tools/v4_sources.py "$ROOT" - "$OUT/clips"
python3 tools/u1_v41.py "$ROOT" "$OUT/yamaha.json"
for id in v41 v42; do
  python3 tools/fit_v4.py "$ROOT" - "$OUT/$id.json" "$id"
  for mode in train context room; do
    node tools/benchmark_v4.cjs "$mode" "$OUT/clips" "$OUT/$id-$mode" "$id" "$OUT"
  done
  cat "$OUT/$id-train" "$OUT/$id-context" "$OUT/$id-room" > "$OUT/$id-all"
  python3 tools/fit_v4_decision.py "$OUT/$id-all" "models/$id.js" "$id"
done
node --test *.test.js
for id in v4 v41 v42; do
  node tools/benchmark_v4.cjs test "$ROOT" "$OUT/$id.csv" "$id"
done
node tools/compare_v4.cjs TAKE.raw REFERENCE.tsv "$OUT/trials.json"
```

The last command takes 44.1 kHz mono signed 16-bit little-endian PCM and a separate text file with onset seconds followed by ascending MIDI pitches, one attack per line. It runs all engines at all three sensitivities before reading the reference. No private audio is bundled with the app.
