cmake_minimum_required(VERSION 3.20)
cmake_policy(SET CMP0091 NEW)

project(WDFPhase90Plugin VERSION 0.4.2 LANGUAGES C CXX)

# Match clap-wrapper's static MSVC runtime consistently across ALL targets on Windows
if(MSVC)
  set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>" CACHE STRING "" FORCE)
endif()

# Enable Objective-C / Objective-C++ at root scope on macOS so clap-wrapper VST3 targets compile .mm sources
if(APPLE)
  if(NOT DEFINED CMAKE_OSX_DEPLOYMENT_TARGET OR CMAKE_OSX_DEPLOYMENT_TARGET STREQUAL "")
    set(CMAKE_OSX_DEPLOYMENT_TARGET "10.15" CACHE STRING "" FORCE)
  endif()
  enable_language(OBJC OBJCXX)
endif()

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

option(WDF_BUILD_CLAP_WRAPPER "Build VST3 via free-audio/clap-wrapper alongside native CLAP" ON)
option(WDF_BUILD_HOST_TEST "Build standalone CLAP conformance & numerical parity host test" ON)

include(FetchContent)

# 1. Official MIT-licensed CLAP 1.2.6 C ABI headers
FetchContent_Declare(
  clap
  GIT_REPOSITORY https://github.com/free-audio/clap.git
  GIT_TAG 1.2.6
  GIT_SHALLOW TRUE
)
FetchContent_MakeAvailable(clap)

if(WDF_BUILD_CLAP_WRAPPER)
  # 2. MIT-licensed free-audio/clap-wrapper builds native .clap + .vst3 across Windows/Linux/macOS
  set(CLAP_WRAPPER_DOWNLOAD_DEPENDENCIES ON CACHE BOOL "Fetch VST3 SDK headers for clap-wrapper" FORCE)
  set(CLAP_WRAPPER_DONT_ADD_TARGETS OFF CACHE BOOL "" FORCE)
  set(CLAP_WRAPPER_BUILD_AUV2 OFF CACHE BOOL "Disable AUv2 by default (CLAP + VST3 cross-platform)" FORCE)

  FetchContent_Declare(
    clap-wrapper
    GIT_REPOSITORY https://github.com/free-audio/clap-wrapper.git
    GIT_TAG main
    GIT_SHALLOW TRUE
  )
  FetchContent_MakeAvailable(clap-wrapper)

  # Core plugin implementation compiled as a static library (separate ENTRY_SOURCE holds clap_entry)
  add_library(wdf_phase90_clap_impl STATIC
    ${CMAKE_CURRENT_SOURCE_DIR}/wdf_phase90_clap.cpp
  )
  target_compile_definitions(wdf_phase90_clap_impl PRIVATE WDF_CLAP_SEPARATE_ENTRY=1)
  target_include_directories(wdf_phase90_clap_impl
    PRIVATE
      ${CMAKE_CURRENT_SOURCE_DIR}/../cpp
  )
  # PUBLIC so make_clapfirst_plugins's ENTRY_SOURCE target (WDFPhase90_clap) inherits <clap/clap.h>
  target_link_libraries(wdf_phase90_clap_impl PUBLIC clap)

  if(MSVC)
    target_compile_options(wdf_phase90_clap_impl PRIVATE /W4 /O2 /D_CRT_SECURE_NO_WARNINGS)
  else()
    target_compile_options(wdf_phase90_clap_impl PRIVATE -Wall -Wextra -Werror -O3)
  endif()

  make_clapfirst_plugins(
    TARGET_NAME WDFPhase90
    IMPL_TARGET wdf_phase90_clap_impl
    ENTRY_SOURCE "${CMAKE_CURRENT_SOURCE_DIR}/wdf_phase90_clap_entry.cpp"
    OUTPUT_NAME "WDF Phase 90"
    BUNDLE_IDENTIFIER "io.github.ovelhaaa.wdf-phase90"
    BUNDLE_VERSION "${PROJECT_VERSION}"
    PLUGIN_FORMATS CLAP VST3
  )
else()
  # Lean standalone native .clap binary without clap-wrapper
  add_library(WDFPhase90_clap MODULE
    ${CMAKE_CURRENT_SOURCE_DIR}/wdf_phase90_clap.cpp
  )
  target_include_directories(WDFPhase90_clap PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/../cpp)
  target_link_libraries(WDFPhase90_clap PRIVATE clap)
  if(MSVC)
    target_compile_options(WDFPhase90_clap PRIVATE /W4 /O2 /D_CRT_SECURE_NO_WARNINGS)
  else()
    target_compile_options(WDFPhase90_clap PRIVATE -Wall -Wextra -Werror -O3)
  endif()

  if(APPLE)
    set_target_properties(WDFPhase90_clap PROPERTIES
      BUNDLE TRUE
      BUNDLE_EXTENSION clap
      OUTPUT_NAME "WDF Phase 90"
      MACOSX_BUNDLE_BUNDLE_NAME "WDF Phase 90"
      MACOSX_BUNDLE_GUI_IDENTIFIER "io.github.ovelhaaa.wdf-phase90"
      MACOSX_BUNDLE_BUNDLE_VERSION "${PROJECT_VERSION}"
      MACOSX_BUNDLE_SHORT_VERSION_STRING "${PROJECT_VERSION}"
    )
  else()
    set_target_properties(WDFPhase90_clap PROPERTIES
      PREFIX ""
      SUFFIX ".clap"
      OUTPUT_NAME "WDF Phase 90"
    )
  endif()
endif()

if(WDF_BUILD_HOST_TEST)
  add_executable(wdf_phase90_clap_host_test
    ${CMAKE_CURRENT_SOURCE_DIR}/wdf_phase90_clap_host_test.cpp
  )
  target_include_directories(wdf_phase90_clap_host_test
    PRIVATE
      ${CMAKE_CURRENT_SOURCE_DIR}/../cpp
  )
  target_link_libraries(wdf_phase90_clap_host_test PRIVATE clap)
  if(UNIX AND NOT APPLE)
    target_link_libraries(wdf_phase90_clap_host_test PRIVATE dl)
  endif()
  if(MSVC)
    target_compile_options(wdf_phase90_clap_host_test PRIVATE /W4 /O2 /D_CRT_SECURE_NO_WARNINGS)
  else()
    target_compile_options(wdf_phase90_clap_host_test PRIVATE -Wall -Wextra -Werror -O3)
  endif()
endif()
