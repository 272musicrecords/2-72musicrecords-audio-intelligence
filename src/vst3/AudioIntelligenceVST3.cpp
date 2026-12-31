/*
 * 272MusicRecords Audio Intelligence — VST3 analyzer effect.
 *
 * First host-loadable milestone:
 * - transparent pass-through (input is never intentionally modified)
 * - sample peak and unweighted RMS on the first two channels
 * - read-only dBFS output parameters for the host
 *
 * The audio callback performs no allocation, locks, file access or network I/O.
 * Non-finite samples are passed through unchanged and excluded from metrics.
 * This is not a true-peak, LUFS, spectral or mastering-readiness analyzer.
 */
#include "public.sdk/source/vst/vstaudioeffect.h"
#include "public.sdk/source/vst/vsteditcontroller.h"
#include "public.sdk/source/vst/vstparameters.h"
#include "public.sdk/source/main/pluginfactory.h"
#include "pluginterfaces/vst/ivstparameterchanges.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>

namespace {

using namespace Steinberg;
using namespace Steinberg::Vst;

constexpr ParamID kPeakLeftId = 1001;
constexpr ParamID kRmsLeftId = 1002;
constexpr ParamID kPeakRightId = 1003;
constexpr ParamID kRmsRightId = 1004;

constexpr double kMeterFloorDbfs = -120.0;
constexpr double kMeterCeilingDbfs = 24.0;
constexpr double kMeterRangeDb = kMeterCeilingDbfs - kMeterFloorDbfs;

const FUID kProcessorClassId(0x272A1A01, 0x272A1A02, 0x272A1A03, 0x272A1A04);
const FUID kControllerClassId(0x272B1B01, 0x272B1B02, 0x272B1B03, 0x272B1B04);

struct ChannelMeter {
    double peakDbfs{kMeterFloorDbfs};
    double rmsDbfs{kMeterFloorDbfs};
};

template <typename Sample>
ChannelMeter copyAndMeasureChannel(
    const Sample* input,
    Sample* output,
    int32 numSamples) noexcept {
    ChannelMeter meter{};
    if (input == nullptr || output == nullptr || numSamples <= 0) {
        return meter;
    }

    double peak = 0.0;
    long double sumSquares = 0.0L;
    uint64_t finiteSamples = 0;

    for (int32 index = 0; index < numSamples; ++index) {
        const Sample sample = input[index];
        if (output != input) {
            output[index] = sample;
        }

        const double value = static_cast<double>(sample);
        if (!std::isfinite(value)) {
            continue;
        }

        peak = std::max(peak, std::abs(value));
        sumSquares += static_cast<long double>(value) *
                      static_cast<long double>(value);
        ++finiteSamples;
    }

    const auto toDbfs = [](double linear) noexcept {
        if (!(linear > 0.0) || !std::isfinite(linear)) {
            return kMeterFloorDbfs;
        }
        return std::max(kMeterFloorDbfs, 20.0 * std::log10(linear));
    };

    meter.peakDbfs = toDbfs(peak);
    if (finiteSamples > 0) {
        const double rms = std::sqrt(
            static_cast<double>(sumSquares / static_cast<long double>(finiteSamples)));
        meter.rmsDbfs = toDbfs(rms);
    }
    return meter;
}

ParamValue dbfsToNormalized(double dbfs) noexcept {
    if (!std::isfinite(dbfs)) {
        return 0.0;
    }
    const double bounded = std::clamp(dbfs, kMeterFloorDbfs, kMeterCeilingDbfs);
    return (bounded - kMeterFloorDbfs) / kMeterRangeDb;
}

class AudioIntelligenceController final : public EditController {
public:
    static FUnknown* createInstance(void*) {
        return static_cast<IEditController*>(new AudioIntelligenceController());
    }

    tresult PLUGIN_API initialize(FUnknown* context) SMTG_OVERRIDE {
        const tresult result = EditController::initialize(context);
        if (result != kResultOk) {
            return result;
        }

        const auto addMeter = [this](
            const TChar* title,
            ParamID id) -> bool {
            auto* parameter = new RangeParameter(
                title,
                id,
                STR16("dBFS"),
                kMeterFloorDbfs,
                kMeterCeilingDbfs,
                kMeterFloorDbfs,
                kStepCountContinuous,
                ParameterInfo::kIsReadOnly);
            return parameters.addParameter(parameter) != nullptr;
        };

        if (!addMeter(STR16("Sample Peak Left"), kPeakLeftId) ||
            !addMeter(STR16("RMS Left"), kRmsLeftId) ||
            !addMeter(STR16("Sample Peak Right"), kPeakRightId) ||
            !addMeter(STR16("RMS Right"), kRmsRightId)) {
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

    static FUnknown* createInstance(void*) {
        return static_cast<IAudioProcessor*>(new AudioIntelligenceProcessor());
    }

    tresult PLUGIN_API initialize(FUnknown* context) SMTG_OVERRIDE {
        const tresult result = AudioEffect::initialize(context);
        if (result != kResultOk) {
            return result;
        }

        addAudioInput(STR16("Main Input"), SpeakerArr::kStereo);
        addAudioOutput(STR16("Main Output"), SpeakerArr::kStereo);
        return kResultOk;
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
        if (inputChannels != outputChannels ||
            (inputChannels != 1 && inputChannels != 2)) {
            return kResultFalse;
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
        if (data.numInputs < 1 || data.numOutputs < 1 ||
            data.inputs == nullptr || data.outputs == nullptr ||
            data.numSamples <= 0) {
            return kResultOk;
        }

        const int32 channelsToProcess = std::min(
            data.inputs[0].numChannels,
            data.outputs[0].numChannels);
        if (channelsToProcess <= 0) {
            return kResultOk;
        }

        std::array<ChannelMeter, 2> meters{};

        if (data.symbolicSampleSize == kSample32) {
            auto** input = data.inputs[0].channelBuffers32;
            auto** output = data.outputs[0].channelBuffers32;
            if (input == nullptr || output == nullptr) {
                return kResultFalse;
            }
            for (int32 channel = 0; channel < channelsToProcess; ++channel) {
                if (input[channel] == nullptr || output[channel] == nullptr) {
                    return kResultFalse;
                }
                const ChannelMeter meter = copyAndMeasureChannel(
                    input[channel], output[channel], data.numSamples);
                if (channel < static_cast<int32>(meters.size())) {
                    meters[static_cast<std::size_t>(channel)] = meter;
                }
            }
            for (int32 channel = channelsToProcess;
                 channel < data.outputs[0].numChannels;
                 ++channel) {
                if (output[channel] == nullptr) {
                    return kResultFalse;
                }
                std::fill_n(output[channel], data.numSamples, Sample32{0});
            }
        } else if (data.symbolicSampleSize == kSample64) {
            auto** input = data.inputs[0].channelBuffers64;
            auto** output = data.outputs[0].channelBuffers64;
            if (input == nullptr || output == nullptr) {
                return kResultFalse;
            }
            for (int32 channel = 0; channel < channelsToProcess; ++channel) {
                if (input[channel] == nullptr || output[channel] == nullptr) {
                    return kResultFalse;
                }
                const ChannelMeter meter = copyAndMeasureChannel(
                    input[channel], output[channel], data.numSamples);
                if (channel < static_cast<int32>(meters.size())) {
                    meters[static_cast<std::size_t>(channel)] = meter;
                }
            }
            for (int32 channel = channelsToProcess;
                 channel < data.outputs[0].numChannels;
                 ++channel) {
                if (output[channel] == nullptr) {
                    return kResultFalse;
                }
                std::fill_n(output[channel], data.numSamples, Sample64{0.0});
            }
        } else {
            return kResultFalse;
        }

        data.outputs[0].silenceFlags = data.inputs[0].silenceFlags;
        publishMeters(data.outputParameterChanges, meters);
        return kResultOk;
    }

private:
    static void publishMeters(
        IParameterChanges* changes,
        const std::array<ChannelMeter, 2>& meters) noexcept {
        if (changes == nullptr) {
            return;
        }

        constexpr std::array<ParamID, 4> parameterIds{
            kPeakLeftId, kRmsLeftId, kPeakRightId, kRmsRightId};
        const std::array<ParamValue, 4> values{
            dbfsToNormalized(meters[0].peakDbfs),
            dbfsToNormalized(meters[0].rmsDbfs),
            dbfsToNormalized(meters[1].peakDbfs),
            dbfsToNormalized(meters[1].rmsDbfs)};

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
