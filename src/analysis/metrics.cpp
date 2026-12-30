#include "aia/analysis/metrics.hpp"

#include <algorithm>
#include <cmath>
#include <limits>

namespace aia::analysis {
namespace {
constexpr double kDbFloor = -120.0;

[[nodiscard]] double to_dbfs(double linear) noexcept {
    if (!(linear > 0.0) || !std::isfinite(linear)) {
        return kDbFloor;
    }
    return std::max(kDbFloor, 20.0 * std::log10(linear));
}
} // namespace

SignalMetrics measure_signal(std::span<const float> samples) noexcept {
    SignalMetrics result{};
    result.sample_count = samples.size();

    if (samples.empty()) {
        return result;
    }

    long double sum_squares = 0.0L;
    double peak = 0.0;

    for (const float sample : samples) {
        if (!std::isfinite(sample)) {
            result.contains_non_finite_samples = true;
            continue;
        }

        const double value = static_cast<double>(sample);
        peak = std::max(peak, std::abs(value));
        sum_squares += static_cast<long double>(value) *
                       static_cast<long double>(value);
    }

    const auto valid_count = static_cast<std::size_t>(
        std::count_if(samples.begin(), samples.end(),
                      [](float value) { return std::isfinite(value); }));

    result.sample_peak_linear = peak;
    result.sample_peak_dbfs = to_dbfs(peak);

    if (valid_count > 0) {
        result.rms_linear = std::sqrt(
            static_cast<double>(sum_squares /
                                static_cast<long double>(valid_count)));
        result.rms_dbfs = to_dbfs(result.rms_linear);
    }

    return result;
}

} // namespace aia::analysis
