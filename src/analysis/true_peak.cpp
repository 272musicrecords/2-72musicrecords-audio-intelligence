#include "aia/analysis/true_peak.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <limits>

namespace aia::analysis {
namespace {

constexpr std::size_t kOversamplingFactor = 4U;
constexpr std::size_t kPhaseTapCount = 12U;
constexpr std::size_t kTailSamples = kPhaseTapCount - 1U;

// ITU-R BS.1770-6 Annex 2, Table 6: order-48, four-phase FIR
// interpolation coefficients. Rows are input-sample delays; columns
// are oversampled phases 0..3.
constexpr std::array<std::array<double, kOversamplingFactor>, kPhaseTapCount>
    kTruePeakCoefficients{{
        {{ 0.0017089843750, -0.0291748046875, -0.0189208984375, -0.0083007812500 }},
        {{ 0.0109863281250,  0.0292968750000,  0.0330810546875,  0.0148925781250 }},
        {{-0.0196533203125, -0.0517578125000, -0.0582275390625, -0.0266113281250 }},
        {{ 0.0332031250000,  0.0891113281250,  0.1015625000000,  0.0476074218750 }},
        {{-0.0594482421875, -0.1665039062500, -0.2003173828125, -0.1022949218750 }},
        {{ 0.1373291015625,  0.4650878906250,  0.7797851562500,  0.9721679687500 }},
        {{ 0.9721679687500,  0.7797851562500,  0.4650878906250,  0.1373291015625 }},
        {{-0.1022949218750, -0.2003173828125, -0.1665039062500, -0.0594482421875 }},
        {{ 0.0476074218750,  0.1015625000000,  0.0891113281250,  0.0332031250000 }},
        {{-0.0266113281250, -0.0582275390625, -0.0517578125000, -0.0196533203125 }},
        {{ 0.0148925781250,  0.0330810546875,  0.0292968750000,  0.0109863281250 }},
        {{-0.0083007812500, -0.0189208984375, -0.0291748046875,  0.0017089843750 }},
    }};

} // namespace

const char* to_string(TruePeakError error) noexcept {
    switch (error) {
    case TruePeakError::none: return "none";
    case TruePeakError::empty_audio: return "empty_audio";
    case TruePeakError::non_finite_samples: return "non_finite_samples";
    case TruePeakError::sample_count_overflow: return "sample_count_overflow";
    case TruePeakError::invalid_measurement: return "invalid_measurement";
    }
    return "unknown";
}

TruePeakMetrics measure_true_peak(std::span<const float> samples) noexcept {
    TruePeakMetrics result{};
    result.sample_count = samples.size();
    if (samples.empty()) {
        result.error = TruePeakError::empty_audio;
        return result;
    }
    if (samples.size() > std::numeric_limits<std::size_t>::max() - kTailSamples) {
        result.error = TruePeakError::sample_count_overflow;
        return result;
    }

    // One 12-sample history ring is sufficient for all four polyphase
    // outputs. Zero-padding drains the linear-phase FIR at the end of the
    // finite file; original sample instants are explicitly included below.
    std::array<double, kPhaseTapCount> history{};
    double peak = 0.0;
    const std::size_t framesToProcess = samples.size() + kTailSamples;

    for (std::size_t frame = 0U; frame < framesToProcess; ++frame) {
        double input = 0.0;
        if (frame < samples.size()) {
            input = static_cast<double>(samples[frame]);
            if (!std::isfinite(input)) {
                result.error = TruePeakError::non_finite_samples;
                return result;
            }
            peak = std::max(peak, std::abs(input));
        }

        history[frame % kPhaseTapCount] = input;
        for (std::size_t phase = 0U; phase < kOversamplingFactor; ++phase) {
            long double interpolated = 0.0L;
            for (std::size_t tap = 0U; tap < kPhaseTapCount; ++tap) {
                if (frame < tap) continue;
                const double delayedSample =
                    history[(frame - tap) % kPhaseTapCount];
                interpolated +=
                    static_cast<long double>(kTruePeakCoefficients[tap][phase]) *
                    static_cast<long double>(delayedSample);
            }
            const double value = static_cast<double>(interpolated);
            if (!std::isfinite(value)) {
                result.error = TruePeakError::invalid_measurement;
                return result;
            }
            peak = std::max(peak, std::abs(value));
        }
    }

    if (!std::isfinite(peak) || peak < 0.0) {
        result.error = TruePeakError::invalid_measurement;
        return result;
    }

    result.true_peak_linear = peak;
    result.true_peak_dbtp = peak > 0.0
        ? 20.0 * std::log10(peak)
        : -120.0;
    if (!std::isfinite(result.true_peak_dbtp)) {
        result.error = TruePeakError::invalid_measurement;
        return result;
    }
    result.error = TruePeakError::none;
    return result;
}

} // namespace aia::analysis
