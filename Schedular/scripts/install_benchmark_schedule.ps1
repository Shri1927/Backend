[CmdletBinding(SupportsShouldProcess)]
param(
    [string]$TaskName = 'SIF Benchmark Sync',
    [string]$PythonPath
)
$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$runner = Join-Path $PSScriptRoot 'run_benchmark_sync.py'
if (-not $PythonPath) { $PythonPath = Join-Path $projectRoot '.venv\Scripts\python.exe' }
$PythonPath = (Resolve-Path -LiteralPath $PythonPath).Path
if (-not (Test-Path -LiteralPath $runner)) { throw 'run_benchmark_sync.py is missing.' }
if (-not (Test-Path -LiteralPath (Join-Path $projectRoot '.env'))) { throw 'Schedular/.env is missing.' }
& $PythonPath -c 'import psycopg, requests, dotenv, tzdata'
if ($LASTEXITCODE -ne 0) { throw 'Benchmark worker dependencies are missing.' }
$windowlessPython = Join-Path (Split-Path -Parent $PythonPath) 'pythonw.exe'
if (Test-Path -LiteralPath $windowlessPython) { $PythonPath = $windowlessPython }
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute $PythonPath -Argument ('"{0}"' -f $runner) -WorkingDirectory $projectRoot
$ist = [System.TimeZoneInfo]::FindSystemTimeZoneById('India Standard Time')
$todayIst = [System.TimeZoneInfo]::ConvertTime([DateTimeOffset]::UtcNow, $ist).ToString('yyyy-MM-dd')
$trigger = New-ScheduledTaskTrigger -Daily -At '21:30:00'
$trigger.StartBoundary = "${todayIst}T21:30:00+05:30"
$principal = New-ScheduledTaskPrincipal -UserId $identity -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 60) -RestartCount 2 -RestartInterval (New-TimeSpan -Minutes 5)
$description = 'Refresh official NSE/BSE benchmark closes daily at 21:30 IST. Catch up missed dates and write only changed prices.'
$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existing -and $existing.Description -notlike 'Refresh official NSE/BSE benchmark closes*') {
    throw "An unrelated task named '$TaskName' already exists. Choose a different -TaskName."
}
if ($PSCmdlet.ShouldProcess($TaskName, 'Register daily benchmark refresh at 21:30 IST')) {
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description $description -Force | Out-Null
    Get-ScheduledTask -TaskName $TaskName | Select-Object TaskName, State, Description
    Get-ScheduledTaskInfo -TaskName $TaskName | Select-Object NextRunTime, LastTaskResult
}
