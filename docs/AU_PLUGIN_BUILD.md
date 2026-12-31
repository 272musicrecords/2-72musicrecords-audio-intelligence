# Native Audio Unit milestone

The first Logic Pro plug-in target is a native AUv2 effect bundle:
`272MusicRecordsAudioIntelligence.component`.

## What this milestone does

- Registers as an Audio Unit effect (`aufx`) named **272MusicRecords: Audio Intelligence**.
- Passes the input signal through unchanged.
- Calculates sample peak and unweighted RMS independently for the first two channels.
- Exposes those four readings as read-only Audio Unit parameters in dBFS.
- Performs no file access, network access, allocation, or locking in the audio render path.

This is deliberately a host-loadable foundation, not the finished analyzer. It does not yet calculate true peak, LUFS, spectral masking, vocal/beat attribution, or mastering readiness. The current generic host parameter display is functional telemetry, not the final custom MeterLab interface.

## Build on macOS

From the repository root:

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DAIA_BUILD_TESTS=ON
cmake --build build --parallel
```

The AU target retrieves Apple's AudioUnitSDK at the immutable revision pinned in `CMakeLists.txt`. The output is:

```
build/272MusicRecordsAudioIntelligence.component
```

Install it for the current macOS user:

```sh
mkdir -p "$HOME/Library/Audio/Plug-Ins/Components"
ditto "build/272MusicRecordsAudioIntelligence.component" \
  "$HOME/Library/Audio/Plug-Ins/Components/272MusicRecordsAudioIntelligence.component"
killall -9 AudioComponentRegistrar 2>/dev/null || true
auval -v aufx AIA1 272M
```

Restart Logic Pro and locate the effect under Audio Units → 272MusicRecords.

The component is signed ad hoc for local development. A distributed, notarized package is a separate release task. Validate on the target Mac and Logic Pro version before relying on it in a production session.
