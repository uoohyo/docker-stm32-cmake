# Official ST installer download

The macOS installer job uses `/usr/bin/safaridriver --mcp` in an isolated automation session. Public version discovery continues to use Chromium on hosted runners. The installer job needs no npm browser installation.

## Authentication and download

1. Read ST's [version metadata](https://www.st.com/content/st_com/en/products/development-tools/software-development-tools/stm32-software-development-tools/stm32-ides/stm32cubeclt.sw-versions-nli.html) and select the requested Linux version's advertised CAS entry.
2. Follow that entry in the same session. Validate the current official origin, POST form action, and all submitter overrides before each credential input and submission.
3. Submit once and wait for ST's product-page continuation. Visible consent, account verification, challenges, or rejected authentication stop the job; there is no automatic acceptance or login retry.
4. Observe the official download endpoint in Safari's network summary, tabs, iframe sources, or ST's retained `download.start` event. Plain metadata must match the exact installer resource. Encrypted metadata must resolve to the requested Linux version's official ZIP path. The `STM32CubeCLT-Lnx` product namespace may include a version suffix such as `-v1-23-0`; that suffix, the resource directory, and the ZIP filename must all match the requested version. Session parameters are neither reconstructed nor printed.
5. Wait for the new ZIP in Downloads. Validate the file type, size, and `unzip -t` result before copying it exclusively into `OUTPUT_DIR`. Remove only that new source file after successful transfer. Preserve pre-existing files and failed transfers for inspection.

The browser session remains alive during the download and only its isolated tabs are closed afterward. Logs contain fixed route classifications, response status, filename, and byte count; they exclude credentials, cookies, request bodies, and session-bearing URLs. Safari MCP observes download requests; it does not intercept or cancel HTTP requests. A mismatched observed target is rejected before any installer artifact is accepted.

## Runner and validation

See the [README](../../README.md#building-a-new-stm32cubeclt-version-in-ci) for GUI session, Safari automation, Downloads permission, and ZIP retention prerequisites. The native automation path was verified with Safari 27.2.

`node --test tests/test_download_links.cjs tests/test_safari_installer.cjs` checks the URL/form trust boundary and archive handoff with local fixtures. Synthetic tests do not establish vendor access. A selected-version Actions run must verify real authentication, exact target selection, archive integrity, artifact transfer, Linux image build, and tool smoke tests. Registry publication and downstream Action/sample builds require separate successful results.
