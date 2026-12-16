# docker-stm32-cmake

[![Build](https://img.shields.io/github/actions/workflow/status/uoohyo/docker-stm32-cmake/build-all-versions.yml?branch=main&style=flat-square&logo=github-actions&label=build)](https://github.com/uoohyo/docker-stm32-cmake/actions/workflows/build-all-versions.yml)
[![Docker Pulls](https://img.shields.io/docker/pulls/uoohyo/stm32-cmake?style=flat-square&logo=docker)](https://hub.docker.com/r/uoohyo/stm32-cmake)
[![Docker Image Size](https://img.shields.io/docker/image-size/uoohyo/stm32-cmake/latest?style=flat-square&logo=docker)](https://hub.docker.com/r/uoohyo/stm32-cmake)
[![Docker Image Version](https://img.shields.io/docker/v/uoohyo/stm32-cmake?style=flat-square&logo=docker&label=version)](https://hub.docker.com/r/uoohyo/stm32-cmake)
[![GitHub Stars](https://img.shields.io/github/stars/uoohyo/docker-stm32-cmake?style=flat-square&logo=github)](https://github.com/uoohyo/docker-stm32-cmake/stargazers)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](https://opensource.org/licenses/MIT)

<!-- markdownlint-disable MD033 -->
<table>
  <tr>
    <td><img src="./.github/docker-stm32-cmake.png" width="256" height="256" alt="docker-stm32-cmake" /></td>
    <td valign="top">
      <b>STM32CubeCLT Version Build Status</b>
      <table>
        <tr><th>Version</th><th>Status</th></tr>
<!-- VERSION_TABLE_START -->
<tr><td>v1.23.0</td><td><a href="https://hub.docker.com/r/uoohyo/stm32-cmake/tags?name=1.23.0"><img src="https://img.shields.io/badge/available-2496ED?style=flat-square&logo=docker&logoColor=white" alt="available" /></a></td></tr>
<tr><td>v1.21.0</td><td><a href="https://hub.docker.com/r/uoohyo/stm32-cmake/tags?name=1.21.0"><img src="https://img.shields.io/badge/available-2496ED?style=flat-square&logo=docker&logoColor=white" alt="available" /></a></td></tr>
<tr><td>v1.20.0</td><td><a href="https://hub.docker.com/r/uoohyo/stm32-cmake/tags?name=1.20.0"><img src="https://img.shields.io/badge/available-2496ED?style=flat-square&logo=docker&logoColor=white" alt="available" /></a></td></tr>
<tr><td>v1.19.0</td><td><a href="https://hub.docker.com/r/uoohyo/stm32-cmake/tags?name=1.19.0"><img src="https://img.shields.io/badge/available-2496ED?style=flat-square&logo=docker&logoColor=white" alt="available" /></a></td></tr>
<tr><td>v1.18.0</td><td><a href="https://hub.docker.com/r/uoohyo/stm32-cmake/tags?name=1.18.0"><img src="https://img.shields.io/badge/available-2496ED?style=flat-square&logo=docker&logoColor=white" alt="available" /></a></td></tr>
<tr><td>v1.17.0</td><td><a href="https://hub.docker.com/r/uoohyo/stm32-cmake/tags?name=1.17.0"><img src="https://img.shields.io/badge/available-2496ED?style=flat-square&logo=docker&logoColor=white" alt="available" /></a></td></tr>
<!-- VERSION_TABLE_END -->
        <tr><td colspan="2" align="center"><a href="docs/versions.md"><b>📋 See all versions →</b></a></td></tr>
      </table>
    </td>
  </tr>
</table>
<!-- markdownlint-enable MD033 -->

A Docker image providing a headless CI/CD environment for [STM32CubeCLT](https://www.st.com/en/development-tools/stm32cubeclt.html) (STMicroelectronics Command Line Tools). Each image ships with STM32CubeCLT pre-installed — ready to use immediately with **no runtime installation required**.

> **Note:** STM32CubeCLT is fully installed during the Docker build process. The container starts instantly with all tools ready to use.

## Usage

Once the container is running, use CLI commands to build and program your STM32 projects.

**Build with CMake:**

    docker run -it -v $(pwd):/workspace uoohyo/stm32-cmake:latest bash -c "
      cd /workspace/your-project
      mkdir -p build && cd build
      cmake .. -G Ninja
      ninja
    "

**Compile with Make:**

    docker run -it -v $(pwd):/workspace uoohyo/stm32-cmake:latest bash -c "
      cd /workspace/your-project
      make
    "

**Generate code with STM32CubeMX:**

    docker run -it -v $(pwd):/workspace uoohyo/stm32-cmake:latest bash -c "
      cd /workspace
      STM32CubeMX -q your-project.ioc
    "

**Program STM32 device:**

    docker run -it --privileged -v /dev/bus/usb:/dev/bus/usb \
      -v $(pwd):/workspace uoohyo/stm32-cmake:latest bash -c "
      STM32_Programmer_CLI -c port=SWD -w firmware.hex -v -rst
    "

## Quick Start

Pull a version-specific image from Docker Hub:

    docker pull uoohyo/stm32-cmake:1.16.0

Or use the latest:

    docker pull uoohyo/stm32-cmake:latest

Run the container:

    docker run -it -v $(pwd):/workspace uoohyo/stm32-cmake:1.16.0

See [docs/versions.md](docs/versions.md) for all available versions.

## Building Locally

This project uses a two-step build process where the STM32CubeCLT installer is downloaded by GitHub Actions before Docker build.

For local builds, you need to download the installer manually:

1. Download STM32CubeCLT from [st.com](https://www.st.com/en/development-tools/stm32cubeclt.html) (requires free ST account)
2. Place the `.zip` file in `cubeclt_download/` directory
3. Build the image:

       mkdir -p cubeclt_download
       # Place your downloaded .zip file in cubeclt_download/
       docker build --build-arg CUBECLT_VERSION="1.16.0" -t stm32-cmake:local .

## Building a New STM32CubeCLT Version in CI

The automatic downloader runs on a dedicated macOS runner labeled `st-safari`, using Safari's isolated MCP automation session and repository secrets `ST_USERNAME` and `ST_PASSWORD`. It follows ST's advertised product SSO route and lets the official frontend resolve encrypted installer links. It never copies a personal browser profile or reconstructs session URLs.

Runner prerequisites:
- Safari with `/usr/bin/safaridriver --mcp` support (verified with Safari 27.2).
- Safari Settings → Developer → **Allow remote automation and external agents** enabled.
- A logged-in GUI session available to the runner. Its LaunchAgent must inherit that session (`SessionCreate=false`).
- Downloads folder access allowed for the runner's Node executable.
- Safari Settings → General → **Open “safe” files after downloading** disabled, so the ZIP remains available for verification.

Only one installer downloads at a time. The downloader validates the requested Linux version and official download target, checks ZIP integrity, and copies it into the build artifact directory without overwriting existing files. It then removes only its own completed download. A pre-existing file with the same name is preserved and stops the download; move it to the optional cache or another directory before retrying. Consent, account verification, rejected authentication, or a changed download target stops the job without automatic login retries.

If automatic ST authentication or downloading fails, an optional fallback is to obtain the Linux x86_64 ZIP **through ST's official site with an authorized account** and cache it on your trusted self-hosted GitHub Actions runner. The 1.22.0 filename is illustrative; check the version table for published image availability.

1. In repository **Settings → Secrets and variables → Actions → Variables**, set `CUBECLT_INSTALLER_CACHE_DIR` to an absolute directory on the self-hosted runner, for example `/srv/st-installers`. This directory must be accessible to the runner user.
2. Place the official file at `/srv/st-installers/1.22.0/stm32cubeclt_1.22.0-Lin-x86_64.sh.zip` (replace the root and version as needed).
3. Confirm that `unzip -t /srv/st-installers/1.22.0/stm32cubeclt_1.22.0-Lin-x86_64.sh.zip` succeeds.
4. Manually run **Build All STM32CubeCLT Versions** from GitHub Actions. Use `versions` for the desired version if needed. The installer is copied from the trusted cache, and then the existing Docker build and tests run.

The cache file is not committed to Git. During the build, the existing workflow uploads the installer as a short-lived GitHub Actions artifact for the Docker build job, so check who can access Actions artifacts and whether this transfer is permitted by the ST license. **Review the ST license and redistribution terms before publishing binaries or Docker images.** The automatic ST account downloader remains a fallback if the cache is unavailable, but access may fail when ST changes its web authentication process.

The weekly version-check workflow automatically builds missing Linux versions and publishes only images that pass their tests. `ST_AUTO_BUILD_NEW_VERSIONS` is no longer used. Authentication or installer-supply failures remain visible and do not create downstream Action releases.

## Included Tools

| Component               | Description                                    |
| ----------------------- | ---------------------------------------------- |
| **STM32CubeMX**         | STM32 initialization code generator            |
| **STM32CubeProgrammer** | STM32 programming and debugging tool           |
| **GNU ARM Toolchain**   | arm-none-eabi-gcc for ARM Cortex-M compilation |
| **CMake**               | Build system generator                         |
| **Ninja**               | Fast build system                              |
| **Git**                 | Version control                                |

## CI/CD Integration

**GitHub Actions:**

    name: Build STM32 Firmware
    on: [push]
    jobs:
      build:
        runs-on: ubuntu-latest
        container:
          image: uoohyo/stm32-cmake:latest
        steps:
          - uses: actions/checkout@v4
          - name: Build
            run: |
              mkdir -p build && cd build
              cmake .. -G Ninja && ninja

**GitLab CI:**

    build:
      image: uoohyo/stm32-cmake:latest
      script:
        - mkdir -p build && cd build
        - cmake .. -G Ninja && ninja

## Automatic release propagation

New downloadable versions are built and tested before automatic publication. A failed installer download or smoke test prevents that version from being published. Existing image tags require an explicit selected rebuild (`force_rebuild` or `existing_versions_only`); discovery does not overwrite them.

After discovery or a build finishes, registry verification updates this README and `docs/versions.md`, including versions that are discovered but not published. The same generated README is published to [Docker Hub](https://hub.docker.com/r/uoohyo/stm32-cmake). `available` means the version exists in the registry; it does not mean downstream sample verification passed.

The documentation workflow dispatches [action-stm32-cmake](https://github.com/uoohyo/action-stm32-cmake), which reconciles full-version tags, Releases and aliases, then dispatches [action-stm32-cmake-sample](https://github.com/uoohyo/action-stm32-cmake-sample). The sample repository prepares missing version workflows, runs Debug and Release for each changed Action/image/sample revision, and updates its result table when a test finishes. Repeated notifications reuse the existing validation run. Failed validation is retried explicitly from its run page; it is never converted to success by a documentation update.

Required repository secrets: `DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN` with Docker Hub description-write access, and `PAT_TOKEN` with Contents write access to the downstream Action repository. The Action repository needs `PAT_TOKEN` for its sample repository; sample workflow publication additionally requires Workflows write access. Missing credentials fail the affected synchronization stage. Daily documentation reconciliation and the existing downstream schedules provide recovery after a missed event; manual workflow dispatch retries immediately.

Image publication, Docker Hub description update, Action release and sample verification are separate outcomes. Follow the linked run in each repository instead of treating one upstream green check as end-to-end completion. Publication receipts retain source revisions and image digests. [Release verification](docs/release-verification.md) describes selected rebuilds and rollback evidence.

## License

[MIT License](./LICENSE)

Copyright (c) 2026 [uoohyo](https://github.com/uoohyo)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

`PAT_TOKEN` also needs Actions write access to this Docker repository: new-version builds use it so their completion emits the downstream documentation event.
