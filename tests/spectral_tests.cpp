#include "aia/analysis/spectral.hpp"
#include <cmath>
#include <cstdlib>
#include <iostream>
#include <numbers>
#include <limits>
#include <span>
#include <vector>
namespace {
void require(bool condition, const char* message) {
    if (!condition) { std::cerr << "FAIL: " << message << '\n'; std::exit(EXIT_FAILURE); }
}
bool near(double actual, double expected, double tolerance = 1e-4) {
    return std::abs(actual - expected) <= tolerance;
}
std::vector<float> make_sine(std::size_t count, double sample_rate,
    double frequency, double amplitude) {
    std::vector<float> samples(count);
    for (std::size_t i = 0; i < count; ++i)
        samples[i] = static_cast<float>(amplitude * std::sin(
            2.0 * std::numbers::pi * frequency * static_cast<double>(i) / sample_rate));
    return samples;
}
}
int main() {
    constexpr double sr = 48000.0;
    constexpr std::size_t n = 2048, hop = 1024;
    constexpr double frequency = 40.0 * sr / static_cast<double>(n);
    const auto vocal = make_sine(n + hop, sr, frequency, 0.25);
    const auto beat = make_sine(n + hop, sr, frequency, 0.5);
    const auto in_band = aia::analysis::measure_band_energy(vocal, sr, n, hop, {800.0, 1100.0});
    require(in_band.error == aia::analysis::BandAnalysisError::none, "valid band analysis");
    require(in_band.frames.size() == 2, "expected frame count");
    require(in_band.frames[0].valid, "valid sine frame");
    require(in_band.frames[1].start_sample == hop, "second frame sample position");
    require(near(in_band.frames[1].start_time_seconds, static_cast<double>(hop) / sr),
            "second frame timestamp");
    require(near(in_band.frames[0].rms_linear, 0.25 / std::sqrt(2.0), 0.01),
            "band RMS for bin-centred sine");

    // A dense multi-tone signal checks power normalization beyond one spectral line.
    std::vector<float> multi_tone(n);
    double expected_power = 0.0;
    for (int tone = 1; tone <= 20; ++tone) {
        const double amplitude = 0.02 * static_cast<double>(tone);
        expected_power += amplitude * amplitude * 0.5;
        const double tone_hz = static_cast<double>(50 * tone) * sr / static_cast<double>(n);
        for (std::size_t sample = 0; sample < n; ++sample) {
            multi_tone[sample] += static_cast<float>(amplitude * std::sin(
                2.0 * std::numbers::pi * tone_hz * static_cast<double>(sample) / sr));
        }
    }
    const auto broadband = aia::analysis::measure_band_energy(
        multi_tone, sr, n, n, {20.0, sr * 0.5});
    require(broadband.error == aia::analysis::BandAnalysisError::none,
            "broadband multi-tone analysis");
    require(near(broadband.frames[0].rms_linear, std::sqrt(expected_power), 0.015),
            "broadband power normalization");
    const auto out_band = aia::analysis::measure_band_energy(vocal, sr, n, hop, {2500.0, 3500.0});
    require(out_band.error == aia::analysis::BandAnalysisError::none, "valid out-of-band analysis");
    require(out_band.frames[0].rms_dbfs < -80.0, "out-of-band sine energy");
    const auto comparison = aia::analysis::analyze_band_competition(
        vocal, beat, sr, n, hop, {800.0, 1100.0});
    require(comparison.error == aia::analysis::BandAnalysisError::none, "valid stem comparison");
    require(comparison.frames.size() == 2, "comparison frame count");
    require(comparison.frames[0].valid, "comparison frame valid");
    require(comparison.frames[0].level_difference_valid, "valid non-zero level difference");
    require(near(comparison.frames[0].beat_minus_vocal_db, 6.0206, 0.02),
            "beat-vocal level difference");
    const std::vector<float> silence(vocal.size(), 0.0F);
    const auto silent_comparison = aia::analysis::analyze_band_competition(
        silence, silence, sr, n, hop, {800.0, 1100.0});
    require(!silent_comparison.frames[0].level_difference_valid,
            "silence does not produce a misleading level difference");
    const auto mismatch = aia::analysis::analyze_band_competition(
        vocal, std::span<const float>(beat.data(), beat.size() - 1), sr, n, hop, {800.0, 1100.0});
    require(mismatch.error == aia::analysis::BandAnalysisError::mismatched_input_lengths,
            "mismatched stems rejected with explicit error");
    const auto bad_frame = aia::analysis::measure_band_energy(vocal, sr, 1000, hop, {800.0, 1100.0});
    require(bad_frame.error == aia::analysis::BandAnalysisError::invalid_frame_size,
            "non-power-of-two frame rejected");
    const auto too_small = aia::analysis::measure_band_energy(vocal, sr, 32, hop, {800.0, 1100.0});
    require(too_small.error == aia::analysis::BandAnalysisError::invalid_frame_size,
            "too-small FFT frame rejected");
    const auto bad_hop = aia::analysis::measure_band_energy(vocal, sr, n, 0, {800.0, 1100.0});
    require(bad_hop.error == aia::analysis::BandAnalysisError::invalid_hop_size,
            "zero hop rejected");
    const auto bad_rate = aia::analysis::measure_band_energy(vocal, 0.0, n, hop, {800.0, 1100.0});
    require(bad_rate.error == aia::analysis::BandAnalysisError::invalid_sample_rate,
            "invalid sample rate rejected");
    const auto short_input = aia::analysis::measure_band_energy(
        std::span<const float>(vocal.data(), n - 1), sr, n, hop, {800.0, 1100.0});
    require(short_input.error == aia::analysis::BandAnalysisError::insufficient_samples,
            "short input rejected");
    const auto invalid_band = aia::analysis::measure_band_energy(vocal, sr, n, hop, {1000.0, 900.0});
    require(invalid_band.error == aia::analysis::BandAnalysisError::invalid_frequency_band,
            "reversed frequency range rejected");
    const auto low_resolution = aia::analysis::measure_band_energy(vocal, sr, n, hop, {940.0, 941.0});
    require(low_resolution.error == aia::analysis::BandAnalysisError::frequency_resolution_too_low,
            "band without an FFT bin rejected");
    auto with_nan = vocal;
    with_nan[100] = std::numeric_limits<float>::quiet_NaN();
    const auto invalid_window = aia::analysis::measure_band_energy(with_nan, sr, n, hop, {800.0, 1100.0});
    require(invalid_window.contains_non_finite_samples, "non-finite sample reported");
    require(!invalid_window.frames[0].valid, "frame with non-finite sample invalidated");
    require(invalid_window.frames[1].valid, "later clean frame remains available");
    auto beat_with_nan = beat;
    beat_with_nan[100] = std::numeric_limits<float>::quiet_NaN();
    const auto invalid_comparison = aia::analysis::analyze_band_competition(
        vocal, beat_with_nan, sr, n, hop, {800.0, 1100.0});
    require(invalid_comparison.contains_non_finite_samples,
            "stem comparison propagates non-finite input flag");
    require(!invalid_comparison.frames[0].valid,
            "stem comparison invalidates affected frame");

    auto trailing_invalid = vocal;
    trailing_invalid.push_back(0.1F);
    trailing_invalid.push_back(std::numeric_limits<float>::quiet_NaN());
    const auto trailing_result = aia::analysis::measure_band_energy(
        trailing_invalid, sr, n, hop, {800.0, 1100.0});
    require(trailing_result.trailing_sample_count == 2,
            "unprocessed trailing samples are counted");
    require(trailing_result.contains_non_finite_samples,
            "non-finite sample in trailing remainder is still reported");

    // The full-file profile samples a bounded number of windows and returns
    // valid third-octave measurements without implying a time-resolved spectrogram.
    const auto spectrum_signal = make_sine(16384U * 8U, sr, 1000.0, 0.5);
    const auto spectrum = aia::analysis::measure_third_octave_spectrum(
        spectrum_signal, sr, 16384U, 8U);
    require(spectrum.error == aia::analysis::BandAnalysisError::none,
            "third-octave spectrum succeeds for a supported signal");
    require(spectrum.frame_size == 16384U, "third-octave FFT frame size retained");
    require(spectrum.windows_analyzed == 8U, "third-octave analysis is bounded to eight windows");
    require(spectrum.bands.size() == 30U, "third-octave profile contains thirty nominal bands");
    const aia::analysis::SpectrumBandMeasurement* one_kilohertz = nullptr;
    for (const auto& band : spectrum.bands) {
        if (near(band.center_hz, 1000.0, 1e-9)) one_kilohertz = &band;
    }
    require(one_kilohertz != nullptr, "one-kilohertz third-octave band exists");
    require(one_kilohertz->valid, "one-kilohertz band has valid windows");
    require(near(one_kilohertz->rms_linear, 0.5 / std::sqrt(2.0), 0.02),
            "one-kilohertz third-octave band RMS matches the known sine");

    auto spectrum_with_nan = spectrum_signal;
    spectrum_with_nan[100] = std::numeric_limits<float>::quiet_NaN();
    const auto partial_spectrum = aia::analysis::measure_third_octave_spectrum(
        spectrum_with_nan, sr, 16384U, 8U);
    require(partial_spectrum.contains_non_finite_samples,
            "third-octave profile reports non-finite samples");
    const aia::analysis::SpectrumBandMeasurement* partial_one_kilohertz = nullptr;
    for (const auto& band : partial_spectrum.bands) {
        if (near(band.center_hz, 1000.0, 1e-9)) partial_one_kilohertz = &band;
    }
    require(partial_one_kilohertz != nullptr && partial_one_kilohertz->valid,
            "valid spectrum windows remain usable when one window is invalid");
    require(partial_one_kilohertz->invalid_window_count == 1U &&
            partial_one_kilohertz->valid_window_count == 7U,
            "spectrum counts invalid and valid windows separately");

    std::vector<float> very_short(32U, 0.0F);
    const auto no_spectrum = aia::analysis::measure_third_octave_spectrum(very_short, sr);
    require(no_spectrum.error == aia::analysis::BandAnalysisError::insufficient_samples,
            "short audio returns an explicit unavailable spectrum");

    const auto low_rate_spectrum = aia::analysis::measure_third_octave_spectrum(
        make_sine(8192U, 8000.0, 1000.0, 0.5), 8000.0, 8192U, 2U);
    const aia::analysis::SpectrumBandMeasurement* above_nyquist = nullptr;
    for (const auto& band : low_rate_spectrum.bands) {
        if (near(band.center_hz, 5000.0, 1e-9)) above_nyquist = &band;
    }
    require(above_nyquist != nullptr && !above_nyquist->valid &&
            above_nyquist->error == aia::analysis::BandAnalysisError::invalid_frequency_band,
            "bands above Nyquist are explicitly invalid");

    std::cout << "All spectral tests passed.\n";
}
