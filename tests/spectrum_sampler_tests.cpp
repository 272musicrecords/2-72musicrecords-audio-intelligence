#include "aia/analysis/spectrum_sampler.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <chrono>
#include <cstdlib>
#include <future>
#include <iostream>
#include <limits>
#include <thread>
#include <vector>

namespace {
void require(bool condition, const char* message) {
    if (!condition) {
        std::cerr << "FAIL: " << message << '\\n';
        std::exit(EXIT_FAILURE);
    }
}
}

int main() {
    using aia::analysis::SpectrumWindowSampler;
    using aia::analysis::SpectrumWindowSnapshot;
    constexpr std::size_t frame = aia::analysis::kSpectrumCaptureFrameSize;

    SpectrumWindowSampler sampler;
    std::vector<float> left(frame * 2U + 123U);
    std::vector<float> right(left.size());
    for (std::size_t i = 0; i < left.size(); ++i) {
        left[i] = static_cast<float>(i % 97U) / 97.0F;
        right[i] = -left[i];
    }

    // Different host block sizes must still form contiguous, exact FFT windows.
    sampler.append(left.data(), right.data(), 2U, 257U);
    sampler.append(left.data() + 257U, right.data() + 257U, 2U, 8191U);
    sampler.append(left.data() + 8448U, right.data() + 8448U, 2U, left.size() - 8448U);
    require(sampler.partialSampleCount() == 123U, "trailing partial samples retained for next block");

    SpectrumWindowSnapshot snapshot{};
    sampler.copyTo(snapshot);
    require(snapshot.window_count == 2U, "two complete windows captured");
    require(snapshot.channel_count == 2U, "stereo channel count retained");
    require(snapshot.candidate_window_count == 2U, "candidate window count retained");
    for (std::size_t window = 0; window < 2U; ++window) {
        const std::size_t start = window * frame;
        require(snapshot.windows[window][0][0] == left[start],
                "left window starts at the correct absolute sample");
        require(snapshot.windows[window][0][frame - 1U] == left[start + frame - 1U],
                "left window end matches the original signal");
        require(snapshot.windows[window][1][0] == right[start],
                "right channel remains aligned with left");
    }

    // Reservoir size is bounded for arbitrarily long sessions. Each retained
    // window must be intact and originate from one complete source frame.
    sampler.reset();
    constexpr std::size_t candidateFrames = 20U;
    std::vector<float> longSignal(frame * candidateFrames);
    std::vector<float> longRight(longSignal.size());
    for (std::size_t index = 0; index < candidateFrames; ++index) {
        std::fill_n(longSignal.data() + index * frame, frame,
                    static_cast<float>(index + 1U) * 0.01F);
        std::fill_n(longRight.data() + index * frame, frame,
                    -static_cast<float>(index + 1U) * 0.01F);
    }
    sampler.append(longSignal.data(), longRight.data(), 2U, longSignal.size());
    sampler.copyTo(snapshot);
    require(snapshot.window_count == aia::analysis::kSpectrumCaptureMaxWindows,
            "reservoir never exceeds its fixed window capacity");
    require(snapshot.candidate_window_count == candidateFrames,
            "reservoir observes every completed source window");
    for (std::size_t window = 0; window < snapshot.window_count; ++window) {
        const float value = snapshot.windows[window][0][0];
        require(value >= 0.01F && value <= 0.20F, "retained window comes from the source");
        require(std::abs(snapshot.windows[window][0][frame - 1U] - value) < 1e-7F,
                "reservoir never mixes samples from different windows");
        require(std::abs(snapshot.windows[window][1][0] + value) < 1e-7F,
                "stereo channels are sampled as an aligned pair");
    }

    // Mono mode is explicit; no synthetic right-channel spectrum is reported.
    sampler.reset();
    std::vector<double> mono(frame, 0.125);
    sampler.append(mono.data(), static_cast<const double*>(nullptr), 1U, mono.size());
    sampler.copyTo(snapshot);
    require(snapshot.window_count == 1U && snapshot.channel_count == 1U,
            "mono capture reports one channel only");
    require(snapshot.windows[0][0][frame / 2U] == 0.125F,
            "float64 host samples are safely converted into the fixed capture window");

    // Switching mono/stereo topology begins a new capture period and never
    // mixes windows recorded under the previous channel layout.
    std::vector<float> stereoLeft(frame);
    std::vector<float> stereoRight(frame);
    std::fill(stereoLeft.begin(), stereoLeft.end(), 0.25F);
    std::fill(stereoRight.begin(), stereoRight.end(), -0.25F);
    sampler.append(stereoLeft.data(), stereoRight.data(), 2U, frame);
    sampler.copyTo(snapshot);
    require(snapshot.window_count == 1U && snapshot.channel_count == 2U,
            "topology change to stereo resets and captures stereo samples");

    sampler.reset();
    sampler.copyTo(snapshot);
    require(snapshot.window_count == 0U && snapshot.candidate_window_count == 0U,
            "reset clears the visible spectrum capture state");

    // A review request can arrive while playback is stopped mid-window.
    // Snapshotting must return promptly and omit the slot that is still being written.
    sampler.reset();
    const auto mixForTest = [](std::uint64_t value) {
        value += 0x9E3779B97F4A7C15ULL;
        value = (value ^ (value >> 30U)) * 0xBF58476D1CE4E5B9ULL;
        value = (value ^ (value >> 27U)) * 0x94D049BB133111EBULL;
        return value ^ (value >> 31U);
    };
    std::uint64_t partialCandidate = 9U;
    while ((mixForTest(partialCandidate) % partialCandidate) >=
           aia::analysis::kSpectrumCaptureMaxWindows) {
        ++partialCandidate;
    }
    std::vector<float> pendingLeft(frame, 0.375F);
    std::vector<float> pendingRight(frame, -0.375F);
    for (std::uint64_t candidate = 1U; candidate < partialCandidate; ++candidate) {
        sampler.append(pendingLeft.data(), pendingRight.data(), 2U, frame);
    }
    sampler.append(pendingLeft.data(), pendingRight.data(), 2U, frame / 2U);
    require(sampler.partialSampleCount() == frame / 2U,
            "a selected replacement window remains marked as partial");

    SpectrumWindowSnapshot partialSnapshot{};
    std::promise<void> snapshotDone;
    auto snapshotFuture = snapshotDone.get_future();
    std::thread snapshotWorker([&]() {
        sampler.copyTo(partialSnapshot);
        snapshotDone.set_value();
    });
    const bool returnedPromptly =
        snapshotFuture.wait_for(std::chrono::seconds(2)) == std::future_status::ready;
    if (!returnedPromptly) {
        std::cerr << "FAIL: snapshot blocked on an incomplete audio window.\\n";
        std::exit(EXIT_FAILURE);
    }
    snapshotWorker.join();
    require(partialSnapshot.window_count <
                aia::analysis::kSpectrumCaptureMaxWindows &&
            partialSnapshot.candidate_window_count == partialCandidate - 1U,
            "snapshot skips an in-progress replacement and returns completed windows only");

    sampler.append(pendingLeft.data() + frame / 2U,
                   pendingRight.data() + frame / 2U, 2U, frame / 2U);
    sampler.copyTo(snapshot);
    require(snapshot.window_count == aia::analysis::kSpectrumCaptureMaxWindows &&
            snapshot.candidate_window_count == partialCandidate,
            "completed replacement becomes visible in the next snapshot");

    // Resetting during a partially written replacement must close its
    // writer slot and publish a clean generation without stale windows.
    sampler.reset();
    for (std::size_t candidate = 0U;
         candidate < aia::analysis::kSpectrumCaptureMaxWindows;
         ++candidate) {
        sampler.append(pendingLeft.data(), pendingRight.data(), 2U, frame);
    }
    sampler.append(pendingLeft.data(), pendingRight.data(), 2U, frame / 2U);
    require(sampler.partialSampleCount() == frame / 2U,
            "reset test begins with an incomplete replacement window");
    sampler.reset();
    sampler.copyTo(snapshot);
    require(snapshot.window_count == 0U &&
            snapshot.channel_count == 0U &&
            snapshot.candidate_window_count == 0U,
            "reset during a partial replacement clears every published capture field");

    sampler.append(stereoLeft.data(), stereoRight.data(), 2U, frame);
    sampler.copyTo(snapshot);
    require(snapshot.window_count == 1U &&
            snapshot.candidate_window_count == 1U &&
            snapshot.windows[0][0][0] == 0.25F,
            "capture accepts a fresh complete window after an interrupted reset");

    // A worker may snapshot while the audio thread is filling/replacing slots.
    // Every visible window must remain a coherent pair from one source window.
    sampler.reset();
    constexpr std::size_t concurrentCandidates = 32U;
    constexpr std::size_t hostBlock = 128U;
    std::array<float, hostBlock> concurrentLeft{};
    std::array<float, hostBlock> concurrentRight{};
    std::atomic<bool> writerDone{false};
    std::atomic<bool> readerConsistent{true};

    SpectrumWindowSnapshot observed{};
    std::thread reader([&]() {
        const auto validateSnapshot = [&]() {
            if (observed.window_count > aia::analysis::kSpectrumCaptureMaxWindows ||
                (observed.window_count > 0U && observed.channel_count != 2U)) {
                readerConsistent.store(false, std::memory_order_relaxed);
                return;
            }
            for (std::size_t window = 0; window < observed.window_count; ++window) {
                const float expected = observed.windows[window][0][0];
                for (std::size_t sample = 0; sample < frame; ++sample) {
                    if (observed.windows[window][0][sample] != expected ||
                        observed.windows[window][1][sample] != -expected) {
                        readerConsistent.store(false, std::memory_order_relaxed);
                        return;
                    }
                }
            }
        };

        do {
            sampler.copyTo(observed);
            validateSnapshot();
            std::this_thread::yield();
        } while (!writerDone.load(std::memory_order_acquire));
        sampler.copyTo(observed);
        validateSnapshot();
    });

    for (std::size_t candidate = 0; candidate < concurrentCandidates; ++candidate) {
        const float value = static_cast<float>(candidate + 1U) * 0.01F;
        concurrentLeft.fill(value);
        concurrentRight.fill(-value);
        for (std::size_t offset = 0; offset < frame; offset += hostBlock) {
            sampler.append(concurrentLeft.data(), concurrentRight.data(), 2U, hostBlock);
        }
    }
    writerDone.store(true, std::memory_order_release);
    reader.join();
    require(readerConsistent.load(std::memory_order_relaxed),
            "concurrent snapshots never mix samples or stereo channels across windows");
    sampler.copyTo(snapshot);
    require(snapshot.window_count == aia::analysis::kSpectrumCaptureMaxWindows &&
            snapshot.candidate_window_count == concurrentCandidates,
            "concurrent reservoir retains its fixed capacity and full candidate count");

    std::cout << "All spectrum sampler tests passed.\\n";
    return EXIT_SUCCESS;
}
