# Piano Line recognition benchmark

In Settings, select **Standard (DSP)** or **Enhanced (AI)** before starting the microphone. Standard is the default. To compare them, select either ten-key preset, click **Test chord**, and click the result to see both columns. The selected engine drives the staff and keyboard. During live recording and Follow only that engine runs.

## Measured results

Headless Chrome 159.0.8154.107 on an Apple M3 Pro Mac with 12 logical CPU cores and 36 GiB of RAM. Web Audio ran at 48 kHz with A4 at 440 Hz and medium sensitivity. A C major warm-up preceded five alternating runs of each of the two ten-key presets.

| Preset | Engine | Correct out of ten | Extra | Exact readings | Compute per call | First response |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Two hands | Standard | 5.82 | 4.18 | 0/211 | 0.10 ms | 240 ms |
| Two hands | Enhanced | 6.80 | 2.95 | 0/211 | 1.72 ms | 242 ms |
| Cluster | Standard | 3.82 | 3.60 | 0/210 | 0.11 ms | 630 ms |
| Cluster | Enhanced | 7.00 | 1.49 | 0/210 | 1.87 ms | 239 ms |

Both engines analyzed the same audio frames per run. Correct and extra counts are averages across readings 0.25–1.65 seconds after playback began, including empty readings. Exact means all expected pitches with zero extras. First response is the mean time to the first nonempty confirmed output, even if wrong. Compute time includes classifier and stabilization work, excluding shared audio analysis, model download, UI rendering, and scheduling. The DSP cluster response varied from 273 to 881 ms. The DSP waits for the whole set to stabilize, while AI confirms individual keys. These differences affect both coverage and response time.

These are repeated observations of two fixed mixes, not independent performances. The [Steinway recordings](samples/README.md) bypass the room, speakers, input hardware and microphone. We used these presets during development, including to examine stabilization and decay. The training recordings come from the same piano at different dynamics. Results on a new piano or fast music may differ substantially. Neither engine is reliable for exact ten-key grading.

[Raw run summaries](tools/steinway-results.json) include per-trial counts, computation totals and response times. To repeat the measurement, start the site on port 8765, make Playwright available to Node, install Chrome, and run `node tools/benchmark.cjs`. These developer tools are optional.

## Device and hosting requirements

Both use JavaScript and the [Web Audio API](https://developer.mozilla.org/en-US/docs/Web/API/AnalyserNode). Use a current Safari, Chrome, Edge or Firefox browser, a foreground tab and a microphone for live playing. [Microphone access](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) requires permission and HTTPS or localhost. Test chord needs no microphone. Only desktop Chrome was benchmarked. Mobile layout checks used Chrome emulation. Physical iPads and Safari have not been benchmarked.

- **Standard** uses CPU-based YIN and spectral peak analysis. It is the lower CPU option.
- **Enhanced** also runs on the CPU. It loads the 157 KB model once on demand. No GPU, WebGPU, WebAssembly, account, AI service or special hosting headers are required. There is no established minimum processor or RAM size for either engine. Compare on the target device and keep processing well below the roughly 33 ms interval between readings on a 60 Hz display.
- Serve the static site with its local scripts, styles, vendor files, samples and `models/piano.json`. If the model is unavailable, Standard remains usable. Live Enhanced shows an error instead of silently switching engines.

## Model and reproducibility

The model uses a shared feed-forward network with 86 inputs, two ReLU layers of 64 and 32 units and a sigmoid output for each piano key. It reads relative spectral bands and the key position, with no access to preset labels or sheet music. It averages scores over time and estimates up to ten simultaneous keys. Single-key AI output is rounded to keys and does not measure cents.

The [University of Iowa collection](https://theremin.music.uiowa.edu/MIS.html) provides [individual piano recordings](https://theremin.music.uiowa.edu/MISpiano.html). Training used 175 soft and loud recordings, with randomized mixtures, timing, levels, tuning, octave doubling and some synthesized tones. No mezzo-forte Test chord WAV was used to train the weights. Model selection used simulated validation mixtures. For optional offline retraining with Python, NumPy and curl, run from the project folder with the data directory outside the served site.

```sh
python3 tools/piano_data.py /tmp/piano-training
python3 tools/train_piano.py /tmp/piano-training /tmp/new-piano.json
```

## Personal profile development check

The calibration feature is designed for the owner's Yamaha U1 and microphone. This earlier test used a surrogate instrument. As a check of the method, separate loud Steinway recordings for keys G2–E5 were used to derive fingerprints. The comparison used the medium-volume Steinway WAV files mixed through a simulated microphone in Chrome. These results are one 42-reading trial per engine and chord. They measure the profile feature on that setup only.

| Engine and preset | Correct without → with profile | Extra without → with profile |
| --- | ---: | ---: |
| DSP, two hands | 5.8 → 6.2 | 4.2 → 1.2 |
| DSP, cluster | 2.9 → 7.6 | 3.0 → 2.0 |
| AI, two hands | 6.9 → 6.7 | 3.1 → 1.1 |
| AI, cluster | 7.1 → 7.5 | 1.5 → 2.3 |

No reading matched all ten pitches exactly. Results may improve or worsen by instrument, dynamics, microphone, and engine. Use the live comparison in Settings to decide whether to enable your profile.

## Recorded Yamaha U1

The 88 isolated strikes from one ascending pass supplied both the calibration fingerprints and the AI fine-tuning data. These are same-take diagnostic measurements. They cannot predict performance with a different recording, microphone, playing style or room.

At 44.1 kHz the JavaScript detectors processed 30 frames per second, with a 16,384-sample FFT, A4 at 440 Hz and an RMS gate of 0.008. Each clip contributed 14 readings from about 0.22 to 0.66 seconds after onset. The isolated-note column counts exact matches across 1,232 readings. The other columns show mean correct keys and mean extra keys per reading for two digital mixes of ten clips each.

| Engine | Isolated exact | Two hands, correct / extra | Cluster, correct / extra |
|---|---:|---:|---:|
| Standard | 17.5% | 3.50 / 1.50 | 1.14 / 0.29 |
| Standard with U1 | 77.5% | 3.50 / 1.50 | 1.14 / 0.29 |
| Enhanced | 37.6% | 5.36 / 2.00 | 8.43 / 1.50 |
| Enhanced with U1 | 94.5% | 5.43 / 1.79 | 6.71 / 1.57 |

No reading matched either full ten-key set exactly. The general AI recovered more notes on the cluster. The mixes do not capture interactions between simultaneously sounding strings. Frames from one strike are correlated, and this test does not count transient errors outside the sampling window. Use **Compare on my U1** to check an independent live performance.
