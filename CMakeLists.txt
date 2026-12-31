cmake_minimum_required(VERSION 3.20)
project(272MusicRecordsAudioIntelligence VERSION 0.1.0 LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

add_library(aia_core
    src/analysis/metrics.cpp
    src/analysis/spectral.cpp
    src/analysis/stereo.cpp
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
