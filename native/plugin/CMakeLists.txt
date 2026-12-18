cmake_minimum_required(VERSION 3.20)
cmake_policy(SET CMP0091 NEW)

# Read single authoritative version & product identity from VERSION.json
file(READ "${CMAKE_CURRENT_SOURCE_DIR}/VERSION.json" DUNA_VERSION_JSON)
string(JSON DUNA_PRODUCT_NAME_VAL GET "${DUNA_VERSION_JSON}" productName)
string(JSON DUNA_PLUGIN_ID_VAL GET "${DUNA_VERSION_JSON}" pluginId)
string(JSON DUNA_VERSION_STR_VAL GET "${DUNA_VERSION_JSON}" version)
string(JSON DUNA_VERSION_NUM_VAL GET "${DUNA_VERSION_JSON}" numericVersion)
string(JSON DUNA_CLAP_TAG_VAL GET "${DUNA_VERSION_JSON}" clapVersion)

project(DunaStereoPhaser VERSION ${DUNA_VERSION_NUM_VAL} LANGUAGES C CXX)

# Resolve source Git commit safely (never fails when git or .git is unavailable)
set(DUNA_GIT_COMMIT_VAL "unknown")
find_package(Git QUIET)
if(Git_FOUND)
  execute_process(
    COMMAND "${GIT_EXECUTABLE}" rev-parse --short=12 HEAD
    WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
    OUTPUT_VARIABLE _git_commit_out
    RESULT_VARIABLE _git_commit_res
    ERROR_QUIET
    OUTPUT_STRIP_TRAILING_WHITESPACE
  )
  if(_git_commit_res EQUAL 0 AND NOT "${_git_commit_out}" STREQUAL "")
    set(DUNA_GIT_COMMIT_VAL "${_git_commit_out}")
  endif()
endif()

message(STATUS "Duna Stereo Phaser version: ${DUNA_VERSION_STR_VAL} (numeric ${DUNA_VERSION_NUM_VAL}, commit ${DUNA_GIT_COMMIT_VAL})")

# Match clap-wrapper's static MSVC runtime consistently across ALL targets on Windows
if(MSVC)
  set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>" CACHE STRING "" FORCE)
endif()

# Enable Objective-C / Objective-C++ at root scope on macOS for Cocoa GUI & clap-wrapper VST3 targets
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
set(WDF_CLAP_WRAPPER_TAG "main" CACHE STRING "Git tag or commit for free-audio/clap-wrapper")

set(DUNA_VERSION_DEFS
  DUNA_VERSION_STRING="${DUNA_VERSION_STR_VAL}"
  DUNA_VERSION_NUMERIC="${DUNA_VERSION_NUM_VAL}"
  DUNA_GIT_COMMIT="${DUNA_GIT_COMMIT_VAL}"
)

# Select native OS GUI backend source & libraries
set(WDF_PLUGIN_SOURCES
  ${CMAKE_CURRENT_SOURCE_DIR}/wdf_phase90_clap.cpp
)
set(WDF_GUI_LIBS "")
set(WDF_GUI_DEFS "")

if(APPLE)
  list(APPEND WDF_PLUGIN_SOURCES
    ${CMAKE_CURRENT_SOURCE_DIR}/gui/wdf_phase90_gui_macos.mm
  )
  list(APPEND WDF_GUI_LIBS "-framework Cocoa" "-framework CoreGraphics")
elseif(WIN32)
  list(APPEND WDF_PLUGIN_SOURCES
    ${CMAKE_CURRENT_SOURCE_DIR}/gui/wdf_phase90_gui_platform.cpp
  )
  list(APPEND WDF_GUI_LIBS user32 gdi32)
else()
  list(APPEND WDF_PLUGIN_SOURCES
    ${CMAKE_CURRENT_SOURCE_DIR}/gui/wdf_phase90_gui_platform.cpp
  )
  find_package(X11 QUIET)
  if(X11_FOUND)
    list(APPEND WDF_GUI_DEFS WDF_GUI_HAS_X11=1)
    list(APPEND WDF_GUI_LIBS X11::X11)
  endif()
endif()

include(FetchContent)

# 1. Official MIT-licensed CLAP 1.2.6 C ABI headers
FetchContent_Declare(
  clap
  GIT_REPOSITORY https://github.com/free-audio/clap.git
  GIT_TAG "${DUNA_CLAP_TAG_VAL}"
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
    GIT_TAG "${WDF_CLAP_WRAPPER_TAG}"
    GIT_SHALLOW TRUE
  )
  FetchContent_MakeAvailable(clap-wrapper)

  # Core plugin implementation compiled as a static library (separate ENTRY_SOURCE holds clap_entry)
  add_library(wdf_phase90_clap_impl STATIC
    ${WDF_PLUGIN_SOURCES}
  )
  target_compile_definitions(wdf_phase90_clap_impl PRIVATE WDF_CLAP_SEPARATE_ENTRY=1 ${WDF_GUI_DEFS} ${DUNA_VERSION_DEFS})
  target_include_directories(wdf_phase90_clap_impl
    PRIVATE
      ${CMAKE_CURRENT_SOURCE_DIR}/../cpp
      ${CMAKE_CURRENT_SOURCE_DIR}
  )
  # PUBLIC so make_clapfirst_plugins's ENTRY_SOURCE & VST3 targets inherit <clap/clap.h> and OS GUI libs
  target_link_libraries(wdf_phase90_clap_impl PUBLIC clap ${WDF_GUI_LIBS})

  if(MSVC)
    target_compile_options(wdf_phase90_clap_impl PRIVATE /W4 /O2 /D_CRT_SECURE_NO_WARNINGS)
  else()
    target_compile_options(wdf_phase90_clap_impl PRIVATE -Wall -Wextra -Werror -O3)
  endif()

  make_clapfirst_plugins(
    TARGET_NAME WDFPhase90
    IMPL_TARGET wdf_phase90_clap_impl
    ENTRY_SOURCE "${CMAKE_CURRENT_SOURCE_DIR}/wdf_phase90_clap_entry.cpp"
    OUTPUT_NAME "${DUNA_PRODUCT_NAME_VAL}"
    BUNDLE_IDENTIFIER "${DUNA_PLUGIN_ID_VAL}"
    BUNDLE_VERSION "${DUNA_VERSION_NUM_VAL}"
    PLUGIN_FORMATS CLAP VST3
  )
else()
  # Lean standalone native .clap binary without clap-wrapper
  add_library(WDFPhase90_clap MODULE
    ${WDF_PLUGIN_SOURCES}
  )
  target_compile_definitions(WDFPhase90_clap PRIVATE ${WDF_GUI_DEFS} ${DUNA_VERSION_DEFS})
  target_include_directories(WDFPhase90_clap
    PRIVATE
      ${CMAKE_CURRENT_SOURCE_DIR}/../cpp
      ${CMAKE_CURRENT_SOURCE_DIR}
  )
  target_link_libraries(WDFPhase90_clap PRIVATE clap ${WDF_GUI_LIBS})
  if(MSVC)
    target_compile_options(WDFPhase90_clap PRIVATE /W4 /O2 /D_CRT_SECURE_NO_WARNINGS)
  else()
    target_compile_options(WDFPhase90_clap PRIVATE -Wall -Wextra -Werror -O3)
  endif()

  if(APPLE)
    set_target_properties(WDFPhase90_clap PROPERTIES
      BUNDLE TRUE
      BUNDLE_EXTENSION clap
      OUTPUT_NAME "${DUNA_PRODUCT_NAME_VAL}"
      MACOSX_BUNDLE_BUNDLE_NAME "${DUNA_PRODUCT_NAME_VAL}"
      MACOSX_BUNDLE_GUI_IDENTIFIER "${DUNA_PLUGIN_ID_VAL}"
      MACOSX_BUNDLE_BUNDLE_VERSION "${DUNA_VERSION_NUM_VAL}"
      MACOSX_BUNDLE_SHORT_VERSION_STRING "${DUNA_VERSION_STR_VAL}"
    )
  else()
    set_target_properties(WDFPhase90_clap PROPERTIES
      PREFIX ""
      SUFFIX ".clap"
      OUTPUT_NAME "${DUNA_PRODUCT_NAME_VAL}"
    )
  endif()
endif()

if(WDF_BUILD_HOST_TEST)
  find_package(Threads REQUIRED)

  add_executable(wdf_phase90_clap_host_test
    ${CMAKE_CURRENT_SOURCE_DIR}/wdf_phase90_clap_host_test.cpp
  )
  target_compile_definitions(wdf_phase90_clap_host_test PRIVATE ${DUNA_VERSION_DEFS})
  target_include_directories(wdf_phase90_clap_host_test
    PRIVATE
      ${CMAKE_CURRENT_SOURCE_DIR}/../cpp
      ${CMAKE_CURRENT_SOURCE_DIR}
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

  add_executable(duna_m6_stress_test
    ${CMAKE_CURRENT_SOURCE_DIR}/duna_m6_stress_test.cpp
  )
  target_compile_definitions(duna_m6_stress_test PRIVATE ${DUNA_VERSION_DEFS})
  target_include_directories(duna_m6_stress_test
    PRIVATE
      ${CMAKE_CURRENT_SOURCE_DIR}/../cpp
      ${CMAKE_CURRENT_SOURCE_DIR}
  )
  target_link_libraries(duna_m6_stress_test PRIVATE clap Threads::Threads)
  if(UNIX AND NOT APPLE)
    target_link_libraries(duna_m6_stress_test PRIVATE dl)
  endif()
  if(MSVC)
    target_compile_options(duna_m6_stress_test PRIVATE /W4 /O2 /D_CRT_SECURE_NO_WARNINGS)
  else()
    target_compile_options(duna_m6_stress_test PRIVATE -Wall -Wextra -Werror -O3)
  endif()

  add_executable(duna_m6_benchmark
    ${CMAKE_CURRENT_SOURCE_DIR}/duna_m6_benchmark.cpp
  )
  target_compile_definitions(duna_m6_benchmark PRIVATE ${DUNA_VERSION_DEFS})
  target_include_directories(duna_m6_benchmark
    PRIVATE
      ${CMAKE_CURRENT_SOURCE_DIR}/../cpp
      ${CMAKE_CURRENT_SOURCE_DIR}
  )
  target_link_libraries(duna_m6_benchmark PRIVATE clap)
  if(UNIX AND NOT APPLE)
    target_link_libraries(duna_m6_benchmark PRIVATE dl)
  endif()
  if(MSVC)
    target_compile_options(duna_m6_benchmark PRIVATE /W4 /O2 /D_CRT_SECURE_NO_WARNINGS)
  else()
    target_compile_options(duna_m6_benchmark PRIVATE -Wall -Wextra -Werror -O3)
  endif()
endif()
