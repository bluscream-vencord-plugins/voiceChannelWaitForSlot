/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { parseUrl } from "@utils/misc";
import { OptionType } from "@utils/types";

export const settings = definePluginSettings({
    autoJoin: {
        type: OptionType.BOOLEAN,
        description: "Join the channel right away when a slot opens, without asking first.",
        default: false
    },
    showModal: {
        type: OptionType.BOOLEAN,
        description: "Ask in a confirmation modal when a slot opens.",
        default: true
    },
    showNotice: {
        type: OptionType.BOOLEAN,
        description: "Ask in a notice bar at the top of the client when a slot opens and the confirmation modal is turned off.",
        default: true
    },
    notificationSound: {
        type: OptionType.BOOLEAN,
        description: "Play a sound when a slot opens.",
        default: true
    },
    notificationSoundUrl: {
        type: OptionType.STRING,
        description: "URL of the sound to play when a slot opens. Discord only plays sounds from hosts that Equicord allows, such as raw.githubusercontent.com.",
        default: "https://raw.githubusercontent.com/Equicord/Equibored/main/sounds/waitForSlot/notification.mp3",
        isValid: (value: string) => parseUrl(value)?.protocol === "https:" || "Enter a valid https URL."
    },
    sendBotMessage: {
        type: OptionType.BOOLEAN,
        description: "Post a message only you can see in the chat you have open when a slot opens.",
        default: true
    },
    afterJoin: {
        type: OptionType.SELECT,
        description: "What happens to the other channels you are waiting for once you join one of them.",
        options: [
            { label: "Stop Waiting for the Others", value: "stop", default: true },
            { label: "Keep Waiting for Earlier Picks", value: "keepEarlier" },
            { label: "Keep Waiting for All Others", value: "keepAll" }
        ]
    },
    stopOnDisconnect: {
        type: OptionType.BOOLEAN,
        description: "Stop waiting for all channels when you disconnect from voice.",
        default: true
    },
    showMenuItem: {
        type: OptionType.BOOLEAN,
        description: "Show the Wait for Slot item in the context menu of full voice channels.",
        default: true
    }
});
