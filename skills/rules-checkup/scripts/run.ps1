# Windows launcher. Use Node 22+, or a compatible Mira runtime.
$scriptPath = Join-Path $PSScriptRoot 'checkup.mjs'
$probe = 'process.exit(parseInt(process.versions.node, 10) < 22 || typeof WebSocket !== typeof Function ? 1 : 0)'
$node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if ($node) {
    & $node.Source -e $probe 2>$null
    if ($LASTEXITCODE -eq 0) {
        & $node.Source $scriptPath @args
        exit $LASTEXITCODE
    }
}

$mira = Get-Command Mira.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$roots = @($env:LOCALAPPDATA, $env:ProgramFiles, ${env:ProgramFiles(x86)})
$candidates = @($env:MIRASIM_RUNTIME, $mira.Source)
if ($env:LOCALAPPDATA) {
    $candidates += (Join-Path $env:LOCALAPPDATA 'Programs\Mira\Mira.exe')
}
foreach ($root in $roots) {
    if ($root) { $candidates += (Join-Path $root 'Mira\Mira.exe') }
}

$previous = $env:ELECTRON_RUN_AS_NODE
$env:ELECTRON_RUN_AS_NODE = '1'
try {
    foreach ($runtime in $candidates) {
        if (!$runtime -or !(Test-Path -LiteralPath $runtime -PathType Leaf)) { continue }
        # Piping waits for the GUI executable and keeps the JSON output on stdout.
        & $runtime -e $probe 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) {
            & $runtime $scriptPath @args | Write-Output
            exit $LASTEXITCODE
        }
    }
    [Console]::Error.WriteLine('Rules Checkup needs Node 22+ or a compatible Mira runtime. Set MIRASIM_RUNTIME to Mira.exe for a custom install.')
    exit 69
} finally {
    $env:ELECTRON_RUN_AS_NODE = $previous
}
