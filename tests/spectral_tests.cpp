#include "aia/analysis/spectral.hpp"
#include <cmath>
#include <cstdlib>
#include <iostream>
#include <numbers>
#include <span>
#include <vector>
namespace {
void require(bool condition, const char* message) {
    if (!condition) { std::cerr << "FAIL: " << message << '\n'; std::exit(EXIT_FAILURE); }
}
bool near(double actual, double expected, double tolerance = 1e-4) {
    return std::abs(actual - expected) <= tolerance;
}
std::vector<float> make_sine(std::size_t count, double sample_rate,
    double frequency, double amplitude) {
    std::vector<float> samples(count);
    for (std::size_t i = 0; i < count; ++i)
        samples[i] = static_cast<float>(amplitude * std::sin(
            2.0 * std::numbers::pi * frequency * static_cast<double>(i) / sample_rate));
    return samples;
}
}
int main() {
    constexpr double sr = 48000.0;
    constexpr std::size_t n = 2048, hop = 1024;
    constexpr double frequency = 40.0 * sr / static_cast<double>(n);
    const auto vocal = make_sine(n + hop, sr, frequency, 0.25);
    const auto beat = make_sine(n + hop, sr, frequency, 0.5);
    const auto in_band = aia::analysis::measure_band_energy(vocal, sr, n, hop, {800.0, 1100.0});
    require(in_band.error == aia::analysis::BandAnalysisError::none, "valid band analysis");
    require(in_band.frames.size() == 2, "expected frame count");
    require(in_band.frames[0].valid, "valid sine frame");
    require(near(in_band.frames[0].rms_linear, 0.25 / std::sqrt(2.0), 0.01),
            "band RMS for bin-centred sine");
    const auto out_band = aia::analysis::measure_band_energy(vocal, sr, n, hop, {2500.0, 3500.0});
    require(out_band.error == aia::analysis::BandAnalysisError::none, "valid out-of-band analysis");
    require(out_band.frames[0].rms_dbfs < -80.0, "out-of-band sine energy");
    const auto comparison = aia::analysis::analyze_band_competition(
        vocal, beat, sr, n, hop, {800.0, 1100.0});
    require(comparison.error == aia::analysis::BandAnalysisError::none, "valid stem comparison");
    require(comparison.frames.size() == 2, "comparison frame count");
    require(comparison.frames[0].valid, "comparison frame valid");
    require(near(comparison.frames[0].beat_minus_vocal_db, 6.0206, 0.02),
            "beat-vocal level difference");
    const auto mismatch = aia::analysis::analyze_band_competition(
        vocal, std::span<const float>(beat.data(), beat.size() - 1), sr, n, hop, {800.0, 1100.0});
    require(mismatch.error != aia::analysis::BandAnalysisError::none, "mismatched stems rejected");
    const auto bad_frame = aia::analysis::measure_band_energy(vocal, sr, 1000, hop, {800.0, 1100.0});
    require(bad_frame.error == aia::analysis::BandAnalysisError::invalid_frame_size,
            "non-power-of-two frame rejected");
    std::cout << "All spectral tests passed.\n";
}
