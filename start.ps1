param([switch]$NoOpen)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$taskUsageExitCode = 0
$taskUsageLock = $null
$taskUsageLockHeld = $false
$taskUsageData = Join-Path $PSScriptRoot 'data'
$taskUsageInstancePath = Join-Path $taskUsageData 'server-instance.json'

function Find-UsageDashboard {
    try {
        $taskUsageInstance = Get-Content -LiteralPath $taskUsageInstancePath -Raw | ConvertFrom-Json
        $taskUsagePort = 0
        if (-not [int]::TryParse([string]$taskUsageInstance.port, [ref]$taskUsagePort) -or $taskUsagePort -lt 1 -or $taskUsagePort -gt 65535) { return $null }
        if (-not $taskUsageInstance.instanceId -or -not (Get-Process -Id $taskUsageInstance.pid -ErrorAction SilentlyContinue)) { return $null }
        $taskUsageUrl = 'http://127.0.0.1:' + $taskUsagePort
        $taskUsageHealth = Invoke-RestMethod -UseBasicParsing -Uri ($taskUsageUrl + '/api/health') -MaximumRedirection 0 -TimeoutSec 8
        if ($taskUsageHealth.app -eq 'codex-local-usage-v1' -and $taskUsageHealth.pid -eq $taskUsageInstance.pid -and $taskUsageHealth.instanceId -ceq $taskUsageInstance.instanceId) { return $taskUsageUrl }
    } catch { }
    return $null
}

try {
    Write-Host 'Token Pulse - Local Usage Dashboard' -ForegroundColor Green
    Write-Host 'Checking background service...'
    # Serialize double-clicks so only one launcher starts a background server.
    $taskUsageLock = [System.Threading.Mutex]::new($false, 'Local\CodexLocalUsageLauncher8765')
    try { $taskUsageLockHeld = $taskUsageLock.WaitOne(20000) }
    catch [System.Threading.AbandonedMutexException] { $taskUsageLockHeld = $true }
    if (-not $taskUsageLockHeld) { throw 'Another launcher window is still initializing. Please try again in a moment.' }

    $taskUsageAddress = Find-UsageDashboard
    if ($taskUsageAddress) {
        Write-Host 'Status: Background service is already running; reusing existing instance.' -ForegroundColor Green
    } else {
        $taskUsageNodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
        $taskUsageNode = if ($taskUsageNodeCommand) { $taskUsageNodeCommand.Source } else { Join-Path $env:ProgramFiles 'nodejs\node.exe' }
        if (-not (Test-Path -LiteralPath $taskUsageNode)) { throw 'Node.js not found. Please install Node.js 22.13 or newer.' }
        $taskUsageScript = Join-Path $PSScriptRoot 'dashboard.cjs'
        if (-not (Test-Path -LiteralPath $taskUsageScript)) { throw 'Missing dashboard.cjs. Please ensure the complete Token Pulse source files are extracted.' }
        New-Item -ItemType Directory -Path $taskUsageData -Force | Out-Null
        $taskUsageOutput = Join-Path $taskUsageData 'server.log'
        $taskUsageErrors = Join-Path $taskUsageData 'server-error.log'
        # A separate hidden process keeps running after this launcher closes.
        $taskUsageProcess = Start-Process -FilePath $taskUsageNode -ArgumentList @('--disable-warning=ExperimentalWarning', ('"' + $taskUsageScript + '"')) -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardOutput $taskUsageOutput -RedirectStandardError $taskUsageErrors -PassThru
        $taskUsageTimer = [System.Diagnostics.Stopwatch]::StartNew()
        do {
            $taskUsageAddress = Find-UsageDashboard
            if ($taskUsageAddress) { break }
            $taskUsageProcess.Refresh()
            if ($taskUsageProcess.HasExited -and $taskUsageProcess.ExitCode -ne 0) {
                $taskUsageDetails = Get-Content -LiteralPath $taskUsageErrors -Tail 8 -ErrorAction SilentlyContinue
                throw ('Background service failed to start.' + [Environment]::NewLine + ($taskUsageDetails -join [Environment]::NewLine))
            }
            Start-Sleep -Milliseconds 250
        } while ($taskUsageTimer.Elapsed.TotalSeconds -lt 20)
        if (-not $taskUsageAddress) { throw ('Background service did not become ready. Check: ' + $taskUsageErrors) }
        Write-Host ('Status: Background service started (PID ' + $taskUsageProcess.Id + ')') -ForegroundColor Green
    }
    Write-Host ''
    Write-Host ('URL: ' + $taskUsageAddress + '/') -ForegroundColor Cyan
    Write-Host 'Background tracking and snapshot persistence will continue after closing this window.'
    Write-Host 'To stop the background service, click "Stop Server" in the bottom-right corner of the web page.'
    if (-not $NoOpen) {
        try { Start-Process -FilePath ($taskUsageAddress + '/') }
        catch { Write-Host 'Could not open browser automatically. Please copy and open the URL above manually.' -ForegroundColor Yellow }
    }
} catch {
    Write-Host ('Startup failed: ' + $_.Exception.Message) -ForegroundColor Red
    $taskUsageExitCode = 1
} finally {
    if ($taskUsageLockHeld) { $taskUsageLock.ReleaseMutex() }
    if ($taskUsageLock) { $taskUsageLock.Dispose() }
}
exit $taskUsageExitCode
