param([switch]$Diagnostics)

$ErrorActionPreference = 'Stop'

function Write-ProtocolMessage {
    param([hashtable]$Message)
    [Console]::Out.WriteLine(($Message | ConvertTo-Json -Compress))
    [Console]::Out.Flush()
}

function Close-PlayerRecord {
    param($Record)
    try { $Record.Player.Stop() } catch {}
    try { $Record.Player.Close() } catch {}
}

try {
    Add-Type -AssemblyName PresentationCore
} catch {
    Write-ProtocolMessage @{ type = 'error'; message = "PresentationCore unavailable: $($_.Exception.Message)" }
    exit 1
}

$assets = @{}
$players = [System.Collections.ArrayList]::new()
$nonRetriggerUntil = @{}
$masterGain = 1.0
$muted = $false
$maxPlayers = 32

Write-ProtocolMessage @{ type = 'ready' }

try {
    while ($null -ne ($line = [Console]::In.ReadLine())) {
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        try {
            $command = $line | ConvertFrom-Json
            switch ($command.type) {
                'assets' {
                    $assets = @{}
                    foreach ($sound in $command.sounds) {
                        $assets[[string]$sound.id] = [string]$sound.path
                    }
                }
                'upsertAssets' {
                    foreach ($sound in $command.sounds) {
                        $assets[[string]$sound.id] = [string]$sound.path
                    }
                }
                'setMasterGain' {
                    $masterGain = [Math]::Max(0.0, [double]$command.gain)
                }
                'setMuted' {
                    $muted = [bool]$command.muted
                }
                'play' {
                    if ($muted) { continue }
                    $id = [string]$command.id
                    $group = [string]$command.group
                    if ([string]::IsNullOrWhiteSpace($group)) { continue }
                    $path = $assets[$id]
                    if ([string]::IsNullOrWhiteSpace($path)) { continue }

                    $now = [DateTime]::UtcNow
                    for ($i = $players.Count - 1; $i -ge 0; $i--) {
                        if (($now - $players[$i].StartedAt).TotalSeconds -ge 3) {
                            Close-PlayerRecord $players[$i]
                            $players.RemoveAt($i)
                        }
                    }
                    if (-not [bool]$command.retrigger) {
                        $hasActiveGroup = $false
                        foreach ($record in $players) {
                            if ($record.Group -eq $group) {
                                $hasActiveGroup = $true
                                break
                            }
                        }
                        if ($hasActiveGroup) { continue }
                        if ($nonRetriggerUntil.ContainsKey($group)) {
                            if ($now -lt $nonRetriggerUntil[$group]) { continue }
                            $nonRetriggerUntil.Remove($group)
                        }
                    } else {
                        for ($i = $players.Count - 1; $i -ge 0; $i--) {
                            if ($players[$i].Group -eq $group) {
                                Close-PlayerRecord $players[$i]
                                $players.RemoveAt($i)
                            }
                        }
                    }
                    while ($players.Count -ge $maxPlayers) {
                        Close-PlayerRecord $players[0]
                        $players.RemoveAt(0)
                    }

                    $player = [System.Windows.Media.MediaPlayer]::new()
                    try {
                        $player.Open([Uri]::new($path))
                        $volume = $masterGain * [double]$command.gain
                        $player.Volume = [Math]::Min(1.0, [Math]::Max(0.0, $volume))
                        $rate = [double]$command.playbackRate
                        $player.SpeedRatio = [Math]::Min(2.0, [Math]::Max(0.5, $rate))
                        $player.Play()
                        [void]$players.Add([pscustomobject]@{
                            Id = $id
                            Player = $player
                            StartedAt = $now
                            Group = $group
                        })
                        if (-not [bool]$command.retrigger) {
                            $nonRetriggerUntil[$group] = $now.AddSeconds(1)
                        }
                    } catch {
                        try { $player.Close() } catch {}
                        throw
                    }
                }
                'inspect' {
                    if (-not $Diagnostics) { continue }
                    $group = [string]$command.group
                    $record = $null
                    for ($i = $players.Count - 1; $i -ge 0; $i--) {
                        if ($players[$i].Group -eq $group) {
                            $record = $players[$i]
                            break
                        }
                    }
                    if ($null -eq $record) {
                        Write-ProtocolMessage @{
                            type = 'playbackState'; group = $group; assetId = $null
                            mediaOpen = $false; positionMs = 0
                        }
                        continue
                    }
                    Write-ProtocolMessage @{
                        type = 'playbackState'
                        group = $group
                        assetId = [string]$record.Id
                        mediaOpen = [bool]$record.Player.NaturalDuration.HasTimeSpan
                        positionMs = [Math]::Round($record.Player.Position.TotalMilliseconds, 3)
                    }
                }
                'stop' {
                    break
                }
            }
            if ($command.type -eq 'stop') { break }
        } catch {
            Write-ProtocolMessage @{ type = 'error'; message = $_.Exception.Message }
        }
    }
} finally {
    foreach ($record in $players) { Close-PlayerRecord $record }
}
