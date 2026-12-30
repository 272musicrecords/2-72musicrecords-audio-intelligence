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

    const std::vector<float> silence(16, 0.0F);
    const auto silent = measure_signal(silence);
    require(silent.sample_count == 16, "sample count for silence");
    require(near(silent.sample_peak_linear, 0.0), "silence peak");
    require(near(silent.rms_linear, 0.0), "silence RMS");

    const std::vector<float> full_scale{1.0F, -1.0F, 1.0F, -1.0F};
    const auto full = measure_signal(full_scale);
    require(near(full.sample_peak_linear, 1.0), "full-scale peak");
    require(near(full.sample_peak_dbfs, 0.0), "full-scale dBFS");
    require(near(full.rms_linear, 1.0), "full-scale RMS");

    const std::vector<float> half_scale{0.5F, -0.5F};
    const auto half = measure_signal(half_scale);
    require(near(half.sample_peak_dbfs, -6.020599913, 1e-5),
            "half-scale peak dBFS");
    require(near(half.rms_linear, 0.5), "half-scale RMS");

    const std::vector<float> with_nan{
        0.5F, std::numeric_limits<float>::quiet_NaN(), -0.5F
    };
    const auto invalid = measure_signal(with_nan);
    require(invalid.contains_non_finite_samples, "non-finite sample flag");
    require(near(invalid.sample_peak_linear, 0.5), "finite peak preserved");

    std::cout << "All metric tests passed.\n";
    return EXIT_SUCCESS;
}
