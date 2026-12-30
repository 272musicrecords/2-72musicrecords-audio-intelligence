# 272MusicRecords Audio Intelligence

Evidence-based mix analysis for vocal mixing, mastering readiness and beat/vocal integration.

## Product principle
The system analyzes audio and produces a detailed report. It does **not** automatically process, alter, or overwrite audio.

## Initial target
- Logic Pro on macOS / Apple Silicon (Apple M2 target)
- Audio Units (AU) for Logic Pro; VST3 is not native Logic support
- Full-mix analysis plus optional separate beat and vocal inputs
- Actionable report with timestamps, evidence, severity, confidence, suggested manual changes and rationale

## Expert review architecture
Planned orchestration: **1 lead Senior Audio Engineer instance plus 50 specialist Senior Audio Engineer instances**. These software review agents are not yet implemented or deployed. The lead will consolidate findings, resolve conflicts and reject unsupported recommendations.

## Evidence rules
1. Never invent measurements, timestamps, plugin capabilities or listening observations.
2. Distinguish objective DSP measurements from perceptual judgments.
3. Attach evidence, confidence and limitations to each finding.
4. If evidence is insufficient, report uncertainty instead of guessing.
5. Numeric settings are suggestions to validate by listening, not universal standards.

## Development status
Initial product and architecture specifications are being established. No AU binary has been built or tested in Logic Pro yet.

- [Product requirements](docs/PRODUCT_REQUIREMENTS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Quality strategy](docs/QUALITY_STRATEGY.md)
