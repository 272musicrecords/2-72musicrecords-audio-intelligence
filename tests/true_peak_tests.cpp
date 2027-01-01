#include "aia/analysis/metrics.hpp"
#include "aia/analysis/true_peak.hpp"

#include <cmath>
#include <cstdlib>
#include <iostream>
#include <limits>
#include <numbers>
#include <vector>

namespace {
void require(bool condition, const char* message) {
    if (!condition) {
        std::cerr << "FAIL: " << message << '\n';
        std::exit(EXIT_FAILURE);
    }
}
}

int main() {
    using aia::analysis::TruePeakError;
    using aia::analysis::measure_signal;
    using aia::analysis::measure_true_peak;

    std::vector<float> oneKilohertz(48000U);
    for (std::size_t sample = 0U; sample < oneKilohertz.size(); ++sample) {
        const double time = static_cast<double>(sample) / 48000.0;
        oneKilohertz[sample] = static_cast<float>(
            std::sin(2.0 * std::numbers::pi * 1000.0 * time));
    }
    const auto fullScale = measure_true_peak(oneKilohertz);
    require(fullScale.available(), "finite 48 kHz audio produces a true-peak result");
    require(fullScale.sample_count == oneKilohertz.size(),
            "true-peak report retains the input sample count");
    require(std::abs(fullScale.true_peak_dbtp) < 0.05,
            "a full-scale 1 kHz sine measures approximately 0 dBTP");

    // A quarter-rate sine with a pi/4 phase offset has sample peaks about
    // 3.01 dB below its continuous waveform peak. The Annex 2 interpolation
    // filter must recover that inter-sample peak.
    std::vector<float> interSamplePeak(48000U);
    for (std::size_t sample = 0U; sample < interSamplePeak.size(); ++sample) {
        const double time = static_cast<double>(sample) / 48000.0;
        interSamplePeak[sample] = static_cast<float>(
            std::sin(2.0 * std::numbers::pi * 12000.0 * time +
                     std::numbers::pi / 4.0));
    }
    const auto samplePeak = measure_signal(interSamplePeak);
    const auto interSample = measure_true_peak(interSamplePeak);
    require(interSample.available(), "quarter-rate inter-sample peak is measurable");
    require(interSample.true_peak_linear >= samplePeak.sample_peak_linear,
            "true-peak result never under-reads the original sample instants");
    require(interSample.true_peak_dbtp - samplePeak.sample_peak_dbfs > 2.8,
            "4x oversampling recovers the expected inter-sample peak");
    require(std::abs(interSample.true_peak_dbtp - 0.08) < 0.15,
            "Annex 2 FIR interpolation returns the expected near-0 dBTP peak");

    std::vector<float> halfLevel(48000U);
    for (std::size_t sample = 0U; sample < halfLevel.size(); ++sample) {
        const double time = static_cast<double>(sample) / 48000.0;
        halfLevel[sample] = static_cast<float>(
            0.5 * std::sin(2.0 * std::numbers::pi * 12000.0 * time +
                           std::numbers::pi / 4.0));
    }
    const auto halfResult = measure_true_peak(halfLevel);
    require(halfResult.available(), "half-level waveform remains measurable");
    require(std::abs((interSample.true_peak_dbtp - halfResult.true_peak_dbtp) - 6.0206) < 0.03,
            "halving amplitude reduces true peak by 6.02 dB");

    const std::vector<float> silence(1024U, 0.0F);
    const auto silentResult = measure_true_peak(silence);
    require(silentResult.available() && silentResult.true_peak_linear == 0.0 &&
            silentResult.true_peak_dbtp == -120.0,
            "digital silence uses the analyzer floor without a fabricated peak");

    require(measure_true_peak({}).error == TruePeakError::empty_audio,
            "empty audio is explicitly unavailable");

    auto nonFinite = oneKilohertz;
    nonFinite[nonFinite.size() / 2U] = std::numeric_limits<float>::quiet_NaN();
    require(measure_true_peak(nonFinite).error == TruePeakError::non_finite_samples,
            "non-finite audio cannot produce a valid true-peak value");

    auto infinite = oneKilohertz;
    infinite[infinite.size() / 3U] = std::numeric_limits<float>::infinity();
    require(measure_true_peak(infinite).error == TruePeakError::non_finite_samples,
            "infinite samples cannot produce a valid true-peak value");

    std::cout << "All ITU-R BS.1770-6 Annex 2 true-peak tests passed.\n";
    return EXIT_SUCCESS;
}
