#include "aia/analysis/metrics.hpp"
#include "aia/analysis/stereo.hpp"
#include "aia/audio/wav_reader.hpp"
#include <filesystem>
#include <iomanip>
#include <iostream>
#include <string>
#include <string_view>

namespace {
std::string json_escape(std::string_view value) {
    std::string result;
    result.reserve(value.size() + 8U);
    for (const unsigned char character : value) {
        switch (character) {
        case '"': result += "\\\""; break;
        case '\\': result += "\\\\"; break;
        case '\b': result += "\\b"; break;
        case '\f': result += "\\f"; break;
        case '\n': result += "\\n"; break;
        case '\r': result += "\\r"; break;
        case '\t': result += "\\t"; break;
        default:
            if (character < 0x20U) {
                constexpr char hex[] = "0123456789abcdef";
                result += "\\u00";
                result += hex[(character >> 4U) & 0x0fU];
                result += hex[character & 0x0fU];
            } else result += static_cast<char>(character);
        }
    }
    return result;
}
} // namespace

int main(int argc, char** argv) {
    if (argc != 2) {
        std::cerr << "Usage: aia_audio_analyze <audio-file.wav>\n";
        return 64;
    }
    const std::filesystem::path input_path(argv[1]);
    const auto imported = aia::audio::read_wav_file(input_path);
    if (!imported) {
        std::cerr << "Audio import failed [" << aia::audio::to_string(imported.error)
                  << "]: " << imported.detail << '\n';
        return 2;
    }
    const auto& audio = imported.audio;
    std::cout << std::setprecision(10)
              << "{\n"
              << "  \"schema_version\": \"1.0\",\n"
              << "  \"status\": \"ok\",\n"
              << "  \"analysis_type\": \"sample_peak_rms\",\n"
              << "  \"source\": {\n"
              << "    \"file_name\": \"" << json_escape(input_path.filename().string()) << "\",\n"
              << "    \"container\": \"RIFF/WAVE\",\n"
              << "    \"encoding\": \"" << aia::audio::to_string(audio.encoding) << "\",\n"
              << "    \"bits_per_sample\": " << audio.bits_per_sample << ",\n"
              << "    \"valid_bits_per_sample\": " << audio.valid_bits_per_sample << ",\n"
              << "    \"channel_mask\": " << audio.channel_mask << ",\n"
              << "    \"sample_rate_hz\": " << audio.sample_rate_hz << ",\n"
              << "    \"channel_count\": " << audio.channel_count << ",\n"
              << "    \"frame_count\": " << audio.frame_count << ",\n"
              << "    \"duration_seconds\": " << audio.duration_seconds << "\n"
              << "  },\n"
              << "  \"channels\": [\n";
    for (std::size_t index = 0; index < audio.channels.size(); ++index) {
        const auto metrics = aia::analysis::measure_signal(audio.channels[index]);
        std::cout << "    {\n"
                  << "      \"channel\": " << (index + 1U) << ",\n"
                  << "      \"sample_count\": " << metrics.sample_count << ",\n"
                  << "      \"finite_sample_count\": " << metrics.finite_sample_count << ",\n"
                  << "      \"non_finite_sample_count\": " << metrics.non_finite_sample_count << ",\n"
                  << "      \"contains_non_finite_samples\": " << (metrics.contains_non_finite_samples ? "true" : "false") << ",\n"
                  << "      \"sample_peak_linear\": " << metrics.sample_peak_linear << ",\n"
                  << "      \"sample_peak_dbfs\": " << metrics.sample_peak_dbfs << ",\n"
                  << "      \"rms_linear\": " << metrics.rms_linear << ",\n"
                  << "      \"rms_dbfs\": " << metrics.rms_dbfs << "\n"
                  << "    }" << (index + 1U == audio.channels.size() ? "\n" : ",\n");
    }
    std::cout << "  ],\n"
              << "  \"stereo_metrics\": ";
    if (audio.channels.size() == 2U) {
        const auto stereo = aia::analysis::measure_stereo(audio.channels[0], audio.channels[1]);
        std::cout << "{\n"
                  << "    \"finite_pair_count\": " << stereo.finite_pair_count << ",\n"
                  << "    \"non_finite_pair_count\": " << stereo.non_finite_pair_count << ",\n"
                  << "    \"left_rms_dbfs\": " << stereo.left_rms_dbfs << ",\n"
                  << "    \"right_rms_dbfs\": " << stereo.right_rms_dbfs << ",\n"
                  << "    \"mid_rms_dbfs\": " << stereo.mid_rms_dbfs << ",\n"
                  << "    \"side_rms_dbfs\": " << stereo.side_rms_dbfs << ",\n"
                  << "    \"side_to_mid_db\": " << stereo.side_to_mid_db << ",\n"
                  << "    \"side_to_mid_valid\": " << (stereo.side_to_mid_valid ? "true" : "false") << ",\n"
                  << "    \"correlation\": " << stereo.correlation << ",\n"
                  << "    \"correlation_valid\": " << (stereo.correlation_valid ? "true" : "false") << "\n"
                  << "  }";
    } else {
        std::cout << "null";
    }
    std::cout << ",\n"
              << "  \"limitations\": [\n"
              << "    \"Sample peak, unweighted sample RMS and basic stereo statistics only.\",\n"
              << "    \"Stereo correlation is zero-lag and does not establish phase coherence or mono compatibility.\",\n"
              << "    \"No true-peak, LUFS, loudness range or mastering-readiness result.\",\n"
              << "    \"No automatic downmixing; channel measurements are kept separate.\"\n"
              << "  ]\n"
              << "}\n";
    return 0;
}
