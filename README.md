# VoiceChannelWaitForSlot

An Equicord userplugin that waits for a slot in full voice channels and lets you join as soon as one opens. It is an extended take on Equicord's built-in WaitForSlot: several channels at once, a confirmation modal, slash commands and more settings. Enable only one of the two, since both hook the same click on a full voice channel.

## Features

- **Click a full channel**: clicking a voice channel that is at its user limit asks whether you want to wait for a slot instead of failing to join.
- **Context menu**: right-click a full voice channel and pick "Wait for Slot", or "Stop Waiting for Slot" on a channel you are waiting on.
- **Several channels**: wait on any number of channels across servers. Joining one of them stops the rest by default. `afterJoin` can instead keep the channels you picked earlier, which makes the order you picked them in their priority, or keep all of them.
- **Slot offers**: when a slot opens you get a confirmation modal, a notice bar, or you join automatically. If someone else takes the slot before you answer or get in, the plugin keeps waiting.
- **Notice bar while waiting**: a bar at the top always shows which channels you are waiting for, with a button to stop. It makes room for other notices and then comes back. Closing it with the X hides it until the list changes.
- **Survives a restart**: the waits are saved per account and continue after a restart or crash. If a slot is already free at startup, the plugin asks before joining, even with `autoJoin` on.
- **Sound, toasts and a local message**: optional sound and a message only you can see when a slot opens, plus toasts for status changes.
- **Auto stop**: waiting stops when you disconnect from voice (optional), join a waited channel on any device, or the channel is deleted. Without permission to connect, the plugin keeps waiting until you have it again.
- **Toolbox**: the Equicord Toolbox gets a picker for what happens when a slot opens (join automatically, ask in a modal, ask in a notice bar or just notify), quick toggles for the sound, the local message and stopping on disconnect, a picker for what happens to the other waits after joining, and an item that stops all waits.
- **Commands**: `/waiting` lists the channels you are waiting on, `/stopwaiting` stops waiting for all of them.

Only normal voice channels are handled. Stage channels are skipped, and channels where you have the Move Members permission are never treated as full because that permission bypasses the user limit.

## Settings

| Setting | Default | What it does |
| :--- | :--- | :--- |
| `autoJoin` | off | Join right away when a slot opens, without asking first. If you keep all waits after joining, it asks while you are in a channel you waited for. |
| `showModal` | on | Ask in a confirmation modal when a slot opens. |
| `showNotice` | on | Ask in a notice bar instead when the confirmation modal is turned off. |
| `notificationSound` | on | Play a sound when a slot opens. |
| `notificationSoundUrl` | Equicord's WaitForSlot sound | https URL of the sound to play, from a host that Equicord's content security policy allows. |
| `sendBotMessage` | on | Post a message only you can see in the chat you have open. |
| `afterJoin` | stop the others | After joining a channel, stop waiting for the others, keep waiting for the ones you picked earlier, or keep waiting for all of them. |
| `stopOnDisconnect` | on | Stop waiting for all channels when you disconnect from voice. |
| `showMenuItem` | on | Show the context menu item on full voice channels. |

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
