#pragma once

#include <cstddef>
#include <cstdint>
#include <span>
#include <vector>

namespace aia::analysis {

enum class LoudnessError {
    none,
    empty_audio,
    channel_length_mismatch,
    unsupported_channel_count,
    unsupported_sample_rate,
    insufficient_duration,
    non_finite_samples,
    below_absolute_gate,
    below_relative_gate,
    invalid_measurement,
};

struct LoudnessMetrics {
    LoudnessError error{LoudnessError::empty_audio};
    double integrated_lufs{-120.0};
    double absolute_gated_lufs{-120.0};
    double relative_gate_lufs{-80.0};
    std::size_t total_gating_blocks{0U};
    std::size_t absolute_gated_blocks{0U};
    std::size_t relative_gated_blocks{0U};

    [[nodiscard]] bool available() const noexcept {
        return error == LoudnessError::none;
    }
};

// Integrated mono/stereo loudness using ITU-R BS.1770-6 Annex 1.
// Current implementation supports 32–48 kHz. Higher rates require the
// standard's additional low-pass/resampling stage and are rejected explicitly.
[[nodiscard]] LoudnessMetrics measure_integrated_loudness(
    std::span<const std::vector<float>> channels,
    std::uint32_t sample_rate_hz);

[[nodiscard]] const char* to_string(LoudnessError error) noexcept;

} // namespace aia::analysis
