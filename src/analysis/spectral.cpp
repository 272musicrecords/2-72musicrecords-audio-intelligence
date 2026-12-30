#include "aia/analysis/spectral.hpp"
#include <algorithm>
#include <cmath>
#include <complex>
#include <numbers>
#include <utility>
namespace aia::analysis {
namespace {
constexpr double kDbFloor = -120.0;
[[nodiscard]] bool is_power_of_two(std::size_t value) noexcept {
    return value >= 64 && value <= (1U << 20) && (value & (value - 1)) == 0;
}
[[nodiscard]] double to_dbfs(double linear) noexcept {
    if (!(linear > 0.0) || !std::isfinite(linear)) return kDbFloor;
    return std::max(kDbFloor, 20.0 * std::log10(linear));
}
void fft_in_place(std::vector<std::complex<double>>& data) {
    const std::size_t n = data.size();
    for (std::size_t i = 1, j = 0; i < n; ++i) {
        std::size_t bit = n >> 1;
        for (; (j & bit) != 0; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) std::swap(data[i], data[j]);
    }
    for (std::size_t length = 2; length <= n; length <<= 1) {
        const double angle = -2.0 * std::numbers::pi / static_cast<double>(length);
        const std::complex<double> root(std::cos(angle), std::sin(angle));
        for (std::size_t offset = 0; offset < n; offset += length) {
            std::complex<double> factor(1.0, 0.0);
            const std::size_t half = length / 2;
            for (std::size_t j = 0; j < half; ++j) {
                const auto even = data[offset + j];
                const auto odd = data[offset + j + half] * factor;
                data[offset + j] = even + odd;
                data[offset + j + half] = even - odd;
                factor *= root;
            }
        }
        if (length == n) break; // Avoid unsigned overflow on the next shift.
    }
}
[[nodiscard]] BandEnergyResult analyze(
    std::span<const float> samples, double sample_rate, std::size_t frame_size,
    std::size_t hop_size, FrequencyBand band) {
    BandEnergyResult result{};
    if (!std::isfinite(sample_rate) || sample_rate <= 0.0) {
        result.error = BandAnalysisError::invalid_sample_rate; return result;
    }
    if (!is_power_of_two(frame_size)) {
        result.error = BandAnalysisError::invalid_frame_size; return result;
    }
    if (hop_size == 0 || hop_size > frame_size) {
        result.error = BandAnalysisError::invalid_hop_size; return result;
    }
    const double nyquist = sample_rate * 0.5;
    if (!std::isfinite(band.low_hz) || !std::isfinite(band.high_hz) ||
        band.low_hz < 0.0 || band.high_hz <= band.low_hz || band.high_hz > nyquist) {
        result.error = BandAnalysisError::invalid_frequency_band; return result;
    }
    if (samples.size() < frame_size) {
        result.error = BandAnalysisError::insufficient_samples; return result;
    }
    const double bin_width = sample_rate / static_cast<double>(frame_size);
    bool has_bin = false;
    for (std::size_t bin = 1; bin <= frame_size / 2; ++bin) {
        const double frequency = static_cast<double>(bin) * bin_width;
        if (frequency >= band.low_hz && frequency <= band.high_hz) {
            has_bin = true; break;
        }
    }
    if (!has_bin) {
        result.error = BandAnalysisError::frequency_resolution_too_low; return result;
    }
    std::vector<double> window(frame_size);
    double window_power_sum = 0.0;
    for (std::size_t i = 0; i < frame_size; ++i) {
        const double phase = 2.0 * std::numbers::pi * static_cast<double>(i) /
                             static_cast<double>(frame_size - 1);
        window[i] = 0.5 - 0.5 * std::cos(phase);
        window_power_sum += window[i] * window[i];
    }
    if (!(window_power_sum > 0.0) || !std::isfinite(window_power_sum)) {
        result.error = BandAnalysisError::invalid_frame_size; return result;
    }
    const std::size_t frame_count = 1 + (samples.size() - frame_size) / hop_size;
    const std::size_t analyzed_end = (frame_count - 1) * hop_size + frame_size;
    result.trailing_sample_count = samples.size() - analyzed_end;
    result.contains_non_finite_samples = std::any_of(
        samples.begin(), samples.end(),
        [](float sample) { return !std::isfinite(sample); });
    result.frames.reserve(frame_count);
    std::vector<std::complex<double>> fft_data(frame_size);
    for (std::size_t frame_index = 0; frame_index < frame_count; ++frame_index) {
        const std::size_t start = frame_index * hop_size;
        bool finite = true;
        for (std::size_t i = 0; i < frame_size; ++i) {
            const float sample = samples[start + i];
            if (!std::isfinite(sample)) {
                finite = false; result.contains_non_finite_samples = true; break;
            }
            fft_data[i] = {static_cast<double>(sample) * window[i], 0.0};
        }
        BandEnergyFrame frame{};
        frame.start_sample = start;
        frame.start_time_seconds = static_cast<double>(start) / sample_rate;
        frame.valid = finite;
        if (finite) {
            fft_in_place(fft_data);
            long double power_sum = 0.0L;
            for (std::size_t bin = 1; bin <= frame_size / 2; ++bin) {
                const double frequency = static_cast<double>(bin) * bin_width;
                if (frequency < band.low_hz || frequency > band.high_hz) continue;
                const bool nyquist_bin = (frame_size % 2 == 0) && (bin == frame_size / 2);
                const double factor = nyquist_bin ? 1.0 : 2.0;
                power_sum += factor * std::norm(fft_data[bin]) /
                             (static_cast<double>(frame_size) * window_power_sum);
            }
            frame.rms_linear = std::sqrt(std::max(0.0, static_cast<double>(power_sum)));
            frame.rms_dbfs = to_dbfs(frame.rms_linear);
        }
        result.frames.push_back(frame);
    }
    return result;
}
} // namespace
BandEnergyResult measure_band_energy(std::span<const float> samples, double sample_rate,
    std::size_t frame_size, std::size_t hop_size, FrequencyBand band) {
    return analyze(samples, sample_rate, frame_size, hop_size, band);
}
BandCompetitionResult analyze_band_competition(std::span<const float> vocal,
    std::span<const float> beat, double sample_rate, std::size_t frame_size,
    std::size_t hop_size, FrequencyBand band) {
    BandCompetitionResult result{};
    if (vocal.size() != beat.size()) {
        result.error = BandAnalysisError::mismatched_input_lengths; return result;
    }
    const auto vocal_result = analyze(vocal, sample_rate, frame_size, hop_size, band);
    if (vocal_result.error != BandAnalysisError::none) {
        result.error = vocal_result.error; return result;
    }
    const auto beat_result = analyze(beat, sample_rate, frame_size, hop_size, band);
    if (beat_result.error != BandAnalysisError::none) {
        result.error = beat_result.error; return result;
    }
    if (vocal_result.frames.size() != beat_result.frames.size()) {
        result.error = BandAnalysisError::insufficient_samples; return result;
    }
    result.contains_non_finite_samples = vocal_result.contains_non_finite_samples ||
                                           beat_result.contains_non_finite_samples;
    result.trailing_sample_count = vocal_result.trailing_sample_count;
    result.frames.reserve(vocal_result.frames.size());
    for (std::size_t i = 0; i < vocal_result.frames.size(); ++i) {
        const auto& vf = vocal_result.frames[i];
        const auto& bf = beat_result.frames[i];
        BandCompetitionFrame frame{};
        frame.start_sample = vf.start_sample;
        frame.start_time_seconds = vf.start_time_seconds;
        frame.vocal_rms_dbfs = vf.rms_dbfs;
        frame.beat_rms_dbfs = bf.rms_dbfs;
        frame.valid = vf.valid && bf.valid;
        if (frame.valid && vf.rms_linear > 0.0 && bf.rms_linear > 0.0) {
            frame.beat_minus_vocal_db =
                20.0 * (std::log10(bf.rms_linear) - std::log10(vf.rms_linear));
            frame.level_difference_valid = true;
        }
        result.frames.push_back(frame);
    }
    return result;
}
} // namespace aia::analysis
