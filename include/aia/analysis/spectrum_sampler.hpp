#pragma once

#include <array>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <span>

namespace aia::analysis {

inline constexpr std::size_t kSpectrumCaptureFrameSize = 16384U;
inline constexpr std::size_t kSpectrumCaptureMaxWindows = 8U;
inline constexpr std::size_t kSpectrumCaptureMaxChannels = 2U;

struct SpectrumWindowSnapshot {
    std::array<std::array<std::array<float, kSpectrumCaptureFrameSize>,
                          kSpectrumCaptureMaxChannels>,
               kSpectrumCaptureMaxWindows> windows{};
    std::size_t window_count{0};
    std::size_t channel_count{0};
    std::uint64_t candidate_window_count{0};
};

// Fixed-memory, deterministic reservoir sampler for live spectrum analysis.
// append() is safe for an audio callback: it performs no allocation, locks,
// I/O, FFT, or provider work. Captured windows remain in memory only.
class SpectrumWindowSampler {
public:
    static_assert(std::atomic<float>::is_always_lock_free,
                  "Live spectrum capture requires lock-free atomic float stores");

    SpectrumWindowSampler() = default;
    SpectrumWindowSampler(const SpectrumWindowSampler&) = delete;
    SpectrumWindowSampler& operator=(const SpectrumWindowSampler&) = delete;

    void reset() noexcept {
        fill_count_ = 0;
        candidate_window_count_ = 0;
        published_candidate_window_count_.store(0, std::memory_order_relaxed);
        stored_window_count_.store(0, std::memory_order_relaxed);
        channel_count_.store(0, std::memory_order_relaxed);
    }

    template <typename Sample>
    void append(const Sample* channel0, const Sample* channel1,
                std::size_t channels, std::size_t sample_count) noexcept {
        if (sample_count == 0U || channel0 == nullptr ||
            channels == 0U || channels > kSpectrumCaptureMaxChannels ||
            (channels == 2U && channel1 == nullptr)) {
            return;
        }

        if (active_channel_count_ != channels) {
            reset();
            active_channel_count_ = channels;
            channel_count_.store(channels, std::memory_order_relaxed);
        }

        for (std::size_t sample = 0; sample < sample_count; ++sample) {
            partial_[0][fill_count_] = static_cast<float>(channel0[sample]);
            if (channels == 2U) {
                partial_[1][fill_count_] = static_cast<float>(channel1[sample]);
            }
            ++fill_count_;
            if (fill_count_ == kSpectrumCaptureFrameSize) {
                retainCompletedWindow();
                fill_count_ = 0U;
            }
        }
    }

    void copyTo(SpectrumWindowSnapshot& destination) const noexcept {
        destination.window_count = stored_window_count_.load(std::memory_order_relaxed);
        destination.channel_count = channel_count_.load(std::memory_order_relaxed);
        destination.candidate_window_count =
            published_candidate_window_count_.load(std::memory_order_relaxed);
        for (std::size_t window = 0; window < destination.window_count; ++window) {
            for (std::size_t channel = 0; channel < destination.channel_count; ++channel) {
                for (std::size_t sample = 0; sample < kSpectrumCaptureFrameSize; ++sample) {
                    destination.windows[window][channel][sample] =
                        windows_[window][channel][sample].load(std::memory_order_relaxed);
                }
            }
        }
    }

    [[nodiscard]] std::size_t partialSampleCount() const noexcept {
        return fill_count_;
    }

private:
    [[nodiscard]] static std::uint64_t mix(std::uint64_t value) noexcept {
        value += 0x9E3779B97F4A7C15ULL;
        value = (value ^ (value >> 30U)) * 0xBF58476D1CE4E5B9ULL;
        value = (value ^ (value >> 27U)) * 0x94D049BB133111EBULL;
        return value ^ (value >> 31U);
    }

    void retainCompletedWindow() noexcept {
        if (candidate_window_count_ == UINT64_MAX) return;
        const std::uint64_t candidate = ++candidate_window_count_;
        published_candidate_window_count_.store(candidate, std::memory_order_relaxed);
        std::size_t slot = kSpectrumCaptureMaxWindows;

        if (candidate <= kSpectrumCaptureMaxWindows) {
            slot = static_cast<std::size_t>(candidate - 1U);
        } else {
            const std::uint64_t selected = mix(candidate) % candidate;
            if (selected < kSpectrumCaptureMaxWindows) {
                slot = static_cast<std::size_t>(selected);
            }
        }

        if (slot >= kSpectrumCaptureMaxWindows) return;
        const std::size_t channels = channel_count_.load(std::memory_order_relaxed);
        for (std::size_t channel = 0; channel < channels; ++channel) {
            for (std::size_t sample = 0; sample < kSpectrumCaptureFrameSize; ++sample) {
                windows_[slot][channel][sample].store(
                    partial_[channel][sample], std::memory_order_relaxed);
            }
        }
        const std::size_t stored = candidate < kSpectrumCaptureMaxWindows
            ? static_cast<std::size_t>(candidate)
            : kSpectrumCaptureMaxWindows;
        stored_window_count_.store(stored, std::memory_order_relaxed);
    }

    std::array<std::array<float, kSpectrumCaptureFrameSize>,
               kSpectrumCaptureMaxChannels> partial_{};
    std::array<std::array<std::array<std::atomic<float>, kSpectrumCaptureFrameSize>,
                          kSpectrumCaptureMaxChannels>,
               kSpectrumCaptureMaxWindows> windows_{};
    std::atomic<std::size_t> stored_window_count_{0};
    std::atomic<std::size_t> channel_count_{0};
    std::atomic<std::uint64_t> published_candidate_window_count_{0};
    std::size_t active_channel_count_{0};
    std::size_t fill_count_{0};
    std::uint64_t candidate_window_count_{0};
};

} // namespace aia::analysis
