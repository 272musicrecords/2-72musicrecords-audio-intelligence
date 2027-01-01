#pragma once

#include <cstddef>
#include <span>

namespace aia::analysis {

enum class TruePeakError {
    none,
    empty_audio,
    non_finite_samples,
    sample_count_overflow,
    invalid_measurement,
};

struct TruePeakMetrics {
    TruePeakError error{TruePeakError::empty_audio};
    double true_peak_linear{0.0};
    double true_peak_dbtp{-120.0};
    std::size_t sample_count{0U};

    [[nodiscard]] bool available() const noexcept {
        return error == TruePeakError::none;
    }
};

// Annex 2, ITU-R BS.1770-6: 4x oversampling through the specified
// 48-tap / 4-phase FIR interpolation filter. The exact sample peak is also
// included so the estimate can never under-read an input sample instant.
[[nodiscard]] TruePeakMetrics measure_true_peak(
    std::span<const float> samples) noexcept;

[[nodiscard]] const char* to_string(TruePeakError error) noexcept;

} // namespace aia::analysis
