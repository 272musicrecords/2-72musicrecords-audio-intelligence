#include "aia/analysis/stereo.hpp"

#include <algorithm>
#include <cmath>

namespace aia::analysis {
namespace {
constexpr double kDbFloor = -120.0;

[[nodiscard]] double to_dbfs(double linear) noexcept {
    if (!(linear > 0.0) || !std::isfinite(linear)) return kDbFloor;
    return std::max(kDbFloor, 20.0 * std::log10(linear));
}
} // namespace

StereoMetrics measure_stereo(std::span<const float> left,
                             std::span<const float> right) noexcept {
    StereoMetrics result{};
    if (left.size() != right.size()) {
        result.error = StereoAnalysisError::mismatched_channel_lengths;
        return result;
    }

    result.sample_count = left.size();
    long double sum_left = 0.0L;
    long double sum_right = 0.0L;
    long double sum_mid = 0.0L;
    long double sum_side = 0.0L;
    long double sum_l = 0.0L;
    long double sum_r = 0.0L;
    long double sum_ll = 0.0L;
    long double sum_rr = 0.0L;
    long double sum_lr = 0.0L;

    for (std::size_t i = 0; i < left.size(); ++i) {
        const double l = static_cast<double>(left[i]);
        const double r = static_cast<double>(right[i]);
        if (!std::isfinite(l) || !std::isfinite(r)) {
            ++result.non_finite_pair_count;
            continue;
        }
        ++result.finite_pair_count;
        const double mid = 0.5 * (l + r);
        const double side = 0.5 * (l - r);
        sum_left += static_cast<long double>(l) * l;
        sum_right += static_cast<long double>(r) * r;
        sum_mid += static_cast<long double>(mid) * mid;
        sum_side += static_cast<long double>(side) * side;
        sum_l += l;
        sum_r += r;
        sum_ll += static_cast<long double>(l) * l;
        sum_rr += static_cast<long double>(r) * r;
        sum_lr += static_cast<long double>(l) * r;
    }

    if (result.finite_pair_count < 2) {
        result.error = StereoAnalysisError::insufficient_finite_samples;
        return result;
    }

    const long double count = static_cast<long double>(result.finite_pair_count);
    const double left_rms = std::sqrt(static_cast<double>(sum_left / count));
    const double right_rms = std::sqrt(static_cast<double>(sum_right / count));
    const double mid_rms = std::sqrt(static_cast<double>(sum_mid / count));
    const double side_rms = std::sqrt(static_cast<double>(sum_side / count));
    result.left_rms_dbfs = to_dbfs(left_rms);
    result.right_rms_dbfs = to_dbfs(right_rms);
    result.mid_rms_dbfs = to_dbfs(mid_rms);
    result.side_rms_dbfs = to_dbfs(side_rms);

    if (mid_rms > 0.0) {
        result.side_to_mid_db = 20.0 * std::log10(side_rms / mid_rms);
        result.side_to_mid_valid = std::isfinite(result.side_to_mid_db);
    }

    const long double covariance = sum_lr - (sum_l * sum_r / count);
    const long double variance_l = sum_ll - (sum_l * sum_l / count);
    const long double variance_r = sum_rr - (sum_r * sum_r / count);
    if (variance_l > 0.0L && variance_r > 0.0L) {
        const long double denominator = std::sqrt(variance_l * variance_r);
        const long double value = covariance / denominator;
        if (std::isfinite(static_cast<double>(value))) {
            result.correlation = std::clamp(static_cast<double>(value), -1.0, 1.0);
            result.correlation_valid = true;
        }
    }
    return result;
}

} // namespace aia::analysis
