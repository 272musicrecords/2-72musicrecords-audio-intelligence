#include "aia/analysis/stereo.hpp"

#include <cmath>
#include <cstdlib>
#include <iostream>
#include <limits>
#include <vector>

namespace {
void require(bool condition, const char* message) {
    if (!condition) {
        std::cerr << "FAIL: " << message << '\n';
        std::exit(EXIT_FAILURE);
    }
}
bool near(double actual, double expected, double tolerance = 1e-6) {
    return std::abs(actual - expected) <= tolerance;
}
} // namespace

int main() {
    using aia::analysis::StereoAnalysisError;
    using aia::analysis::measure_stereo;

    const std::vector<float> mono{1.0F, -1.0F, 0.5F, -0.5F};
    const auto identical = measure_stereo(mono, mono);
    require(identical.error == StereoAnalysisError::none, "identical stereo channels accepted");
    require(identical.correlation_valid && near(identical.correlation, 1.0), "identical channels correlate +1");
    require(near(identical.side_rms_dbfs, -120.0), "identical channels have silent side");
    require(identical.side_to_mid_valid, "side-to-mid ratio valid with nonzero mid");

    const std::vector<float> inverted{-1.0F, 1.0F, -0.5F, 0.5F};
    const auto opposite = measure_stereo(mono, inverted);
    require(opposite.correlation_valid && near(opposite.correlation, -1.0), "polarity-inverted channels correlate -1");
    require(near(opposite.mid_rms_dbfs, -120.0), "polarity-inverted channels cancel in mid");
    require(!opposite.side_to_mid_valid, "side-to-mid ratio invalid when mid is silent");

    const std::vector<float> different{0.5F, -0.5F, 0.25F, -0.25F};
    const auto width = measure_stereo(mono, different);
    require(width.correlation_valid && near(width.correlation, 1.0), "scaled channels correlate +1");
    require(width.side_to_mid_valid, "side-to-mid ratio available");

    // Statistics merged from separate host-sized blocks must equal a full-file pass.
    aia::analysis::StereoSufficientStatistics merged{};
    aia::analysis::accumulate_stereo(
        merged, std::span<const float>(mono.data(), 2),
        std::span<const float>(different.data(), 2));
    aia::analysis::accumulate_stereo(
        merged, std::span<const float>(mono.data() + 2, 2),
        std::span<const float>(different.data() + 2, 2));
    const auto mergedMetrics = aia::analysis::finalize_stereo(merged);
    require(mergedMetrics.error == StereoAnalysisError::none,
            "merged stereo statistics are finalizable");
    require(near(mergedMetrics.left_rms_dbfs, width.left_rms_dbfs),
            "merged left RMS matches full pass");
    require(near(mergedMetrics.right_rms_dbfs, width.right_rms_dbfs),
            "merged right RMS matches full pass");
    require(near(mergedMetrics.mid_rms_dbfs, width.mid_rms_dbfs),
            "merged mid RMS matches full pass");
    require(near(mergedMetrics.side_rms_dbfs, width.side_rms_dbfs),
            "merged side RMS matches full pass");
    require(near(mergedMetrics.correlation, width.correlation),
            "merged correlation matches full pass");

    const std::vector<double> doubleLeft{1.0, -1.0, 0.5, -0.5};
    const std::vector<double> doubleRight{1.0, -1.0, 0.5, -0.5};
    aia::analysis::StereoSufficientStatistics doubleStats{};
    aia::analysis::accumulate_stereo(doubleStats, doubleLeft, doubleRight);
    const auto doubleResult = aia::analysis::finalize_stereo(doubleStats);
    require(doubleResult.error == StereoAnalysisError::none &&
            doubleResult.correlation_valid && near(doubleResult.correlation, 1.0),
            "64-bit host audio statistics are supported");

    const auto mismatch = measure_stereo(mono, std::span<const float>(different.data(), 2));
    require(mismatch.error == StereoAnalysisError::mismatched_channel_lengths, "unequal lengths rejected");

    const float nan = std::numeric_limits<float>::quiet_NaN();
    const std::vector<float> invalid_left{1.0F, nan, -1.0F};
    const std::vector<float> invalid_right{1.0F, 0.0F, -1.0F};
    const auto filtered = measure_stereo(invalid_left, invalid_right);
    require(filtered.finite_pair_count == 2, "non-finite pairs excluded");
    require(filtered.non_finite_pair_count == 1, "non-finite pair counted");
    require(filtered.correlation_valid && near(filtered.correlation, 1.0), "valid pairs retained");

    const std::vector<float> constant{0.25F, 0.25F, 0.25F};
    const auto no_variance = measure_stereo(constant, constant);
    require(!no_variance.correlation_valid, "correlation invalid for zero-variance channels");

    const std::vector<float> empty;
    const auto too_short = measure_stereo(empty, empty);
    require(too_short.error == StereoAnalysisError::insufficient_finite_samples, "empty input rejected");

    std::cout << "All stereo tests passed.\n";
    return EXIT_SUCCESS;
}
