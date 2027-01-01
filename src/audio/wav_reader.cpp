#include "aia/audio/wav_reader.hpp"
#include <bit>
#include <fstream>
#include <limits>
#include <string_view>
#include <utility>
namespace aia::audio {
namespace {
std::uint16_t u16(const std::vector<std::uint8_t>& b, std::size_t o) noexcept {
    return static_cast<std::uint16_t>(b[o]) |
        static_cast<std::uint16_t>(static_cast<std::uint16_t>(b[o + 1]) << 8U);
}
std::uint32_t u32(const std::vector<std::uint8_t>& b, std::size_t o) noexcept {
    return static_cast<std::uint32_t>(b[o]) |
        (static_cast<std::uint32_t>(b[o + 1]) << 8U) |
        (static_cast<std::uint32_t>(b[o + 2]) << 16U) |
        (static_cast<std::uint32_t>(b[o + 3]) << 24U);
}
bool id_is(const std::vector<std::uint8_t>& b, std::size_t o, std::string_view id) noexcept {
    if (o > b.size() || id.size() > b.size() - o) return false;
    for (std::size_t i = 0; i < id.size(); ++i)
        if (b[o + i] != static_cast<std::uint8_t>(id[i])) return false;
    return true;
}
WavReadResult fail(WavReadError error, const char* detail) {
    WavReadResult result{};
    result.error = error;
    result.detail = detail;
    return result;
}
float decode_pcm(const std::vector<std::uint8_t>& b, std::size_t o,
                 std::uint16_t bits, std::uint16_t valid_bits) noexcept {
    const unsigned int shift = static_cast<unsigned int>(bits - valid_bits);
    if (bits == 8U) {
        // 8-bit PCM is unsigned; WAVE_FORMAT_EXTENSIBLE stores valid bits left-aligned.
        const std::uint64_t midpoint = std::uint64_t{1} << (valid_bits - 1U);
        const auto raw = static_cast<std::uint64_t>(b[o] >> shift);
        const auto value = static_cast<std::int64_t>(raw) -
            static_cast<std::int64_t>(midpoint);
        return static_cast<float>(static_cast<double>(value) /
                                  static_cast<double>(midpoint));
    }

    std::uint64_t raw = 0U;
    if (bits == 16U) {
        raw = u16(b, o);
    } else if (bits == 24U) {
        raw = static_cast<std::uint64_t>(b[o]) |
            (static_cast<std::uint64_t>(b[o + 1U]) << 8U) |
            (static_cast<std::uint64_t>(b[o + 2U]) << 16U);
    } else {
        raw = u32(b, o);
    }
    raw >>= shift;
    const std::uint64_t sign_bit = std::uint64_t{1} << (valid_bits - 1U);
    const std::int64_t value = (raw & sign_bit) != 0U
        ? static_cast<std::int64_t>(raw) - static_cast<std::int64_t>(sign_bit * 2U)
        : static_cast<std::int64_t>(raw);
    return static_cast<float>(static_cast<double>(value) /
                              static_cast<double>(sign_bit));
}
} // namespace
const char* to_string(WavReadError error) noexcept {
    switch (error) {
    case WavReadError::none: return "none";
    case WavReadError::cannot_open: return "cannot_open";
    case WavReadError::file_too_large: return "file_too_large";
    case WavReadError::invalid_riff_header: return "invalid_riff_header";
    case WavReadError::truncated_riff: return "truncated_riff";
    case WavReadError::malformed_chunk: return "malformed_chunk";
    case WavReadError::missing_format_chunk: return "missing_format_chunk";
    case WavReadError::missing_data_chunk: return "missing_data_chunk";
    case WavReadError::unsupported_encoding: return "unsupported_encoding";
    case WavReadError::unsupported_bit_depth: return "unsupported_bit_depth";
    case WavReadError::invalid_channel_count: return "invalid_channel_count";
    case WavReadError::invalid_channel_mask: return "invalid_channel_mask";
    case WavReadError::invalid_sample_rate: return "invalid_sample_rate";
    case WavReadError::invalid_block_alignment: return "invalid_block_alignment";
    case WavReadError::incomplete_frame: return "incomplete_frame";
    case WavReadError::empty_audio: return "empty_audio";
    case WavReadError::too_many_samples: return "too_many_samples";
    }
    return "unknown";
}
const char* to_string(WavEncoding encoding) noexcept {
    switch (encoding) {
    case WavEncoding::pcm_integer: return "pcm_integer";
    case WavEncoding::ieee_float: return "ieee_float";
    }
    return "unknown";
}
WavReadResult read_wav_file(const std::filesystem::path& path,
                            std::size_t max_file_bytes, std::size_t max_total_samples) {
    std::ifstream input(path, std::ios::binary | std::ios::ate);
    if (!input) return fail(WavReadError::cannot_open, "Could not open the audio file.");
    const std::streamoff end = input.tellg();
    if (end < 0) return fail(WavReadError::cannot_open, "Could not determine the audio file size.");
    const auto file_size = static_cast<std::uintmax_t>(end);
    if (file_size > max_file_bytes)
        return fail(WavReadError::file_too_large, "Audio file exceeds the configured import size limit.");
    if (file_size < 12U)
        return fail(WavReadError::truncated_riff, "File is shorter than a RIFF/WAVE header.");
    std::vector<std::uint8_t> bytes(static_cast<std::size_t>(file_size));
    input.seekg(0, std::ios::beg);
    input.read(reinterpret_cast<char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()));
    if (!input || static_cast<std::size_t>(input.gcount()) != bytes.size())
        return fail(WavReadError::truncated_riff, "Could not read the complete audio file.");
    if (!id_is(bytes, 0, "RIFF") || !id_is(bytes, 8, "WAVE"))
        return fail(WavReadError::invalid_riff_header, "Only little-endian RIFF/WAVE files are supported.");
    const std::uint64_t riff_end_64 = 8ULL + u32(bytes, 4);
    if (riff_end_64 < 12ULL || riff_end_64 > bytes.size())
        return fail(WavReadError::truncated_riff, "RIFF length exceeds the available file data.");
    const auto riff_end = static_cast<std::size_t>(riff_end_64);

    bool format_found = false, data_found = false;
    std::uint16_t format_tag = 0, channels = 0, bits = 0, block_align = 0, valid_bits = 0;
    std::uint32_t sample_rate = 0, channel_mask = 0;
    std::size_t data_offset = 0, data_size = 0, cursor = 12;
    while (cursor < riff_end) {
        if (riff_end - cursor < 8U)
            return fail(WavReadError::malformed_chunk, "Incomplete RIFF chunk header.");
        const auto chunk_size_u32 = u32(bytes, cursor + 4U);
        const std::size_t payload = cursor + 8U;
        const auto chunk_size = static_cast<std::size_t>(chunk_size_u32);
        if (chunk_size > riff_end - payload)
            return fail(WavReadError::truncated_riff, "RIFF chunk extends beyond declared container length.");
        if (id_is(bytes, cursor, "fmt ")) {
            if (format_found || chunk_size < 16U)
                return fail(WavReadError::malformed_chunk, "Invalid or duplicate WAVE format chunk.");
            format_tag = u16(bytes, payload);
            channels = u16(bytes, payload + 2U);
            sample_rate = u32(bytes, payload + 4U);
            const auto byte_rate = u32(bytes, payload + 8U);
            block_align = u16(bytes, payload + 12U);
            bits = u16(bytes, payload + 14U);
            format_found = true;
            valid_bits = bits;
            if (format_tag == 0xfffeU) {
                if (chunk_size < 40U) {
                    return fail(WavReadError::malformed_chunk,
                                "WAVE_FORMAT_EXTENSIBLE format chunk is truncated.");
                }
                const auto extension_size = u16(bytes, payload + 16U);
                if (extension_size < 22U ||
                    18U + static_cast<std::size_t>(extension_size) > chunk_size) {
                    return fail(WavReadError::malformed_chunk,
                                "WAVE_FORMAT_EXTENSIBLE extension is incomplete.");
                }
                valid_bits = u16(bytes, payload + 18U);
                channel_mask = u32(bytes, payload + 20U);
                const auto sub_format = u32(bytes, payload + 24U);
                constexpr std::uint8_t kGuidTail[8]{
                    0x80U, 0x00U, 0x00U, 0xaaU, 0x00U, 0x38U, 0x9bU, 0x71U};
                bool guid_tail_matches = true;
                for (std::size_t index = 0U; index < 8U; ++index) {
                    if (bytes[payload + 32U + index] != kGuidTail[index]) {
                        guid_tail_matches = false;
                        break;
                    }
                }
                if (!guid_tail_matches || u16(bytes, payload + 28U) != 0U ||
                    u16(bytes, payload + 30U) != 0x0010U ||
                    (sub_format != 1U && sub_format != 3U)) {
                    return fail(WavReadError::unsupported_encoding,
                                "Unsupported WAVE_FORMAT_EXTENSIBLE subtype GUID.");
                }
                format_tag = static_cast<std::uint16_t>(sub_format);
                if (valid_bits == 0U || valid_bits > bits) {
                    return fail(WavReadError::unsupported_bit_depth,
                                "WAVE valid bits must be between 1 and the container bit depth.");
                }
                if (channel_mask != 0U &&
                    std::popcount(channel_mask) != static_cast<int>(channels)) {
                    return fail(WavReadError::invalid_channel_mask,
                                "WAVE speaker mask does not match the channel count.");
                }
            }
            if (channels == 0U || channels > 8U)
                return fail(WavReadError::invalid_channel_count, "WAVE channel count must be between 1 and 8.");
            if (sample_rate == 0U || sample_rate > 768000U)
                return fail(WavReadError::invalid_sample_rate, "WAVE sample rate is outside supported range.");
            if (format_tag != 1U && format_tag != 3U)
                return fail(WavReadError::unsupported_encoding, "Only PCM integer and IEEE-float WAVE encodings are supported.");
            if ((format_tag == 1U && bits != 8U && bits != 16U && bits != 24U && bits != 32U) ||
                (format_tag == 3U && (bits != 32U || valid_bits != bits)))
                return fail(WavReadError::unsupported_bit_depth, "Unsupported WAVE bit depth.");
            const auto bytes_per_sample = static_cast<std::uint32_t>(bits / 8U);
            const auto expected_align = static_cast<std::uint32_t>(channels) * bytes_per_sample;
            const auto expected_rate = static_cast<std::uint64_t>(sample_rate) * expected_align;
            if (block_align != expected_align || byte_rate != expected_rate)
                return fail(WavReadError::invalid_block_alignment, "WAVE block alignment or byte rate is inconsistent.");
        } else if (id_is(bytes, cursor, "data")) {
            if (data_found) return fail(WavReadError::malformed_chunk, "Multiple WAVE data chunks are unsupported.");
            data_offset = payload;
            data_size = chunk_size;
            data_found = true;
        }
        cursor = payload + chunk_size;
        if ((chunk_size_u32 & 1U) != 0U) {
            if (cursor >= riff_end)
                return fail(WavReadError::malformed_chunk, "Missing RIFF chunk padding byte.");
            ++cursor;
        }
    }
    if (!format_found) return fail(WavReadError::missing_format_chunk, "WAVE format chunk is missing.");
    if (!data_found) return fail(WavReadError::missing_data_chunk, "WAVE audio data chunk is missing.");
    const std::size_t bytes_per_sample = bits / 8U;
    const std::size_t frame_bytes = static_cast<std::size_t>(channels) * bytes_per_sample;
    if (block_align == 0U || frame_bytes == 0U || data_size % frame_bytes != 0U)
        return fail(WavReadError::incomplete_frame, "Audio data does not contain whole sample frames.");
    const std::size_t frame_count = data_size / frame_bytes;
    if (frame_count == 0U) return fail(WavReadError::empty_audio, "WAVE data chunk contains no audio frames.");
    if (frame_count > max_total_samples / channels)
        return fail(WavReadError::too_many_samples, "Decoded sample count exceeds configured import limit.");

    WavAudio audio{};
    audio.sample_rate_hz = sample_rate;
    audio.channel_count = channels;
    audio.bits_per_sample = bits;
    audio.valid_bits_per_sample = valid_bits;
    audio.channel_mask = channel_mask;
    audio.encoding = format_tag == 1U ? WavEncoding::pcm_integer : WavEncoding::ieee_float;
    audio.frame_count = frame_count;
    audio.duration_seconds = static_cast<double>(frame_count) / static_cast<double>(sample_rate);
    audio.channels.resize(channels);
    for (auto& channel : audio.channels) channel.reserve(frame_count);
    static_assert(sizeof(float) == sizeof(std::uint32_t));
    static_assert(std::numeric_limits<float>::is_iec559);
    for (std::size_t frame = 0; frame < frame_count; ++frame) {
        for (std::size_t channel = 0; channel < channels; ++channel) {
            const auto offset = data_offset + frame * frame_bytes + channel * bytes_per_sample;
            const float sample = format_tag == 1U
                ? decode_pcm(bytes, offset, bits, valid_bits)
                : std::bit_cast<float>(u32(bytes, offset));
            audio.channels[channel].push_back(sample);
        }
    }
    WavReadResult result{};
    result.audio = std::move(audio);
    return result;
}
} // namespace aia::audio
