param([string]$CmdFile = "")

# Persistent Windows SMTC (Spotify / Brave / Stremio / Media) + Fullscreen Detector Bridge
# Communicates via single-line JSON over stdout and command file polling (no stdin pipe blocking).

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

Add-Type -AssemblyName System.Runtime.WindowsRuntime

Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;

public static class Win32Helper {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
    public struct MONITORINFO {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }

    const int GWL_STYLE = -16;
    const uint WS_CAPTION = 0x00C00000;
    const byte VK_MEDIA_PLAY_PAUSE = 0xB3;
    const byte VK_MEDIA_NEXT_TRACK = 0xB0;
    const byte VK_MEDIA_PREV_TRACK = 0xB1;
    const uint KEYEVENTF_KEYUP = 0x0002;

    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);
    [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);
    [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
    [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

    public static void SendMediaKey(string cmd) {
        byte vk = VK_MEDIA_PLAY_PAUSE;
        if (cmd == "next") vk = VK_MEDIA_NEXT_TRACK;
        else if (cmd == "prev") vk = VK_MEDIA_PREV_TRACK;
        keybd_event(vk, 0, 0, UIntPtr.Zero);
        keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }

    public static bool IsForegroundFullscreen() {
        IntPtr hwnd = GetForegroundWindow();
        if (hwnd == IntPtr.Zero) return false;

        StringBuilder cls = new StringBuilder(256);
        GetClassName(hwnd, cls, 256);
        string className = cls.ToString();
        if (className == "Progman" || className == "WorkerW" || className == "Shell_TrayWnd" || className == "Shell_SecondaryTrayWnd") {
            return false;
        }

        // Ignore normal maximized windows with a titlebar/caption
        int style = GetWindowLong(hwnd, GWL_STYLE);
        if ((style & WS_CAPTION) == WS_CAPTION) {
            return false;
        }

        RECT rect;
        if (!GetWindowRect(hwnd, out rect)) return false;

        IntPtr monitor = MonitorFromWindow(hwnd, 2);
        MONITORINFO mi = new MONITORINFO();
        mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
        if (!GetMonitorInfo(monitor, ref mi)) return false;

        if ((mi.dwFlags & 1) == 0) return false;

        int winW = rect.Right - rect.Left;
        int winH = rect.Bottom - rect.Top;
        int monW = mi.rcMonitor.Right - mi.rcMonitor.Left;
        int monH = mi.rcMonitor.Bottom - mi.rcMonitor.Top;

        return (rect.Left <= mi.rcMonitor.Left && rect.Top <= mi.rcMonitor.Top && winW >= monW && winH >= monH);
    }
}
"@

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and
    $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRT($WinRtTask, $ResultType) {
    if ($null -eq $WinRtTask) { return $null }
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
}

[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime] | Out-Null

$mgr = Await-WinRT ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])

function Get-PrettyAppName([string]$appId) {
    if ([string]::IsNullOrWhiteSpace($appId)) { return "Media" }
    $lower = $appId.ToLower()
    if ($lower -like "*spotify*") { return "Spotify" }
    if ($lower -like "*brave*") { return "Brave" }
    if ($lower -like "*stremio*") { return "Stremio" }
    if ($lower -like "*chrome*") { return "Chrome" }
    if ($lower -like "*msedge*" -or $lower -like "*edge*") { return "Edge" }
    if ($lower -like "*firefox*") { return "Firefox" }
    if ($lower -like "*apple*" -or $lower -like "*music*") { return "Apple Music" }
    if ($lower -like "*vlc*") { return "VLC" }
    if ($lower -like "*tidal*") { return "TIDAL" }
    $parts = $appId -split '!'
    $name = $parts[-1] -replace '\.exe$', ''
    if ($name.Length -gt 18) { return $name.Substring(0, 18) }
    return $name
}

$selectedSourceId = ""
$lastPayload = ""

function Get-StremioWindowFallback {
    try {
        $procs = Get-Process -Name "stremio*" -ErrorAction SilentlyContinue | Where-Object { -not [string]::IsNullOrWhiteSpace($_.MainWindowTitle) }
        if ($procs) {
            $p = $procs[0]
            $rawTitle = $p.MainWindowTitle.Trim()
            # Stremio titles are often "Stremio - Freedom to Stream" when idle, or "<Movie/Show> - Stremio" / "Stremio - <Show>"
            $clean = $rawTitle -replace '\s*-\s*Stremio$', '' -replace '^Stremio\s*-\s*', ''
            if ([string]::IsNullOrWhiteSpace($clean) -or $clean -eq "Stremio" -or $clean -eq "Freedom to Stream") {
                return @{
                    sourceId = "stremio-window"
                    appName = "Stremio"
                    title = "Stremio"
                    artist = "Ready to play"
                    album = ""
                    status = "Paused"
                    isPlaying = $false
                    positionSec = 0
                    durationSec = 0
                    isFallback = $true
                }
            }
            return @{
                sourceId = "stremio-window"
                appName = "Stremio"
                title = $clean
                artist = "Stremio"
                album = ""
                status = "Playing"
                isPlaying = $true
                positionSec = 0
                durationSec = 0
                isFallback = $true
            }
        }
    } catch {}
    return $null
}

function Get-MediaSnapshot {
    $isFs = $false
    try { $isFs = [Win32Helper]::IsForegroundFullscreen() } catch {}

    $sessionList = New-Object System.Collections.ArrayList
    $hasStremioSmtc = $false

    try {
        $all = $mgr.GetSessions()
        foreach ($s in $all) {
            try {
                $props = Await-WinRT ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
                $playback = $s.GetPlaybackInfo()
                $timeline = $s.GetTimelineProperties()

                $title = if ($props -and $props.Title) { $props.Title } else { "" }
                $artist = if ($props -and $props.Artist) { $props.Artist } else { "" }
                $album = if ($props -and $props.AlbumTitle) { $props.AlbumTitle } else { "" }
                $appId = $s.SourceAppUserModelId
                $appName = Get-PrettyAppName $appId
                if ($appName -eq "Stremio") { $hasStremioSmtc = $true }

                if ($title -eq "" -and $artist -eq "") { continue }

                $status = if ($playback) { $playback.PlaybackStatus.ToString() } else { "Paused" }
                $posSec = if ($timeline) { [math]::Max(0, [math]::Floor($timeline.Position.TotalSeconds)) } else { 0 }
                $durSec = if ($timeline) { [math]::Max(0, [math]::Floor($timeline.EndTime.TotalSeconds)) } else { 0 }

                [void]$sessionList.Add(@{
                    sourceId = $appId
                    appName = $appName
                    title = $title
                    artist = $artist
                    album = $album
                    status = $status
                    isPlaying = ($status -eq "Playing")
                    positionSec = $posSec
                    durationSec = $durSec
                    isFallback = $false
                })
            } catch {}
        }
    } catch {}

    if (-not $hasStremioSmtc) {
        $stremioFb = Get-StremioWindowFallback
        if ($null -ne $stremioFb) {
            [void]$sessionList.Add($stremioFb)
        }
    }

    if ($sessionList.Count -eq 0) {
        return @{
            hasMedia = $false
            sessions = @()
            isFullscreen = $isFs
        }
    }

    # Pick active session:
    # 1. Explicit user selection if still present
    # 2. Any currently Playing session
    # 3. Windows GetCurrentSession() if present
    # 4. First session in list
    $chosen = $null
    if ($script:selectedSourceId -ne "") {
        $chosen = $sessionList | Where-Object { $_.sourceId -eq $script:selectedSourceId } | Select-Object -First 1
    }
    if ($null -eq $chosen) {
        $chosen = $sessionList | Where-Object { $_.isPlaying -eq $true } | Select-Object -First 1
    }
    if ($null -eq $chosen) {
        try {
            $cur = $mgr.GetCurrentSession()
            if ($cur) {
                $chosen = $sessionList | Where-Object { $_.sourceId -eq $cur.SourceAppUserModelId } | Select-Object -First 1
            }
        } catch {}
    }
    if ($null -eq $chosen) {
        $chosen = $sessionList[0]
    }

    $compactSessions = @()
    foreach ($item in $sessionList) {
        $compactSessions += @{
            sourceId = $item.sourceId
            appName = $item.appName
            isPlaying = $item.isPlaying
            title = $item.title
        }
    }

    return @{
        hasMedia = $true
        sourceId = $chosen.sourceId
        title = $chosen.title
        artist = $chosen.artist
        album = $chosen.album
        appName = $chosen.appName
        status = $chosen.status
        isPlaying = $chosen.isPlaying
        positionSec = $chosen.positionSec
        durationSec = $chosen.durationSec
        thumbnail = $null
        sessions = $compactSessions
        isFullscreen = $isFs
    }
}

function Invoke-MediaCommand([string]$rawCmd) {
    $cmd = $rawCmd.Trim()
    if ($cmd.StartsWith("select:")) {
        $script:selectedSourceId = $cmd.Substring(7).Trim()
        return
    }

    $lower = $cmd.ToLower()
    if ($script:selectedSourceId -eq "stremio-window") {
        [Win32Helper]::SendMediaKey($lower)
        return
    }

    $target = $null
    try {
        $all = $mgr.GetSessions()
        if ($script:selectedSourceId -ne "") {
            foreach ($s in $all) {
                if ($s.SourceAppUserModelId -eq $script:selectedSourceId) {
                    $target = $s
                    break
                }
            }
        }
        if ($null -eq $target) {
            foreach ($s in $all) {
                $pb = $s.GetPlaybackInfo()
                if ($pb -and $pb.PlaybackStatus.ToString() -eq "Playing") {
                    $target = $s
                    break
                }
            }
        }
        if ($null -eq $target) {
            $target = $mgr.GetCurrentSession()
        }
    } catch {}

    if ($null -eq $target) {
        [Win32Helper]::SendMediaKey($lower)
        return
    }

    try {
        switch ($lower) {
            "playpause" { Await-WinRT ($target.TryTogglePlayPauseAsync()) ([bool]) | Out-Null }
            "next"      { Await-WinRT ($target.TrySkipNextAsync()) ([bool]) | Out-Null }
            "prev"      { Await-WinRT ($target.TrySkipPreviousAsync()) ([bool]) | Out-Null }
        }
    } catch {}
}

# Emit initial state immediately
$snap = Get-MediaSnapshot
$json = $snap | ConvertTo-Json -Depth 4 -Compress
[Console]::Out.WriteLine($json)
[Console]::Out.Flush()
$lastPayload = $json

$tick = 0
while ($true) {
    if ($CmdFile -ne "" -and (Test-Path -LiteralPath $CmdFile)) {
        try {
            $lines = Get-Content -LiteralPath $CmdFile -ErrorAction SilentlyContinue
            Remove-Item -LiteralPath $CmdFile -Force -ErrorAction SilentlyContinue
            foreach ($line in $lines) {
                if ([string]::IsNullOrWhiteSpace($line)) { continue }
                if ($line.Trim().ToLower() -eq "quit") { exit 0 }
                Invoke-MediaCommand $line
            }
            Start-Sleep -Milliseconds 120
            $snap = Get-MediaSnapshot
            $json = $snap | ConvertTo-Json -Depth 4 -Compress
            [Console]::Out.WriteLine($json)
            [Console]::Out.Flush()
            $lastPayload = $json
        } catch {}
    }

    Start-Sleep -Milliseconds 100
    $tick++
    if ($tick -ge 8) {
        $tick = 0
        $snap = Get-MediaSnapshot
        $json = $snap | ConvertTo-Json -Depth 4 -Compress
        if ($json -ne $lastPayload) {
            [Console]::Out.WriteLine($json)
            [Console]::Out.Flush()
            $lastPayload = $json
        }
    }
}
