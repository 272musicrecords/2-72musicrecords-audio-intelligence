# DSP Algorithm Notes — Initial Spectral Core

## Signal metrics
- Sample peak is the maximum absolute finite sample value.
- Sample RMS is calculated over finite samples only.
- Total, finite and non-finite sample counts are all reported.
- Non-finite values are excluded from the numeric peak/RMS calculation but remain visible through explicit counters.
- dBFS values use a display floor of -120 dBFS. This floor is a reporting convention, not a measured noise floor.
- Values above 1.0 full scale are not clamped; positive sample-peak dBFS values remain visible.

These calculations do not constitute true-peak, LUFS, clipping-duration or perceptual analysis.

## WAV ingestion
The local C++ reader currently accepts little-endian RIFF/WAVE files with:
- PCM integer samples at 8, 16, 24 or 32 bits.
- IEEE-float samples at 32 bits.
- One through eight channels.
- Sample rates above zero and up to 768 kHz.

The reader separates channels and does not downmix stereo. It validates RIFF/chunk boundaries, format metadata, block alignment, complete sample frames and configured file/sample limits before decoding. The initial limits are 512 MiB per file and 100 million decoded sample values. Non-finite IEEE-float samples remain in the decoded channel data so the existing DSP can count and flag them.

AIFF, RF64, WAVE_FORMAT_EXTENSIBLE, compressed WAVE codecs, 64-bit float, MP3, AAC and FLAC are not supported by this initial reader. Unsupported or malformed input returns an explicit error. The `aia_audio_analyze` command-line tool emits JSON containing per-channel sample peak and unweighted sample RMS. For exactly two channels it also emits a stereo summary with left/right RMS, mid/side RMS, side-to-mid RMS ratio and mean-centred zero-lag Pearson correlation. These indicators do not establish perceptual stereo width, frequency-dependent phase coherence or mono compatibility. The tool does not emit LUFS, true peak, masking or mastering-readiness results.

Example after building with CMake:

```sh
cmake -S . -B build -DAIA_BUILD_TESTS=ON
cmake --build build --parallel
ctest --test-dir build --output-on-failure
./build/aia_audio_analyze "/path/to/export.wav"
```

The command writes report JSON to standard output and errors to standard error. It includes the source filename only, not the full local path.

## Frequency-band energy
The initial spectral implementation uses:
- radix-2 FFT,
- symmetric Hann window,
- one-sided power accumulation,
- normalization by frame length and the sum of squared window coefficients,
- frame-start timestamps,
- frequency-bin inclusion based on the configured inclusive band edges.

The current valid FFT frame-size range is 64 to 1,048,576 samples, power of two. Hop size must be from 1 through frame size. Bands must be finite, increasing and not extend above Nyquist. If no FFT bin falls inside the band, the analyzer reports insufficient frequency resolution instead of silently returning a false zero.

Each frame containing NaN or infinity is marked invalid. Later valid frames remain available. No invalid frame is interpolated or replaced with synthetic values.

## Beat/vocal comparison
The comparison requires:
- equal sample counts,
- a shared sample rate,
- identical sample alignment and time origin,
- one analysis channel per input.

Only sample-count equality is checked in code. The caller remains responsible for confirming time alignment and sample-rate identity. Do not blindly sum stereo channels to mono where phase cancellation may occur; analyze channels separately or use a validated downmix.

The result is a time-resolved band-energy comparison. The beat-minus-vocal dB difference is populated only when both sides have non-zero band energy. It is an objective level indicator, not proof of audible masking, source attribution, or a proposed EQ cut.

## Limitations and next DSP gates
1. Add automated frequency-response calibration tests over multiple sample rates and FFT sizes.
2. Add stereo correlation, polarity and mono-compatibility metrics.
3. Add validated true-peak and loudness implementations with reference vectors.
4. Add time-varying beat/vocal analysis and calibrated masking heuristics.
5. Validate recommendations against reference sessions and listening tests before surfacing exact plugin settings.

No mastering-readiness verdict should be emitted from the current metrics alone.

## Stereo metrics (implementation status)

The stereo analysis module reports left/right RMS, mid/side RMS, mean-centred
Pearson channel correlation, and the side-to-mid RMS ratio. It requires equal
channel lengths and at least two finite sample pairs. Non-finite pairs are
excluded from the calculations and counted explicitly.

The correlation is a sample-wise, zero-lag statistic; it is not a phase
coherence or frequency-dependent correlation measurement. The side-to-mid
ratio is a numerical M/S energy relationship, not a perceptual stereo-width
rating. Neither metric alone establishes mono compatibility, audibility, or
mastering readiness. No automatic stereo processing is performed.
