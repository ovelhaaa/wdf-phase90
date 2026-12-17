cmake_minimum_required(VERSION 3.20)
project(WDFPhase90Plugin VERSION 0.4.2 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

option(WDF_BUILD_CLAP_WRAPPER "Build VST3 (and AUv2 on macOS) via free-audio/clap-wrapper alongside native CLAP" ON)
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

# Core plugin implementation compiled as a static library (CLAP-first architecture)
add_library(wdf_phase90_clap_impl STATIC
  ${CMAKE_CURRENT_SOURCE_DIR}/wdf_phase90_clap.cpp
)
target_include_directories(wdf_phase90_clap_impl
  PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/../cpp
)
target_link_libraries(wdf_phase90_clap_impl PRIVATE clap)

if(MSVC)
  target_compile_options(wdf_phase90_clap_impl PRIVATE /W4 /O2 /D_CRT_SECURE_NO_WARNINGS)
else()
  target_compile_options(wdf_phase90_clap_impl PRIVATE -Wall -Wextra -Werror -O3)
endif()

if(WDF_BUILD_CLAP_WRAPPER)
  # 2. MIT-licensed free-audio/clap-wrapper builds native .clap + .vst3 (+ .component AU on macOS)
  set(CLAP_WRAPPER_DOWNLOAD_DEPENDENCIES ON CACHE BOOL "Fetch VST3 SDK / AU headers for clap-wrapper" FORCE)
  set(CLAP_WRAPPER_DONT_ADD_TARGETS OFF CACHE BOOL "" FORCE)
  if(APPLE)
    set(CLAP_WRAPPER_BUILD_AUV2 ON CACHE BOOL "Build AUv2 on macOS" FORCE)
    set(WDF_PLUGIN_FORMATS CLAP VST3 AUV2)
  else()
    set(WDF_PLUGIN_FORMATS CLAP VST3)
  endif()

  FetchContent_Declare(
    clap-wrapper
    GIT_REPOSITORY https://github.com/free-audio/clap-wrapper.git
    GIT_TAG main
    GIT_SHALLOW TRUE
  )
  FetchContent_MakeAvailable(clap-wrapper)

  make_clapfirst_plugins(
    TARGET_NAME WDFPhase90
    IMPL_TARGET wdf_phase90_clap_impl
    OUTPUT_NAME "WDF Phase 90"
    PLUGIN_FORMATS ${WDF_PLUGIN_FORMATS}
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
  elseif(WIN32)
    set_target_properties(WDFPhase90_clap PROPERTIES
      PREFIX ""
      SUFFIX ".clap"
      OUTPUT_NAME "WDF Phase 90"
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
