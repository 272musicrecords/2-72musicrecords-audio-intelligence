# DSP Algorithm Notes — Initial Spectral Core

## Signal metrics
- Sample peak is the maximum absolute finite sample value.
- Sample RMS is calculated over finite samples only.
- Total, finite and non-finite sample counts are all reported.
- Non-finite values are excluded from the numeric peak/RMS calculation but remain visible through explicit counters.
- dBFS values use a display floor of -120 dBFS. This floor is a reporting convention, not a measured noise floor.
- Values above 1.0 full scale are not clamped; positive sample-peak dBFS values remain visible.

These calculations do not constitute true-peak, LUFS, clipping-duration or perceptual analysis.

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
