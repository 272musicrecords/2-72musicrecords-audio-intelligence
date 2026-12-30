cmake_minimum_required(VERSION 3.20)
project(272MusicRecordsAudioIntelligence VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

add_library(aia_core
    src/analysis/metrics.cpp
)
target_include_directories(aia_core PUBLIC include)
target_compile_features(aia_core PUBLIC cxx_std_20)

option(AIA_BUILD_TESTS "Build unit tests" ON)
if(AIA_BUILD_TESTS)
    enable_testing()
    add_executable(aia_metrics_tests tests/metrics_tests.cpp)
    target_link_libraries(aia_metrics_tests PRIVATE aia_core)
    add_test(NAME metrics COMMAND aia_metrics_tests)
endif()
