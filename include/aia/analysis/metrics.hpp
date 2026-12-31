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
    std::size_t finite_sample_count{0};
    std::size_t non_finite_sample_count{0};
    bool contains_non_finite_samples{false};
};

// Computes sample peak and RMS over finite samples only. sample_count includes
// all input samples; the finite/non-finite counters make any exclusions explicit.
// This does not calculate true peak, LUFS, clipping duration, or perceptual quality.
[[nodiscard]] SignalMetrics measure_signal(std::span<const float> samples) noexcept;
[[nodiscard]] SignalMetrics measure_signal(std::span<const double> samples) noexcept;

} // namespace aia::analysis
