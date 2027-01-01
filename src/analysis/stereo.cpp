#include "aia/analysis/stereo.hpp"

#include <algorithm>
#include <limits>
#include <cmath>

namespace aia::analysis {
namespace {
constexpr double kDbFloor = -120.0;

[[nodiscard]] double to_dbfs(double linear) noexcept {
    if (!(linear > 0.0) || !std::isfinite(linear)) return kDbFloor;
    return std::max(kDbFloor, 20.0 * std::log10(linear));
}
} // namespace


namespace {
template <typename Sample>
void accumulate_stereo_impl(StereoSufficientStatistics& statistics,
                             std::span<const Sample> left,
                             std::span<const Sample> right) noexcept {
    if (statistics.error != StereoAnalysisError::none) return;
    if (left.size() != right.size()) {
        statistics.error = StereoAnalysisError::mismatched_channel_lengths;
        return;
    }

    if (left.size() > std::numeric_limits<std::size_t>::max() - statistics.sample_count) {
        statistics.sample_count = std::numeric_limits<std::size_t>::max();
    } else {
        statistics.sample_count += left.size();
    }

    for (std::size_t i = 0; i < left.size(); ++i) {
        const long double l = static_cast<long double>(left[i]);
        const long double r = static_cast<long double>(right[i]);
        if (!std::isfinite(l) || !std::isfinite(r)) {
            ++statistics.non_finite_pair_count;
            continue;
        }

        ++statistics.finite_pair_count;
        const long double mid = 0.5L * (l + r);
        const long double side = 0.5L * (l - r);
        statistics.sum_left += l;
        statistics.sum_right += r;
        statistics.sum_left_squared += l * l;
        statistics.sum_right_squared += r * r;
        statistics.sum_left_right += l * r;
        statistics.sum_mid_squared += mid * mid;
        statistics.sum_side_squared += side * side;
    }
}

[[nodiscard]] double to_dbfs(long double linear) noexcept {
    if (!(linear > 0.0L) || !std::isfinite(linear)) return -120.0;
    return std::max(-120.0, static_cast<double>(20.0L * std::log10(linear)));
}
} // namespace

void accumulate_stereo(StereoSufficientStatistics& statistics,
                       std::span<const float> left,
                       std::span<const float> right) noexcept {
    accumulate_stereo_impl(statistics, left, right);
}

void accumulate_stereo(StereoSufficientStatistics& statistics,
                       std::span<const double> left,
                       std::span<const double> right) noexcept {
    accumulate_stereo_impl(statistics, left, right);
}

StereoMetrics finalize_stereo(
    const StereoSufficientStatistics& statistics) noexcept {
    StereoMetrics result{};
    result.sample_count = statistics.sample_count;
    result.finite_pair_count = statistics.finite_pair_count;
    result.non_finite_pair_count = statistics.non_finite_pair_count;
    if (statistics.error != StereoAnalysisError::none) {
        result.error = statistics.error;
        return result;
    }
    if (statistics.finite_pair_count < 2) {
        result.error = StereoAnalysisError::insufficient_finite_samples;
        return result;
    }

    const long double count = static_cast<long double>(statistics.finite_pair_count);
    const long double left_rms = std::sqrt(statistics.sum_left_squared / count);
    const long double right_rms = std::sqrt(statistics.sum_right_squared / count);
    const long double mid_rms = std::sqrt(statistics.sum_mid_squared / count);
    const long double side_rms = std::sqrt(statistics.sum_side_squared / count);
    result.left_rms_dbfs = to_dbfs(left_rms);
    result.right_rms_dbfs = to_dbfs(right_rms);
    result.mid_rms_dbfs = to_dbfs(mid_rms);
    result.side_rms_dbfs = to_dbfs(side_rms);

    if (mid_rms > 0.0L) {
        result.side_to_mid_db = result.side_rms_dbfs - result.mid_rms_dbfs;
        result.side_to_mid_valid = true;
    }

    const long double covariance =
        statistics.sum_left_right - (statistics.sum_left * statistics.sum_right / count);
    const long double variance_left =
        statistics.sum_left_squared - (statistics.sum_left * statistics.sum_left / count);
    const long double variance_right =
        statistics.sum_right_squared - (statistics.sum_right * statistics.sum_right / count);
    if (variance_left > 0.0L && variance_right > 0.0L) {
        const long double value =
            (covariance / std::sqrt(variance_left)) / std::sqrt(variance_right);
        if (std::isfinite(value)) {
            result.correlation = std::clamp(static_cast<double>(value), -1.0, 1.0);
            result.correlation_valid = true;
        }
    }
    return result;
}

StereoMetrics measure_stereo(std::span<const float> left,
                             std::span<const float> right) noexcept {
    StereoSufficientStatistics statistics{};
    accumulate_stereo(statistics, left, right);
    return finalize_stereo(statistics);
}

} // namespace aia::analysis
