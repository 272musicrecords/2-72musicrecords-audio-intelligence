#pragma once

#include <algorithm>
#include <array>
#include <atomic>
#include <cstddef>
#include <cstdint>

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

// Fixed-memory reservoir sampler for live spectrum analysis.
// A selected window is written sample-by-sample as host blocks arrive. The
// audio callback never performs a full 16,384-sample window copy at a block
// boundary. All cross-thread sample storage is lock-free atomic float data.
class SpectrumWindowSampler {
public:
    static_assert(std::atomic<float>::is_always_lock_free,
                  "Live spectrum capture requires lock-free atomic float stores");
    static_assert(std::atomic<std::uint64_t>::is_always_lock_free,
                  "Live spectrum capture requires lock-free 64-bit sequence stores");
    static_assert(std::atomic<std::size_t>::is_always_lock_free,
                  "Live spectrum capture requires lock-free size counters");

    SpectrumWindowSampler() = default;
    SpectrumWindowSampler(const SpectrumWindowSampler&) = delete;
    SpectrumWindowSampler& operator=(const SpectrumWindowSampler&) = delete;

    void reset() noexcept {
        reset_sequence_.fetch_add(1, std::memory_order_seq_cst);
        if (pending_slot_ < kSpectrumCaptureMaxWindows) {
            // A reset can interrupt a partially filled candidate window.
            // Close its slot before publishing the empty capture state.
            slot_sequences_[pending_slot_].fetch_add(1, std::memory_order_seq_cst);
        }
        pending_slot_ = kSpectrumCaptureMaxWindows;
        pending_candidate_ = 0U;
        fill_count_ = 0U;
        candidate_window_count_ = 0U;
        active_channel_count_ = 0U;
        stored_window_count_.store(0U, std::memory_order_relaxed);
        channel_count_.store(0U, std::memory_order_relaxed);
        published_candidate_window_count_.store(0U, std::memory_order_relaxed);
        ++reset_generation_;
        published_reset_generation_.store(reset_generation_, std::memory_order_relaxed);
        reset_sequence_.fetch_add(1, std::memory_order_seq_cst);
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
            if (fill_count_ == 0U) {
                beginCandidateWindow();
            }

            if (pending_slot_ < kSpectrumCaptureMaxWindows) {
                windows_[pending_slot_][0][fill_count_].store(
                    static_cast<float>(channel0[sample]), std::memory_order_relaxed);
                if (channels == 2U) {
                    windows_[pending_slot_][1][fill_count_].store(
                        static_cast<float>(channel1[sample]), std::memory_order_relaxed);
                }
            }

            ++fill_count_;
            if (fill_count_ == kSpectrumCaptureFrameSize) {
                completeCandidateWindow();
                fill_count_ = 0U;
            }
        }
        return resetForChannelChange;
    }

    // Snapshotting never waits for an audio callback. A slot being written
    // is omitted from this snapshot; every copied slot is checked before and
    // after its atomic sample loads so partially replaced windows are rejected.
    void copyTo(SpectrumWindowSnapshot& destination) const noexcept {
        for (;;) {
            const std::uint64_t resetBefore =
                reset_sequence_.load(std::memory_order_seq_cst);
            if ((resetBefore & 1U) != 0U) continue;

            const std::size_t count = stored_window_count_.load(std::memory_order_acquire);
            const std::size_t channels = channel_count_.load(std::memory_order_relaxed);
            const std::uint64_t candidates =
                published_candidate_window_count_.load(std::memory_order_acquire);
            const std::uint64_t generation =
                published_reset_generation_.load(std::memory_order_relaxed);
            std::size_t copiedWindows = 0U;

            for (std::size_t window = 0; window < count; ++window) {
                const std::uint64_t slotBefore =
                    slot_sequences_[window].load(std::memory_order_seq_cst);
                if ((slotBefore & 1U) != 0U) continue;

                for (std::size_t channel = 0; channel < channels; ++channel) {
                    for (std::size_t sample = 0; sample < kSpectrumCaptureFrameSize; ++sample) {
                        destination.windows[copiedWindows][channel][sample] =
                            windows_[window][channel][sample].load(std::memory_order_relaxed);
                    }
                }

                const std::uint64_t slotAfter =
                    slot_sequences_[window].load(std::memory_order_seq_cst);
                if (slotBefore == slotAfter && (slotAfter & 1U) == 0U) {
                    ++copiedWindows;
                }
            }

            const std::uint64_t resetAfter =
                reset_sequence_.load(std::memory_order_seq_cst);
            if (resetBefore == resetAfter && (resetAfter & 1U) == 0U) {
                destination.window_count = copiedWindows;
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

    void beginCandidateWindow() noexcept {
        pending_slot_ = kSpectrumCaptureMaxWindows;
        pending_candidate_ = 0U;
        if (candidate_window_count_ == UINT64_MAX) return;

        pending_candidate_ = candidate_window_count_ + 1U;
        if (pending_candidate_ <= kSpectrumCaptureMaxWindows) {
            pending_slot_ = static_cast<std::size_t>(pending_candidate_ - 1U);
        } else {
            const std::uint64_t selected = mix(pending_candidate_) % pending_candidate_;
            if (selected < kSpectrumCaptureMaxWindows) {
                pending_slot_ = static_cast<std::size_t>(selected);
            }
        }

        if (pending_slot_ < kSpectrumCaptureMaxWindows) {
            // Mark the slot busy for the entire candidate window. These
            // sequence operations happen once per 16,384-sample window;
            // sample writes themselves are spread over normal host callbacks.
            slot_sequences_[pending_slot_].fetch_add(1, std::memory_order_seq_cst);
        }
    }

    void completeCandidateWindow() noexcept {
        if (pending_candidate_ != 0U) {
            candidate_window_count_ = pending_candidate_;
            published_candidate_window_count_.store(
                candidate_window_count_, std::memory_order_release);
            if (pending_slot_ < kSpectrumCaptureMaxWindows) {
                slot_sequences_[pending_slot_].fetch_add(1, std::memory_order_seq_cst);
                const std::size_t stored = std::min<std::size_t>(
                    static_cast<std::size_t>(candidate_window_count_),
                    kSpectrumCaptureMaxWindows);
                stored_window_count_.store(stored, std::memory_order_release);
            }
        }
        pending_slot_ = kSpectrumCaptureMaxWindows;
        pending_candidate_ = 0U;
    }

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
    std::uint64_t pending_candidate_{0};
    std::uint64_t reset_generation_{0};
    std::size_t pending_slot_{kSpectrumCaptureMaxWindows};
};

} // namespace aia::analysis
