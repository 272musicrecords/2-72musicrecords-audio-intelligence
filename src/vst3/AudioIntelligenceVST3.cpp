/*
 * 272MusicRecords Audio Intelligence — VST3 analyzer effect.
 *
 * The real-time callback is deliberately limited to pass-through, local DSP
 * accumulation, parameter changes and atomic state publication. All filesystem
 * and Unix-domain-socket work runs on a dedicated worker thread.
 * Only measured numeric evidence and opaque input IDs leave the plugin.
 */
#include "aia/analysis/metrics.hpp"
#include "aia/analysis/stereo.hpp"
#include "aia/analysis/spectral.hpp"
#include "aia/analysis/spectrum_sampler.hpp"
#include "public.sdk/source/vst/vstaudioeffect.h"
#include "public.sdk/source/vst/vsteditcontroller.h"
#include "public.sdk/source/vst/vstparameters.h"
#include "public.sdk/source/main/pluginfactory.h"
#include "pluginterfaces/vst/ivstparameterchanges.h"

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cerrno>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <iomanip>
#include <limits>
#include <memory>
#include <sstream>
#include <span>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#if defined(__unix__) || defined(__APPLE__)
#include <fcntl.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <sys/un.h>
#include <unistd.h>
#define AIA_HAS_UNIX_SOCKET 1
#else
#define AIA_HAS_UNIX_SOCKET 0
#endif

namespace {

using namespace Steinberg;
using namespace Steinberg::Vst;

static_assert(std::atomic<double>::is_always_lock_free,
              "The audio callback requires lock-free atomic double statistics");
static_assert(std::atomic<std::uint64_t>::is_always_lock_free,
              "The audio callback requires lock-free atomic 64-bit counters");
static_assert(std::atomic<int32>::is_always_lock_free,
              "The audio callback requires lock-free atomic parameter state");

constexpr ParamID kPeakLeftId = 1001;
constexpr ParamID kRmsLeftId = 1002;
constexpr ParamID kPeakRightId = 1003;
constexpr ParamID kRmsRightId = 1004;
constexpr ParamID kCompanionConnectedId = 1005;
constexpr ParamID kReviewStateId = 1006;
constexpr ParamID kReviewCompletedId = 1007;

constexpr ParamID kRunReviewId = 2001;
constexpr ParamID kResetCaptureId = 2002;
constexpr ParamID kAudioRoleId = 2003;

constexpr double kMeterFloorDbfs = -120.0;
constexpr double kMeterCeilingDbfs = 24.0;
constexpr double kMeterRangeDb = kMeterCeilingDbfs - kMeterFloorDbfs;

const FUID kProcessorClassId(0x272A1A01, 0x272A1A02, 0x272A1A03, 0x272A1A04);
const FUID kControllerClassId(0x272B1B01, 0x272B1B02, 0x272B1B03, 0x272B1B04);

enum class ReviewState : int32 {
    idle = 0,
    running = 1,
    partial = 2,
    completed = 3,
    failed = 4,
};

struct ChannelMeter {
    double peakDbfs{kMeterFloorDbfs};
    double rmsDbfs{kMeterFloorDbfs};
    double peakLinear{0.0};
    double rmsLinear{0.0};
    std::uint64_t finiteSamples{0};
    std::uint64_t nonFiniteSamples{0};
};

struct CaptureSnapshot {
    std::uint64_t frames{0};
    std::uint32_t channels{0};
    double sampleRate{0.0};
    std::array<double, 2> peakLinear{};
    std::array<double, 2> sumSquares{};
    std::array<std::uint64_t, 2> finiteSamples{};
    std::array<std::uint64_t, 2> nonFiniteSamples{};
    aia::analysis::StereoSufficientStatistics stereo{};
    bool stereoStatisticsValid{true};
    aia::analysis::SpectrumWindowSnapshot spectrum{};
    std::uint64_t resetGeneration{0};
    int32 roleIndex{0};
};

struct BridgeDescriptor {
    std::string socketPath;
    std::string token;
};

template <typename Sample>
ChannelMeter copyAndMeasureChannel(
    const Sample* input,
    Sample* output,
    int32 numSamples) noexcept {
    if (input == nullptr || output == nullptr || numSamples <= 0) {
        return {};
    }

    if (output != input) {
        std::copy_n(input, numSamples, output);
    }

    const auto metrics = aia::analysis::measure_signal(
        std::span<const Sample>(input, static_cast<std::size_t>(numSamples)));
    return {
        metrics.sample_peak_dbfs,
        metrics.rms_dbfs,
        metrics.sample_peak_linear,
        metrics.rms_linear,
        metrics.finite_sample_count,
        metrics.non_finite_sample_count,
    };
}

double dbfsToNormalized(double dbfs) noexcept {
    if (!std::isfinite(dbfs)) {
        return 0.0;
    }
    const double bounded = std::clamp(dbfs, kMeterFloorDbfs, kMeterCeilingDbfs);
    return (bounded - kMeterFloorDbfs) / kMeterRangeDb;
}

bool isHexToken(const std::string& value) {
    return value.size() == 64 &&
        std::all_of(value.begin(), value.end(), [](unsigned char ch) {
            return (ch >= '0' && ch <= '9') ||
                (ch >= 'a' && ch <= 'f') ||
                (ch >= 'A' && ch <= 'F');
        });
}

std::string readJsonStringField(
    const std::string& json,
    const std::string& key,
    std::size_t from = 0) {
    const std::string marker = "\"" + key + "\"";
    const std::size_t keyAt = json.find(marker, from);
    if (keyAt == std::string::npos) return {};
    const std::size_t colon = json.find(':', keyAt + marker.size());
    if (colon == std::string::npos) return {};
    const std::size_t quote = json.find('"', colon + 1);
    if (quote == std::string::npos) return {};

    std::string result;
    result.reserve(128);
    bool escaped = false;
    for (std::size_t index = quote + 1; index < json.size(); ++index) {
        const char ch = json[index];
        if (escaped) {
            switch (ch) {
            case '"': result.push_back('"'); break;
            case '\\': result.push_back('\\'); break;
            case '/': result.push_back('/'); break;
            case 'b': result.push_back('\b'); break;
            case 'f': result.push_back('\f'); break;
            case 'n': result.push_back('\n'); break;
            case 'r': result.push_back('\r'); break;
            case 't': result.push_back('\t'); break;
            default: return {};
            }
            escaped = false;
        } else if (ch == '\\') {
            escaped = true;
        } else if (ch == '"') {
            return result;
        } else {
            result.push_back(ch);
        }
        if (result.size() > 4096) return {};
    }
    return {};
}

bool readJsonBoolField(
    const std::string& json,
    const std::string& key,
    bool fallback = false,
    std::size_t from = 0) {
    const std::string marker = "\"" + key + "\"";
    const std::size_t keyAt = json.find(marker, from);
    if (keyAt == std::string::npos) return fallback;
    const std::size_t colon = json.find(':', keyAt + marker.size());
    if (colon == std::string::npos) return fallback;
    const std::size_t valueAt = json.find_first_not_of(" \t\r\n", colon + 1);
    if (valueAt == std::string::npos) return fallback;
    if (json.compare(valueAt, 4, "true") == 0) return true;
    if (json.compare(valueAt, 5, "false") == 0) return false;
    return fallback;
}

std::uint32_t readJsonUnsignedField(
    const std::string& json,
    const std::string& key,
    std::uint32_t fallback,
    std::size_t from = 0) {
    const std::string marker = "\"" + key + "\"";
    const std::size_t keyAt = json.find(marker, from);
    if (keyAt == std::string::npos) return fallback;
    const std::size_t colon = json.find(':', keyAt + marker.size());
    if (colon == std::string::npos) return fallback;
    const std::size_t valueAt = json.find_first_not_of(" \t\r\n", colon + 1);
    if (valueAt == std::string::npos || json[valueAt] < '0' || json[valueAt] > '9') return fallback;
    std::uint64_t value = 0;
    for (std::size_t index = valueAt; index < json.size() && json[index] >= '0' && json[index] <= '9'; ++index) {
        value = value * 10U + static_cast<unsigned int>(json[index] - '0');
        if (value > 101U) return fallback;
    }
    return static_cast<std::uint32_t>(value);
}

#if AIA_HAS_UNIX_SOCKET
std::string descriptorFilePath() {
    const char* home = std::getenv("HOME");
    if (home == nullptr || *home == '\0') return {};
    return std::string(home) +
        "/Library/Application Support/272MusicRecords Audio Intelligence/bridge.json";
}

bool loadBridgeDescriptor(BridgeDescriptor& descriptor) {
    const std::string path = descriptorFilePath();
    if (path.empty()) return false;

    // Open the descriptor itself without following a symlink, then validate
    // the opened file descriptor. This avoids a stat/open time-of-check race.
    const int descriptorFd = ::open(
        path.c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK);
    if (descriptorFd < 0) return false;

    struct stat descriptorStatus {};
    if (::fstat(descriptorFd, &descriptorStatus) != 0 ||
        !S_ISREG(descriptorStatus.st_mode) ||
        descriptorStatus.st_uid != ::getuid() ||
        (descriptorStatus.st_mode & 077U) != 0U ||
        descriptorStatus.st_size <= 0 ||
        descriptorStatus.st_size > 4096) {
        ::close(descriptorFd);
        return false;
    }

    std::string json(static_cast<std::size_t>(descriptorStatus.st_size), '\0');
    std::size_t bytesRead = 0U;
    while (bytesRead < json.size()) {
        const ssize_t count = ::read(
            descriptorFd, json.data() + bytesRead, json.size() - bytesRead);
        if (count < 0 && errno == EINTR) continue;
        if (count <= 0) {
            ::close(descriptorFd);
            return false;
        }
        bytesRead += static_cast<std::size_t>(count);
    }

    char trailingByte = '\0';
    ssize_t trailingCount = 0;
    do {
        trailingCount = ::read(descriptorFd, &trailingByte, 1U);
    } while (trailingCount < 0 && errno == EINTR);
    ::close(descriptorFd);
    if (trailingCount != 0) return false;

    std::string socketPath = readJsonStringField(json, "socket_path");
    std::string token = readJsonStringField(json, "token");
    const std::string socketPrefix = "/tmp/272mr-";
    const std::size_t directoryEnd = socketPath.find('/', socketPrefix.size());
    if (!isHexToken(token) ||
        socketPath.rfind(socketPrefix, 0) != 0 ||
        directoryEnd == std::string::npos ||
        socketPath.substr(directoryEnd) != "/bridge.sock" ||
        socketPath.size() >= sizeof(((sockaddr_un*)nullptr)->sun_path)) {
        return false;
    }
    const std::string privateDirectory = socketPath.substr(0, directoryEnd);
    struct stat directoryStatus {};
    if (::lstat(privateDirectory.c_str(), &directoryStatus) != 0 ||
        !S_ISDIR(directoryStatus.st_mode) ||
        S_ISLNK(directoryStatus.st_mode) ||
        directoryStatus.st_uid != ::getuid() ||
        (directoryStatus.st_mode & 077U) != 0U) {
        return false;
    }
    descriptor.socketPath = std::move(socketPath);
    descriptor.token = std::move(token);
    return true;
}

bool socketExchange(
    const BridgeDescriptor& descriptor,
    const std::string& request,
    std::string& response) {
    if (descriptor.socketPath.size() >= sizeof(((sockaddr_un*)nullptr)->sun_path) ||
        request.size() > 6U * 1024U * 1024U) {
        return false;
    }
    const int fd = ::socket(AF_UNIX, SOCK_STREAM, 0);
    if (fd < 0) return false;

    timeval timeout{};
    timeout.tv_sec = 2;
    timeout.tv_usec = 0;
    (void)::setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof(timeout));
    (void)::setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &timeout, sizeof(timeout));
#ifdef SO_NOSIGPIPE
    int noSigPipe = 1;
    (void)::setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe, sizeof(noSigPipe));
#endif

    sockaddr_un address{};
    address.sun_family = AF_UNIX;
    std::memcpy(address.sun_path, descriptor.socketPath.c_str(), descriptor.socketPath.size() + 1);
    struct stat socketStatus {};
    if (::lstat(descriptor.socketPath.c_str(), &socketStatus) != 0 ||
        !S_ISSOCK(socketStatus.st_mode) ||
        socketStatus.st_uid != ::getuid() ||
        (socketStatus.st_mode & 077U) != 0U) {
        ::close(fd);
        return false;
    }
    if (::connect(fd, reinterpret_cast<sockaddr*>(&address), sizeof(address)) != 0) {
        ::close(fd);
        return false;
    }

    std::string line = request;
    line.push_back('\n');
    std::size_t sent = 0;
    while (sent < line.size()) {
#ifdef MSG_NOSIGNAL
        const ssize_t count = ::send(fd, line.data() + sent, line.size() - sent, MSG_NOSIGNAL);
#else
        const ssize_t count = ::send(fd, line.data() + sent, line.size() - sent, 0);
#endif
        if (count <= 0) {
            ::close(fd);
            return false;
        }
        sent += static_cast<std::size_t>(count);
    }

    response.clear();
    response.reserve(1024);
    std::array<char, 4096> buffer{};
    bool complete = false;
    while (response.size() < 65536) {
        const ssize_t count = ::recv(fd, buffer.data(), buffer.size(), 0);
        if (count <= 0) break;
        for (ssize_t index = 0; index < count; ++index) {
            if (buffer[static_cast<std::size_t>(index)] == '\n') {
                complete = true;
                break;
            }
            response.push_back(buffer[static_cast<std::size_t>(index)]);
            if (response.size() >= 65536) break;
        }
        if (complete) break;
    }
    ::close(fd);
    return complete && response.find("\"ok\":true") != std::string::npos;
}
#endif

class AudioIntelligenceController final : public EditController {
public:
    static FUnknown* createInstance(void*) {
        return static_cast<IEditController*>(new AudioIntelligenceController());
    }

    tresult PLUGIN_API initialize(FUnknown* context) SMTG_OVERRIDE {
        const tresult result = EditController::initialize(context);
        if (result != kResultOk) return result;

        const auto addMeter = [this](
            const TChar* title,
            ParamID id,
            double minimum,
            double maximum,
            const TChar* unit) -> bool {
            auto* parameter = new RangeParameter(
                title,
                id,
                unit,
                minimum,
                maximum,
                minimum,
                kStepCountContinuous,
                ParameterInfo::kIsReadOnly);
            return parameters.addParameter(parameter) != nullptr;
        };
        const auto addControl = [this](
            const TChar* title,
            ParamID id,
            double minimum,
            double maximum,
            double initial,
            const TChar* unit,
            int32 steps) -> bool {
            auto* parameter = new RangeParameter(
                title,
                id,
                unit,
                minimum,
                maximum,
                initial,
                steps,
                ParameterInfo::kCanAutomate);
            return parameters.addParameter(parameter) != nullptr;
        };

        if (!addMeter(STR16("Sample Peak Left"), kPeakLeftId, kMeterFloorDbfs, kMeterCeilingDbfs, STR16("dBFS")) ||
            !addMeter(STR16("RMS Left"), kRmsLeftId, kMeterFloorDbfs, kMeterCeilingDbfs, STR16("dBFS")) ||
            !addMeter(STR16("Sample Peak Right"), kPeakRightId, kMeterFloorDbfs, kMeterCeilingDbfs, STR16("dBFS")) ||
            !addMeter(STR16("RMS Right"), kRmsRightId, kMeterFloorDbfs, kMeterCeilingDbfs, STR16("dBFS")) ||
            !addMeter(STR16("Companion Connected"), kCompanionConnectedId, 0.0, 1.0, STR16("state")) ||
            !addMeter(STR16("101 Review State"), kReviewStateId, 0.0, 4.0, STR16("state")) ||
            !addMeter(STR16("Review Contexts Completed"), kReviewCompletedId, 0.0, 101.0, STR16("contexts")) ||
            !addControl(STR16("Start 101-role review"), kRunReviewId, 0.0, 1.0, 0.0, STR16("trigger"), 1) ||
            !addControl(STR16("Reset captured audio"), kResetCaptureId, 0.0, 1.0, 0.0, STR16("trigger"), 1) ||
            !addControl(STR16("Audio role"), kAudioRoleId, 0.0, 3.0, 0.0, STR16("role"), 3)) {
            return kResultFalse;
        }
        return kResultOk;
    }
};

class AudioIntelligenceProcessor final : public AudioEffect {
public:
    AudioIntelligenceProcessor() {
        setControllerClass(kControllerClassId);
    }

    ~AudioIntelligenceProcessor() SMTG_OVERRIDE {
        stopWorker();
    }

    static FUnknown* createInstance(void*) {
        return static_cast<IAudioProcessor*>(new AudioIntelligenceProcessor());
    }

    tresult PLUGIN_API initialize(FUnknown* context) SMTG_OVERRIDE {
        const tresult result = AudioEffect::initialize(context);
        if (result != kResultOk) return result;

        addAudioInput(STR16("Main Input"), SpeakerArr::kStereo);
        addAudioOutput(STR16("Main Output"), SpeakerArr::kStereo);
        try {
            stopping_.store(false, std::memory_order_release);
            worker_ = std::thread([this]() { workerLoop(); });
        } catch (...) {
            return kResultFalse;
        }
        return kResultOk;
    }

    tresult PLUGIN_API terminate() SMTG_OVERRIDE {
        stopWorker();
        return AudioEffect::terminate();
    }

    tresult PLUGIN_API setupProcessing(ProcessSetup& setup) SMTG_OVERRIDE {
        const tresult result = AudioEffect::setupProcessing(setup);
        if (result == kResultOk && std::isfinite(setup.sampleRate) && setup.sampleRate > 0.0) {
            const double previousRate = sampleRate_.exchange(setup.sampleRate, std::memory_order_acq_rel);
            if (previousRate > 0.0 && std::abs(previousRate - setup.sampleRate) > 0.5) {
                resetRequested_.store(true, std::memory_order_release);
            }
        }
        return result;
    }

    tresult PLUGIN_API setBusArrangements(
        SpeakerArrangement* inputs,
        int32 numIns,
        SpeakerArrangement* outputs,
        int32 numOuts) SMTG_OVERRIDE {
        if (inputs == nullptr || outputs == nullptr || numIns != 1 || numOuts != 1) {
            return kResultFalse;
        }

        const int32 inputChannels = SpeakerArr::getChannelCount(inputs[0]);
        const int32 outputChannels = SpeakerArr::getChannelCount(outputs[0]);
        // Reject unsupported arrangements before mutating the accepted
        // topology. Some hosts probe several invalid layouts during setup.
        if (inputChannels != outputChannels ||
            (inputChannels != 1 && inputChannels != 2)) {
            return kResultFalse;
        }

        const std::uint32_t previousChannels =
            configuredChannels_.exchange(static_cast<std::uint32_t>(inputChannels),
                                         std::memory_order_acq_rel);
        if (previousChannels != 0U &&
            previousChannels != static_cast<std::uint32_t>(inputChannels)) {
            resetRequested_.store(true, std::memory_order_release);
        }

        getAudioInput(0)->setArrangement(inputs[0]);
        getAudioOutput(0)->setArrangement(outputs[0]);
        return kResultOk;
    }

    tresult PLUGIN_API canProcessSampleSize(int32 symbolicSampleSize) SMTG_OVERRIDE {
        return (symbolicSampleSize == kSample32 || symbolicSampleSize == kSample64)
            ? kResultTrue
            : kResultFalse;
    }

    tresult PLUGIN_API process(ProcessData& data) SMTG_OVERRIDE {
        handleInputParameters(data.inputParameterChanges);
        if (data.numInputs < 1 || data.numOutputs < 1 ||
            data.inputs == nullptr || data.outputs == nullptr ||
            data.numSamples <= 0) {
            publishMeters(data.outputParameterChanges, {});
            return kResultOk;
        }

        const int32 channelsToProcess = std::min(
            data.inputs[0].numChannels,
            data.outputs[0].numChannels);
        if (channelsToProcess <= 0) return kResultOk;

        std::array<ChannelMeter, 2> meters{};

        if (data.symbolicSampleSize == kSample32) {
            auto** input = data.inputs[0].channelBuffers32;
            auto** output = data.outputs[0].channelBuffers32;
            if (input == nullptr || output == nullptr) return kResultFalse;
            for (int32 channel = 0; channel < channelsToProcess; ++channel) {
                if (input[channel] == nullptr || output[channel] == nullptr) return kResultFalse;
                const ChannelMeter meter = copyAndMeasureChannel(
                    input[channel], output[channel], data.numSamples);
                if (channel < static_cast<int32>(meters.size())) {
                    meters[static_cast<std::size_t>(channel)] = meter;
                }
            }
            for (int32 channel = channelsToProcess; channel < data.outputs[0].numChannels; ++channel) {
                if (output[channel] == nullptr) return kResultFalse;
                std::fill_n(output[channel], data.numSamples, Sample32{0});
            }
            recordCapture(
                meters, channelsToProcess, data.numSamples,
                channelsToProcess > 0 ? input[0] : nullptr,
                channelsToProcess > 1 ? input[1] : nullptr);
        } else if (data.symbolicSampleSize == kSample64) {
            auto** input = data.inputs[0].channelBuffers64;
            auto** output = data.outputs[0].channelBuffers64;
            if (input == nullptr || output == nullptr) return kResultFalse;
            for (int32 channel = 0; channel < channelsToProcess; ++channel) {
                if (input[channel] == nullptr || output[channel] == nullptr) return kResultFalse;
                const ChannelMeter meter = copyAndMeasureChannel(
                    input[channel], output[channel], data.numSamples);
                if (channel < static_cast<int32>(meters.size())) {
                    meters[static_cast<std::size_t>(channel)] = meter;
                }
            }
            for (int32 channel = channelsToProcess; channel < data.outputs[0].numChannels; ++channel) {
                if (output[channel] == nullptr) return kResultFalse;
                std::fill_n(output[channel], data.numSamples, Sample64{0.0});
            }
            recordCapture(
                meters, channelsToProcess, data.numSamples,
                channelsToProcess > 0 ? input[0] : nullptr,
                channelsToProcess > 1 ? input[1] : nullptr);
        } else {
            return kResultFalse;
        }

        data.outputs[0].silenceFlags = data.inputs[0].silenceFlags;
        publishMeters(data.outputParameterChanges, meters);
        return kResultOk;
    }

private:
    void stopWorker() noexcept {
        stopping_.store(true, std::memory_order_release);
        if (worker_.joinable()) worker_.join();
    }

    void handleInputParameters(IParameterChanges* changes) noexcept {
        if (changes == nullptr) return;
        for (int32 index = 0; index < changes->getParameterCount(); ++index) {
            IParamValueQueue* queue = changes->getParameterData(index);
            if (queue == nullptr || queue->getPointCount() <= 0) continue;
            ParamValue value = 0.0;
            int32 sampleOffset = 0;
            if (queue->getPoint(queue->getPointCount() - 1, sampleOffset, value) != kResultOk) continue;

            const bool active = value >= 0.5;
            switch (queue->getParameterId()) {
            case kRunReviewId:
                if (active && !reviewTriggerWasActive_) {
                    reviewRequested_.store(true, std::memory_order_release);
                }
                reviewTriggerWasActive_ = active;
                break;
            case kResetCaptureId:
                if (active && !resetTriggerWasActive_) {
                    resetRequested_.store(true, std::memory_order_release);
                }
                resetTriggerWasActive_ = active;
                break;
            case kAudioRoleId: {
                const double bounded = std::clamp(value, 0.0, 1.0);
                pendingRoleIndex_.store(
                    static_cast<int32>(std::lround(bounded * 3.0)), std::memory_order_release);
                break;
            }
            default:
                break;
            }
        }
    }

    void resetCaptureState() noexcept {
        capturedFrames_.store(0, std::memory_order_relaxed);
        capturedChannels_.store(0, std::memory_order_relaxed);
        for (std::size_t channel = 0; channel < 2; ++channel) {
            peakLinear_[channel].store(0.0, std::memory_order_relaxed);
            sumSquares_[channel].store(0.0, std::memory_order_relaxed);
            finiteSamples_[channel].store(0, std::memory_order_relaxed);
            nonFiniteSamples_[channel].store(0, std::memory_order_relaxed);
        }
        stereoSampleCount_.store(0, std::memory_order_relaxed);
        stereoFinitePairs_.store(0, std::memory_order_relaxed);
        stereoNonFinitePairs_.store(0, std::memory_order_relaxed);
        stereoSumLeft_.store(0.0, std::memory_order_relaxed);
        stereoSumRight_.store(0.0, std::memory_order_relaxed);
        stereoSumLeftSquared_.store(0.0, std::memory_order_relaxed);
        stereoSumRightSquared_.store(0.0, std::memory_order_relaxed);
        stereoSumLeftRight_.store(0.0, std::memory_order_relaxed);
        stereoSumMidSquared_.store(0.0, std::memory_order_relaxed);
        stereoSumSideSquared_.store(0.0, std::memory_order_relaxed);
        stereoStatisticsValid_.store(true, std::memory_order_relaxed);
        spectrumSampler_.reset();
        captureResetGeneration_.fetch_add(1, std::memory_order_relaxed);
        captureRoleIndex_.store(
            pendingRoleIndex_.load(std::memory_order_acquire),
            std::memory_order_relaxed);
        captureRoleIndexInitialized_.store(true, std::memory_order_relaxed);
    }

    template <typename Sample>
    void recordCapture(
        const std::array<ChannelMeter, 2>& meters,
        int32 channelCount,
        int32 numSamples,
        const Sample* stereoLeft,
        const Sample* stereoRight) noexcept {
        if (channelCount <= 0 || numSamples <= 0) return;
        captureSequence_.fetch_add(1, std::memory_order_acq_rel);

        if (resetRequested_.exchange(false, std::memory_order_acq_rel)) {
            resetCaptureState();
        }

        if (capturedFrames_.load(std::memory_order_relaxed) == 0U &&
            captureRoleIndexInitialized_.exchange(true, std::memory_order_relaxed) == false) {
            captureRoleIndex_.store(
                pendingRoleIndex_.load(std::memory_order_acquire),
                std::memory_order_relaxed);
        }
        const int32 boundedChannels = std::min<int32>(channelCount, 2);
        const std::uint32_t previousChannels =
            capturedChannels_.load(std::memory_order_relaxed);
        if (previousChannels != 0U &&
            previousChannels != static_cast<std::uint32_t>(boundedChannels)) {
            resetCaptureState();
        }
        capturedChannels_.store(static_cast<std::uint32_t>(boundedChannels), std::memory_order_relaxed);
        capturedFrames_.fetch_add(static_cast<std::uint64_t>(numSamples), std::memory_order_relaxed);
        for (int32 channel = 0; channel < boundedChannels; ++channel) {
            const std::size_t index = static_cast<std::size_t>(channel);
            const auto& meter = meters[index];

            double observedPeak = peakLinear_[index].load(std::memory_order_relaxed);
            while (meter.peakLinear > observedPeak &&
                   !peakLinear_[index].compare_exchange_weak(
                       observedPeak, meter.peakLinear, std::memory_order_relaxed)) {
            }

            const long double blockSquaresLong =
                static_cast<long double>(meter.rmsLinear) *
                static_cast<long double>(meter.rmsLinear) *
                static_cast<long double>(meter.finiteSamples);
            const double blockSquares = blockSquaresLong >=
                static_cast<long double>(std::numeric_limits<double>::max())
                ? std::numeric_limits<double>::max()
                : static_cast<double>(blockSquaresLong);

            double observedSquares = sumSquares_[index].load(std::memory_order_relaxed);
            for (;;) {
                const double remaining = std::numeric_limits<double>::max() - observedSquares;
                const double next = blockSquares >= remaining
                    ? std::numeric_limits<double>::max()
                    : observedSquares + blockSquares;
                if (sumSquares_[index].compare_exchange_weak(
                    observedSquares, next, std::memory_order_relaxed)) {
                    break;
                }
            }

            finiteSamples_[index].fetch_add(meter.finiteSamples, std::memory_order_relaxed);
            nonFiniteSamples_[index].fetch_add(meter.nonFiniteSamples, std::memory_order_relaxed);
        }

        if (stereoLeft != nullptr) {
            if (spectrumSampler_.append(stereoLeft, stereoRight,
                static_cast<std::size_t>(boundedChannels), static_cast<std::size_t>(numSamples))) {
                captureResetGeneration_.fetch_add(1, std::memory_order_relaxed);
            }
        }

        if (boundedChannels >= 2 && stereoLeft != nullptr && stereoRight != nullptr) {
            aia::analysis::StereoSufficientStatistics blockStereo{};
            aia::analysis::accumulate_stereo(
                blockStereo,
                std::span<const Sample>(stereoLeft, static_cast<std::size_t>(numSamples)),
                std::span<const Sample>(stereoRight, static_cast<std::size_t>(numSamples)));
            if (blockStereo.error != aia::analysis::StereoAnalysisError::none) {
                stereoStatisticsValid_.store(false, std::memory_order_relaxed);
            } else {
                const auto addStereoSum = [this](std::atomic<double>& target, long double amount) {
                    const double delta = static_cast<double>(amount);
                    if (!std::isfinite(delta)) {
                        stereoStatisticsValid_.store(false, std::memory_order_relaxed);
                        return;
                    }
                    const double previous = target.fetch_add(delta, std::memory_order_relaxed);
                    if (!std::isfinite(previous + delta)) {
                        stereoStatisticsValid_.store(false, std::memory_order_relaxed);
                    }
                };
                stereoSampleCount_.fetch_add(
                    static_cast<std::uint64_t>(blockStereo.sample_count), std::memory_order_relaxed);
                stereoFinitePairs_.fetch_add(
                    static_cast<std::uint64_t>(blockStereo.finite_pair_count), std::memory_order_relaxed);
                stereoNonFinitePairs_.fetch_add(
                    static_cast<std::uint64_t>(blockStereo.non_finite_pair_count), std::memory_order_relaxed);
                addStereoSum(stereoSumLeft_, blockStereo.sum_left);
                addStereoSum(stereoSumRight_, blockStereo.sum_right);
                addStereoSum(stereoSumLeftSquared_, blockStereo.sum_left_squared);
                addStereoSum(stereoSumRightSquared_, blockStereo.sum_right_squared);
                addStereoSum(stereoSumLeftRight_, blockStereo.sum_left_right);
                addStereoSum(stereoSumMidSquared_, blockStereo.sum_mid_squared);
                addStereoSum(stereoSumSideSquared_, blockStereo.sum_side_squared);
            }
        }
        captureSequence_.fetch_add(1, std::memory_order_release);
    }

    void captureSnapshot(CaptureSnapshot& snapshot) const noexcept {
        for (;;) {
            const std::uint64_t before = captureSequence_.load(std::memory_order_acquire);
            if ((before & 1U) != 0U) continue;
            snapshot.frames = capturedFrames_.load(std::memory_order_relaxed);
            snapshot.channels = capturedChannels_.load(std::memory_order_relaxed);
            snapshot.sampleRate = sampleRate_.load(std::memory_order_relaxed);
            for (std::size_t channel = 0; channel < 2; ++channel) {
                snapshot.peakLinear[channel] = peakLinear_[channel].load(std::memory_order_relaxed);
                snapshot.sumSquares[channel] = sumSquares_[channel].load(std::memory_order_relaxed);
                snapshot.finiteSamples[channel] = finiteSamples_[channel].load(std::memory_order_relaxed);
                snapshot.nonFiniteSamples[channel] = nonFiniteSamples_[channel].load(std::memory_order_relaxed);
            }
            snapshot.stereo.sample_count = static_cast<std::size_t>(
                stereoSampleCount_.load(std::memory_order_relaxed));
            snapshot.stereo.finite_pair_count = static_cast<std::size_t>(
                stereoFinitePairs_.load(std::memory_order_relaxed));
            snapshot.stereo.non_finite_pair_count = static_cast<std::size_t>(
                stereoNonFinitePairs_.load(std::memory_order_relaxed));
            snapshot.stereo.sum_left = stereoSumLeft_.load(std::memory_order_relaxed);
            snapshot.stereo.sum_right = stereoSumRight_.load(std::memory_order_relaxed);
            snapshot.stereo.sum_left_squared = stereoSumLeftSquared_.load(std::memory_order_relaxed);
            snapshot.stereo.sum_right_squared = stereoSumRightSquared_.load(std::memory_order_relaxed);
            snapshot.stereo.sum_left_right = stereoSumLeftRight_.load(std::memory_order_relaxed);
            snapshot.stereo.sum_mid_squared = stereoSumMidSquared_.load(std::memory_order_relaxed);
            snapshot.stereo.sum_side_squared = stereoSumSideSquared_.load(std::memory_order_relaxed);
            snapshot.stereoStatisticsValid =
                stereoStatisticsValid_.load(std::memory_order_relaxed);
            snapshot.resetGeneration =
                captureResetGeneration_.load(std::memory_order_relaxed);
            snapshot.roleIndex = captureRoleIndex_.load(std::memory_order_relaxed);
            const std::uint64_t after = captureSequence_.load(std::memory_order_acquire);
            if (before == after && (after & 1U) == 0U) {
                spectrumSampler_.copyTo(snapshot.spectrum);
                // The spectrum sampler has its own slot seqlocks, but the audio
                // callback may still advance the other capture statistics while
                // this copy runs. Require one unchanged outer capture sequence
                // across both the numeric metrics and the spectrum snapshot.
                const std::uint64_t afterSpectrum =
                    captureSequence_.load(std::memory_order_acquire);
                if (before == afterSpectrum && (afterSpectrum & 1U) == 0U &&
                    snapshot.resetGeneration == snapshot.spectrum.reset_generation &&
                    captureResetGeneration_.load(std::memory_order_acquire) ==
                        snapshot.resetGeneration) {
                    return;
                }
            }
        }
    }

#if AIA_HAS_UNIX_SOCKET
    static std::string makeRequestId(std::uint64_t sequence) {
        return "vst3-" + std::to_string(sequence);
    }

    static std::string statusRequest(const BridgeDescriptor& descriptor, std::uint64_t sequence) {
        return "{\"id\":\"" + makeRequestId(sequence) + "\",\"token\":\"" +
            descriptor.token + "\",\"type\":\"status\"}";
    }

    static aia::analysis::SpectrumProfile analyzeCapturedSpectrum(
        const aia::analysis::SpectrumWindowSnapshot& capture,
        double sampleRate) {
        aia::analysis::SpectrumProfile combined{};
        if (capture.window_count == 0U || capture.channel_count == 0U ||
            capture.channel_count > aia::analysis::kSpectrumCaptureMaxChannels ||
            !std::isfinite(sampleRate) || sampleRate <= 0.0) {
            combined.error = aia::analysis::BandAnalysisError::insufficient_samples;
            return combined;
        }

        std::array<long double, 30> powerSums{};
        std::array<std::size_t, 30> validCounts{};
        std::array<std::size_t, 30> invalidCounts{};
        bool haveTemplate = false;

        for (std::size_t channel = 0; channel < capture.channel_count; ++channel) {
            std::vector<float> channelSamples;
            channelSamples.reserve(capture.window_count * aia::analysis::kSpectrumCaptureFrameSize);
            for (std::size_t window = 0; window < capture.window_count; ++window) {
                const auto& samples = capture.windows[window][channel];
                channelSamples.insert(channelSamples.end(), samples.begin(), samples.end());
            }

            const auto measured = aia::analysis::measure_third_octave_spectrum(
                channelSamples, sampleRate,
                aia::analysis::kSpectrumCaptureFrameSize,
                aia::analysis::kSpectrumCaptureMaxWindows);
            combined.contains_non_finite_samples =
                combined.contains_non_finite_samples || measured.contains_non_finite_samples;

            if (!haveTemplate) {
                combined.error = measured.error;
                combined.frame_size = measured.frame_size;
                combined.windows_analyzed = measured.windows_analyzed;
                combined.bands = measured.bands;
                for (auto& band : combined.bands) {
                    band.rms_linear = 0.0;
                    band.rms_dbfs = -120.0;
                    band.valid_window_count = 0U;
                    band.invalid_window_count = 0U;
                    const auto originalError = band.error;
                    band.valid = false;
                    band.error = originalError == aia::analysis::BandAnalysisError::none
                        ? aia::analysis::BandAnalysisError::insufficient_samples
                        : originalError;
                }
                haveTemplate = true;
            }

            const std::size_t count = std::min(measured.bands.size(), powerSums.size());
            for (std::size_t index = 0; index < count; ++index) {
                const auto& band = measured.bands[index];
                validCounts[index] += band.valid_window_count;
                invalidCounts[index] += band.invalid_window_count;
                if (band.valid && band.valid_window_count > 0U &&
                    std::isfinite(band.rms_linear) && band.rms_linear >= 0.0) {
                    powerSums[index] += static_cast<long double>(band.rms_linear) *
                        static_cast<long double>(band.rms_linear) *
                        static_cast<long double>(band.valid_window_count);
                }
            }
        }

        if (!haveTemplate || combined.bands.empty()) {
            combined.error = aia::analysis::BandAnalysisError::insufficient_samples;
            return combined;
        }

        for (std::size_t index = 0; index < combined.bands.size() && index < powerSums.size(); ++index) {
            auto& band = combined.bands[index];
            band.valid_window_count = validCounts[index];
            band.invalid_window_count = invalidCounts[index];
            band.valid = validCounts[index] > 0U;
            if (band.valid) {
                band.rms_linear = std::sqrt(static_cast<double>(
                    powerSums[index] / static_cast<long double>(validCounts[index])));
                band.rms_dbfs = band.rms_linear > 0.0
                    ? std::max(-120.0, 20.0 * std::log10(band.rms_linear))
                    : -120.0;
                band.error = aia::analysis::BandAnalysisError::none;
            } else if (band.error == aia::analysis::BandAnalysisError::none) {
                band.error = aia::analysis::BandAnalysisError::invalid_frequency_band;
            }
        }
        combined.error = aia::analysis::BandAnalysisError::none;
        return combined;
    }

    std::string buildEvidencePackage(const CaptureSnapshot& snapshot, std::uint64_t sequence) const {
        const int32 selectedRole = std::clamp(snapshot.roleIndex, 0, 3);
        constexpr std::array<const char*, 4> roles{
            "full_mix", "vocal_stem", "beat_stem", "instrument_stem"};
        const std::string inputId = "vst3-input-001";
        const std::string method = "272MusicRecords VST3 live capture; sample_peak_rms_stereo_and_sampled_third_octave_spectrum";
        const std::string limitations = "[\"Live VST3 capture; no offline stem alignment was supplied.\"]";

        std::ostringstream json;
        json << std::setprecision(17);
        json << "{\"schema_version\":\"1.0.0\""
             << ",\"analysis_id\":\"" << makeRequestId(sequence) << "\""
             << ",\"engine\":{\"name\":\"272MusicRecords Audio Intelligence DSP Core\",\"version\":\"0.1.0\"}"
             << ",\"audio_inputs\":[{\"input_id\":\"" << inputId << "\""
             << ",\"role\":\"" << roles[static_cast<std::size_t>(selectedRole)] << "\""
             << ",\"sample_rate_hz\":" << static_cast<std::uint64_t>(snapshot.sampleRate)
             << ",\"channels\":" << snapshot.channels
             << ",\"duration_seconds\":" << (static_cast<double>(snapshot.frames) / snapshot.sampleRate)
             << ",\"sample_count\":" << snapshot.frames << "}]"
             << ",\"available_inputs\":[\"" << roles[static_cast<std::size_t>(selectedRole)] << "\"]"
             << ",\"alignment\":{\"status\":\"not_applicable\",\"limitations\":" << limitations << "}"
             << ",\"evidence_items\":[";
        bool first = true;
        const auto appendMetric = [&json, &first, &inputId, &method](
            const std::string& evidenceId,
            const char* domain,
            const char* metric,
            double value,
            const char* unit,
            bool valid,
            const char* limitation) {
            if (!first) json << ',';
            first = false;
            json << "{\"evidence_id\":\"" << evidenceId << "\""
                 << ",\"domain\":\"" << domain << "\""
                 << ",\"metric\":\"" << metric << "\""
                 << ",\"evidence_type\":\"measured\""
                 << ",\"method\":\"" << method << "\""
                 << ",\"input_id\":\"" << inputId << "\""
                 << ",\"valid\":" << (valid ? "true" : "false")
                 << ",\"limitations\":[\"" << limitation << "\"]";
            if (valid) json << ",\"value\":" << value << ",\"unit\":\"" << unit << "\"";
            json << '}';
        };

        appendMetric("E-SOURCE-SAMPLE-RATE", "sample_rate", "sample_rate_hz",
            snapshot.sampleRate, "Hz", snapshot.sampleRate > 0.0, "Sample rate reported by the host processing setup.");
        appendMetric("E-SOURCE-CHANNEL-COUNT", "channel_layout", "channel_count",
            static_cast<double>(snapshot.channels), "channels", snapshot.channels > 0, "Host bus channel count; no speaker routing inference.");
        for (std::uint32_t channel = 0; channel < snapshot.channels && channel < 2; ++channel) {
            const std::size_t index = static_cast<std::size_t>(channel);
            const bool hasFinite = snapshot.finiteSamples[index] > 0;
            const double peakDbfs = snapshot.peakLinear[index] > 0.0
                ? 20.0 * std::log10(snapshot.peakLinear[index])
                : kMeterFloorDbfs;
            const double rmsLinear = hasFinite
                ? std::sqrt(snapshot.sumSquares[index] / static_cast<double>(snapshot.finiteSamples[index]))
                : 0.0;
            const double rmsDbfs = rmsLinear > 0.0 ? 20.0 * std::log10(rmsLinear) : kMeterFloorDbfs;
            const std::string suffix = std::to_string(channel + 1);
            appendMetric("E-CH" + suffix + "-SAMPLE-PEAK", "sample_peak", "sample_peak_dbfs",
                peakDbfs, "dBFS", hasFinite, "Sample peak is not oversampled true peak or inter-sample peak.");
            appendMetric("E-CH" + suffix + "-RMS", "rms", "unweighted_sample_rms_dbfs",
                rmsDbfs, "dBFS", hasFinite, "Unweighted sample RMS is not LUFS or a loudness-range measurement.");
            appendMetric("E-CH" + suffix + "-NON-FINITE", "input_integrity", "non_finite_sample_count",
                static_cast<double>(snapshot.nonFiniteSamples[index]), "samples", true,
                "Non-finite floating-point samples are counted and excluded from RMS.");
        }
        if (snapshot.channels > 1 && snapshot.stereo.sample_count > 0) {
            const auto stereo = aia::analysis::finalize_stereo(snapshot.stereo);
            const bool validSummary = snapshot.stereoStatisticsValid &&
                stereo.error == aia::analysis::StereoAnalysisError::none;
            appendMetric("E-STEREO-MID-RMS", "stereo_image", "mid_rms_dbfs",
                stereo.mid_rms_dbfs, "dBFS", validSummary,
                "Mid is the arithmetic mean of L and R; this is a measured level, not a mono-compatibility verdict.");
            appendMetric("E-STEREO-SIDE-RMS", "stereo_image", "side_rms_dbfs",
                stereo.side_rms_dbfs, "dBFS", validSummary,
                "Side is half the L-minus-R difference; this is not a perceptual stereo-width score.");
            appendMetric("E-STEREO-SIDE-TO-MID", "stereo_image", "side_to_mid_db",
                stereo.side_to_mid_db, "dB", validSummary && stereo.side_to_mid_valid,
                "RMS side-to-mid ratio; invalid when the mid signal is silent.");
            appendMetric("E-STEREO-CORRELATION", "stereo_image", "left_right_pearson_correlation",
                stereo.correlation, "coefficient", validSummary && stereo.correlation_valid,
                "Mean-centred Pearson correlation; not a frequency-dependent phase analysis or a substitute for listening.");
            appendMetric("E-STEREO-FINITE-PAIRS", "stereo_image", "finite_sample_pair_count",
                static_cast<double>(stereo.finite_pair_count), "sample_pairs", true,
                "Number of stereo sample pairs used by the accumulated statistics.");
            appendMetric("E-STEREO-NON-FINITE-PAIRS", "stereo_image", "non_finite_sample_pair_count",
                static_cast<double>(stereo.non_finite_pair_count), "sample_pairs", true,
                "Pairs containing NaN or Inf are counted and excluded from stereo statistics.");
        }
        const auto spectrum = analyzeCapturedSpectrum(snapshot.spectrum, snapshot.sampleRate);
        appendMetric("E-SPECTRUM-WINDOWS-ANALYZED", "spectrum_metadata",
            "windows_analyzed_per_channel",
            static_cast<double>(snapshot.spectrum.window_count), "windows",
            true, "Deterministic bounded reservoir of non-overlapping live windows sampled across the capture.");
        appendMetric("E-SPECTRUM-CANDIDATE-WINDOWS", "spectrum_metadata",
            "candidate_window_count",
            static_cast<double>(snapshot.spectrum.candidate_window_count), "windows",
            true, "Count of complete 16384-sample windows observed by the live sampler.");
        appendMetric("E-SPECTRUM-FRAME-SIZE", "spectrum_metadata",
            "fft_frame_size", static_cast<double>(spectrum.frame_size == 0U
                ? aia::analysis::kSpectrumCaptureFrameSize : spectrum.frame_size),
            "samples", true, "Hann-windowed FFT frame size.");
        appendMetric("E-SPECTRUM-NON-FINITE", "spectrum_metadata",
            "contains_non_finite_samples", spectrum.contains_non_finite_samples ? 1.0 : 0.0,
            "boolean", true, "Non-finite samples in retained windows invalidate only affected windows.");
        for (const auto& band : spectrum.bands) {
            std::ostringstream frequency;
            frequency << std::fixed << std::setprecision(1) << band.center_hz;
            std::string frequencyToken = frequency.str();
            if (frequencyToken.size() > 2U &&
                frequencyToken.substr(frequencyToken.size() - 2U) == ".0") {
                frequencyToken.resize(frequencyToken.size() - 2U);
            }
            std::replace(frequencyToken.begin(), frequencyToken.end(), '.', '_');
            const std::string evidencePrefix = "E-SPECTRUM-" + frequencyToken + "HZ";
            const std::string metricName = "third_octave_band_" + frequencyToken + "_hz_rms_dbfs";
            appendMetric(evidencePrefix, "spectrum", metricName.c_str(),
                band.rms_dbfs, "dBFS", band.valid,
                "Mean-power third-octave band level across retained live windows and available channels; this is not a masking verdict.");
            appendMetric(evidencePrefix + "-VALID-WINDOWS", "spectrum_metadata",
                "valid_window_count", static_cast<double>(band.valid_window_count),
                "windows", true, "Count of valid retained channel windows contributing to this band.");
            appendMetric(evidencePrefix + "-INVALID-WINDOWS", "spectrum_metadata",
                "invalid_window_count", static_cast<double>(band.invalid_window_count),
                "windows", true, "Count of retained channel windows unavailable for this band.");
        }
        const std::size_t retainedFrameCount =
            snapshot.spectrum.window_count * aia::analysis::kSpectrumCaptureFrameSize;
        const std::size_t waveformChannelCount = snapshot.spectrum.window_count > 0U
            ? std::min<std::size_t>(
                snapshot.spectrum.channel_count, aia::analysis::kSpectrumCaptureMaxChannels)
            : 0U;
        const std::size_t waveformPointCount = std::min<std::size_t>(512U, retainedFrameCount);
        json << "],\"waveform_envelope\":{\"method\":\"min_max_envelope\""
             << ",\"source\":\"sampled_live_windows\""
             << ",\"continuous_time\":false"
             << ",\"points_per_channel\":" << waveformPointCount
             << ",\"channels\":[";
        for (std::size_t channel = 0; channel < waveformChannelCount; ++channel) {
            if (channel > 0U) json << ',';
            json << "{\"channel\":" << (channel + 1U) << ",\"points\":[";
            for (std::size_t point = 0; point < waveformPointCount; ++point) {
                const std::size_t begin = point * retainedFrameCount / waveformPointCount;
                const std::size_t end = (point + 1U) * retainedFrameCount / waveformPointCount;
                float minimum = std::numeric_limits<float>::max();
                float maximum = std::numeric_limits<float>::lowest();
                bool valid = false;
                for (std::size_t sampleIndex = begin; sampleIndex < end; ++sampleIndex) {
                    const std::size_t window = sampleIndex /
                        aia::analysis::kSpectrumCaptureFrameSize;
                    const std::size_t offset = sampleIndex %
                        aia::analysis::kSpectrumCaptureFrameSize;
                    const float value = snapshot.spectrum.windows[window][channel][offset];
                    if (!std::isfinite(value)) continue;
                    minimum = std::min(minimum, value);
                    maximum = std::max(maximum, value);
                    valid = true;
                }
                if (point > 0U) json << ',';
                if (valid) {
                    json << "{\"min\":" << minimum << ",\"max\":" << maximum
                         << ",\"valid\":true}";
                } else {
                    json << "{\"min\":null,\"max\":null,\"valid\":false}";
                }
            }
            json << "]}";
        }
        json << "]}}";
        return json.str();
    }

    void updateStatusFromResponse(const std::string& response) noexcept {
        // Companion responses use {id, ok, result:{...}}. Parse status fields
        // inside that result object rather than at the envelope root.
        const std::size_t resultAt = response.find("\"result\"");
        if (resultAt == std::string::npos) return;
        const std::size_t lastReviewAt = response.find("\"lastReview\"", resultAt);
        if (lastReviewAt != std::string::npos) {
            const std::uint32_t completed = readJsonUnsignedField(response, "completed", 0, lastReviewAt);
            reviewCompleted_.store(std::min<std::uint32_t>(completed, 101U), std::memory_order_release);
        }
        const bool busy = readJsonBoolField(response, "reviewBusy", false, resultAt);
        if (busy) {
            reviewState_.store(static_cast<int32>(ReviewState::running), std::memory_order_release);
            return;
        }
        if (lastReviewAt == std::string::npos) return;
        const std::string status = readJsonStringField(response, "status", lastReviewAt);
        if (status == "completed") {
            reviewState_.store(static_cast<int32>(ReviewState::completed), std::memory_order_release);
        } else if (status == "partial") {
            reviewState_.store(static_cast<int32>(ReviewState::partial), std::memory_order_release);
        } else if (status == "failed" || status == "unavailable") {
            reviewState_.store(static_cast<int32>(ReviewState::failed), std::memory_order_release);
        }
    }

    void workerLoop() noexcept {
        std::uint64_t requestSequence = 0;
        while (!stopping_.load(std::memory_order_acquire)) {
            try {
                BridgeDescriptor descriptor;
                if (loadBridgeDescriptor(descriptor)) {
                    std::string response;
                    const std::string statusRequestJson = statusRequest(descriptor, ++requestSequence);
                    if (socketExchange(descriptor, statusRequestJson, response)) {
                        companionConnected_.store(true, std::memory_order_release);
                        updateStatusFromResponse(response);

                        if (reviewRequested_.load(std::memory_order_acquire)) {
                            auto snapshot = std::make_unique<CaptureSnapshot>();
                            captureSnapshot(*snapshot);
                            if (snapshot->frames == 0 || snapshot->channels == 0 ||
                                !std::isfinite(snapshot->sampleRate) || snapshot->sampleRate <= 0.0) {
                                reviewRequested_.store(false, std::memory_order_release);
                                reviewState_.store(static_cast<int32>(ReviewState::failed), std::memory_order_release);
                            } else {
                                const std::string evidence = buildEvidencePackage(*snapshot, ++requestSequence);
                                const std::string reviewJson =
                                    "{\"id\":\"" + makeRequestId(requestSequence) +
                                    "\",\"token\":\"" + descriptor.token +
                                    "\",\"type\":\"review\",\"evidence_package\":" + evidence + "}";
                                std::string accepted;
                                if (socketExchange(descriptor, reviewJson, accepted)) {
                                    const std::size_t resultAt = accepted.find("\"result\"");
                                    if (resultAt != std::string::npos &&
                                        readJsonBoolField(accepted, "accepted", false, resultAt)) {
                                        reviewRequested_.store(false, std::memory_order_release);
                                        reviewCompleted_.store(0, std::memory_order_release);
                                        reviewState_.store(static_cast<int32>(ReviewState::running), std::memory_order_release);
                                    } else {
                                        reviewRequested_.store(false, std::memory_order_release);
                                        reviewState_.store(static_cast<int32>(ReviewState::failed), std::memory_order_release);
                                    }
                                }
                            }
                        }
                    } else {
                        companionConnected_.store(false, std::memory_order_release);
                    }
                } else {
                    companionConnected_.store(false, std::memory_order_release);
                }
            } catch (...) {
                companionConnected_.store(false, std::memory_order_release);
            }

            for (int attempt = 0; attempt < 10 && !stopping_.load(std::memory_order_acquire); ++attempt) {
                std::this_thread::sleep_for(std::chrono::milliseconds(100));
            }
        }
    }
#else
    void workerLoop() noexcept {
        while (!stopping_.load(std::memory_order_acquire)) {
            companionConnected_.store(false, std::memory_order_release);
            std::this_thread::sleep_for(std::chrono::milliseconds(500));
        }
    }
#endif

    void publishMeters(
        IParameterChanges* changes,
        const std::array<ChannelMeter, 2>& meters) noexcept {
        if (changes == nullptr) return;

        constexpr std::array<ParamID, 7> parameterIds{
            kPeakLeftId, kRmsLeftId, kPeakRightId, kRmsRightId,
            kCompanionConnectedId, kReviewStateId, kReviewCompletedId};
        const std::array<ParamValue, 7> values{
            dbfsToNormalized(meters[0].peakDbfs),
            dbfsToNormalized(meters[0].rmsDbfs),
            dbfsToNormalized(meters[1].peakDbfs),
            dbfsToNormalized(meters[1].rmsDbfs),
            companionConnected_.load(std::memory_order_acquire) ? 1.0 : 0.0,
            static_cast<double>(reviewState_.load(std::memory_order_acquire)) / 4.0,
            static_cast<double>(reviewCompleted_.load(std::memory_order_acquire)) / 101.0};

        for (std::size_t index = 0; index < parameterIds.size(); ++index) {
            int32 queueIndex = 0;
            IParamValueQueue* queue =
                changes->addParameterData(parameterIds[index], queueIndex);
            if (queue != nullptr) {
                int32 pointIndex = 0;
                (void)queue->addPoint(0, values[index], pointIndex);
            }
        }
    }

    std::atomic<bool> stopping_{false};
    std::atomic<bool> companionConnected_{false};
    std::atomic<bool> reviewRequested_{false};
    std::atomic<bool> resetRequested_{false};
    std::atomic<double> sampleRate_{0.0};
    std::atomic<std::uint32_t> configuredChannels_{0};
    std::atomic<std::uint64_t> captureSequence_{0};
    std::atomic<std::uint64_t> capturedFrames_{0};
    std::atomic<std::uint32_t> capturedChannels_{0};
    std::array<std::atomic<double>, 2> peakLinear_{};
    std::array<std::atomic<double>, 2> sumSquares_{};
    std::array<std::atomic<std::uint64_t>, 2> finiteSamples_{};
    std::array<std::atomic<std::uint64_t>, 2> nonFiniteSamples_{};
    std::atomic<std::uint64_t> stereoSampleCount_{0};
    std::atomic<std::uint64_t> stereoFinitePairs_{0};
    std::atomic<std::uint64_t> stereoNonFinitePairs_{0};
    std::atomic<double> stereoSumLeft_{0.0};
    std::atomic<double> stereoSumRight_{0.0};
    std::atomic<double> stereoSumLeftSquared_{0.0};
    std::atomic<double> stereoSumRightSquared_{0.0};
    std::atomic<double> stereoSumLeftRight_{0.0};
    std::atomic<double> stereoSumMidSquared_{0.0};
    std::atomic<double> stereoSumSideSquared_{0.0};
    std::atomic<bool> stereoStatisticsValid_{true};
    aia::analysis::SpectrumWindowSampler spectrumSampler_{};
    std::atomic<std::uint64_t> captureResetGeneration_{0};
    std::atomic<int32> captureRoleIndex_{0};
    std::atomic<int32> pendingRoleIndex_{0};
    std::atomic<bool> captureRoleIndexInitialized_{false};
    std::atomic<int32> reviewState_{static_cast<int32>(ReviewState::idle)};
    std::atomic<std::uint32_t> reviewCompleted_{0};
    bool reviewTriggerWasActive_{false};
    bool resetTriggerWasActive_{false};
    std::thread worker_;
};

} // namespace

using namespace Steinberg;
using namespace Steinberg::Vst;

BEGIN_FACTORY_DEF("272MusicRecords", "", "")

DEF_CLASS2(
    INLINE_UID_FROM_FUID(kProcessorClassId),
    PClassInfo::kManyInstances,
    kVstAudioEffectClass,
    "272MusicRecords Audio Intelligence",
    Vst::kDistributable,
    "Fx|Analyzer",
    "0.1.0",
    kVstVersionString,
    AudioIntelligenceProcessor::createInstance)

DEF_CLASS2(
    INLINE_UID_FROM_FUID(kControllerClassId),
    PClassInfo::kManyInstances,
    kVstComponentControllerClass,
    "272MusicRecords Audio Intelligence Controller",
    0,
    "",
    "0.1.0",
    kVstVersionString,
    AudioIntelligenceController::createInstance)

END_FACTORY
