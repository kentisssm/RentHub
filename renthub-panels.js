// Chat and cart panels that open under their header buttons.
// Chat is used by the marketplace and the profile page; the cart panel only by the profile page
// (the marketplace has its own cart with the booking flow).
// Expects the #chat-drawer / #cart-drawer markup, supabase-js and lucide.
(function () {
    const CHAT_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    const CHAT_PHOTO_MAX_BYTES = 10 * 1024 * 1024;

    let client = null;
    let user = null;
    let reportError = message => console.warn(message);
    let conversations = [];
    let activeConversationId = null;
    let activeChatFilter = 'all';
    let chatSettings = new Map(); // conversation id -> { archived_at, cleared_at } for this member
    let settingsUnavailable = false;
    let actionsOpenFor = null; // conversation whose 3-dot actions are showing
    let confirmDeleteFor = null; // conversation waiting for "Delete" to be confirmed
    let onSignInRequired = () => window.location.assign('/login');
    let chatChannel = null;
    let selectedChatPhoto = null;
    let chatPhotoPreviewUrl = null;
    const chatPhotoUrlCache = new Map(); // image_path -> { url, expires }

    const $ = id => document.getElementById(id);

    function escapeHTML(value) {
        return String(value ?? '').replace(/[&<>"']/g, character => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[character]);
    }

    function safeHttpsUrl(value) {
        try {
            const url = new URL(value);
            return url.protocol === 'https:' ? url.href : '';
        } catch {
            return '';
        }
    }

    // --- Shared panel helpers ---
    // The panel hangs under its button (right edges aligned); if that would push it off screen,
    // shift it sideways just enough to keep an 8px margin. Must run while the panel is visible.
    function positionPanel(panel) {
        panel.style.setProperty('--panel-shift', '0px');
        const rect = panel.firstElementChild.getBoundingClientRect();
        const viewportWidth = document.documentElement.clientWidth;
        let shift = 0;
        if (rect.left < 8) shift = rect.left - 8;
        else if (rect.right > viewportWidth - 8) shift = rect.right - (viewportWidth - 8);
        panel.style.setProperty('--panel-shift', `${Math.round(shift)}px`);
    }

    function showPanel(drawerId, buttonId) {
        const drawer = $(drawerId);
        drawer.classList.remove('hidden');
        drawer.classList.add('flex');
        drawer.setAttribute('aria-hidden', 'false');
        positionPanel(drawer);
        $(buttonId).setAttribute('aria-expanded', 'true');
    }

    function hidePanel(drawerId, buttonId) {
        const drawer = $(drawerId);
        drawer.classList.add('hidden');
        drawer.classList.remove('flex');
        drawer.setAttribute('aria-hidden', 'true');
        $(buttonId).setAttribute('aria-expanded', 'false');
    }

    function isOpen(drawerId) {
        return !$(drawerId).classList.contains('hidden');
    }

    function setBadge(id, count) {
        const badge = $(id);
        badge.textContent = count > 99 ? '99+' : String(count);
        badge.classList.toggle('hidden', count === 0);
        badge.classList.toggle('flex', count > 0);
    }

    // --- Cart (saved in this browser by the marketplace) ---
    function readCartIds() {
        try {
            const ids = JSON.parse(localStorage.getItem('renthub-cart') || '[]');
            return Array.isArray(ids) ? ids.map(String) : [];
        } catch {
            return [];
        }
    }

    function writeCartIds(ids) {
        try {
            localStorage.setItem('renthub-cart', JSON.stringify(ids));
        } catch (error) {
            reportError(`Your cart could not be saved in this browser: ${error.message}`);
        }
        setBadge('cart-badge', ids.length);
    }

    function formatShortDate(isoDate) {
        const [year, month, day] = String(isoDate).split('-').map(Number);
        return new Date(year, month - 1, day).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    }

    async function renderCart() {
        const container = $('cart-items-container');
        const ids = readCartIds();
        setBadge('cart-badge', ids.length);
        if (!ids.length) {
            container.innerHTML = `
                <div class="px-5 py-16 text-center">
                    <i data-lucide="shopping-cart" class="mx-auto h-10 w-10 text-slate-400"></i>
                    <h3 class="mt-3 font-semibold text-slate-900">Your cart is empty</h3>
                    <p class="mt-1 text-sm text-slate-500">Add available rental listings to keep them handy.</p>
                </div>`;
            lucide.createIcons({ root: container });
            return;
        }
        container.innerHTML = '<p class="px-3 py-10 text-center text-sm text-slate-500">Loading your cart…</p>';
        try {
            const fetchListings = columns => client.from('listings').select(columns).in('id', ids);
            let { data, error } = await fetchListings('id, name, category, price_php, rate_unit, available, owner_id, image_url, image_urls');
            if (error && error.code === '42703') ({ data, error } = await fetchListings('id, name, category, price_php, available, owner_id, image_url, image_urls'));
            if (error && error.code === '42703') ({ data, error } = await fetchListings('id, name, category, price_php, available, owner_id, image_url'));
            if (error) throw error;
            const { data: rented } = await client.rpc('get_currently_rented_listing_ids');
            const rentedUntil = new Map((rented || []).map(row => [String(row.listing_id), row.rented_until || null]));
            const byId = new Map((data || []).map(listing => [String(listing.id), listing]));
            const items = ids.map(id => byId.get(id)).filter(Boolean);
            if (items.length !== ids.length) writeCartIds(items.map(item => String(item.id))); // drop removed listings
            if (!items.length) return renderCart();
            container.innerHTML = items.map(item => {
                const id = String(item.id);
                const available = item.available && !rentedUntil.has(id);
                const until = rentedUntil.get(id);
                const status = available ? 'Available' : until ? `Booked until ${formatShortDate(until)}` : 'Unavailable';
                const photo = safeHttpsUrl((item.image_urls && item.image_urls[0]) || item.image_url);
                return `
                    <article class="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition-colors hover:border-brand-200 hover:shadow-md">
                        <div class="flex items-stretch">
                            <div class="relative flex w-24 shrink-0 items-center justify-center bg-slate-100 text-slate-400">
                                ${photo ? `<img src="${escapeHTML(photo)}" alt="" class="absolute inset-0 h-full w-full object-cover">` : '<i data-lucide="image" class="h-6 w-6"></i>'}
                            </div>
                            <div class="min-w-0 flex-1 p-3">
                                <h3 class="line-clamp-2 text-sm font-bold leading-snug text-slate-900">${escapeHTML(item.name)}</h3>
                                <p class="mt-1 text-xs text-slate-500">${window.rentHubCurrency ? window.rentHubCurrency.format(item.price_php) : `₱${Math.round(Number(item.price_php) || 0).toLocaleString('en-PH')}`} /${window.rentHubRental?.unitOf(item.rate_unit).one || 'day'} · ${escapeHTML(status)}</p>
                                <div class="mt-2 grid grid-cols-2 gap-2">
                                    ${available
                                        ? `<a href="/home?rent=${encodeURIComponent(id)}" class="flex min-h-9 w-full items-center justify-center rounded-lg border border-brand-600 bg-brand-600 px-3 text-xs font-bold text-white hover:bg-brand-700">Rent</a>`
                                        : '<button type="button" disabled class="min-h-9 w-full rounded-lg border border-slate-200 bg-slate-200 px-3 text-xs font-bold text-slate-500">Rent</button>'}
                                    <button type="button" data-cart-remove="${escapeHTML(id)}" class="min-h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-800">Remove</button>
                                </div>
                            </div>
                        </div>
                    </article>`;
            }).join('');
            lucide.createIcons({ root: container });
        } catch (error) {
            container.innerHTML = `<p class="px-3 py-10 text-center text-sm text-rose-700">Your cart could not load: ${escapeHTML(error.message)}</p>`;
        }
    }

    function openCart() {
        if (isOpen('chat-drawer')) closeChat();
        showPanel('cart-drawer', 'nav-cart-btn');
        renderCart();
    }

    function closeCart() {
        hidePanel('cart-drawer', 'nav-cart-btn');
    }

    // --- Chat ---
    function formatConversationTime(timestamp) {
        const minutes = Math.max(0, Math.floor((Date.now() - new Date(timestamp).getTime()) / 60000));
        if (minutes < 1) return 'now';
        if (minutes < 60) return `${minutes}m`;
        const hours = Math.floor(minutes / 60);
        if (hours < 24) return `${hours}h`;
        return `${Math.floor(hours / 24)}d`;
    }

    function chatInitials(name) {
        return name.trim().split(/\s+/).slice(0, 2).map(part => part[0] || '').join('').toUpperCase() || 'R';
    }

    // Read timestamps per conversation are kept in this browser (shared with the marketplace).
    function readStateKey() {
        return `renthub-chat-read:${user?.id || ''}`;
    }

    function getReadState() {
        try {
            const state = JSON.parse(localStorage.getItem(readStateKey()) || '{}');
            return state && typeof state === 'object' ? state : {};
        } catch {
            return {};
        }
    }

    function isUnread(conversation, readState = getReadState()) {
        if (!user || !conversation.last_sender_id || conversation.last_sender_id === user.id) return false;
        const readAt = readState[conversation.id];
        return !readAt || new Date(conversation.updated_at) > new Date(readAt);
    }

    function markRead(conversation) {
        const state = getReadState();
        state[conversation.id] = conversation.updated_at;
        try {
            localStorage.setItem(readStateKey(), JSON.stringify(state));
        } catch {
            // Storage unavailable: the badge just won't remember read chats across reloads.
        }
        refreshChatBadge();
    }

    function refreshChatBadge() {
        const readState = getReadState();
        setBadge('chat-badge', conversations.filter(conversation => !isHidden(conversation) && !isArchived(conversation) && isUnread(conversation, readState)).length);
    }

    function threadVisible() {
        return isOpen('chat-drawer') && $('chat-panel').classList.contains('show-thread');
    }

    async function loadConversations() {
        if (!user) return;
        const fetchConversations = columns => client.from('conversations').select(columns).order('updated_at', { ascending: false });
        let { data, error } = await fetchConversations('id, listing_id, renter_id, owner_id, last_message, last_sender_id, updated_at');
        if (error && error.code === '42703') ({ data, error } = await fetchConversations('id, listing_id, renter_id, owner_id, last_message, updated_at'));
        if (error) throw error;
        data = data || [];

        const memberIds = [...new Set(data.flatMap(conversation => [conversation.renter_id, conversation.owner_id]))];
        const listingIds = [...new Set(data.map(conversation => conversation.listing_id))];
        const [profilesResult, listingsResult] = await Promise.all([
            memberIds.length ? client.from('profiles').select('id, display_name').in('id', memberIds) : Promise.resolve({ data: [], error: null }),
            listingIds.length ? client.from('listings').select('id, name').in('id', listingIds) : Promise.resolve({ data: [], error: null })
        ]);
        if (profilesResult.error) throw profilesResult.error;
        if (listingsResult.error) throw listingsResult.error;
        await loadChatSettings();
        const names = new Map((profilesResult.data || []).map(profile => [profile.id, profile.display_name]));
        const listingNames = new Map((listingsResult.data || []).map(listing => [listing.id, listing.name]));
        conversations = data.map(conversation => {
            const otherId = conversation.renter_id === user.id ? conversation.owner_id : conversation.renter_id;
            return {
                ...conversation,
                otherId,
                otherName: names.get(otherId) || 'RentHub member',
                listingName: listingNames.get(conversation.listing_id) || 'Removed listing'
            };
        });
        if (activeConversationId && threadVisible()) {
            const active = conversations.find(conversation => conversation.id === activeConversationId);
            if (active) markRead(active);
        }
        refreshChatBadge();
        renderConversationList();
        loadMemberPhotos(conversations.map(conversation => conversation.otherId));
    }

    // Profile photos of the people in the chat list; initials show until (or unless) a photo loads.
    // renthub-avatars.js caches the photos and only fetches ones it doesn't have (or whose links expired).
    function loadMemberPhotos(memberIds) {
        if (!memberIds.length || !window.rentHubAvatars?.loadProfilePhotos) return;
        window.rentHubAvatars.loadProfilePhotos(client, memberIds).then(found => {
            if (!found) return;
            renderConversationList();
            const active = conversations.find(conversation => conversation.id === activeConversationId);
            if (active && threadVisible()) {
                setThreadAvatar(active);
                renderThread();
            }
        }).catch(error => console.warn('Chat photos could not load:', error.message));
    }

    function memberAvatarContent(conversation) {
        return window.rentHubAvatars?.avatarContent
            ? window.rentHubAvatars.avatarContent(conversation.otherName, window.rentHubAvatars.photoFor(conversation.otherId))
            : escapeHTML(chatInitials(conversation.otherName));
    }

    // --- Archive and "delete for me" (stored per member in conversation_settings) ---
    async function loadChatSettings() {
        const { data, error } = await client.from('conversation_settings').select('conversation_id, archived_at, cleared_at');
        if (error) {
            // Table missing until the latest supabase-schema.sql is run: chats still work without it.
            settingsUnavailable = true;
            chatSettings = new Map();
            return;
        }
        settingsUnavailable = false;
        chatSettings = new Map((data || []).map(row => [row.conversation_id, row]));
    }

    const after = (a, b) => Boolean(a) && new Date(a) >= new Date(b);

    // Deleted for me: hidden until someone sends a newer message.
    function isHidden(conversation) {
        return after(chatSettings.get(conversation.id)?.cleared_at, conversation.updated_at);
    }

    // Archived: kept in the Archived tab until a newer message arrives.
    function isArchived(conversation) {
        return !isHidden(conversation) && after(chatSettings.get(conversation.id)?.archived_at, conversation.updated_at);
    }

    // A time no earlier than the conversation's latest message, even if this device's clock is behind.
    function stampFor(conversation) {
        return new Date(Math.max(Date.now(), Date.parse(conversation.updated_at) || 0)).toISOString();
    }

    async function saveChatSetting(conversation, changes) {
        if (settingsUnavailable) {
            reportError('Archiving and deleting chats needs the latest supabase-schema.sql. Run it in the Supabase SQL Editor, then refresh.');
            return false;
        }
        const current = chatSettings.get(conversation.id) || {};
        const row = {
            user_id: user.id,
            conversation_id: conversation.id,
            archived_at: current.archived_at ?? null,
            cleared_at: current.cleared_at ?? null,
            ...changes,
            updated_at: new Date().toISOString()
        };
        const { error } = await client.from('conversation_settings').upsert(row, { onConflict: 'user_id,conversation_id' });
        if (error) {
            reportError(`Unable to update this chat: ${error.message}`);
            return false;
        }
        chatSettings.set(conversation.id, row);
        return true;
    }

    async function setArchived(conversationId, archived) {
        const conversation = conversations.find(item => item.id === conversationId);
        if (!conversation) return;
        actionsOpenFor = null;
        if (await saveChatSetting(conversation, { archived_at: archived ? stampFor(conversation) : null })) {
            refreshChatBadge();
            renderConversationList();
        }
    }

    async function deleteForMe(conversationId) {
        const conversation = conversations.find(item => item.id === conversationId);
        if (!conversation) return;
        actionsOpenFor = null;
        confirmDeleteFor = null;
        if (await saveChatSetting(conversation, { cleared_at: stampFor(conversation), archived_at: null })) {
            if (activeConversationId === conversationId) showChatList();
            refreshChatBadge();
            renderConversationList();
        }
    }

    function matchesFilter(conversation) {
        if (isHidden(conversation)) return false;
        if (activeChatFilter === 'archived') return isArchived(conversation);
        if (isArchived(conversation)) return false;
        return activeChatFilter === 'all'
            || (activeChatFilter === 'renter' && conversation.renter_id === user.id)
            || (activeChatFilter === 'owner' && conversation.owner_id === user.id);
    }

    function renderConversationList() {
        const container = $('conversation-list');
        if (!container || !user) return;
        const query = ($('chat-search').value || '').trim().toLowerCase();
        const inFilter = conversations.filter(matchesFilter);
        const filtered = inFilter.filter(conversation => `${conversation.otherName} ${conversation.listingName} ${conversation.last_message}`.toLowerCase().includes(query));
        if (!filtered.length) {
            const emptyText = inFilter.length ? 'No matching chats.'
                : activeChatFilter === 'archived' ? 'No archived chats. Archived chats come back when a new message arrives.'
                : conversations.some(conversation => !isHidden(conversation)) ? 'No chats in this filter.'
                : 'No chats yet. Message an owner from a rental listing to start.';
            container.innerHTML = `<p class="px-3 py-8 text-center text-sm text-slate-500">${emptyText}</p>`;
            return;
        }
        const readState = getReadState();
        const actionButton = 'inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-bold';
        container.innerHTML = filtered.map(conversation => {
            const id = escapeHTML(conversation.id);
            const unread = isUnread(conversation, readState);
            const archived = isArchived(conversation);
            const showActions = actionsOpenFor === conversation.id;
            const confirming = confirmDeleteFor === conversation.id;
            let tray = '';
            if (confirming) {
                tray = `
                    <div class="mx-2 mb-2 rounded-xl border border-rose-200 bg-rose-50 p-2.5">
                        <p class="text-xs font-semibold text-rose-800">Delete this chat for you? The other person keeps their copy.</p>
                        <div class="mt-2 flex gap-2">
                            <button type="button" data-chat-action="cancel" data-id="${id}" class="${actionButton} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50">Cancel</button>
                            <button type="button" data-chat-action="delete-confirm" data-id="${id}" class="${actionButton} bg-rose-600 text-white hover:bg-rose-700"><i data-lucide="trash-2" class="h-3.5 w-3.5"></i>Delete</button>
                        </div>
                    </div>`;
            } else if (showActions) {
                tray = `
                    <div class="mx-2 mb-2 flex gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2">
                        <button type="button" data-chat-action="${archived ? 'unarchive' : 'archive'}" data-id="${id}" class="${actionButton} border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"><i data-lucide="${archived ? 'archive-restore' : 'archive'}" class="h-3.5 w-3.5"></i>${archived ? 'Unarchive' : 'Archive'}</button>
                        <button type="button" data-chat-action="delete" data-id="${id}" class="${actionButton} border border-rose-200 bg-white text-rose-700 hover:bg-rose-50"><i data-lucide="trash-2" class="h-3.5 w-3.5"></i>Delete</button>
                    </div>`;
            }
            return `
                <div class="rounded-xl ${conversation.id === activeConversationId ? 'bg-brand-50' : ''}">
                    <div class="group/row flex items-center gap-1 rounded-xl pr-1 transition-colors ${conversation.id === activeConversationId ? '' : 'hover:bg-slate-50'}">
                        <button type="button" data-conversation-id="${id}" class="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2.5 py-2.5 text-left">
                            <span class="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-brand-100 text-sm font-bold text-brand-700">${memberAvatarContent(conversation)}</span>
                            <span class="min-w-0 flex-1">
                                <span class="flex items-center justify-between gap-2">
                                    <span class="truncate text-sm ${unread ? 'font-extrabold text-slate-900' : 'font-medium text-slate-700'}">${escapeHTML(conversation.otherName)}</span>
                                    <time class="shrink-0 text-xs ${unread ? 'font-bold text-brand-600' : 'text-slate-500'}">${formatConversationTime(conversation.updated_at)}</time>
                                </span>
                                <span class="mt-1 flex items-center gap-2">
                                    <span class="min-w-0 flex-1 truncate text-xs ${unread ? 'font-bold text-slate-900' : 'text-slate-500'}">${escapeHTML(conversation.last_message || conversation.listingName)}</span>
                                    ${unread ? '<span class="h-2.5 w-2.5 shrink-0 rounded-full bg-brand-600" aria-label="Unread"></span>' : ''}
                                </span>
                            </span>
                        </button>
                        <button type="button" data-chat-action="menu" data-id="${id}" aria-label="Chat options for ${escapeHTML(conversation.otherName)}" aria-expanded="${showActions || confirming}" title="More" class="flex h-9 w-9 min-h-9 min-w-9 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-200 hover:text-slate-800 ${showActions || confirming ? 'bg-slate-200 text-slate-800' : ''}">
                            <i data-lucide="ellipsis" class="h-5 w-5"></i>
                        </button>
                    </div>
                    ${tray}
                </div>`;
        }).join('');
        lucide.createIcons({ root: container });
    }

    function setFilter(filter) {
        if (!['all', 'renter', 'owner', 'archived'].includes(filter)) return;
        actionsOpenFor = null;
        confirmDeleteFor = null;
        activeChatFilter = filter;
        document.querySelectorAll('#chat-drawer .chat-filter-tab').forEach(button => {
            const active = button.dataset.chatFilter === filter;
            button.classList.toggle('active', active);
            button.setAttribute('aria-pressed', String(active));
        });
        renderConversationList();
    }

    function setComposerEnabled(enabled) {
        $('chat-message-input').disabled = !enabled;
        $('chat-send-button').disabled = !enabled;
        $('chat-photo-button').disabled = !enabled;
        if (!enabled) clearChatPhoto();
        updateSendButton();
    }

    function showChatList(focusSearch = false) {
        $('chat-panel').classList.remove('show-thread');
        activeConversationId = null;
        setComposerEnabled(false);
        renderConversationList();
        if (focusSearch) $('chat-search').focus();
    }

    async function openChat(conversationId = null) {
        if (!user) {
            onSignInRequired();
            return;
        }
        if ($('cart-drawer') && isOpen('cart-drawer')) closeCart();
        showPanel('chat-drawer', 'nav-chat-btn');
        try {
            await loadConversations();
            if (conversationId && conversations.some(conversation => conversation.id === conversationId)) {
                await openConversation(conversationId);
            } else {
                showChatList();
                $('chat-thread-heading').textContent = 'Choose a conversation';
                $('chat-thread-subheading').textContent = '';
                $('chat-messages').innerHTML = '<p class="m-auto text-center text-sm text-slate-500">Your conversations will appear here.</p>';
            }
            lucide.createIcons({ root: $('chat-drawer') });
        } catch (error) {
            reportError(`Unable to load your chats: ${error.message}`);
        }
    }

    // Reloads the chat list (and the open thread when it changed). Used by the marketplace's periodic refresh.
    async function refreshChats() {
        if (!user) return;
        const before = conversations.find(conversation => conversation.id === activeConversationId)?.updated_at;
        await loadConversations();
        const afterRefresh = conversations.find(conversation => conversation.id === activeConversationId)?.updated_at;
        if (activeConversationId && threadVisible() && afterRefresh !== before) await loadMessages(activeConversationId);
    }

    function closeChat() {
        hidePanel('chat-drawer', 'nav-chat-btn');
    }

    // Avatar beside the name in the thread header (added once, next to the back button).
    function setThreadAvatar(conversation) {
        let avatar = $('chat-thread-avatar');
        if (!avatar) {
            const heading = $('chat-thread-heading');
            if (!heading?.parentElement) return;
            avatar = document.createElement('a');
            avatar.id = 'chat-thread-avatar';
            avatar.className = 'flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-brand-100 text-xs font-bold text-brand-700';
            heading.parentElement.before(avatar);
        }
        avatar.href = `/profile?user=${encodeURIComponent(conversation.otherId)}`;
        avatar.title = 'View profile';
        avatar.setAttribute('aria-label', `View ${conversation.otherName}'s profile`);
        avatar.innerHTML = memberAvatarContent(conversation);
    }

    async function openConversation(conversationId) {
        const conversation = conversations.find(item => item.id === conversationId);
        if (!conversation) return;
        activeConversationId = conversationId;
        $('chat-panel').classList.add('show-thread');
        markRead(conversation);
        renderConversationList();
        $('chat-thread-heading').innerHTML = `<a href="/profile?user=${encodeURIComponent(conversation.otherId)}" class="hover:text-brand-700 hover:underline" title="View profile">${escapeHTML(conversation.otherName)}</a>`;
        $('chat-thread-subheading').textContent = conversation.listingName;
        setThreadAvatar(conversation);
        threadMessages = [];
        threadPhotoUrls = new Map();
        $('chat-messages').innerHTML = '<p class="m-auto text-center text-sm text-slate-500">Loading messages…</p>';
        setComposerEnabled(true);
        await loadMessages(conversationId, { scroll: 'bottom' });
        if (window.matchMedia('(min-width: 640px)').matches) $('chat-message-input').focus();
    }

    async function getChatPhotoUrls(paths) {
        const now = Date.now();
        const missing = [...new Set(paths)].filter(path => !(chatPhotoUrlCache.get(path)?.expires > now));
        if (missing.length) {
            const { data, error } = await client.storage.from('chat-images').createSignedUrls(missing, 3600);
            if (error) throw error;
            (data || []).forEach(item => {
                if (item.signedUrl) chatPhotoUrlCache.set(item.path, { url: item.signedUrl, expires: now + 50 * 60 * 1000 });
            });
        }
        return new Map(paths.map(path => [path, chatPhotoUrlCache.get(path)?.url || null]));
    }

    // --- Thread (Messenger-style) ---
    // Messages from one sender sent close together form a group: tight spacing, joined corners, and the
    // other person's avatar only beside the last bubble. A centred time divider marks longer gaps.
    const GROUP_GAP_MS = 5 * 60 * 1000;
    const DIVIDER_GAP_MS = 30 * 60 * 1000;
    let threadMessages = []; // messages of the open conversation, oldest first (plus ones still sending)
    let threadPhotoUrls = new Map();

    function sameDay(a, b) {
        return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    }

    function dividerLabel(date) {
        const now = new Date();
        const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
        if (sameDay(date, now)) return time;
        const yesterday = new Date(now);
        yesterday.setDate(now.getDate() - 1);
        if (sameDay(date, yesterday)) return `Yesterday ${time}`;
        if (now - date < 6 * 24 * 60 * 60 * 1000) return `${date.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`;
        return date.toLocaleString(undefined, { month: 'short', day: 'numeric', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric', hour: 'numeric', minute: '2-digit' });
    }

    // Up to three emoji and nothing else: shown large without a bubble, like Messenger.
    function isEmojiOnly(text) {
        const trimmed = String(text || '').trim();
        if (!trimmed || trimmed.length > 24) return false;
        return /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️|\s)+$/u.test(trimmed)
            && (trimmed.match(/\p{Extended_Pictographic}/gu) || []).length <= 3;
    }

    // Corner radii: rounded everywhere except where the bubble joins its neighbours in the group.
    function bubbleCorners(mine, first, last) {
        const big = '18px';
        const small = '4px';
        const top = first ? big : small;
        const bottom = last ? big : small;
        return mine
            ? `border-radius:${big} ${top} ${bottom} ${big}`
            : `border-radius:${top} ${big} ${big} ${bottom}`;
    }

    function otherAvatarHTML(conversation) {
        const content = memberAvatarContent(conversation);
        return `<span class="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-brand-100 text-[11px] font-bold text-brand-700">${content}</span>`;
    }

    function nearBottom(container) {
        return container.scrollHeight - container.scrollTop - container.clientHeight < 80;
    }

    function renderThread({ scroll = 'auto' } = {}) {
        const container = $('chat-messages');
        const conversation = conversations.find(item => item.id === activeConversationId);
        if (!container || !conversation) return;
        const stick = scroll === 'bottom' || nearBottom(container);
        container.classList.remove('gap-3');

        if (!threadMessages.length) {
            container.innerHTML = `
                <div class="m-auto flex flex-col items-center px-4 text-center">
                    <span class="flex h-16 w-16 items-center justify-center overflow-hidden rounded-full bg-brand-100 text-xl font-bold text-brand-700">${memberAvatarContent(conversation)}</span>
                    <p class="mt-2 text-sm font-bold text-slate-900">${escapeHTML(conversation.otherName)}</p>
                    <p class="text-xs text-slate-500">${escapeHTML(conversation.listingName)}</p>
                    <p class="mt-3 text-sm text-slate-500">Say hello to start the conversation.</p>
                </div>`;
            return;
        }

        const lastMineIndex = threadMessages.map(message => message.sender_id === user.id).lastIndexOf(true);
        const parts = [];
        threadMessages.forEach((message, index) => {
            const previous = threadMessages[index - 1];
            const next = threadMessages[index + 1];
            const created = new Date(message.created_at);
            const showDivider = !previous || created - new Date(previous.created_at) >= DIVIDER_GAP_MS || !sameDay(created, new Date(previous.created_at));
            const joinsPrevious = !showDivider && previous && previous.sender_id === message.sender_id && created - new Date(previous.created_at) < GROUP_GAP_MS;
            const nextCreated = next ? new Date(next.created_at) : null;
            const joinsNext = next && next.sender_id === message.sender_id && nextCreated - created < GROUP_GAP_MS
                && nextCreated - created < DIVIDER_GAP_MS && sameDay(created, nextCreated);
            const mine = message.sender_id === user.id;

            if (showDivider) {
                parts.push(`<div class="my-3 text-center text-[11px] font-semibold text-slate-400">${escapeHTML(dividerLabel(created))}</div>`);
            }

            const fullTime = created.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
            const photoUrl = message.localPhotoUrl || (message.image_path ? threadPhotoUrls.get(message.image_path) : null);
            const emojiOnly = !message.image_path && !message.localPhotoUrl && isEmojiOnly(message.body);
            const corners = bubbleCorners(mine, !joinsPrevious, !joinsNext);
            const pieces = [];
            if (message.image_path || message.localPhotoUrl) {
                pieces.push(photoUrl
                    ? `<a href="${escapeHTML(photoUrl)}" target="_blank" rel="noopener" class="block overflow-hidden" style="${corners}"><img src="${escapeHTML(photoUrl)}" alt="Photo" loading="lazy" data-chat-photo class="max-h-64 w-full max-w-[240px] object-cover ${message.pending ? 'opacity-60' : ''}"></a>`
                    : `<p class="border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-500" style="${corners}">📷 Photo unavailable</p>`);
            }
            if (message.body) {
                pieces.push(emojiOnly
                    ? `<p class="px-1 text-4xl leading-tight">${escapeHTML(message.body.trim())}</p>`
                    : `<p class="whitespace-pre-wrap break-words px-3.5 py-2 text-sm leading-snug ${mine ? 'bg-brand-600 text-white' : 'bg-slate-200 text-slate-900'} ${message.pending ? 'opacity-70' : ''}" style="${corners}">${escapeHTML(message.body)}</p>`);
            }

            const avatar = !mine
                ? (joinsNext ? '<span class="w-7 shrink-0" aria-hidden="true"></span>' : otherAvatarHTML(conversation))
                : '';
            const status = mine && index === lastMineIndex
                ? `<p class="mt-0.5 pr-1 text-right text-[11px] text-slate-400">${message.failed ? '<span class="font-semibold text-rose-600">Not sent</span>' : message.pending ? 'Sending…' : `Sent ${escapeHTML(formatConversationTime(message.created_at))}${formatConversationTime(message.created_at) === 'now' ? '' : ' ago'}`}</p>`
                : '';

            parts.push(`
                <div class="group/msg flex items-end gap-2 ${mine ? 'justify-end' : 'justify-start'} ${joinsPrevious ? 'mt-0.5' : 'mt-2.5'}">
                    ${avatar}
                    <div class="flex max-w-[75%] flex-col gap-0.5 ${mine ? 'items-end' : 'items-start'}" title="${escapeHTML(fullTime)}">
                        ${pieces.join('')}
                    </div>
                    <time class="hidden shrink-0 self-center text-[10px] text-slate-400 group-hover/msg:block ${mine ? 'order-first' : ''}">${escapeHTML(created.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))}</time>
                </div>
                ${status}`);
        });
        container.innerHTML = parts.join('');
        if (stick) {
            container.scrollTop = container.scrollHeight;
            container.querySelectorAll('img[data-chat-photo]').forEach(image => {
                image.addEventListener('load', () => { container.scrollTop = container.scrollHeight; }, { once: true });
            });
        }
    }

    async function loadMessages(conversationId, { scroll = 'auto' } = {}) {
        try {
            const fetchMessages = columns => client.from('messages').select(columns).eq('conversation_id', conversationId).order('created_at', { ascending: true });
            let { data, error } = await fetchMessages('id, sender_id, body, image_path, created_at');
            if (error && error.code === '42703') ({ data, error } = await fetchMessages('id, sender_id, body, created_at'));
            if (error) throw error;
            if (conversationId !== activeConversationId) return;
            // "Deleted for me": only messages after that point are shown.
            const clearedAt = chatSettings.get(conversationId)?.cleared_at;
            if (clearedAt) data = (data || []).filter(message => new Date(message.created_at) > new Date(clearedAt));

            const photoPaths = (data || []).map(message => message.image_path).filter(Boolean);
            let photoUrls = new Map();
            if (photoPaths.length) {
                try {
                    photoUrls = await getChatPhotoUrls(photoPaths);
                } catch (photoError) {
                    console.warn('Chat photos could not load:', photoError.message);
                }
                if (conversationId !== activeConversationId) return;
            }

            // Keep bubbles that are still sending (or failed) after the saved messages.
            const unsent = threadMessages.filter(message => message.pending || message.failed);
            threadMessages = [...(data || []), ...unsent];
            threadPhotoUrls = photoUrls;
            renderThread({ scroll });
        } catch (error) {
            reportError(`Unable to load this conversation: ${error.message}`);
        }
    }

    function selectChatPhoto(input) {
        const file = input.files?.[0];
        input.value = '';
        if (!file) return;
        if (!CHAT_PHOTO_TYPES.includes(file.type)) return reportError('Choose a JPG, PNG, WebP or GIF photo.');
        if (file.size > CHAT_PHOTO_MAX_BYTES) return reportError('That photo is larger than 10 MB. Choose a smaller one.');
        clearChatPhoto();
        selectedChatPhoto = file;
        chatPhotoPreviewUrl = URL.createObjectURL(file);
        $('chat-photo-preview-image').src = chatPhotoPreviewUrl;
        $('chat-photo-preview-name').textContent = file.name;
        const preview = $('chat-photo-preview');
        preview.classList.remove('hidden');
        preview.classList.add('flex');
        updateSendButton();
        $('chat-message-input').focus();
    }

    function clearChatPhoto() {
        selectedChatPhoto = null;
        if (chatPhotoPreviewUrl) URL.revokeObjectURL(chatPhotoPreviewUrl);
        chatPhotoPreviewUrl = null;
        const preview = $('chat-photo-preview');
        preview.classList.add('hidden');
        preview.classList.remove('flex');
        $('chat-photo-preview-image').removeAttribute('src');
        updateSendButton();
    }

    // Send button: a thumbs-up (quick like) while the box is empty, like Messenger; the paper plane otherwise.
    function updateSendButton() {
        const button = $('chat-send-button');
        const input = $('chat-message-input');
        if (!button || !input) return;
        const like = !input.value.trim() && !selectedChatPhoto;
        if (button.dataset.mode === (like ? 'like' : 'send')) return;
        button.dataset.mode = like ? 'like' : 'send';
        button.setAttribute('aria-label', like ? 'Send a like' : 'Send message');
        button.title = like ? 'Send a like' : 'Send';
        button.innerHTML = like
            ? '<span class="text-xl leading-none" aria-hidden="true">👍</span>'
            : '<i data-lucide="send-horizontal" class="h-5 w-5"></i>';
        if (!like) lucide.createIcons({ root: button });
    }

    // The message box grows with its text up to about five lines.
    function autoSizeInput() {
        const input = $('chat-message-input');
        if (!input || input.tagName !== 'TEXTAREA') return;
        input.style.height = 'auto';
        input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
    }

    async function sendMessage(event) {
        event.preventDefault();
        if (!user || !activeConversationId) return;
        const conversationId = activeConversationId;
        const input = $('chat-message-input');
        let body = input.value.trim();
        const photo = selectedChatPhoto;
        if (!body && !photo) {
            // Only the thumbs-up button sends a like; Enter in an empty box does nothing.
            if (event.submitter !== $('chat-send-button')) return;
            body = '👍';
        }

        // Show the message straight away (Messenger-style), then save it.
        const pending = {
            id: `pending-${crypto.randomUUID()}`,
            sender_id: user.id,
            body,
            image_path: null,
            localPhotoUrl: photo ? URL.createObjectURL(photo) : null,
            created_at: new Date().toISOString(),
            pending: true
        };
        threadMessages.push(pending);
        input.value = '';
        autoSizeInput();
        clearChatPhoto();
        updateSendButton();
        renderThread({ scroll: 'bottom' });
        input.focus();

        try {
            let uploadedPath = null;
            if (photo) {
                const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }[photo.type];
                uploadedPath = `${conversationId}/${crypto.randomUUID()}.${extension}`;
                const { error: uploadError } = await client.storage.from('chat-images').upload(uploadedPath, photo, { contentType: photo.type, upsert: false });
                if (uploadError) throw uploadError;
            }
            const { error } = await client.from('messages').insert({ conversation_id: conversationId, sender_id: user.id, body, image_path: uploadedPath });
            if (error) throw error;
            threadMessages = threadMessages.filter(message => message !== pending);
            if (pending.localPhotoUrl) URL.revokeObjectURL(pending.localPhotoUrl);
            await loadConversations();
            if (activeConversationId === conversationId) await loadMessages(conversationId, { scroll: 'bottom' });
        } catch (error) {
            pending.pending = false;
            pending.failed = true;
            if (activeConversationId === conversationId) renderThread();
            reportError(`Unable to send your message: ${error.message}`);
        }
    }

    let chatLiveTimer = null;
    function refreshChatsLive() {
        clearTimeout(chatLiveTimer);
        chatLiveTimer = setTimeout(async () => {
            try {
                const refreshThread = activeConversationId && threadVisible();
                await Promise.all([loadConversations(), refreshThread ? loadMessages(activeConversationId) : Promise.resolve()]);
            } catch (error) {
                console.warn('Chats could not refresh:', error.message);
            }
        }, 400);
    }

    // Every message the member can see (RLS limits it to their conversations) updates the badge,
    // even while the chat panel is closed.
    function subscribeToMessages() {
        if (chatChannel || !user) return;
        chatChannel = client
            .channel(`chat-inbox-${user.id}`)
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, async payload => {
                if (payload.new.sender_id === user.id) return;
                try {
                    const refreshThread = payload.new.conversation_id === activeConversationId && threadVisible();
                    await Promise.all([loadConversations(), refreshThread ? loadMessages(activeConversationId) : Promise.resolve()]);
                } catch (error) {
                    reportError(`A new chat message arrived, but your chats could not refresh: ${error.message}`);
                }
            })
            // Read marks, removed messages, new or deleted chats, and archive/clear made on another device.
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages' }, refreshChatsLive)
            .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' }, refreshChatsLive)
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'conversations' }, refreshChatsLive)
            .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'conversations' }, refreshChatsLive)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'conversation_settings', filter: `user_id=eq.${user.id}` }, refreshChatsLive)
            .subscribe();
    }

    function toggleExpanded() {
        const panel = $('chat-panel');
        const button = $('chat-expand-button');
        const expanded = panel.classList.toggle('is-expanded');
        button.setAttribute('aria-pressed', String(expanded));
        button.setAttribute('aria-label', expanded ? 'Restore chat size' : 'Expand chats');
        button.title = expanded ? 'Restore size' : 'Expand chats';
        positionPanel($('chat-drawer'));
    }

    // --- Wiring ---
    // options: { client, user, onError, onSignInRequired, chat: true, cart: true }
    function init(options) {
        if (client) return; // already wired
        client = options.client;
        user = options.user || null;
        reportError = options.onError || reportError;
        if (options.onSignInRequired) onSignInRequired = options.onSignInRequired;
        const withChat = options.chat !== false;
        const withCart = options.cart !== false;

        if (withChat) {
            $('nav-chat-btn').addEventListener('click', () => (isOpen('chat-drawer') ? closeChat() : openChat()));
            document.querySelectorAll('[data-chat-close]').forEach(button => button.addEventListener('click', closeChat));
            $('chat-expand-button').addEventListener('click', toggleExpanded);
            document.querySelectorAll('[data-chat-list]').forEach(button => button.addEventListener('click', () => showChatList(button.dataset.chatList === 'search')));
            document.querySelectorAll('#chat-drawer .chat-filter-tab').forEach(button => button.addEventListener('click', () => setFilter(button.dataset.chatFilter)));
            $('chat-search').addEventListener('input', renderConversationList);
            $('conversation-list').addEventListener('click', event => {
                const action = event.target.closest('[data-chat-action]');
                if (action) {
                    const id = action.dataset.id;
                    const kind = action.dataset.chatAction;
                    if (kind === 'menu') {
                        confirmDeleteFor = null;
                        actionsOpenFor = actionsOpenFor === id ? null : id;
                        renderConversationList();
                    } else if (kind === 'archive' || kind === 'unarchive') {
                        setArchived(id, kind === 'archive');
                    } else if (kind === 'delete') {
                        actionsOpenFor = null;
                        confirmDeleteFor = id;
                        renderConversationList();
                    } else if (kind === 'delete-confirm') {
                        deleteForMe(id);
                    } else if (kind === 'cancel') {
                        confirmDeleteFor = null;
                        renderConversationList();
                    }
                    return;
                }
                const button = event.target.closest('[data-conversation-id]');
                if (button) {
                    actionsOpenFor = null;
                    confirmDeleteFor = null;
                    openConversation(button.dataset.conversationId);
                }
            });
            $('chat-message-form').addEventListener('submit', sendMessage);
            const messageInput = $('chat-message-input');
            messageInput.addEventListener('input', () => { autoSizeInput(); updateSendButton(); });
            // Enter sends, Shift+Enter starts a new line (IME composition is left alone).
            messageInput.addEventListener('keydown', event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
                    event.preventDefault();
                    if (messageInput.value.trim() || selectedChatPhoto) $('chat-message-form').requestSubmit();
                }
            });
            $('chat-photo-button').addEventListener('click', () => $('chat-photo-input').click());
            $('chat-photo-input').addEventListener('change', event => selectChatPhoto(event.target));
            $('chat-photo-clear').addEventListener('click', clearChatPhoto);
        }
        if (withCart) {
            $('nav-cart-btn').addEventListener('click', () => (isOpen('cart-drawer') ? closeCart() : openCart()));
            document.querySelectorAll('[data-cart-close]').forEach(button => button.addEventListener('click', closeCart));
            $('cart-items-container').addEventListener('click', event => {
                const button = event.target.closest('[data-cart-remove]');
                if (!button) return;
                writeCartIds(readCartIds().filter(id => id !== button.dataset.cartRemove));
                renderCart();
            });
            // The marketplace in another tab may change the cart.
            window.addEventListener('storage', event => {
                if (event.key !== 'renthub-cart') return;
                setBadge('cart-badge', readCartIds().length);
                if (isOpen('cart-drawer')) renderCart();
            });
            setBadge('cart-badge', readCartIds().length);
        }

        // Clicking elsewhere or pressing Escape closes an open panel. composedPath() still holds the
        // clicked element when the click re-rendered the panel and detached it.
        document.addEventListener('click', event => {
            const path = event.composedPath();
            if (withChat && isOpen('chat-drawer') && !path.includes($('chat-menu-container'))) closeChat();
            if (withCart && isOpen('cart-drawer') && !path.includes($('cart-menu-container'))) closeCart();
        });
        document.addEventListener('keydown', event => {
            if (event.key !== 'Escape') return;
            if (withChat && isOpen('chat-drawer')) { closeChat(); $('nav-chat-btn').focus(); }
            if (withCart && isOpen('cart-drawer')) { closeCart(); $('nav-cart-btn').focus(); }
        });
        window.addEventListener('resize', () => {
            ['chat-drawer', 'cart-drawer'].forEach(id => { if ($(id) && isOpen(id)) positionPanel($(id)); });
        });

        if (withChat && user) {
            loadConversations().catch(error => console.warn('Chats could not load:', error.message));
            subscribeToMessages();
        }
    }

    window.rentHubPanels = {
        init,
        openChat,
        closeChat,
        refreshChats,
        openCart,
        closeCart,
        isChatOpen: () => isOpen('chat-drawer'),
        activeConversationId: () => activeConversationId
    };
})();
