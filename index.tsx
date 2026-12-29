/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { playAudio } from "@api/AudioPlayer";
import { ApplicationCommandInputType, sendBotMessage } from "@api/Commands";
import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { currentNotice, noticesQueue, popNotice, showNotice } from "@api/Notices";
import ErrorBoundary from "@components/ErrorBoundary";
import { Paragraph } from "@components/Paragraph";
import { getCurrentChannel } from "@utils/discord";
import { pluralize } from "@utils/misc";
import { humanFriendlyJoin } from "@utils/text";
import definePlugin from "@utils/types";
import type { Channel, RenderModalProps } from "@vencord/discord-types";
import { ChannelType } from "@vencord/discord-types/enums";
import {
    AuthenticationStore,
    ChannelActions,
    ChannelRouter,
    ChannelStore,
    closeModal,
    GuildStore,
    Menu,
    Modal,
    openModal,
    PermissionsBits,
    PermissionStore,
    SelectedChannelStore,
    showToast,
    UserStore,
    VoiceStateStore
} from "@webpack/common";

import { pluginInfo } from "./info";
import { settings } from "./settings";
export { pluginInfo };

const PATTERNS = {
    /** Module with Discord's handler for clicking a voice channel (handleVoiceConnect). */
    voiceConnectFind: "VoiceChannel, transitionTo: Channel does not have a guildId",
    /** The "||x.default.selectVoiceChannel(channel.id)" call in that handler which joins the clicked channel. */
    voiceConnectMatch: /(?=\|\|\i\.\i\.selectVoiceChannel\((\i)\.id\))/,
    /** Context menu the item is added to. */
    channelContextMenu: "channel-context",
    /** Id of the item added to the voice channel context menu. */
    menuItemId: "vc-wait-for-slot",
    /** Ids of the items added to the Equicord Toolbox. */
    toolbox: {
        mode: "vc-wfs-toolbox-mode",
        afterJoin: "vc-wfs-toolbox-after-join",
        stop: "vc-wfs-toolbox-stop",
        toggle: (key: string) => `vc-wfs-toolbox-${key}`
    },
    /** Modal key and notice id of the "a slot opened" offer for a channel. */
    offerKey: (channelId: string) => `vc-wfs-offer-${channelId}`
};

const SLOT_MODES = [
    { label: "Join Automatically", values: { autoJoin: true } },
    { label: "Ask in a Modal", values: { autoJoin: false, showModal: true } },
    { label: "Ask in a Notice Bar", values: { autoJoin: false, showModal: false, showNotice: true } },
    { label: "Just Notify", values: { autoJoin: false, showModal: false, showNotice: false } }
];

const TOOLBOX_TOGGLES = [
    { key: "notificationSound", label: "Play a Sound" },
    { key: "sendBotMessage", label: "Post a Local Message" },
    { key: "stopOnDisconnect", label: "Stop Waiting on Disconnect" }
] as const;

const TOOLBOX_KEYS: (keyof typeof settings.store)[] = ["autoJoin", "showModal", "showNotice", "notificationSound", "sendBotMessage", "afterJoin", "stopOnDisconnect"];

interface VoiceStateUpdate {
    userId: string;
    sessionId?: string;
    channelId?: string | null;
    oldChannelId?: string | null;
}

interface SlotModalProps {
    modalProps: RenderModalProps;
    channel: Channel;
    title: string;
    text: string;
    confirmText: string;
    onConfirm(): void;
}

const waiting = new Set<string>();
const offers = new Map<string, "modal" | "notice">();
/** Every channel in the order it was picked, which is its priority. Can hold channels that are no longer waited on. */
let order: string[] = [];

function isFull(channel: Channel) {
    return channel.userLimit > 0
        && Object.keys(VoiceStateStore.getVoiceStatesForChannel(channel.id)).length >= channel.userLimit
        && !PermissionStore.can(PermissionsBits.MOVE_MEMBERS, channel);
}

function canWaitFor(channel: Channel) {
    return channel.type === ChannelType.GUILD_VOICE
        && channel.id !== SelectedChannelStore.getVoiceChannelId()
        && PermissionStore.can(PermissionsBits.CONNECT, channel)
        && isFull(channel);
}

function getJoinableChannel(channelId: string) {
    const channel = ChannelStore.getChannel(channelId);
    return channel && PermissionStore.can(PermissionsBits.CONNECT, channel) ? channel : null;
}

function isNoticeQueued(id: string) {
    return currentNotice?.id === id || noticesQueue.some(notice => notice.id === id);
}

function closeOffer(channelId: string) {
    const kind = offers.get(channelId);
    const key = PATTERNS.offerKey(channelId);
    offers.delete(channelId);

    if (kind === "modal") {
        closeModal(key);
    } else if (currentNotice?.id === key) {
        popNotice();
    } else {
        const index = noticesQueue.findIndex(notice => notice.id === key);
        if (index !== -1) noticesQueue.splice(index, 1);
    }
}

function startWaiting(channel: Channel) {
    order = [...order.filter(id => id !== channel.id), channel.id];
    waiting.add(channel.id);
    showToast({ text: `Waiting for a slot in ${channel.name}.` });
}

function stopWaiting(channelId?: string) {
    for (const id of channelId ? [channelId] : [...waiting, ...offers.keys()]) {
        waiting.delete(id);
        closeOffer(id);
    }
}

function onJoined(channelId: string) {
    const { afterJoin } = settings.store;
    if (afterJoin === "stop") return stopWaiting();
    for (const id of afterJoin === "keepAll" ? [channelId] : order.slice(order.indexOf(channelId))) stopWaiting(id);
}

function join(channelId: string) {
    onJoined(channelId);
    ChannelActions.selectVoiceChannel(channelId);
}

const SlotModal = ErrorBoundary.wrap(({ modalProps, channel, title, text, confirmText, onConfirm }: SlotModalProps) => {
    const guild = GuildStore.getGuild(channel.guild_id);

    return (
        <Modal
            {...modalProps}
            size="sm"
            title={title}
            subtitle={guild ? `${channel.name} in ${guild.name}` : channel.name}
            actions={[
                {
                    text: confirmText,
                    variant: "primary",
                    onClick() {
                        modalProps.onClose();
                        onConfirm();
                    }
                },
                {
                    text: "Jump",
                    variant: "secondary",
                    onClick() {
                        modalProps.onClose();
                        ChannelRouter.transitionToChannel(channel.id);
                    }
                },
                {
                    text: "Cancel",
                    variant: "secondary",
                    onClick: modalProps.onClose
                }
            ]}
        >
            <Paragraph size="md">{text}</Paragraph>
        </Modal>
    );
}, { noop: true });

function offerSlot(channel: Channel) {
    const { notificationSound, notificationSoundUrl, autoJoin, showModal, showNotice: showSlotNotice, sendBotMessage: sendSlotMessage } = settings.store;
    const key = PATTERNS.offerKey(channel.id);

    if (notificationSound) playAudio(notificationSoundUrl);
    if (autoJoin) {
        showToast({ text: `A slot opened in ${channel.name}, joining now.`, variant: "success" });
        return join(channel.id);
    }

    if (sendSlotMessage) {
        sendBotMessage(getCurrentChannel()?.id ?? channel.id, { content: `A slot opened in <#${channel.id}>.` });
    }

    if (showModal) {
        offers.set(channel.id, "modal");
        openModal(modalProps => (
            <SlotModal
                modalProps={modalProps}
                channel={channel}
                title="Slot Available"
                text="A slot opened in this voice channel. Would you like to join?"
                confirmText="Join Now"
                onConfirm={() => join(channel.id)}
            />
        ), { modalKey: key, onCloseCallback: () => offers.delete(channel.id) });
    } else if (showSlotNotice) {
        offers.set(channel.id, "notice");
        showNotice({
            id: key,
            message: `A slot opened in ${channel.name}.`,
            buttonText: "Join",
            callback: () => join(channel.id)
        });
    } else {
        showToast({ text: `A slot opened in ${channel.name}.`, variant: "success" });
    }
}

function check() {
    for (const [channelId, kind] of offers) {
        const channel = getJoinableChannel(channelId);
        if (kind === "notice" && !isNoticeQueued(PATTERNS.offerKey(channelId))) {
            offers.delete(channelId);
        } else if (!channel) {
            closeOffer(channelId);
        } else if (isFull(channel)) {
            closeOffer(channelId);
            waiting.add(channelId);
            showToast({ text: `The slot in ${channel.name} was taken, waiting again.` });
        }
    }

    for (const channelId of order) {
        if (!waiting.has(channelId)) continue;

        const channel = getJoinableChannel(channelId);
        if (channel && isFull(channel)) continue;

        waiting.delete(channelId);
        if (channel) offerSlot(channel);
    }
}

function promptVoiceChannel(channel: Channel | null | undefined) {
    if (!channel || !canWaitFor(channel)) return false;

    if (waiting.has(channel.id)) {
        showToast({ text: `Already waiting for a slot in ${channel.name}.` });
        return true;
    }

    openModal(modalProps => (
        <SlotModal
            modalProps={modalProps}
            channel={channel}
            title="Channel Full"
            text="Would you like to wait for a slot to open in this voice channel?"
            confirmText="Wait for Slot"
            onConfirm={() => startWaiting(channel)}
        />
    ));

    return true;
}

const ChannelContext: NavContextMenuPatchCallback = (children, { channel }: { channel?: Channel; }) => {
    if (!settings.store.showMenuItem || !channel) return;

    const isWaiting = waiting.has(channel.id);
    if (!isWaiting && !canWaitFor(channel)) return;

    children.splice(-1, 0, (
        <Menu.MenuItem
            id={PATTERNS.menuItemId}
            label={isWaiting ? "Stop Waiting for Slot" : "Wait for Slot"}
            action={() => isWaiting ? stopWaiting(channel.id) : startWaiting(channel)}
        />
    ));
};

function toolboxActions() {
    const current = settings.use(TOOLBOX_KEYS);
    const activeMode = SLOT_MODES.find(({ values }) => Object.entries(values).every(([key, value]) => current[key] === value));

    return [
        <Menu.MenuItem key={PATTERNS.toolbox.mode} id={PATTERNS.toolbox.mode} label="When a Slot Opens">
            {SLOT_MODES.map(mode => (
                <Menu.MenuRadioItem
                    key={mode.label}
                    id={PATTERNS.toolbox.toggle(mode.label)}
                    group={PATTERNS.toolbox.mode}
                    label={mode.label}
                    checked={mode === activeMode}
                    action={() => Object.assign(settings.store, mode.values)}
                />
            ))}
        </Menu.MenuItem>,
        <Menu.MenuItem key={PATTERNS.toolbox.afterJoin} id={PATTERNS.toolbox.afterJoin} label="After Joining a Channel">
            {settings.def.afterJoin.options.map(({ label, value }) => (
                <Menu.MenuRadioItem
                    key={value}
                    id={PATTERNS.toolbox.toggle(value)}
                    group={PATTERNS.toolbox.afterJoin}
                    label={label}
                    checked={current.afterJoin === value}
                    action={() => settings.store.afterJoin = value}
                />
            ))}
        </Menu.MenuItem>,
        ...TOOLBOX_TOGGLES.map(({ key, label }) => (
            <Menu.MenuCheckboxItem
                key={key}
                id={PATTERNS.toolbox.toggle(key)}
                label={label}
                checked={current[key]}
                action={() => settings.store[key] = !current[key]}
            />
        )),
        <Menu.MenuItem
            key={PATTERNS.toolbox.stop}
            id={PATTERNS.toolbox.stop}
            label={waiting.size ? `Stop Waiting for ${pluralize(waiting.size, "Channel")}` : "Not Waiting for Any Channel"}
            disabled={!waiting.size}
            action={() => stopWaiting()}
        />
    ];
}

export default definePlugin({
    name: pluginInfo.name,
    description: pluginInfo.description,
    authors: pluginInfo.authors,
    settings,

    patches: [
        {
            find: PATTERNS.voiceConnectFind,
            replacement: {
                match: PATTERNS.voiceConnectMatch,
                replace: "||$self.promptVoiceChannel($1)"
            }
        }
    ],

    contextMenus: {
        [PATTERNS.channelContextMenu]: ChannelContext
    },

    toolboxActions,

    promptVoiceChannel,

    stop() {
        stopWaiting();
    },

    flux: {
        VOICE_STATE_UPDATES({ voiceStates }: { voiceStates: VoiceStateUpdate[]; }) {
            if (!waiting.size && !offers.size) return;

            const userId = UserStore.getCurrentUser().id;
            const sessionId = AuthenticationStore.getSessionId();
            for (const state of voiceStates) {
                if (state.userId !== userId || state.sessionId !== sessionId) continue;

                if (state.channelId != null) {
                    if (waiting.has(state.channelId) || offers.has(state.channelId)) onJoined(state.channelId);
                } else if (state.oldChannelId != null && !SelectedChannelStore.getVoiceChannelId() && settings.store.stopOnDisconnect) {
                    return stopWaiting();
                }
            }

            check();
        },

        CHANNEL_UPDATES: check,
        CHANNEL_DELETE: check,

        LOGOUT() {
            stopWaiting();
        }
    },

    commands: [
        {
            name: "waiting",
            description: "List the voice channels you are waiting on for a slot.",
            inputType: ApplicationCommandInputType.BUILT_IN,
            execute(_args, ctx) {
                sendBotMessage(ctx.channel.id, {
                    content: waiting.size
                        ? `Waiting for a slot in ${humanFriendlyJoin(order.filter(id => waiting.has(id)), id => `<#${id}>`)}.`
                        : "You are not waiting for a slot in any voice channel."
                });
            }
        },
        {
            name: "stopwaiting",
            description: "Stop waiting for a slot in all voice channels.",
            inputType: ApplicationCommandInputType.BUILT_IN,
            execute(_args, ctx) {
                const count = waiting.size;
                stopWaiting();
                sendBotMessage(ctx.channel.id, {
                    content: count
                        ? `Stopped waiting for a slot in ${pluralize(count, "voice channel")}.`
                        : "You were not waiting for a slot in any voice channel."
                });
            }
        }
    ]
});
