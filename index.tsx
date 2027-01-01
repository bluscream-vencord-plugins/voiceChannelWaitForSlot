/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { playAudio } from "@api/AudioPlayer";
import { ApplicationCommandInputType, sendBotMessage } from "@api/Commands";
import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import * as DataStore from "@api/DataStore";
import { currentNotice, nextNotice, noticesQueue, showNotice } from "@api/Notices";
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
    FluxDispatcher,
    GuildStore,
    lodash,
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
    offerKey: (channelId: string) => `vc-wfs-offer-${channelId}`,
    /** Id of the notice bar shown while waiting. */
    waitingNotice: "vc-wfs-waiting",
    /** Where the waits of an account are saved, so that they survive a restart. */
    storageKey: (userId: string) => `VoiceChannelWaitForSlot_waiting_${userId}`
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

/** What is still needed once the channel itself is gone. */
interface Wait {
    guildId: string;
    name: string;
}

interface Offer {
    kind: "modal" | "notice";
}

/** Channels being waited on, also while their slot is being offered or joined. */
const waiting = new Map<string, Wait>();
const offers = new Map<string, Offer>();
/** Channels the plugin is joining, until Discord confirms it or someone else takes the slot. */
const joining = new Set<string>();
/** The waited channels in the order they were picked, which is their priority. */
let order: string[] = [];
/** The last waited channel you got into. */
let joinedId: string | undefined;

/** Whether the saved waits are loaded. Nothing is saved before that, so they can't be overwritten. */
let restored = false;
let shownWaits: [string, Wait][] = [];

let barUp = false;
/** Set when the bar was closed with its X. It comes back when the waits change. */
let barHidden = false;
let barTimer: ReturnType<typeof setInterval> | undefined;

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

function isNoticeQueued(id: string) {
    return currentNotice?.id === id || noticesQueue.some(notice => notice.id === id);
}

function closeNotice(id: string) {
    const index = noticesQueue.findIndex(notice => notice.id === id);
    if (index !== -1) {
        noticesQueue.splice(index, 1);
    } else if (!currentNotice || currentNotice.id === id) {
        // Not dismissNotice, whose action type gets overwritten by the type of the notice, so nothing closes.
        // That also leaves a notice on screen after its X was clicked, when it is no longer the current one.
        FluxDispatcher.dispatch({ type: "NOTICE_DISMISS", id });
    }
}

function closeOffer(channelId: string) {
    const kind = offers.get(channelId)?.kind;
    const key = PATTERNS.offerKey(channelId);
    offers.delete(channelId);

    if (kind === "modal") closeModal(key);
    else if (kind === "notice") closeNotice(key);
}

const barText = () => `Waiting for a slot in ${humanFriendlyJoin(shownWaits, ([id, { name }]) => ChannelStore.getChannel(id)?.name ?? name)}.`;

/** Shows the bar unless another notice needs the space. Equicord has no event for notices, so this runs on a timer while waiting. */
function keepBar() {
    const isCurrent = currentNotice?.id === PATTERNS.waitingNotice;
    if (barUp && !isCurrent) {
        barUp = false;
        barHidden = true;
        closeNotice(PATTERNS.waitingNotice);
    }
    if (barHidden) return;

    if (isCurrent) {
        if (!barUp || !noticesQueue.length) return;
        barUp = false;
        closeNotice(PATTERNS.waitingNotice);
    } else if (!currentNotice && !noticesQueue.length) {
        barUp = true;
        showNotice({
            id: PATTERNS.waitingNotice,
            message: barText(),
            buttonText: "Stop Waiting",
            callback: () => stopWaiting()
        });
    }
}

/** Saves the waits and updates the bar. Has to run after every change to the waits. */
function update() {
    const waits = order.flatMap((id): [string, Wait][] => {
        const wait = waiting.get(id);
        return wait ? [[id, wait]] : [];
    });
    if (lodash.isEqual(waits, shownWaits)) return;
    shownWaits = waits;
    if (restored) void DataStore.set(PATTERNS.storageKey(UserStore.getCurrentUser().id), waits);

    barHidden = false;
    const isShown = barUp && currentNotice?.id === PATTERNS.waitingNotice;
    if (!waits.length) {
        clearInterval(barTimer);
        barTimer = undefined;
        barUp = false;
        if (isShown) closeNotice(PATTERNS.waitingNotice);
        return;
    }

    barTimer ??= setInterval(keepBar, 1000);
    if (isShown && currentNotice) {
        currentNotice.message = barText();
        FluxDispatcher.dispatch({ type: "NOTICE_SHOW", notice: { ...currentNotice } });
    } else {
        barUp = false;
        keepBar();
    }
}

async function restore() {
    const saved = await DataStore.get<[string, Wait][]>(PATTERNS.storageKey(UserStore.getCurrentUser().id)) ?? [];
    for (const [id, wait] of saved) waiting.set(id, wait);
    order = saved.map(([id]) => id);
    restored = true;
    update();
    // Starting Discord shouldn't put you into a voice channel, so a slot that is already free is only offered.
    check(true);
}

function startWaiting(channel: Channel) {
    restored = true;
    order = [...order.filter(id => id !== channel.id), channel.id];
    waiting.set(channel.id, { guildId: channel.guild_id, name: channel.name });
    showToast({ text: `Waiting for a slot in ${channel.name}.` });
    update();
    check();
}

function stopWaiting(channelId?: string) {
    for (const id of channelId ? [channelId] : [...waiting.keys()]) {
        waiting.delete(id);
        joining.delete(id);
        closeOffer(id);
    }
    order = order.filter(id => waiting.has(id));
    update();
}

function onJoined(channelId: string) {
    const { afterJoin } = settings.store;
    joinedId = channelId;
    if (afterJoin === "stop") return stopWaiting();
    for (const id of afterJoin === "keepAll" ? [channelId] : order.slice(order.indexOf(channelId))) stopWaiting(id);
}

/** Keeps waiting until Discord confirms the join, because someone else can be faster. */
function join(channelId: string) {
    closeOffer(channelId);
    joining.add(channelId);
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
                        // Closing first would count as declining the slot
                        onConfirm();
                        modalProps.onClose();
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

function offerSlot(channel: Channel, ask: boolean) {
    const { afterJoin, notificationSound, notificationSoundUrl, autoJoin, showModal, showNotice: showSlotNotice, sendBotMessage: sendSlotMessage } = settings.store;
    const key = PATTERNS.offerKey(channel.id);
    // With all waits kept, joining right away would pull you out of the channel you just got into
    const isSettled = afterJoin === "keepAll" && !!joinedId && joinedId === VoiceStateStore.getVoiceStateForUser(UserStore.getCurrentUser().id)?.channelId;

    if (notificationSound) playAudio(notificationSoundUrl);
    if (autoJoin && !ask && !isSettled) {
        showToast({ text: `A slot opened in ${channel.name}, joining now.`, variant: "success" });
        return join(channel.id);
    }

    if (sendSlotMessage) {
        sendBotMessage(getCurrentChannel()?.id ?? channel.id, { content: `A slot opened in <#${channel.id}>.` });
    }

    if (showModal || autoJoin) {
        const offer: Offer = { kind: "modal" };
        offers.set(channel.id, offer);
        openModal(modalProps => (
            <SlotModal
                modalProps={modalProps}
                channel={channel}
                title="Slot Available"
                text="A slot opened in this voice channel. Would you like to join?"
                confirmText="Join Now"
                onConfirm={() => join(channel.id)}
            />
        ), {
            modalKey: key,
            onCloseCallback() {
                // Still the same offer means that you closed it, not the plugin
                if (offers.get(channel.id) === offer) stopWaiting(channel.id);
            }
        });
    } else if (showSlotNotice) {
        offers.set(channel.id, { kind: "notice" });
        showNotice({
            id: key,
            message: `A slot opened in ${channel.name}.`,
            buttonText: "Join",
            callback: () => join(channel.id)
        });
        keepBar();
    } else {
        showToast({ text: `A slot opened in ${channel.name}.`, variant: "success" });
        stopWaiting(channel.id);
    }
}

function check(ask = false) {
    for (const [channelId, { kind }] of offers) {
        const channel = ChannelStore.getChannel(channelId);
        if (kind === "notice" && !isNoticeQueued(PATTERNS.offerKey(channelId))) {
            stopWaiting(channelId);
        } else if (!channel || !PermissionStore.can(PermissionsBits.CONNECT, channel)) {
            closeOffer(channelId);
        } else if (isFull(channel)) {
            closeOffer(channelId);
            showToast({ text: `The slot in ${channel.name} was taken, waiting again.` });
        }
    }

    for (const channelId of order) {
        const wait = waiting.get(channelId);
        if (!wait || offers.has(channelId)) continue;

        const channel = ChannelStore.getChannel(channelId);
        if (!channel) {
            // While a server is down its channels are unknown too, but then so is the server
            if (!GuildStore.getGuild(wait.guildId)) continue;
            stopWaiting(channelId);
            showToast({ text: `${wait.name} is gone, no longer waiting for it.` });
        } else if (UserStore.getCurrentUser().id in VoiceStateStore.getVoiceStatesForChannel(channelId)) {
            stopWaiting(channelId);
        } else if (isFull(channel)) {
            if (joining.delete(channelId)) showToast({ text: `The slot in ${channel.name} was taken, waiting again.` });
        } else if (!joining.size && PermissionStore.can(PermissionsBits.CONNECT, channel)) {
            offerSlot(channel, ask);
        }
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
        VOICE_STATE_UPDATES({ voiceStates, initial }: { voiceStates: VoiceStateUpdate[]; initial?: boolean; }) {
            // Discord only knows who is in which channel from this first update on
            if (initial && !restored) return restore();
            if (!waiting.size) return;

            const userId = UserStore.getCurrentUser().id;
            const sessionId = AuthenticationStore.getSessionId();
            for (const state of voiceStates) {
                if (state.userId !== userId) continue;

                // Also when you joined on another device, or auto-join would later pull the call over to this one
                if (state.channelId != null) {
                    if (waiting.has(state.channelId)) onJoined(state.channelId);
                } else if (state.sessionId === sessionId && state.oldChannelId != null && !SelectedChannelStore.getVoiceChannelId() && settings.store.stopOnDisconnect) {
                    return stopWaiting();
                }
            }

            check();
        },

        // You went somewhere else before Discord confirmed the join, so that slot is no longer wanted
        VOICE_CHANNEL_SELECT({ channelId }: { channelId?: string | null; }) {
            if (!channelId) return joining.clear();
            if (!joining.has(channelId)) for (const id of joining) stopWaiting(id);
        },

        CHANNEL_UPDATES() {
            check();
        },

        CHANNEL_DELETE() {
            check();
        },

        GUILD_DELETE({ guild }: { guild: { id: string; unavailable?: boolean; }; }) {
            if (guild.unavailable) return;
            for (const [id, { guildId }] of waiting) if (guildId === guild.id) stopWaiting(id);
        },

        // The saved waits stay, for the next time this account logs in
        LOGOUT() {
            restored = false;
            stopWaiting();
            // Discord has already dropped its notice here, so dismissing it does nothing
            if (currentNotice?.id === PATTERNS.waitingNotice || currentNotice?.id.startsWith(PATTERNS.offerKey(""))) nextNotice();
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
