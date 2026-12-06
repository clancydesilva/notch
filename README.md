# NotchLite

A lightweight, production-ready Dynamic Island-style notch app for Windows 10/11 with ultra-low tweakable trigger sensitivity.

## Features
- **Media Controls (Spotify, Brave, Stremio & Windows SMTC)**: Live track info, album art, progress bar, Play/Pause/Next/Prev controls, and a source switcher when multiple media apps are active.
- **Configurable Pomodoro Timer**: Circular progress ring with customizable Focus, Short Break, Long Break durations, round count, auto-start, and chime.
- **To-Do List with Snoozeable Reminders**: Add tasks with quick or custom-time reminders. Due reminders pop the notch open cleanly with **`+5m`**, **`+10m`**, **`+1hr`**, **`Custom`** (pick a new time), and **`Done`**.
- **Ultra-Low, Tweakable Sensitivity**: Flush black idle sliver (`65×5px` default) that stays out of the way of browser tabs, configurable Hover / Click / Hotkey (`Alt+Space`) modes, Hover Dwell Delay, Horizontal Offset, Hover Border Buffer (`5px` default with instant collapse), and auto-hide in fullscreen apps.
- **Windows Startup Support**: Built-in toggle in Settings and System Tray to launch automatically on Windows sign-in.

## Development
```powershell
npm install
npm start
```

## Build Standalone Windows Installer
```powershell
npm run build
```
Outputs:
- `dist/NotchLite Setup 1.0.0.exe` — One-click Windows installer (no admin required, auto-launches after install, registers Windows startup)
- `dist/win-unpacked/NotchLite.exe` — Standalone portable executable
