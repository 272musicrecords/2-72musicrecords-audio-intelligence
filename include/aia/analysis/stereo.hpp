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

// Measures stereo-channel statistics without downmixing or modifying input.
// Correlation is mean-centred Pearson correlation. Side-to-mid is an RMS ratio,
// not a perceptual stereo-width score. At least two finite sample pairs are needed.
[[nodiscard]] StereoMetrics measure_stereo(
    std::span<const float> left, std::span<const float> right) noexcept;

} // namespace aia::analysis
