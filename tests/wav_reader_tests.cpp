#include "aia/analysis/metrics.hpp"
#include "aia/audio/wav_reader.hpp"
#include <bit>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <limits>
#include <vector>
namespace {
void require(bool condition, const char* message) {
    if (!condition) { std::cerr << "FAIL: " << message << '\n'; std::exit(EXIT_FAILURE); }
}
bool near(double actual, double expected, double tolerance = 1e-5) {
    return std::abs(actual - expected) <= tolerance;
}
void append_u16(std::vector<std::uint8_t>& b, std::uint16_t v) {
    b.push_back(static_cast<std::uint8_t>(v & 0xffU));
    b.push_back(static_cast<std::uint8_t>((v >> 8U) & 0xffU));
}
void append_u32(std::vector<std::uint8_t>& b, std::uint32_t v) {
    for (unsigned shift = 0; shift < 32; shift += 8)
        b.push_back(static_cast<std::uint8_t>((v >> shift) & 0xffU));
}
void append_id(std::vector<std::uint8_t>& b, const char* id) {
    for (int i = 0; i < 4; ++i) b.push_back(static_cast<std::uint8_t>(id[i]));
}
std::vector<std::uint8_t> make_wav(std::uint16_t format, std::uint16_t channels,
    std::uint32_t rate, std::uint16_t bits, const std::vector<std::uint8_t>& data) {
    const auto align = static_cast<std::uint16_t>(channels * (bits / 8U));
    std::vector<std::uint8_t> body;
    append_id(body, "WAVE");
    append_id(body, "fmt "); append_u32(body, 16U);
    append_u16(body, format); append_u16(body, channels);
    append_u32(body, rate); append_u32(body, rate * align);
    append_u16(body, align); append_u16(body, bits);
    append_id(body, "data"); append_u32(body, static_cast<std::uint32_t>(data.size()));
    body.insert(body.end(), data.begin(), data.end());
    if ((data.size() & 1U) != 0U) body.push_back(0U);
    std::vector<std::uint8_t> file;
    append_id(file, "RIFF"); append_u32(file, static_cast<std::uint32_t>(body.size()));
    file.insert(file.end(), body.begin(), body.end());
    return file;
}
std::vector<std::uint8_t> make_extensible_wav(
    std::uint16_t channels, std::uint32_t rate, std::uint16_t bits,
    std::uint16_t valid_bits, std::uint32_t channel_mask,
    std::uint32_t subtype, const std::vector<std::uint8_t>& data) {
    const auto align = static_cast<std::uint16_t>(channels * (bits / 8U));
    std::vector<std::uint8_t> body;
    append_id(body, "WAVE");
    append_id(body, "fmt "); append_u32(body, 40U);
    append_u16(body, 0xfffeU); append_u16(body, channels);
    append_u32(body, rate); append_u32(body, rate * align);
    append_u16(body, align); append_u16(body, bits);
    append_u16(body, 22U); append_u16(body, valid_bits);
    append_u32(body, channel_mask);
    append_u32(body, subtype); append_u16(body, 0U); append_u16(body, 0x0010U);
    const std::uint8_t guid_tail[8]{0x80U, 0x00U, 0x00U, 0xaaU, 0x00U, 0x38U, 0x9bU, 0x71U};
    body.insert(body.end(), std::begin(guid_tail), std::end(guid_tail));
    append_id(body, "data"); append_u32(body, static_cast<std::uint32_t>(data.size()));
    body.insert(body.end(), data.begin(), data.end());
    if ((data.size() & 1U) != 0U) body.push_back(0U);
    std::vector<std::uint8_t> file;
    append_id(file, "RIFF"); append_u32(file, static_cast<std::uint32_t>(body.size()));
    file.insert(file.end(), body.begin(), body.end());
    return file;
}
std::filesystem::path write_temp(const std::vector<std::uint8_t>& bytes) {
    const auto stamp = std::chrono::steady_clock::now().time_since_epoch().count();
    const auto path = std::filesystem::temp_directory_path() /
        ("aia-wav-reader-" + std::to_string(stamp) + ".wav");
    std::ofstream output(path, std::ios::binary);
    require(static_cast<bool>(output), "temporary WAV file opened");
    output.write(reinterpret_cast<const char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()));
    require(static_cast<bool>(output), "temporary WAV file written");
    return path;
}
std::vector<std::uint8_t> pcm16_data() {
    std::vector<std::uint8_t> data;
    append_u16(data, 32767U); append_u16(data, 16384U);
    append_u16(data, 0x8000U); append_u16(data, 0xc000U);
    return data;
}
std::vector<std::uint8_t> pcm24_data() {
    std::vector<std::uint8_t> data;
    const auto append24 = [](std::vector<std::uint8_t>& out, std::uint32_t value) {
        out.push_back(static_cast<std::uint8_t>(value & 0xffU));
        out.push_back(static_cast<std::uint8_t>((value >> 8U) & 0xffU));
        out.push_back(static_cast<std::uint8_t>((value >> 16U) & 0xffU));
    };
    append24(data, 0x7fffffU); append24(data, 0x800000U);
    return data;
}
} // namespace
int main() {
    using aia::audio::WavReadError;
    using aia::audio::read_wav_file;
    const auto stereo_path = write_temp(make_wav(1U, 2U, 48000U, 16U, pcm16_data()));
    const auto stereo = read_wav_file(stereo_path);
    require(static_cast<bool>(stereo), "16-bit stereo PCM imports");
    require(stereo.audio.channel_count == 2U, "stereo channel count retained");
    require(stereo.audio.frame_count == 2U, "stereo frame count");
    require(stereo.audio.sample_rate_hz == 48000U, "sample rate retained");
    require(near(stereo.audio.duration_seconds, 2.0 / 48000.0), "duration calculation");
    require(stereo.audio.channels.size() == 2U, "separate channel vectors");
    require(near(stereo.audio.channels[0][0], 32767.0 / 32768.0), "left PCM16 decode");
    require(near(stereo.audio.channels[0][1], -1.0), "PCM16 negative minimum");
    require(near(stereo.audio.channels[1][0], 0.5), "right PCM16 decode");
    require(near(stereo.audio.channels[1][1], -0.5), "right negative PCM16 decode");
    const auto metrics = aia::analysis::measure_signal(stereo.audio.channels[0]);
    require(near(metrics.sample_peak_dbfs, 0.0),
            "decoded full-scale negative sample feeds existing peak DSP");
    require(near(metrics.rms_linear,
                 std::sqrt(((32767.0 / 32768.0) * (32767.0 / 32768.0) + 1.0) / 2.0)),
            "decoded samples feed existing RMS DSP");

    const auto pcm24_path = write_temp(make_wav(1U, 1U, 44100U, 24U, pcm24_data()));
    const auto pcm24 = read_wav_file(pcm24_path);
    require(static_cast<bool>(pcm24), "24-bit PCM imports");
    require(near(pcm24.audio.channels[0][0], 8388607.0 / 8388608.0), "PCM24 positive maximum");
    require(near(pcm24.audio.channels[0][1], -1.0), "PCM24 negative minimum");

    const auto pcm8_path = write_temp(make_wav(1U, 1U, 8000U, 8U, {0U, 128U, 255U}));
    const auto pcm8 = read_wav_file(pcm8_path);
    require(static_cast<bool>(pcm8), "8-bit PCM imports with odd chunk padding");
    require(near(pcm8.audio.channels[0][0], -1.0), "PCM8 unsigned minimum");
    require(near(pcm8.audio.channels[0][1], 0.0), "PCM8 unsigned midpoint");
    require(near(pcm8.audio.channels[0][2], 127.0 / 128.0), "PCM8 unsigned maximum");

    const float float_values[] = {0.25F, std::numeric_limits<float>::quiet_NaN()};
    std::vector<std::uint8_t> float_data;
    for (const float value : float_values) append_u32(float_data, std::bit_cast<std::uint32_t>(value));
    const auto float_path = write_temp(make_wav(3U, 1U, 48000U, 32U, float_data));
    const auto float_audio = read_wav_file(float_path);
    require(static_cast<bool>(float_audio), "32-bit IEEE float WAV imports");
    require(near(float_audio.audio.channels[0][0], 0.25), "IEEE float sample retained");
    const auto float_metrics = aia::analysis::measure_signal(float_audio.audio.channels[0]);
    require(float_metrics.contains_non_finite_samples, "non-finite float remains visible");
    require(float_metrics.non_finite_sample_count == 1U, "non-finite count explicit");

    const auto extensible_float_path = write_temp(
        make_extensible_wav(1U, 48000U, 32U, 32U, 0U, 3U, float_data));
    const auto extensible_float = read_wav_file(extensible_float_path);
    require(static_cast<bool>(extensible_float),
            "WAVE_FORMAT_EXTENSIBLE IEEE-float WAV imports");
    require(extensible_float.audio.encoding == aia::audio::WavEncoding::ieee_float,
            "extensible IEEE-float subtype is identified");
    require(near(extensible_float.audio.channels[0][0], 0.25),
            "extensible IEEE-float samples are decoded without PCM conversion");

    std::vector<std::uint8_t> pcm32_data;
    append_u32(pcm32_data, 0x7fffffffU);
    append_u32(pcm32_data, 0x80000000U);
    const auto pcm32_path = write_temp(make_wav(1U, 1U, 48000U, 32U, pcm32_data));
    const auto pcm32 = read_wav_file(pcm32_path);
    require(static_cast<bool>(pcm32), "32-bit PCM imports");
    require(near(pcm32.audio.channels[0][0], 2147483647.0 / 2147483648.0),
            "PCM32 positive maximum");
    require(near(pcm32.audio.channels[0][1], -1.0), "PCM32 negative minimum");

    const auto extensible24_path = write_temp(
        make_extensible_wav(2U, 48000U, 24U, 24U, 0x3U, 1U, pcm24_data()));
    const auto extensible24 = read_wav_file(extensible24_path);
    require(static_cast<bool>(extensible24), "WAVE_FORMAT_EXTENSIBLE 24-bit stereo PCM imports");
    require(extensible24.audio.valid_bits_per_sample == 24U,
            "extensible valid bit depth is retained");
    require(extensible24.audio.channel_mask == 0x3U,
            "extensible stereo speaker mask is retained");
    require(near(extensible24.audio.channels[0][0], 8388607.0 / 8388608.0),
            "extensible PCM24 positive maximum");
    require(near(extensible24.audio.channels[1][0], -1.0),
            "extensible PCM24 negative minimum");

    std::vector<std::uint8_t> padded24_data;
    append_u32(padded24_data, 0x7fffff00U);
    append_u32(padded24_data, 0x80000000U);
    const auto padded24_path = write_temp(
        make_extensible_wav(1U, 48000U, 32U, 24U, 0U, 1U, padded24_data));
    const auto padded24 = read_wav_file(padded24_path);
    require(static_cast<bool>(padded24), "24 valid bits in a 32-bit PCM container imports");
    require(near(padded24.audio.channels[0][0], 8388607.0 / 8388608.0),
            "left-aligned extensible 24-in-32 positive value is normalized correctly");
    require(near(padded24.audio.channels[0][1], -1.0),
            "left-aligned extensible 24-in-32 negative value is sign-extended correctly");

    const auto bad_mask_path = write_temp(
        make_extensible_wav(2U, 48000U, 16U, 16U, 0x1U, 1U, pcm16_data()));
    require(read_wav_file(bad_mask_path).error == WavReadError::invalid_channel_mask,
            "extensible speaker mask must match the declared channel count");
    const auto unsupported_extensible_path = write_temp(
        make_extensible_wav(1U, 48000U, 16U, 16U, 0U, 6U, {0U, 0U}));
    require(read_wav_file(unsupported_extensible_path).error == WavReadError::unsupported_encoding,
            "unknown extensible subtype GUID is rejected");

    const auto empty_path = write_temp(make_wav(1U, 1U, 48000U, 16U, {}));
    require(read_wav_file(empty_path).error == WavReadError::empty_audio,
            "empty audio data rejected");
    require(read_wav_file(stereo_path, 512U * 1024U * 1024U, 3U).error ==
                WavReadError::too_many_samples,
            "decoded sample limit enforced");
    require(read_wav_file(stereo_path.string() + ".missing").error ==
                WavReadError::cannot_open,
            "missing file rejected");

    const auto malformed_path = write_temp(make_wav(1U, 1U, 48000U, 16U, {0U, 0U}));
    {
        std::fstream file(malformed_path, std::ios::binary | std::ios::in | std::ios::out);
        file.seekp(4);
        const std::uint8_t too_large[] = {0xffU, 0xffU, 0xffU, 0x7fU};
        file.write(reinterpret_cast<const char*>(too_large), 4);
    }
    require(read_wav_file(malformed_path).error == WavReadError::truncated_riff,
            "truncated RIFF length rejected");
    const auto unsupported_path = write_temp(make_wav(6U, 2U, 48000U, 16U, pcm16_data()));
    require(read_wav_file(unsupported_path).error == WavReadError::unsupported_encoding,
            "compressed encoding rejected");
    require(read_wav_file(stereo_path, 4U).error == WavReadError::file_too_large,
            "file size limit enforced");
    const auto incomplete_path = write_temp(make_wav(1U, 1U, 48000U, 16U, {0U, 0U, 1U}));
    require(read_wav_file(incomplete_path).error == WavReadError::incomplete_frame,
            "partial sample frame rejected");

    std::filesystem::remove(stereo_path);
    std::filesystem::remove(extensible24_path);
    std::filesystem::remove(padded24_path);
    std::filesystem::remove(bad_mask_path);
    std::filesystem::remove(unsupported_extensible_path);
    std::filesystem::remove(pcm32_path);
    std::filesystem::remove(extensible_float_path);
    std::filesystem::remove(empty_path);
    std::filesystem::remove(pcm24_path);
    std::filesystem::remove(pcm8_path);
    std::filesystem::remove(float_path);
    std::filesystem::remove(malformed_path);
    std::filesystem::remove(unsupported_path);
    std::filesystem::remove(incomplete_path);
    std::cout << "All WAV reader tests passed.\n";
    return 0;
}
