#include "aia/analysis/metrics.hpp"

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
    using aia::analysis::measure_signal;

    const std::vector<float> empty;
    const auto empty_result = measure_signal(empty);
    require(empty_result.sample_count == 0, "empty sample count");
    require(empty_result.rms_dbfs == -120.0, "empty RMS floor");

    const std::vector<float> silence(16, 0.0F);
    const auto silent = measure_signal(silence);
    require(silent.sample_count == 16, "sample count for silence");
    require(silent.finite_sample_count == 16, "finite count for silence");
    require(near(silent.sample_peak_linear, 0.0), "silence peak");
    require(near(silent.rms_linear, 0.0), "silence RMS");

    const std::vector<float> full_scale{1.0F, -1.0F, 1.0F, -1.0F};
    const auto full = measure_signal(full_scale);
    require(near(full.sample_peak_linear, 1.0), "full-scale peak");
    require(near(full.sample_peak_dbfs, 0.0), "full-scale dBFS");
    require(near(full.rms_linear, 1.0), "full-scale RMS");

    const std::vector<float> half_scale{0.5F, -0.5F};
    const auto half = measure_signal(half_scale);
    require(near(half.sample_peak_dbfs, -6.020599913, 1e-5), "half-scale peak dBFS");
    require(near(half.rms_linear, 0.5), "half-scale RMS");

    const std::vector<float> above_full_scale{2.0F, -2.0F};
    const auto above = measure_signal(above_full_scale);
    require(near(above.sample_peak_dbfs, 6.020599913, 1e-5),
            "over-range sample is reported above 0 dBFS");

    const float nan = std::numeric_limits<float>::quiet_NaN();
    const float inf = std::numeric_limits<float>::infinity();
    const std::vector<float> with_invalid{0.5F, nan, -0.5F, inf};
    const auto invalid = measure_signal(with_invalid);
    require(invalid.contains_non_finite_samples, "non-finite sample flag");
    require(invalid.non_finite_sample_count == 2, "non-finite count");
    require(invalid.finite_sample_count == 2, "finite count after exclusions");
    require(invalid.sample_count == 4, "total count includes invalid samples");
    require(near(invalid.sample_peak_linear, 0.5), "finite peak preserved");

    const std::vector<float> only_invalid{nan, inf};
    const auto no_finite = measure_signal(only_invalid);
    require(no_finite.finite_sample_count == 0, "zero finite samples");
    require(no_finite.non_finite_sample_count == 2, "all invalid samples counted");
    require(no_finite.rms_linear == 0.0, "no invalid samples included in RMS");

    const std::vector<double> double_precision{0.25, -0.75, 0.5};
    const auto double_result = measure_signal(double_precision);
    require(double_result.sample_count == 3, "double-precision sample count");
    require(near(double_result.sample_peak_linear, 0.75), "double-precision peak");
    require(near(double_result.rms_linear, std::sqrt((0.25 * 0.25 + 0.75 * 0.75 + 0.5 * 0.5) / 3.0)),
            "double-precision RMS");

    const double double_nan = std::numeric_limits<double>::quiet_NaN();
    const std::vector<double> double_with_invalid{0.5, double_nan};
    const auto double_invalid = measure_signal(double_with_invalid);
    require(double_invalid.contains_non_finite_samples, "double non-finite flag");
    require(double_invalid.finite_sample_count == 1, "double finite sample count");
    require(double_invalid.non_finite_sample_count == 1, "double non-finite sample count");

    std::cout << "All metric tests passed.\n";
    return EXIT_SUCCESS;
}
