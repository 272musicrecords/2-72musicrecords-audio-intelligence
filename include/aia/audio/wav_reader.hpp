#pragma once
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <string>
#include <vector>
namespace aia::audio {
enum class WavEncoding { pcm_integer, ieee_float };
enum class WavReadError {
    none, cannot_open, file_too_large, invalid_riff_header, truncated_riff,
    malformed_chunk, missing_format_chunk, missing_data_chunk, unsupported_encoding,
    unsupported_bit_depth, invalid_channel_count, invalid_sample_rate,
    invalid_block_alignment, invalid_channel_mask, incomplete_frame, empty_audio, too_many_samples
};
struct WavAudio {
    std::uint32_t sample_rate_hz{0};
    std::uint16_t channel_count{0};
    std::uint16_t bits_per_sample{0};
    std::uint16_t valid_bits_per_sample{0};
    std::uint32_t channel_mask{0};
    WavEncoding encoding{WavEncoding::pcm_integer};
    std::size_t frame_count{0};
    double duration_seconds{0.0};
    std::vector<std::vector<float>> channels;
};
struct WavReadResult {
    WavReadError error{WavReadError::none};
    std::string detail;
    WavAudio audio;
    [[nodiscard]] explicit operator bool() const noexcept { return error == WavReadError::none; }
};
[[nodiscard]] WavReadResult read_wav_file(
    const std::filesystem::path& path,
    std::size_t max_file_bytes = 512U * 1024U * 1024U,
    std::size_t max_total_samples = 100'000'000U);
[[nodiscard]] const char* to_string(WavReadError error) noexcept;
[[nodiscard]] const char* to_string(WavEncoding encoding) noexcept;
} // namespace aia::audio
