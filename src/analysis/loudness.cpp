#include "aia/analysis/loudness.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <limits>
#include <vector>

namespace aia::analysis {
namespace {

constexpr double kReferenceSampleRate = 48000.0;
constexpr double kLoudnessOffset = -0.691;
constexpr double kAbsoluteGateLufs = -70.0;
constexpr double kRelativeGateOffsetLufs = -10.0;
constexpr double kGateBlockSeconds = 0.400;
constexpr double kGateHopSeconds = 0.100;
constexpr std::uint32_t kMinimumSupportedSampleRate = 32000U;
constexpr std::uint32_t kMaximumSupportedSampleRate = 48000U;

// ITU-R BS.1770-6 Annex 1, Tables 1 and 2 (48 kHz reference coefficients).
constexpr std::array<double, 5> kStageOne{
    1.53512485958697, -2.69169618940638, 1.19839281085285,
    -1.69065929318241, 0.73248077421585};
constexpr std::array<double, 5> kStageTwo{
    1.0, -2.0, 1.0, -1.99004745483398, 0.99007225036621};

struct BiquadCoefficients {
    double b0{1.0};
    double b1{0.0};
    double b2{0.0};
    double a1{0.0};
    double a2{0.0};
};

struct Biquad {
    BiquadCoefficients coefficients{};
    double state1{0.0};
    double state2{0.0};

    [[nodiscard]] double process(double input) noexcept {
        const double output = coefficients.b0 * input + state1;
        state1 = coefficients.b1 * input - coefficients.a1 * output + state2;
        state2 = coefficients.b2 * input - coefficients.a2 * output;
        return output;
    }
};

[[nodiscard]] BiquadCoefficients warpFrom48k(
    const std::array<double, 5>& reference,
    std::uint32_t sampleRateHz) noexcept {
    const double ratio = static_cast<double>(sampleRateHz) / kReferenceSampleRate;
    const double b0 = reference[0];
    const double b1 = reference[1];
    const double b2 = reference[2];
    const double a1 = reference[3];
    const double a2 = reference[4];

    // Invert the 48 kHz bilinear transform to an analog prototype, scale its
    // normalized frequency for the target rate, then transform it back.
    // This preserves the specified response at 48 kHz and frequency-warps
    // the same prototype for supported lower sample rates.
    const std::array<double, 3> numerator{
        b0 + b1 + b2,
        2.0 * (b0 - b2) * ratio,
        (b0 - b1 + b2) * ratio * ratio};
    const std::array<double, 3> denominator{
        1.0 + a1 + a2,
        2.0 * (1.0 - a2) * ratio,
        (1.0 - a1 + a2) * ratio * ratio};

    const double digitalB0 = numerator[0] + numerator[1] + numerator[2];
    const double digitalB1 = 2.0 * (numerator[0] - numerator[2]);
    const double digitalB2 = numerator[0] - numerator[1] + numerator[2];
    const double digitalA0 = denominator[0] + denominator[1] + denominator[2];
    const double digitalA1 = 2.0 * (denominator[0] - denominator[2]);
    const double digitalA2 = denominator[0] - denominator[1] + denominator[2];

    return {
        digitalB0 / digitalA0,
        digitalB1 / digitalA0,
        digitalB2 / digitalA0,
        digitalA1 / digitalA0,
        digitalA2 / digitalA0,
    };
}

struct KWeightingFilter {
    Biquad shelf{};
    Biquad highPass{};

    explicit KWeightingFilter(std::uint32_t sampleRateHz) noexcept
        : shelf{warpFrom48k(kStageOne, sampleRateHz)},
          highPass{warpFrom48k(kStageTwo, sampleRateHz)} {}

    [[nodiscard]] double process(double sample) noexcept {
        return highPass.process(shelf.process(sample));
    }
};

[[nodiscard]] double lufsFromPower(double power) noexcept {
    if (!(power > 0.0) || !std::isfinite(power)) return -120.0;
    return kLoudnessOffset + 10.0 * std::log10(power);
}

} // namespace

const char* to_string(LoudnessError error) noexcept {
    switch (error) {
    case LoudnessError::none: return "none";
    case LoudnessError::empty_audio: return "empty_audio";
    case LoudnessError::channel_length_mismatch: return "channel_length_mismatch";
    case LoudnessError::unsupported_channel_count: return "unsupported_channel_count";
    case LoudnessError::unsupported_sample_rate: return "unsupported_sample_rate";
    case LoudnessError::insufficient_duration: return "insufficient_duration";
    case LoudnessError::non_finite_samples: return "non_finite_samples";
    case LoudnessError::below_absolute_gate: return "below_absolute_gate";
    case LoudnessError::below_relative_gate: return "below_relative_gate";
    case LoudnessError::invalid_measurement: return "invalid_measurement";
    }
    return "unknown";
}

LoudnessMetrics measure_integrated_loudness(
    std::span<const std::vector<float>> channels,
    std::uint32_t sampleRateHz) {
    LoudnessMetrics result{};
    if (channels.empty()) {
        result.error = LoudnessError::empty_audio;
        return result;
    }
    if (channels.size() > 2U) {
        result.error = LoudnessError::unsupported_channel_count;
        return result;
    }
    if (sampleRateHz < kMinimumSupportedSampleRate ||
        sampleRateHz > kMaximumSupportedSampleRate) {
        result.error = LoudnessError::unsupported_sample_rate;
        return result;
    }

    const std::size_t frameCount = channels.front().size();
    if (frameCount == 0U) {
        result.error = LoudnessError::empty_audio;
        return result;
    }
    for (const auto& channel : channels) {
        if (channel.size() != frameCount) {
            result.error = LoudnessError::channel_length_mismatch;
            return result;
        }
    }

    const auto sampleRate = static_cast<double>(sampleRateHz);
    const auto blockSamples = static_cast<std::size_t>(
        std::llround(kGateBlockSeconds * sampleRate));
    const auto hopSamples = static_cast<std::size_t>(
        std::llround(kGateHopSeconds * sampleRate));
    if (blockSamples == 0U || hopSamples == 0U || frameCount < blockSamples) {
        result.error = LoudnessError::insufficient_duration;
        return result;
    }

    // A fixed 400 ms ring buffer bounds memory independently of file length.
    // The overlap is applied by measuring a completed window every 100 ms.
    std::vector<long double> rollingSamples(blockSamples, 0.0L);
    std::vector<double> blockPowers;
    blockPowers.reserve(1U + (frameCount - blockSamples) / hopSamples);
    std::array<KWeightingFilter, 2> filters{
        KWeightingFilter(sampleRateHz), KWeightingFilter(sampleRateHz)};
    long double rollingPower = 0.0L;
    for (std::size_t frame = 0U; frame < frameCount; ++frame) {
        long double framePower = 0.0L;
        for (std::size_t channel = 0U; channel < channels.size(); ++channel) {
            const double input = static_cast<double>(channels[channel][frame]);
            if (!std::isfinite(input)) {
                result.error = LoudnessError::non_finite_samples;
                return result;
            }
            const double weighted = filters[channel].process(input);
            const long double weightedExtended = static_cast<long double>(weighted);
            framePower += weightedExtended * weightedExtended;
        }
        if (!std::isfinite(framePower) || framePower < 0.0) {
            result.error = LoudnessError::invalid_measurement;
            return result;
        }

        const std::size_t ringIndex = frame % blockSamples;
        if (frame >= blockSamples) {
            rollingPower -= rollingSamples[ringIndex];
        }
        rollingSamples[ringIndex] = framePower;
        rollingPower += framePower;
        if (!std::isfinite(rollingPower) || rollingPower < 0.0) {
            result.error = LoudnessError::invalid_measurement;
            return result;
        }

        const std::size_t samplesSeen = frame + 1U;
        if (samplesSeen >= blockSamples &&
            (samplesSeen - blockSamples) % hopSamples == 0U) {
            const double blockPower = static_cast<double>(
                rollingPower / static_cast<long double>(blockSamples));
            if (!std::isfinite(blockPower) || blockPower < 0.0) {
                result.error = LoudnessError::invalid_measurement;
                return result;
            }
            blockPowers.push_back(blockPower);
        }
    }
    result.total_gating_blocks = blockPowers.size();

    const double absoluteGatePower =
        std::pow(10.0, (kAbsoluteGateLufs - kLoudnessOffset) / 10.0);
    long double absolutePowerSum = 0.0L;
    for (const double power : blockPowers) {
        if (power > absoluteGatePower) {
            absolutePowerSum += static_cast<long double>(power);
            ++result.absolute_gated_blocks;
        }
    }
    if (result.absolute_gated_blocks == 0U) {
        result.error = LoudnessError::below_absolute_gate;
        return result;
    }

    const double absoluteMeanPower = static_cast<double>(
        absolutePowerSum / static_cast<long double>(result.absolute_gated_blocks));
    if (!(absoluteMeanPower > 0.0) || !std::isfinite(absoluteMeanPower)) {
        result.error = LoudnessError::invalid_measurement;
        return result;
    }
    result.absolute_gated_lufs = lufsFromPower(absoluteMeanPower);
    result.relative_gate_lufs =
        result.absolute_gated_lufs + kRelativeGateOffsetLufs;

    const double relativeGatePower = absoluteMeanPower * 0.1;
    long double finalPowerSum = 0.0L;
    for (const double power : blockPowers) {
        if (power > absoluteGatePower && power > relativeGatePower) {
            finalPowerSum += static_cast<long double>(power);
            ++result.relative_gated_blocks;
        }
    }
    if (result.relative_gated_blocks == 0U) {
        result.error = LoudnessError::below_relative_gate;
        return result;
    }

    const double finalMeanPower = static_cast<double>(
        finalPowerSum / static_cast<long double>(result.relative_gated_blocks));
    if (!(finalMeanPower > 0.0) || !std::isfinite(finalMeanPower)) {
        result.error = LoudnessError::invalid_measurement;
        return result;
    }

    result.integrated_lufs = lufsFromPower(finalMeanPower);
    result.error = LoudnessError::none;
    return result;
}

} // namespace aia::analysis
