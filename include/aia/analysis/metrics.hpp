#pragma once

#include <cstddef>
#include <span>

namespace aia::analysis {

struct SignalMetrics {
    double sample_peak_linear{0.0};
    double sample_peak_dbfs{-120.0};
    double rms_linear{0.0};
    double rms_dbfs{-120.0};
    std::size_t sample_count{0};
    bool contains_non_finite_samples{false};
};

// Computes basic sample-domain metrics. This does not calculate true peak,
// integrated loudness (LUFS), or make perceptual judgments.
[[nodiscard]] SignalMetrics measure_signal(std::span<const float> samples) noexcept;

} // namespace aia::analysis
