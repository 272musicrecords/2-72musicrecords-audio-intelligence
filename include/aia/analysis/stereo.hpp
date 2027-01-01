#pragma once

#include <cstddef>
#include <span>

namespace aia::analysis {

enum class StereoAnalysisError {
    none,
    mismatched_channel_lengths,
    insufficient_finite_samples
};

struct StereoMetrics {
    StereoAnalysisError error{StereoAnalysisError::none};
    std::size_t sample_count{0};
    std::size_t finite_pair_count{0};
    std::size_t non_finite_pair_count{0};
    double left_rms_dbfs{-120.0};
    double right_rms_dbfs{-120.0};
    double mid_rms_dbfs{-120.0};
    double side_rms_dbfs{-120.0};
    double side_to_mid_db{0.0};
    double correlation{0.0};
    bool correlation_valid{false};
    bool side_to_mid_valid{false};
};

// Mergeable sufficient statistics allow a real-time host to analyze each audio
// block once and publish whole-session stereo measurements without retaining
// the raw audio or doing FFT work on the audio thread.
struct StereoSufficientStatistics {
    StereoAnalysisError error{StereoAnalysisError::none};
    std::size_t sample_count{0};
    std::size_t finite_pair_count{0};
    std::size_t non_finite_pair_count{0};
    long double sum_left{0.0L};
    long double sum_right{0.0L};
    long double sum_left_squared{0.0L};
    long double sum_right_squared{0.0L};
    long double sum_left_right{0.0L};
    long double sum_mid_squared{0.0L};
    long double sum_side_squared{0.0L};
};

void accumulate_stereo(StereoSufficientStatistics& statistics,
                       std::span<const float> left,
                       std::span<const float> right) noexcept;
void accumulate_stereo(StereoSufficientStatistics& statistics,
                       std::span<const double> left,
                       std::span<const double> right) noexcept;
[[nodiscard]] StereoMetrics finalize_stereo(
    const StereoSufficientStatistics& statistics) noexcept;

// Measures stereo-channel statistics without downmixing or modifying input.
// Correlation is mean-centred Pearson correlation. Side-to-mid is an RMS ratio,
// not a perceptual stereo-width score. At least two finite sample pairs are needed.
[[nodiscard]] StereoMetrics measure_stereo(
    std::span<const float> left, std::span<const float> right) noexcept;

} // namespace aia::analysis
