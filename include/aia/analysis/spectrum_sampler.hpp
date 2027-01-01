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
    std::uint64_t reset_generation{0};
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
        reset_sequence_.fetch_add(1, std::memory_order_acq_rel);
        fill_count_ = 0;
        candidate_window_count_ = 0;
        active_channel_count_ = 0;
        stored_window_count_.store(0, std::memory_order_relaxed);
        channel_count_.store(0, std::memory_order_relaxed);
        published_candidate_window_count_.store(0, std::memory_order_relaxed);
        ++reset_generation_;
        published_reset_generation_.store(reset_generation_, std::memory_order_relaxed);
        reset_sequence_.fetch_add(1, std::memory_order_release);
    }

    template <typename Sample>
    bool append(const Sample* channel0, const Sample* channel1,
                std::size_t channels, std::size_t sample_count) noexcept {
        if (sample_count == 0U || channel0 == nullptr ||
            channels == 0U || channels > kSpectrumCaptureMaxChannels ||
            (channels == 2U && channel1 == nullptr)) {
            return false;
        }

        bool resetForChannelChange = false;
        if (active_channel_count_ == 0U) {
            active_channel_count_ = channels;
            channel_count_.store(channels, std::memory_order_relaxed);
        } else if (active_channel_count_ != channels) {
            reset();
            active_channel_count_ = channels;
            channel_count_.store(channels, std::memory_order_relaxed);
            resetForChannelChange = true;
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
        return resetForChannelChange;
    }

    // Large window copies are protected per slot, not by the audio processor's
    // short meter snapshot sequence. A replaced reservoir slot can therefore
    // be copied safely without making the audio callback wait.
    void copyTo(SpectrumWindowSnapshot& destination) const noexcept {
        for (;;) {
            const std::uint64_t resetBefore = reset_sequence_.load(std::memory_order_acquire);
            if ((resetBefore & 1U) != 0U) continue;

            const std::size_t count = stored_window_count_.load(std::memory_order_relaxed);
            const std::size_t channels = channel_count_.load(std::memory_order_relaxed);
            const std::uint64_t candidates =
                published_candidate_window_count_.load(std::memory_order_relaxed);
            const std::uint64_t generation =
                published_reset_generation_.load(std::memory_order_relaxed);

            for (std::size_t window = 0; window < count; ++window) {
                for (;;) {
                    const std::uint64_t slotBefore =
                        slot_sequences_[window].load(std::memory_order_acquire);
                    if ((slotBefore & 1U) != 0U) continue;

                    for (std::size_t channel = 0; channel < channels; ++channel) {
                        for (std::size_t sample = 0; sample < kSpectrumCaptureFrameSize; ++sample) {
                            destination.windows[window][channel][sample] =
                                windows_[window][channel][sample].load(std::memory_order_relaxed);
                        }
                    }

                    const std::uint64_t slotAfter =
                        slot_sequences_[window].load(std::memory_order_acquire);
                    if (slotBefore == slotAfter && (slotAfter & 1U) == 0U) break;
                }
            }

            const std::uint64_t resetAfter = reset_sequence_.load(std::memory_order_acquire);
            if (resetBefore == resetAfter && (resetAfter & 1U) == 0U) {
                destination.window_count = count;
                destination.channel_count = channels;
                destination.candidate_window_count = candidates;
                destination.reset_generation = generation;
                return;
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
        slot_sequences_[slot].fetch_add(1, std::memory_order_acq_rel);
        const std::size_t channels = channel_count_.load(std::memory_order_relaxed);
        for (std::size_t channel = 0; channel < channels; ++channel) {
            for (std::size_t sample = 0; sample < kSpectrumCaptureFrameSize; ++sample) {
                windows_[slot][channel][sample].store(
                    partial_[channel][sample], std::memory_order_relaxed);
            }
        }
        slot_sequences_[slot].fetch_add(1, std::memory_order_release);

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
    std::array<std::atomic<std::uint64_t>, kSpectrumCaptureMaxWindows> slot_sequences_{};
    std::atomic<std::uint64_t> reset_sequence_{0};
    std::atomic<std::size_t> stored_window_count_{0};
    std::atomic<std::size_t> channel_count_{0};
    std::atomic<std::uint64_t> published_candidate_window_count_{0};
    std::atomic<std::uint64_t> published_reset_generation_{0};
    std::size_t active_channel_count_{0};
    std::size_t fill_count_{0};
    std::uint64_t candidate_window_count_{0};
    std::uint64_t reset_generation_{0};
};

} // namespace aia::analysis
