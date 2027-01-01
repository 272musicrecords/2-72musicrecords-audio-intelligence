cmake_minimum_required(VERSION 3.25)
set(AIA_PLUGIN_VERSION "0.1.0" CACHE STRING "272MusicRecords Audio Intelligence plugin version")
if(NOT AIA_PLUGIN_VERSION MATCHES "^[0-9]+\\.[0-9]+\\.[0-9]+$")
    message(FATAL_ERROR "AIA_PLUGIN_VERSION must use MAJOR.MINOR.PATCH format")
endif()
project(272MusicRecordsAudioIntelligence VERSION "${AIA_PLUGIN_VERSION}" LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

add_library(aia_core
    src/analysis/metrics.cpp
    src/analysis/spectral.cpp
    src/analysis/stereo.cpp
    src/analysis/loudness.cpp
    src/analysis/true_peak.cpp
    src/audio/wav_reader.cpp
)
target_include_directories(aia_core PUBLIC include)
target_compile_features(aia_core PUBLIC cxx_std_20)

function(aia_enable_warnings target)
    if(MSVC)
        target_compile_options(${target} PRIVATE /W4 /WX)
    else()
        target_compile_options(${target} PRIVATE -Wall -Wextra -Wpedantic -Werror)
    endif()
endfunction()
aia_enable_warnings(aia_core)

add_executable(aia_audio_analyze tools/audio_analyze.cpp)
target_link_libraries(aia_audio_analyze PRIVATE aia_core)
aia_enable_warnings(aia_audio_analyze)

set(AIA_PLUGIN_ARCHITECTURE "" CACHE STRING
    "Architecture for shipped plugin bundles when SDK build tools are cross-compiled") 
if(APPLE AND AIA_PLUGIN_ARCHITECTURE)
    set_target_properties(aia_audio_analyze PROPERTIES
        OSX_ARCHITECTURES "${AIA_PLUGIN_ARCHITECTURE}"
    )
endif()

option(AIA_BUILD_TESTS "Build unit tests" ON)
if(AIA_BUILD_TESTS)
    enable_testing()
    add_executable(aia_metrics_tests tests/metrics_tests.cpp)
    target_link_libraries(aia_metrics_tests PRIVATE aia_core)
    aia_enable_warnings(aia_metrics_tests)
    add_test(NAME metrics COMMAND aia_metrics_tests)

    add_executable(aia_stereo_tests tests/stereo_tests.cpp)
    target_link_libraries(aia_stereo_tests PRIVATE aia_core)
    aia_enable_warnings(aia_stereo_tests)
    add_test(NAME stereo COMMAND aia_stereo_tests)

    add_executable(aia_spectral_tests tests/spectral_tests.cpp)
    target_link_libraries(aia_spectral_tests PRIVATE aia_core)
    aia_enable_warnings(aia_spectral_tests)
    add_test(NAME spectral COMMAND aia_spectral_tests)

    add_executable(aia_loudness_tests tests/loudness_tests.cpp)
    target_link_libraries(aia_loudness_tests PRIVATE aia_core)
    aia_enable_warnings(aia_loudness_tests)
    add_test(NAME loudness COMMAND aia_loudness_tests)

    add_executable(aia_true_peak_tests tests/true_peak_tests.cpp)
    target_link_libraries(aia_true_peak_tests PRIVATE aia_core)
    aia_enable_warnings(aia_true_peak_tests)
    add_test(NAME true_peak COMMAND aia_true_peak_tests)

    find_package(Threads REQUIRED)
    add_executable(aia_spectrum_sampler_tests tests/spectrum_sampler_tests.cpp)
    target_link_libraries(aia_spectrum_sampler_tests PRIVATE aia_core Threads::Threads)
    aia_enable_warnings(aia_spectrum_sampler_tests)
    add_test(NAME spectrum_sampler COMMAND aia_spectrum_sampler_tests)

    add_executable(aia_wav_reader_tests tests/wav_reader_tests.cpp)
    target_link_libraries(aia_wav_reader_tests PRIVATE aia_core)
    aia_enable_warnings(aia_wav_reader_tests)
    add_test(NAME wav_reader COMMAND aia_wav_reader_tests)

    find_package(Python3 COMPONENTS Interpreter QUIET)
    if(Python3_Interpreter_FOUND)
        add_test(
            NAME wav_cli_json
            COMMAND "${Python3_EXECUTABLE}"
                    "${CMAKE_CURRENT_SOURCE_DIR}/tests/audio_analyze_cli_test.py"
                    "$<TARGET_FILE:aia_audio_analyze>"
        )
    endif()
endif()

option(AIA_BUILD_VST3_PLUGIN "Build the cross-platform VST3 analyzer for Studio One" ON)
option(AIA_BUILD_AU_PLUGIN "Build the legacy macOS Audio Unit effect (not the current product target)" OFF)

if(AIA_BUILD_VST3_PLUGIN)
    include(FetchContent)

    # Pin the official Steinberg SDK and its required submodules to immutable revisions.
    # GUI, tutorials, docs and sample projects are not fetched for this headless first milestone.
    set(SMTG_ENABLE_VST3_PLUGIN_EXAMPLES OFF CACHE BOOL "" FORCE)
    set(SMTG_ENABLE_VST3_HOSTING_EXAMPLES OFF CACHE BOOL "" FORCE)
    set(SMTG_ENABLE_VSTGUI_SUPPORT OFF CACHE BOOL "" FORCE)
    set(SMTG_ENABLE_WAYLAND_SUPPORT OFF CACHE BOOL "" FORCE)
    set(SMTG_RUN_VST_VALIDATOR OFF CACHE BOOL "" FORCE)
    set(SMTG_CREATE_MODULE_INFO ON CACHE BOOL "" FORCE)
    set(SMTG_CREATE_PLUGIN_LINK OFF CACHE BOOL "" FORCE)

    FetchContent_Declare(
        vst3sdk
        GIT_REPOSITORY https://github.com/steinbergmedia/vst3sdk.git
        GIT_TAG 3cdf9ca5d1f5b1b21e0a86832aa4abe55607bd96
        GIT_SUBMODULES base cmake pluginterfaces public.sdk
        GIT_SUBMODULES_RECURSE TRUE
        GIT_SHALLOW FALSE
    )
    FetchContent_MakeAvailable(vst3sdk)

    # The SDK is added as a subproject; load its target helpers in this project scope.
    list(APPEND CMAKE_MODULE_PATH "${vst3sdk_SOURCE_DIR}/cmake/modules")
    include(SMTG_VST3_SDK)
    smtg_enable_vst3_sdk()

    find_package(Threads REQUIRED)
    set(AIA_VST3_TARGET "272MusicRecordsAudioIntelligence")
    smtg_add_vst3plugin(
        ${AIA_VST3_TARGET}
        src/vst3/AudioIntelligenceVST3.cpp
    )
    target_link_libraries(${AIA_VST3_TARGET} PRIVATE sdk aia_core Threads::Threads)
    target_compile_features(${AIA_VST3_TARGET} PRIVATE cxx_std_20)
    if(APPLE AND AIA_PLUGIN_ARCHITECTURE)
        set_target_properties(${AIA_VST3_TARGET} PROPERTIES
            OSX_ARCHITECTURES "${AIA_PLUGIN_ARCHITECTURE}"
        )
    endif()
    target_compile_options(${AIA_VST3_TARGET} PRIVATE
        $<$<CXX_COMPILER_ID:GNU,Clang>:-Wall;-Wextra;-Wpedantic>
        $<$<CXX_COMPILER_ID:MSVC>:/W4>
    )

    if(APPLE)
        smtg_target_set_bundle(
            ${AIA_VST3_TARGET}
            BUNDLE_IDENTIFIER "com.272musicrecords.audio-intelligence.vst3"
            COMPANY_NAME "272MusicRecords"
        )
        # The pinned Steinberg bundle helper populates these Info.plist values
        # only for Xcode generators. GitHub's standard macOS runner uses Unix
        # Makefiles, so set the canonical bundle metadata explicitly here.
        set_target_properties(${AIA_VST3_TARGET} PROPERTIES
            MACOSX_BUNDLE_GUI_IDENTIFIER "com.272musicrecords.audio-intelligence.vst3"
            MACOSX_BUNDLE_BUNDLE_NAME "272MusicRecords Audio Intelligence"
            MACOSX_BUNDLE_BUNDLE_VERSION "${AIA_PLUGIN_VERSION}"
            MACOSX_BUNDLE_SHORT_VERSION_STRING "${AIA_PLUGIN_VERSION}"
            MACOSX_BUNDLE_LONG_VERSION_STRING "${AIA_PLUGIN_VERSION}"
            MACOSX_BUNDLE_INFO_STRING "${AIA_PLUGIN_VERSION}"
            MACOSX_BUNDLE_COPYRIGHT "Copyright 2027 272MusicRecords"
        )

        # The Steinberg helper leaves Info.plist metadata empty with the
        # standard Unix Makefiles generator. Write the same explicit bundle
        # identity/version for every supported macOS generator before signing.
        set(AIA_VST3_BUNDLE_IDENTIFIER "com.272musicrecords.audio-intelligence.vst3")
        set(AIA_VST3_BUNDLE_EXECUTABLE "272MusicRecordsAudioIntelligence")
        configure_file(
            "${CMAKE_CURRENT_SOURCE_DIR}/packaging/VST3Info.plist.in"
            "${CMAKE_CURRENT_BINARY_DIR}/VST3Info.plist"
            @ONLY
        )
        get_target_property(AIA_VST3_PACKAGE_PATH ${AIA_VST3_TARGET} SMTG_PLUGIN_PACKAGE_PATH)
        if(NOT AIA_VST3_PACKAGE_PATH)
            message(FATAL_ERROR "The Steinberg VST3 package path is not available.")
        endif()
        add_custom_command(TARGET ${AIA_VST3_TARGET} POST_BUILD
            COMMAND ${CMAKE_COMMAND} -E copy_if_different
                "${CMAKE_CURRENT_BINARY_DIR}/VST3Info.plist"
                "${AIA_VST3_PACKAGE_PATH}/Contents/Info.plist"
            COMMENT "Writing verified VST3 bundle identifier and version"
            VERBATIM
        )
    endif()
endif()
if(APPLE AND AIA_BUILD_AU_PLUGIN)
    include(FetchContent)

    # Pin Apple's AudioUnitSDK to an immutable commit. SDK v1.4.0 requires C++23.
    FetchContent_Declare(
        apple_audio_unit_sdk
        GIT_REPOSITORY https://github.com/apple/AudioUnitSDK.git
        GIT_TAG bd98b31feff57a15989fcfab4cd86dc63382b1ac
        GIT_SHALLOW FALSE
    )
    FetchContent_GetProperties(apple_audio_unit_sdk)
    if(NOT apple_audio_unit_sdk_POPULATED)
        FetchContent_Populate(apple_audio_unit_sdk)
    endif()

    set(AIA_AU_SDK_DIR "${apple_audio_unit_sdk_SOURCE_DIR}")
    add_library(aia_audio_unit_sdk STATIC
        "${AIA_AU_SDK_DIR}/src/AudioUnitSDK/AUBase.cpp"
        "${AIA_AU_SDK_DIR}/src/AudioUnitSDK/AUBuffer.cpp"
        "${AIA_AU_SDK_DIR}/src/AudioUnitSDK/AUBufferAllocator.cpp"
        "${AIA_AU_SDK_DIR}/src/AudioUnitSDK/AUEffectBase.cpp"
        "${AIA_AU_SDK_DIR}/src/AudioUnitSDK/AUInputElement.cpp"
        "${AIA_AU_SDK_DIR}/src/AudioUnitSDK/AUOutputElement.cpp"
        "${AIA_AU_SDK_DIR}/src/AudioUnitSDK/AUPlugInDispatch.cpp"
        "${AIA_AU_SDK_DIR}/src/AudioUnitSDK/AUScopeElement.cpp"
        "${AIA_AU_SDK_DIR}/src/AudioUnitSDK/ComponentBase.cpp"
    )
    target_include_directories(aia_audio_unit_sdk PUBLIC "${AIA_AU_SDK_DIR}/include")
    target_compile_features(aia_audio_unit_sdk PUBLIC cxx_std_23)
    set_target_properties(aia_audio_unit_sdk PROPERTIES CXX_STANDARD 23 CXX_STANDARD_REQUIRED ON)
    target_compile_definitions(aia_audio_unit_sdk PUBLIC AUSDK_HAVE_UI=0)
    target_link_libraries(aia_audio_unit_sdk PUBLIC
        "-framework AudioToolbox"
        "-framework AudioUnit"
        "-framework CoreAudio"
        "-framework CoreFoundation"
    )

    add_library(AIAudioUnit MODULE src/au/AudioUnitPlugin.cpp)
    target_link_libraries(AIAudioUnit PRIVATE aia_audio_unit_sdk)
    target_compile_features(AIAudioUnit PRIVATE cxx_std_23)
    if(AIA_PLUGIN_ARCHITECTURE)
        set_target_properties(AIAudioUnit PROPERTIES
            OSX_ARCHITECTURES "${AIA_PLUGIN_ARCHITECTURE}"
        )
    endif()
    set_target_properties(AIAudioUnit PROPERTIES
        CXX_STANDARD 23
        CXX_STANDARD_REQUIRED ON
        PREFIX ""
        OUTPUT_NAME "AIAudioUnit"
        LIBRARY_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/au-module"
    )

    set(AIA_PLUGIN_VERSION "0.1.0" CACHE STRING "Version string embedded in the Audio Unit bundle")
    if(NOT AIA_PLUGIN_VERSION MATCHES "^[0-9]+\\.[0-9]+\\.[0-9]+$")
        message(FATAL_ERROR "AIA_PLUGIN_VERSION must use MAJOR.MINOR.PATCH format")
    endif()
    configure_file(
        "${CMAKE_CURRENT_SOURCE_DIR}/packaging/AUInfo.plist"
        "${CMAKE_BINARY_DIR}/AIAUInfo.plist"
        @ONLY
    )

    set(AIA_AU_BUNDLE "${CMAKE_BINARY_DIR}/272MusicRecordsAudioIntelligence.component")
    set(AIA_AU_EXECUTABLE "${AIA_AU_BUNDLE}/Contents/MacOS/AIAudioUnit")
    add_custom_command(
        OUTPUT "${AIA_AU_EXECUTABLE}"
        COMMAND "${CMAKE_COMMAND}" -E make_directory "${AIA_AU_BUNDLE}/Contents/MacOS"
        COMMAND "${CMAKE_COMMAND}" -E copy "$<TARGET_FILE:AIAudioUnit>" "${AIA_AU_EXECUTABLE}"
        COMMAND "${CMAKE_COMMAND}" -E copy
            "${CMAKE_BINARY_DIR}/AIAUInfo.plist"
            "${AIA_AU_BUNDLE}/Contents/Info.plist"
        COMMAND codesign --force --deep --sign - "${AIA_AU_BUNDLE}"
        DEPENDS AIAudioUnit "${CMAKE_BINARY_DIR}/AIAUInfo.plist"
        VERBATIM
    )
    add_custom_target(aia_audio_unit_bundle ALL DEPENDS "${AIA_AU_EXECUTABLE}")
endif()
