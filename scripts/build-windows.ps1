# Run from a PowerShell session with Rust, Node.js and the linker on PATH, after npm ci.
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne 'Win32NT') { throw 'Windows required' }
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
  function Confirm-PortBuildStep([string]$Step) {
    if ($LASTEXITCODE -ne 0) { throw "$Step failed" }
  }
  $version = (Get-Content -Raw -LiteralPath package.json | ConvertFrom-Json).version
  if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Bad version' }
  if (!(rustc -vV | Select-String 'host: x86_64-pc-windows-')) { throw 'Expected an x64 Windows toolchain' }
  node node_modules/vite/bin/vite.js build
  Confirm-PortBuildStep 'Vite'
  cargo test --locked --release --manifest-path src-tauri/Cargo.toml
  Confirm-PortBuildStep 'Rust tests'
  cargo test --locked --release --manifest-path src-tauri/Cargo.toml -- native_window --ignored
  Confirm-PortBuildStep 'WebView2 test'
  node tests/ui.cjs
  Confirm-PortBuildStep 'UI tests'
  cargo build --locked --release --manifest-path src-tauri/Cargo.toml
  Confirm-PortBuildStep 'Rust build'
  node node_modules/@tauri-apps/cli/tauri.js bundle --ci --bundles nsis
  Confirm-PortBuildStep 'NSIS'
  $base = "LTV-Port-$version-windows-x64"
  $output = New-Item -ItemType Directory -Force -Path release
  $target = Join-Path $PWD 'src-tauri/target/release'
  $setup = Join-Path $output.FullName "$base-setup.exe"
  $archive = Join-Path $output.FullName "$base.zip"
  $exe = Join-Path $target 'ltv-port.exe'
  $files = @($exe, (Join-Path $PWD 'docs/WINDOWS.txt'))
  if ((rustc -vV | Select-String 'windows-gnu')) { $files += Join-Path $target 'WebView2Loader.dll' }
  $license = Join-Path $output.FullName 'THIRD-PARTY.txt'
  $notices = foreach ($source in @('docs/design/Exo2-OFL.txt','docs/design/Lucide-LICENSE.txt','node_modules/@xterm/xterm/LICENSE','node_modules/@xterm/addon-fit/LICENSE','node_modules/@xterm/addon-search/LICENSE','node_modules/@tauri-apps/api/LICENSE-MIT')) {
    $source
    Get-Content -Raw -Encoding utf8 -LiteralPath $source
  }
  $notices | Set-Content -Encoding utf8 -LiteralPath $license
  $files += $license
  Copy-Item -LiteralPath (Join-Path $target "bundle/nsis/LTV Port_$($version)_x64-setup.exe") -Destination $setup -Force
  Compress-Archive -LiteralPath $files -DestinationPath $archive -Force
  $sums = foreach ($artifact in @($archive,$setup)) {
    $digest = Get-FileHash -LiteralPath $artifact -Algorithm SHA256
    '{0}  {1}' -f $digest.Hash.ToLowerInvariant(),(Split-Path -Leaf $artifact)
  }
  $sums | Set-Content -Encoding ascii -LiteralPath (Join-Path $output.FullName 'SHA256SUMS.txt')
  $sums
} finally {
  Pop-Location
}