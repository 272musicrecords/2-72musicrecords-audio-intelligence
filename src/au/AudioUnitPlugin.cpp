/*
 * 272MusicRecords Audio Intelligence AUv2 effect.
 *
 * The first host-loadable milestone is a transparent pass-through meter.
 * It never changes the incoming samples and performs no allocation, locks,
 * filesystem access, or network access on the audio render path.
 */
#include <AudioUnitSDK/AUEffectBase.h>
#include <AudioUnitSDK/AUPlugInDispatch.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <memory>

namespace {

constexpr AudioUnitParameterID kChannel1Peak = 100;
constexpr AudioUnitParameterID kChannel1Rms = 101;
constexpr AudioUnitParameterID kChannel2Peak = 102;
constexpr AudioUnitParameterID kChannel2Rms = 103;
constexpr Float32 kFloorDbfs = -120.0F;

struct MeterParameter {
    AudioUnitParameterID id;
    CFStringRef name;
};

constexpr std::array<MeterParameter, 4> kMeterParameters{{
    {kChannel1Peak, CFSTR("Channel 1 Sample Peak")},
    {kChannel1Rms, CFSTR("Channel 1 RMS")},
    {kChannel2Peak, CFSTR("Channel 2 Sample Peak")},
    {kChannel2Rms, CFSTR("Channel 2 RMS")},
}};

class MeterAudioUnit;

class MeterKernel final : public ausdk::AUKernelBase {
public:
    explicit MeterKernel(MeterAudioUnit& owner) noexcept;

    void Process(
        const Float32* input,
        Float32* output,
        UInt32 frameCount,
        bool& ioSilence) AUSDK_RTSAFE override;

private:
    MeterAudioUnit& owner_;
};

class MeterAudioUnit final : public ausdk::AUEffectBase {
public:
    explicit MeterAudioUnit(AudioComponentInstance instance)
        : AUEffectBase(instance, true) {}

    std::unique_ptr<ausdk::AUKernelBase> NewKernel() override {
        return std::make_unique<MeterKernel>(*this);
    }

    void PublishChannelMetrics(
        UInt32 channel,
        Float32 peakLinear,
        Float32 rmsLinear) noexcept {
        if (channel >= 2U) {
            return;
        }
        peakLinear_[channel].store(peakLinear, std::memory_order_relaxed);
        rmsLinear_[channel].store(rmsLinear, std::memory_order_relaxed);
    }

    OSStatus GetParameterList(
        AudioUnitScope scope,
        AudioUnitParameterID* parameterList,
        UInt32& parameterCount) override {
        if (scope != kAudioUnitScope_Global) {
            parameterCount = 0;
            return noErr;
        }

        parameterCount = static_cast<UInt32>(kMeterParameters.size());
        if (parameterList != nullptr) {
            for (UInt32 index = 0; index < parameterCount; ++index) {
                parameterList[index] = kMeterParameters[index].id;
            }
        }
        return noErr;
    }

    OSStatus GetParameterInfo(
        AudioUnitScope scope,
        AudioUnitParameterID parameterID,
        AudioUnitParameterInfo& info) override {
        if (scope != kAudioUnitScope_Global) {
            return kAudioUnitErr_InvalidScope;
        }

        const auto found = std::find_if(
            kMeterParameters.begin(),
            kMeterParameters.end(),
            [parameterID](const MeterParameter& parameter) {
                return parameter.id == parameterID;
            });
        if (found == kMeterParameters.end()) {
            return kAudioUnitErr_InvalidParameter;
        }

        info = {};
        info.cfNameString = found->name;
        info.unit = kAudioUnitParameterUnit_Decibels;
        info.minValue = kFloorDbfs;
        info.maxValue = 0.0F;
        info.defaultValue = kFloorDbfs;
        info.flags = kAudioUnitParameterFlag_IsReadable |
                     kAudioUnitParameterFlag_HasCFNameString;
        return noErr;
    }

    OSStatus GetParameter(
        AudioUnitParameterID parameterID,
        AudioUnitScope scope,
        AudioUnitElement element,
        AudioUnitParameterValue& value) AUSDK_RTSAFE override {
        if (scope != kAudioUnitScope_Global) {
            return kAudioUnitErr_InvalidScope;
        }
        if (element != 0U) {
            return kAudioUnitErr_InvalidElement;
        }

        switch (parameterID) {
            case kChannel1Peak:
                value = ToDbfs(peakLinear_[0].load(std::memory_order_relaxed));
                return noErr;
            case kChannel1Rms:
                value = ToDbfs(rmsLinear_[0].load(std::memory_order_relaxed));
                return noErr;
            case kChannel2Peak:
                value = ToDbfs(peakLinear_[1].load(std::memory_order_relaxed));
                return noErr;
            case kChannel2Rms:
                value = ToDbfs(rmsLinear_[1].load(std::memory_order_relaxed));
                return noErr;
            default:
                return kAudioUnitErr_InvalidParameter;
        }
    }

private:
    static Float32 ToDbfs(Float32 linear) noexcept {
        if (!std::isfinite(linear) || linear <= 0.0F) {
            return kFloorDbfs;
        }
        return std::max(kFloorDbfs, 20.0F * std::log10(linear));
    }

    std::array<std::atomic<Float32>, 2> peakLinear_{{0.0F, 0.0F}};
    std::array<std::atomic<Float32>, 2> rmsLinear_{{0.0F, 0.0F}};
};

MeterKernel::MeterKernel(MeterAudioUnit& owner) noexcept
    : AUKernelBase(owner), owner_(owner) {}

void MeterKernel::Process(
    const Float32* input,
    Float32* output,
    UInt32 frameCount,
    bool& ioSilence) {
    if (input == nullptr || output == nullptr) {
        ioSilence = true;
        return;
    }

    Float32 peak = 0.0F;
    double sumSquares = 0.0;
    UInt32 finiteSamples = 0;
    bool containsNonZero = false;

    for (UInt32 index = 0; index < frameCount; ++index) {
        const Float32 sample = input[index];
        if (output != input) {
            output[index] = sample;
        }

        if (sample != 0.0F) {
            containsNonZero = true;
        }
        if (!std::isfinite(sample)) {
            continue;
        }

        peak = std::max(peak, std::abs(sample));
        const double promoted = static_cast<double>(sample);
        sumSquares += promoted * promoted;
        ++finiteSamples;
    }

    if (finiteSamples > 0U) {
        const Float32 rms = static_cast<Float32>(
            std::sqrt(sumSquares / static_cast<double>(finiteSamples)));
        owner_.PublishChannelMetrics(GetChannelNum(), peak, rms);
    } else {
        owner_.PublishChannelMetrics(GetChannelNum(), 0.0F, 0.0F);
    }

    if (containsNonZero) {
        ioSilence = false;
    }
}

} // namespace

AUSDK_COMPONENT_ENTRY(ausdk::AUBaseFactory, MeterAudioUnit)
