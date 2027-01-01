#include "aia/analysis/metrics.hpp"

#include <algorithm>
#include <cmath>

namespace aia::analysis {
namespace {
constexpr double kDbFloor = -120.0;

[[nodiscard]] double to_dbfs(double linear) noexcept {
    if (!(linear > 0.0) || !std::isfinite(linear)) {
        return kDbFloor;
    }
    return std::max(kDbFloor, 20.0 * std::log10(linear));
}

template <typename Sample>
[[nodiscard]] SignalMetrics measure_signal_impl(
    std::span<const Sample> samples) noexcept {
    SignalMetrics result{};
    result.sample_count = samples.size();

    long double sum_squares = 0.0L;
    double peak = 0.0;

    for (const Sample sample : samples) {
        if (!std::isfinite(sample)) {
            ++result.non_finite_sample_count;
            result.contains_non_finite_samples = true;
            continue;
        }

        ++result.finite_sample_count;
        const double value = static_cast<double>(sample);
        peak = std::max(peak, std::abs(value));
        sum_squares += static_cast<long double>(value) *
                       static_cast<long double>(value);
    }

    result.sample_peak_linear = peak;
    result.sample_peak_dbfs = to_dbfs(peak);

    if (result.finite_sample_count > 0) {
        result.rms_linear = std::sqrt(
            static_cast<double>(sum_squares /
                                static_cast<long double>(result.finite_sample_count)));
        result.rms_dbfs = to_dbfs(result.rms_linear);
    }

    return result;
}
} // namespace

SignalMetrics measure_signal(std::span<const float> samples) noexcept {
    return measure_signal_impl(samples);
}

SignalMetrics measure_signal(std::span<const double> samples) noexcept {
    return measure_signal_impl(samples);
}

} // namespace aia::analysis
