#include "aia/analysis/loudness.hpp"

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

std::vector<float> makeTone(std::uint32_t sampleRate, double amplitude, double seconds) {
    const auto count = static_cast<std::size_t>(
        std::llround(static_cast<double>(sampleRate) * seconds));
    std::vector<float> samples(count);
    for (std::size_t i = 0U; i < count; ++i) {
        const double time = static_cast<double>(i) / static_cast<double>(sampleRate);
        samples[i] = static_cast<float>(
            amplitude * std::sin(2.0 * 3.14159265358979323846 * 997.0 * time));
    }
    return samples;
}
}

int main() {
    using aia::analysis::LoudnessError;
    using aia::analysis::measure_integrated_loudness;

    auto mono = makeTone(48000U, 1.0, 2.0);
    const auto monoResult = measure_integrated_loudness(
        std::vector<std::vector<float>>{mono}, 48000U);
    require(monoResult.available(), "a full-scale 997 Hz mono sine produces integrated loudness");
    require(std::abs(monoResult.integrated_lufs - (-3.0103)) < 0.03,
            "a 0 dBFS 997 Hz mono sine measures approximately -3.01 LKFS/LUFS");
    require(monoResult.total_gating_blocks == 17U &&
            monoResult.relative_gated_blocks == 17U,
            "400 ms blocks use 100 ms hops and retain the steady-state sine blocks");

    auto halfLevel = makeTone(48000U, 0.5, 2.0);
    const auto halfResult = measure_integrated_loudness(
        std::vector<std::vector<float>>{halfLevel}, 48000U);
    require(halfResult.available(), "a half-level tone remains measurable");
    require(std::abs((monoResult.integrated_lufs - halfResult.integrated_lufs) - 6.0206) < 0.03,
            "halving signal amplitude lowers integrated loudness by 6.02 LU");

    auto right = mono;
    const auto stereoResult = measure_integrated_loudness(
        std::vector<std::vector<float>>{mono, right}, 48000U);
    require(stereoResult.available(), "a dual-mono stereo programme is measurable");
    require(std::abs(stereoResult.integrated_lufs - monoResult.integrated_lufs - 3.0103) < 0.03,
            "two equal channel-power contributions increase loudness by 3.01 LU");

    auto tone441 = makeTone(44100U, 1.0, 2.0);
    const auto result441 = measure_integrated_loudness(
        std::vector<std::vector<float>>{tone441}, 44100U);
    require(result441.available(), "44.1 kHz uses correctly warped K-weighting coefficients");
    require(std::abs(result441.integrated_lufs - (-3.0103)) < 0.04,
            "44.1 kHz K-weighting matches the 997 Hz reference tone");

    auto tone320 = makeTone(32000U, 1.0, 2.0);
    const auto result320 = measure_integrated_loudness(
        std::vector<std::vector<float>>{tone320}, 32000U);
    require(result320.available(), "32 kHz uses correctly warped K-weighting coefficients");
    require(std::abs(result320.integrated_lufs - (-3.0103)) < 0.05,
            "32 kHz K-weighting matches the 997 Hz reference tone");

    // The quiet passage remains above the absolute gate but is below the
    // relative gate derived from the absolute-gated mean.
    auto loudPassage = makeTone(48000U, 0.5, 1.0);
    auto quietPassage = makeTone(48000U, 0.005, 1.0);
    std::vector<float> gatedProgramme;
    gatedProgramme.reserve(loudPassage.size() + quietPassage.size());
    gatedProgramme.insert(gatedProgramme.end(), loudPassage.begin(), loudPassage.end());
    gatedProgramme.insert(gatedProgramme.end(), quietPassage.begin(), quietPassage.end());
    const auto gatedResult = measure_integrated_loudness(
        std::vector<std::vector<float>>{gatedProgramme}, 48000U);
    require(gatedResult.available(), "two-level programme produces a valid integrated result");
    require(gatedResult.total_gating_blocks == 17U &&
            gatedResult.absolute_gated_blocks == 17U &&
            gatedResult.relative_gated_blocks == 10U,
            "relative gating excludes quiet blocks while retaining the loud passage and transition blocks");

    auto shortTone = makeTone(48000U, 1.0, 0.25);
    require(measure_integrated_loudness(
                std::vector<std::vector<float>>{shortTone}, 48000U).error ==
                LoudnessError::insufficient_duration,
            "incomplete 400 ms blocks are not used");

    std::vector<float> silence(48000U, 0.0F);
    require(measure_integrated_loudness(
                std::vector<std::vector<float>>{silence}, 48000U).error ==
                LoudnessError::below_absolute_gate,
            "silence below -70 LKFS does not receive a fabricated loudness value");

    auto nonFinite = makeTone(48000U, 0.5, 1.0);
    nonFinite[nonFinite.size() / 2U] = std::numeric_limits<float>::quiet_NaN();
    require(measure_integrated_loudness(
                std::vector<std::vector<float>>{nonFinite}, 48000U).error ==
                LoudnessError::non_finite_samples,
            "non-finite samples make the integrated loudness unavailable");

    require(measure_integrated_loudness(
                std::vector<std::vector<float>>{mono}, 96000U).error ==
                LoudnessError::unsupported_sample_rate,
            "96 kHz is not measured without the BS.1770-6 high-rate low-pass stage");

    require(measure_integrated_loudness(
                std::vector<std::vector<float>>{mono, mono, mono}, 48000U).error ==
                LoudnessError::unsupported_channel_count,
            "ambiguous multichannel layouts are not treated as stereo");

    auto mismatched = makeTone(48000U, 0.5, 1.0);
    mismatched.pop_back();
    require(measure_integrated_loudness(
                std::vector<std::vector<float>>{mono, mismatched}, 48000U).error ==
                LoudnessError::channel_length_mismatch,
            "stereo input channels must have identical lengths");

    std::cout << "All integrated loudness tests passed.\n";
    return EXIT_SUCCESS;
}
