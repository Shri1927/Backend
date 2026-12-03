# Relocate existing tasks without changing their triggers, settings, or principal.
[CmdletBinding(SupportsShouldProcess)]
param()
$ErrorActionPreference = 'Stop'
$schedulerRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$python = Join-Path $schedulerRoot '.venv\Scripts\pythonw.exe'
if (-not (Test-Path -LiteralPath $python)) { throw 'The scheduler virtual environment is missing.' }
$factsheets = Join-Path $schedulerRoot 'SIF'
$actions = @{
    'SIF Factsheet Monitor' = New-ScheduledTaskAction -Execute $python -WorkingDirectory $factsheets -Argument (
        '"{0}" --once --config "{1}" --output-dir "{2}"' -f
        (Join-Path $factsheets 'monitor.py'), (Join-Path $factsheets 'official_sources.json'), (Join-Path $factsheets 'output'))
    'SIF NAV Sync' = New-ScheduledTaskAction -Execute $python -WorkingDirectory $schedulerRoot -Argument (
        '"{0}"' -f (Join-Path $schedulerRoot 'scripts\run_nav_sync.py'))
}
foreach ($name in $actions.Keys) {
    $task = Get-ScheduledTask -TaskName $name
    if ($PSCmdlet.ShouldProcess($name, 'Update executable and working directory to Schedular')) {
        Set-ScheduledTask -TaskName $name -TaskPath $task.TaskPath -Action $actions[$name] | Out-Null
    }
}
Get-ScheduledTask -TaskName 'SIF Factsheet Monitor', 'SIF NAV Sync' |
    Select-Object TaskName, State, @{Name='Executable'; Expression={$_.Actions.Execute}},
        @{Name='WorkingDirectory'; Expression={$_.Actions.WorkingDirectory}}
