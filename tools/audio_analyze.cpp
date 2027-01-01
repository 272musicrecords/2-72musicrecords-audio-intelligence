#include "aia/analysis/metrics.hpp"
#include "aia/analysis/loudness.hpp"
#include "aia/analysis/stereo.hpp"
#include "aia/analysis/true_peak.hpp"
#include "aia/analysis/spectral.hpp"
#include "aia/audio/wav_reader.hpp"
#include <algorithm>
#include <cmath>
#include <filesystem>
#include <iomanip>
#include <iostream>
#include <span>
#include <string>
#include <string_view>
#include <vector>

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
void write_waveform_envelope(
    std::ostream& output,
    const std::vector<std::vector<float>>& channels,
    std::size_t frame_count) {
    constexpr std::size_t kMaximumPoints = 512U;
    const std::size_t point_count = std::min(kMaximumPoints, frame_count);
    output << "  \"waveform\": {\n"
           << "    \"method\": \"min_max_envelope\",\n"
           << "    \"source\": \"full_file\",\n"
           << "    \"continuous_time\": true,\n"
           << "    \"points_per_channel\": " << point_count << ",\n"
           << "    \"channels\": [\n";
    for (std::size_t channel_index = 0; channel_index < channels.size(); ++channel_index) {
        const auto& samples = channels[channel_index];
        output << "      {\"channel\": " << (channel_index + 1U) << ", \"points\": [";
        for (std::size_t point = 0; point < point_count; ++point) {
            const std::size_t begin = point * frame_count / point_count;
            const std::size_t end = (point + 1U) * frame_count / point_count;
            float minimum = std::numeric_limits<float>::max();
            float maximum = std::numeric_limits<float>::lowest();
            bool valid = false;
            for (std::size_t sample = begin; sample < end; ++sample) {
                const float value = samples[sample];
                if (!std::isfinite(value)) continue;
                minimum = std::min(minimum, value);
                maximum = std::max(maximum, value);
                valid = true;
            }
            if (point > 0U) output << ',';
            if (valid) {
                output << "{\"min\":" << minimum
                       << ",\"max\":" << maximum
                       << ",\"valid\":true}";
            } else {
                output << "{\"min\":null,\"max\":null,\"valid\":false}";
            }
        }
        output << "]}" << (channel_index + 1U == channels.size() ? "\n" : ",\n");
    }
    output << "    ]\n"
           << "  }";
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
    std::vector<aia::analysis::SpectrumProfile> channel_spectra;
    channel_spectra.reserve(audio.channels.size());
    for (const auto& channel : audio.channels) {
        channel_spectra.push_back(aia::analysis::measure_third_octave_spectrum(
            channel, static_cast<double>(audio.sample_rate_hz)));
    }
    const auto& reference_spectrum = channel_spectra.front();
    const auto loudness = aia::analysis::measure_integrated_loudness(
        std::span<const std::vector<float>>(audio.channels), audio.sample_rate_hz);
    bool has_valid_spectrum = false;
    for (const auto& band : reference_spectrum.bands) {
        if (band.valid) { has_valid_spectrum = true; break; }
    }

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
        const auto truePeak = aia::analysis::measure_true_peak(audio.channels[index]);
        std::cout << "    {\n"
                  << "      \"channel\": " << (index + 1U) << ",\n"
                  << "      \"sample_count\": " << metrics.sample_count << ",\n"
                  << "      \"finite_sample_count\": " << metrics.finite_sample_count << ",\n"
                  << "      \"non_finite_sample_count\": " << metrics.non_finite_sample_count << ",\n"
                  << "      \"contains_non_finite_samples\": " << (metrics.contains_non_finite_samples ? "true" : "false") << ",\n"
                  << "      \"sample_peak_linear\": " << metrics.sample_peak_linear << ",\n"
                  << "      \"sample_peak_dbfs\": " << metrics.sample_peak_dbfs << ",\n"
                  << "      \"true_peak_status\": \"" << (truePeak.available() ? "available" : "unavailable") << "\",\n"
                  << "      \"true_peak_reason\": ";
        if (truePeak.available()) std::cout << "null";
        else std::cout << "\"" << aia::analysis::to_string(truePeak.error) << "\"";
        std::cout << ",\n"
                  << "      \"true_peak_linear\": ";
        if (truePeak.available()) std::cout << truePeak.true_peak_linear;
        else std::cout << "null";
        std::cout << ",\n"
                  << "      \"true_peak_dbtp\": ";
        if (truePeak.available()) std::cout << truePeak.true_peak_dbtp;
        else std::cout << "null";
        std::cout << ",\n"
                  << "      \"true_peak_oversampling_factor\": 4,\n"
                  << "      \"true_peak_oversampled_sample_rate_hz\": "
                  << static_cast<std::uint64_t>(audio.sample_rate_hz) * 4U << ",\n"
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
              << "  \"loudness\": {\n"
              << "    \"method\": \"ITU-R BS.1770-6 Annex 1\",\n"
              << "    \"status\": \"" << (loudness.available() ? "available" : "unavailable") << "\",\n"
              << "    \"reason\": ";
    if (loudness.available()) {
        std::cout << "null";
    } else {
        std::cout << "\"" << aia::analysis::to_string(loudness.error) << "\"";
    }
    std::cout << ",\n"
              << "    \"integrated_lufs\": ";
    if (loudness.available()) std::cout << loudness.integrated_lufs;
    else std::cout << "null";
    std::cout << ",\n"
              << "    \"absolute_gated_lufs\": ";
    if (loudness.absolute_gated_blocks > 0U) std::cout << loudness.absolute_gated_lufs;
    else std::cout << "null";
    std::cout << ",\n"
              << "    \"relative_gate_lufs\": ";
    if (loudness.absolute_gated_blocks > 0U) std::cout << loudness.relative_gate_lufs;
    else std::cout << "null";
    std::cout << ",\n"
              << "    \"total_gating_blocks\": " << loudness.total_gating_blocks << ",\n"
              << "    \"absolute_gated_blocks\": " << loudness.absolute_gated_blocks << ",\n"
              << "    \"relative_gated_blocks\": " << loudness.relative_gated_blocks << "\n"
              << "  },\n"
              << "  \"spectrum\": {\n"
              << "    \"status\": \"" << (has_valid_spectrum ? "available" : "unavailable") << "\",\n"
              << "    \"method\": \"third_octave_mean_power\",\n"
              << "    \"frame_size\": " << reference_spectrum.frame_size << ",\n"
              << "    \"windows_analyzed_per_channel\": " << reference_spectrum.windows_analyzed << ",\n"
              << "    \"channel_aggregation\": \"mean_power_across_channels\",\n"
              << "    \"contains_non_finite_samples\": "
              << (std::any_of(channel_spectra.begin(), channel_spectra.end(),
                    [](const auto& profile) { return profile.contains_non_finite_samples; }) ? "true" : "false")
              << ",\n"
              << "    \"error\": ";
    if (reference_spectrum.error == aia::analysis::BandAnalysisError::none) {
        std::cout << "null";
    } else {
        std::cout << "\"" << aia::analysis::to_string(reference_spectrum.error) << "\"";
    }
    std::cout << ",\n"
              << "    \"bands\": [";
    if (!reference_spectrum.bands.empty()) std::cout << "\n";
    for (std::size_t band_index = 0; band_index < reference_spectrum.bands.size(); ++band_index) {
        const auto& reference_band = reference_spectrum.bands[band_index];
        long double power_sum = 0.0L;
        std::size_t valid_channels = 0U;
        std::size_t valid_windows = 0U;
        std::size_t invalid_windows = 0U;
        auto band_error = reference_band.error;
        for (const auto& profile : channel_spectra) {
            if (band_index >= profile.bands.size()) continue;
            const auto& band = profile.bands[band_index];
            if (band.valid) {
                power_sum += static_cast<long double>(band.rms_linear) *
                             static_cast<long double>(band.rms_linear);
                ++valid_channels;
                valid_windows += band.valid_window_count;
            } else {
                invalid_windows += band.invalid_window_count;
                if (band_error == aia::analysis::BandAnalysisError::none &&
                    band.error != aia::analysis::BandAnalysisError::none) {
                    band_error = band.error;
                }
            }
        }
        const bool valid = valid_channels > 0U;
        const double rms_linear = valid
            ? std::sqrt(static_cast<double>(power_sum / static_cast<long double>(valid_channels)))
            : 0.0;
        const double rms_dbfs = valid && rms_linear > 0.0
            ? std::max(-120.0, 20.0 * std::log10(rms_linear))
            : -120.0;
        std::cout << "      {\n"
                  << "        \"center_hz\": " << reference_band.center_hz << ",\n"
                  << "        \"low_hz\": " << reference_band.low_hz << ",\n"
                  << "        \"high_hz\": " << reference_band.high_hz << ",\n"
                  << "        \"valid\": " << (valid ? "true" : "false") << ",\n"
                  << "        \"rms_linear\": ";
        if (valid) std::cout << rms_linear; else std::cout << "null";
        std::cout << ",\n"
                  << "        \"rms_dbfs\": ";
        if (valid) std::cout << rms_dbfs; else std::cout << "null";
        std::cout << ",\n"
                  << "        \"valid_channel_count\": " << valid_channels << ",\n"
                  << "        \"valid_window_count\": " << valid_windows << ",\n"
                  << "        \"invalid_window_count\": " << invalid_windows << ",\n"
                  << "        \"reason\": ";
        if (valid) {
            std::cout << "null";
        } else {
            if (band_error == aia::analysis::BandAnalysisError::none) {
                band_error = aia::analysis::BandAnalysisError::insufficient_samples;
            }
            std::cout << "\"" << aia::analysis::to_string(band_error) << "\"";
        }
        std::cout << "\n      }"
                  << (band_index + 1U == reference_spectrum.bands.size() ? "\n" : ",\n");
    }
    std::cout << "    ]\n"
              << "  },\n";
    write_waveform_envelope(std::cout, audio.channels, audio.frame_count);
    std::cout << ",\n"
              << "  \"limitations\": [\n"
              << "    \"Sample peak, unweighted sample RMS, basic stereo statistics, integrated mono/stereo LUFS where supported, and a mean-power third-octave spectrum only.\",\n"
              << "    \"Third-octave spectrum averages up to eight distributed windows per channel; it is not a narrow-bin spectrogram or a masking verdict.\",\n"
              << "    \"Stereo correlation is zero-lag and does not establish phase coherence or mono compatibility.\",\n"
              << "    \"Integrated LUFS uses ITU-R BS.1770-6 Annex 1 for mono/stereo WAV up to 48 kHz; incomplete blocks, non-finite audio, ambiguous multichannel layouts and higher sample rates are reported unavailable.\",\n"
              << "    \"True Peak is estimated with the ITU-R BS.1770-6 Annex 2 4x, 48-tap four-phase FIR; the actual oversampled rate is reported for each channel.\",\n"
              << "    \"No momentary/short-term loudness, loudness range, live-VST3 true peak or mastering-readiness result.\",\n"
              << "    \"No automatic downmixing; channel measurements are kept separate.\"\n"
              << "  ]\n"
              << "}\n";
    return 0;
}
