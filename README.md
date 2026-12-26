# VoiceChannelWaitForSlot

An Equicord userplugin that waits for a slot in full voice channels and lets you join as soon as one opens. It is an extended take on Equicord's built-in WaitForSlot: several channels at once, a confirmation modal, slash commands and more settings. Enable only one of the two, since both hook the same click on a full voice channel.

## Features

- **Click a full channel**: clicking a voice channel that is at its user limit asks whether you want to wait for a slot instead of failing to join.
- **Context menu**: right-click a full voice channel and pick "Wait for Slot", or "Stop Waiting for Slot" on a channel you are waiting on.
- **Several channels**: wait on any number of channels across servers. Joining one of them stops the rest by default. `afterJoin` can instead keep the channels you picked earlier, which makes the order you picked them in their priority, or keep all of them.
- **Slot offers**: when a slot opens you get a confirmation modal, a notice bar, or you join automatically. If someone else takes the slot before you answer, the offer closes and the plugin keeps waiting.
- **Sound, toasts and a local message**: optional sound and a message only you can see when a slot opens, plus toasts for status changes.
- **Auto stop**: waiting stops when you disconnect from voice (optional), join a waited channel, lose permission to connect, or the channel is deleted.
- **Toolbox**: the Equicord Toolbox gets a picker for what happens when a slot opens (join automatically, ask in a modal, ask in a notice bar or just notify), quick toggles for the sound, the local message and stopping on disconnect, a picker for what happens to the other waits after joining, and an item that stops all waits.
- **Commands**: `/waiting` lists the channels you are waiting on, `/stopwaiting` stops waiting for all of them.

Only normal voice channels are handled. Stage channels are skipped, and channels where you have the Move Members permission are never treated as full because that permission bypasses the user limit.

## Settings

| Setting | Default | What it does |
| :--- | :--- | :--- |
| `autoJoin` | off | Join right away when a slot opens, without asking first. |
| `showModal` | on | Ask in a confirmation modal when a slot opens. |
| `showNotice` | on | Ask in a notice bar instead when the confirmation modal is turned off. |
| `notificationSound` | on | Play a sound when a slot opens. |
| `notificationSoundUrl` | Equicord's WaitForSlot sound | https URL of the sound to play. |
| `sendBotMessage` | on | Post a message only you can see in the chat you have open. |
| `afterJoin` | stop the others | After joining a channel, stop waiting for the others, keep waiting for the ones you picked earlier, or keep waiting for all of them. |
| `stopOnDisconnect` | on | Stop waiting for all channels when you disconnect from voice. |
| `showMenuItem` | on | Show the context menu item on full voice channels. |

The list of waited channels is kept in memory only, so it is empty again after a reload.

## Installation

### 🪄 Installation Wizard
The easiest way to install this plugin is to use the **[Plugin Installer Generator](https://bluscream-vencord-plugins.github.io)**.
Simply select this plugin from the list and download your custom install script.

### 💻 Manual Installation (PowerShell)
Alternatively, you can run this snippet in your Equicord/Vencord source directory:
```powershell
$ErrorActionPreference = "Stop"
winget install -e --id Git.Git
winget install -e --id OpenJS.NodeJS
npm install -g pnpm
git clone https://github.com/Equicord/Equicord Equicord
New-Item -ItemType Directory -Force -Path "Equicord\src\userplugins" | Out-Null
git clone https://github.com/bluscream-vencord-plugins/voiceChannelWaitForSlot.git -b "main" "Equicord\src\userplugins\voiceChannelWaitForSlot"
cd "Equicord"
pnpm install --frozen-lockfile
pnpm build
pnpm buildWeb
pnpm inject
```
