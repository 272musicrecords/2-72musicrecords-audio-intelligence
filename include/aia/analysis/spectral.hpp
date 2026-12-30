#pragma once
#include <cstddef>
#include <span>
#include <vector>
namespace aia::analysis {
enum class BandAnalysisError { none, invalid_sample_rate, invalid_frame_size, invalid_hop_size, invalid_frequency_band, frequency_resolution_too_low, insufficient_samples, mismatched_input_lengths };
struct FrequencyBand { double low_hz{0.0}; double high_hz{0.0}; };
struct BandEnergyFrame {
    std::size_t start_sample{0};
    double start_time_seconds{0.0};
    double rms_linear{0.0};
    double rms_dbfs{-120.0};
    bool valid{false};
};
struct BandEnergyResult {
    BandAnalysisError error{BandAnalysisError::none};
    bool contains_non_finite_samples{false};
    std::size_t trailing_sample_count{0};
    std::vector<BandEnergyFrame> frames;
};
// Windowed FFT band-energy estimate, not perceptual loudness or a masking verdict.
// Frames containing NaN/Inf are preserved as invalid rather than fabricated.
[[nodiscard]] BandEnergyResult measure_band_energy(
    std::span<const float> samples, double sample_rate, std::size_t frame_size,
    std::size_t hop_size, FrequencyBand band);
struct BandCompetitionFrame {
    std::size_t start_sample{0};
    double start_time_seconds{0.0};
    double vocal_rms_dbfs{-120.0};
    double beat_rms_dbfs{-120.0};
    double beat_minus_vocal_db{0.0};
    bool valid{false};
    bool level_difference_valid{false};
};
struct BandCompetitionResult {
    BandAnalysisError error{BandAnalysisError::none};
    bool contains_non_finite_samples{false};
    std::size_t trailing_sample_count{0};
    std::vector<BandCompetitionFrame> frames;
};
// Inputs are single analysis channels and must already share sample rate,
// sample alignment and time origin; this function checks equal sample counts only.
// This level comparison does not prove audible masking, identify an instrument,
// or recommend an EQ cut. Avoid blind stereo downmixing where phase cancellation is possible.
[[nodiscard]] BandCompetitionResult analyze_band_competition(
    std::span<const float> vocal, std::span<const float> beat,
    double sample_rate, std::size_t frame_size, std::size_t hop_size,
    FrequencyBand band);
} // namespace aia::analysis
