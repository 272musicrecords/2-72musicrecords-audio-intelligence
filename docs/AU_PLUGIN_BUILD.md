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


## macOS Installer package

The GitHub release workflow additionally creates a `.pkg` installer per
architecture. It installs the component system-wide into:

```
~/Library/Audio/Plug-Ins/Components/272MusicRecordsAudioIntelligence.component
```

The `.pkg` installer places the component in the currently logged-in user's
Audio Units Components directory, which Logic Pro scans for user-installed
plug-ins. The package asks for administrator authorization, then switches to
the logged-in user for the final copy. It validates the bundle metadata and
code signature before replacing an older copy; if activation fails, the
previous copy is restored. Restart Logic Pro after installation so the host
refreshes its Audio Unit list.

The package is not Developer ID signed or notarized by this workflow unless
the release environment is configured with the required Apple distribution
certificates and notarization credentials. For an unsigned developer package,
macOS may require an explicit approval in Privacy & Security.
