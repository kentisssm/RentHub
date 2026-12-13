// Notification bell, shared by the marketplace and the profile page.
// Lists every activity the database recorded for the member (rental requests and answers, chats,
// listing and ID reviews, reports). Members turn it off in Settings > Notifications.
// Expects supabase-js and lucide.
//
// window.rentHubNotifications.init({
//     client,          // the Supabase client
//     user,            // the signed-in auth user (nothing is shown without one)
//     mount,           // element the bell is placed in
//     size,            // 10 or 11: button size, to match the other header buttons
//     onNavigate,      // optional: called with a link; return true if the page handled it itself
//     onOpenSettings   // optional: opens Settings > Notifications
// })
// window.rentHubNotifications.sendEmails()  // asks the server to send queued rental emails right away
(function () {
    let options = {};
    let items = [];
    let channel = null;
    let loading = false;
    let available = true;
    let filter = 'all';               // 'all' or 'unread'
    const names = new Map();          // actor id -> display name
    const $ = id => document.getElementById(id);

    // [icon, small badge colour on the member's photo, large circle colour for RentHub's own notices]
    const ICONS = {
        rental_request: ['inbox', 'bg-amber-500', 'bg-amber-100 text-amber-700'],
        rental_accepted: ['calendar-check', 'bg-emerald-500', 'bg-emerald-100 text-emerald-700'],
        rental_declined: ['calendar-x', 'bg-rose-500', 'bg-rose-100 text-rose-700'],
        rental_cancelled: ['calendar-x', 'bg-rose-500', 'bg-rose-100 text-rose-700'],
        rental_changed: ['calendar-clock', 'bg-sky-500', 'bg-sky-100 text-sky-700'],
        rental_returned: ['package-check', 'bg-sky-500', 'bg-sky-100 text-sky-700'],
        rental_completed: ['badge-check', 'bg-emerald-500', 'bg-emerald-100 text-emerald-700'],
        change_request: ['calendar-clock', 'bg-amber-500', 'bg-amber-100 text-amber-700'],
        change_accepted: ['calendar-check', 'bg-emerald-500', 'bg-emerald-100 text-emerald-700'],
        change_declined: ['calendar-x', 'bg-rose-500', 'bg-rose-100 text-rose-700'],
        message: ['message-circle', 'bg-brand-600', 'bg-brand-100 text-brand-700'],
        listing_approved: ['circle-check', 'bg-emerald-500', 'bg-emerald-100 text-emerald-700'],
        listing_rejected: ['circle-x', 'bg-rose-500', 'bg-rose-100 text-rose-700'],
        listing_removed: ['ban', 'bg-rose-500', 'bg-rose-100 text-rose-700'],
        identity_verified: ['badge-check', 'bg-emerald-500', 'bg-emerald-100 text-emerald-700'],
        identity_rejected: ['shield-alert', 'bg-rose-500', 'bg-rose-100 text-rose-700'],
        business_verified: ['badge-check', 'bg-amber-500', 'bg-amber-100 text-amber-700'],
        business_rejected: ['store', 'bg-rose-500', 'bg-rose-100 text-rose-700'],
        report_resolved: ['flag', 'bg-slate-500', 'bg-slate-200 text-slate-700'],
        two_step_off: ['shield-off', 'bg-amber-500', 'bg-amber-100 text-amber-700'],
        two_step_on: ['shield-check', 'bg-emerald-500', 'bg-emerald-100 text-emerald-700'],
        co_admin_on: ['user-plus', 'bg-violet-500', 'bg-violet-100 text-violet-700'],
        co_admin_off: ['user-minus', 'bg-slate-500', 'bg-slate-200 text-slate-700'],
        admin_listing: ['store', 'bg-violet-500', 'bg-violet-100 text-violet-700'],
        admin_identity: ['id-card', 'bg-violet-500', 'bg-violet-100 text-violet-700'],
        admin_business: ['store', 'bg-violet-500', 'bg-violet-100 text-violet-700'],
        admin_report: ['flag', 'bg-rose-600', 'bg-rose-100 text-rose-700']
    };
    const DEFAULT_ICON = ['bell', 'bg-slate-500', 'bg-slate-200 text-slate-700'];

    const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

    // Short times: "Just now", "7m", "2h", "3d", "2w", then the date.
    function timeAgo(value) {
        const seconds = Math.max(0, (Date.now() - new Date(value).getTime()) / 1000);
        if (seconds < 60) return 'Just now';
        if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
        if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
        if (seconds < 604800) return `${Math.floor(seconds / 86400)}d`;
        if (seconds < 4 * 604800) return `${Math.floor(seconds / 604800)}w`;
        return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    }

    function build() {
        const size = options.size === 11 ? 11 : 10;
        const tab = (value, label) => `<button type="button" data-notif-filter="${value}" role="tab"
            class="min-h-9 rounded-full px-3.5 text-sm font-semibold text-slate-700 hover:bg-slate-100 aria-selected:bg-brand-50 aria-selected:text-brand-700">${label}</button>`;
        options.mount.innerHTML = `
            <div id="notif-menu-container" class="relative">
                <button id="nav-notif-btn" type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="notif-panel" aria-label="Notifications" title="Notifications"
                    class="group relative flex h-${size} w-${size} min-h-${size} min-w-${size} items-center justify-center rounded-xl p-0">
                    <span class="hdr-btn h-${size} w-${size}" aria-hidden="true"><i data-lucide="bell" class="h-5 w-5"></i></span>
                    <span id="notif-badge" class="absolute -right-1.5 -top-1.5 hidden min-h-4 min-w-4 items-center justify-center rounded-full border-2 border-white bg-rose-600 px-1 text-[9px] font-bold leading-none text-white">0</span>
                </button>
                <section id="notif-panel" role="dialog" aria-modal="false" aria-labelledby="notif-title"
                    class="fixed inset-x-2 top-16 z-50 hidden max-h-[80vh] supports-[height:100dvh]:max-h-[80dvh] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl shadow-slate-900/10 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[24rem]">
                    <header class="px-4 pb-2 pt-3">
                        <div class="flex items-center justify-between gap-2">
                            <h2 id="notif-title" class="text-2xl font-bold text-slate-900">Notifications</h2>
                            <div class="flex items-center gap-1">
                                <div class="relative">
                                    <button id="notif-more" type="button" aria-haspopup="menu" aria-expanded="false" aria-label="More options" title="More options"
                                        class="flex h-9 w-9 items-center justify-center rounded-full text-slate-600 hover:bg-slate-100"><i data-lucide="ellipsis" class="h-5 w-5"></i></button>
                                    <div id="notif-more-menu" role="menu" class="absolute right-0 top-full z-10 mt-1 hidden w-60 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl shadow-slate-900/10">
                                        <button id="notif-read-all" type="button" role="menuitem" class="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50">
                                            <i data-lucide="check-check" class="h-4 w-4"></i>Mark all as read</button>
                                        <button id="notif-settings" type="button" role="menuitem" class="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm font-semibold text-slate-800 hover:bg-slate-100">
                                            <i data-lucide="settings" class="h-4 w-4"></i>Notification settings</button>
                                    </div>
                                </div>
                                <button id="notif-close" type="button" class="flex h-9 w-9 items-center justify-center rounded-full text-slate-600 hover:bg-slate-100 sm:hidden" aria-label="Close notifications"><i data-lucide="x" class="h-5 w-5"></i></button>
                            </div>
                        </div>
                        <div class="mt-2 flex gap-1" role="tablist" aria-label="Show">${tab('all', 'All')}${tab('unread', 'Unread')}</div>
                    </header>
                    <div id="notif-list" class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2"></div>
                </section>
            </div>`;
        lucide.createIcons({ root: options.mount });

        $('nav-notif-btn').addEventListener('click', () => (isOpen() ? close() : open()));
        $('notif-close').addEventListener('click', () => close(true));
        $('notif-more').addEventListener('click', event => {
            event.stopPropagation();
            toggleMoreMenu();
        });
        $('notif-read-all').addEventListener('click', () => {
            toggleMoreMenu(false);
            markAllRead();
        });
        $('notif-settings').addEventListener('click', () => {
            close();
            options.onOpenSettings?.();
        });
        $('notif-panel').querySelector('[role="tablist"]').addEventListener('click', event => {
            const button = event.target.closest('[data-notif-filter]');
            if (!button) return;
            filter = button.dataset.notifFilter;
            render();
        });
        $('notif-list').addEventListener('click', event => {
            const entry = event.target.closest('[data-notif-id]');
            if (entry) openItem(entry.dataset.notifId);
        });
        document.addEventListener('click', event => {
            if (!isOpen()) return;
            if (!event.target.closest('#notif-menu-container')) close();
            else if (!event.target.closest('#notif-more, #notif-more-menu')) toggleMoreMenu(false);
        });
        document.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || !isOpen()) return;
            if (!$('notif-more-menu').classList.contains('hidden')) {
                toggleMoreMenu(false);
                $('notif-more').focus();
            } else close(true);
        });
        window.addEventListener('focus', load);
    }

    function toggleMoreMenu(show) {
        const menu = $('notif-more-menu');
        const visible = show ?? menu.classList.contains('hidden');
        menu.classList.toggle('hidden', !visible);
        $('notif-more').setAttribute('aria-expanded', String(visible));
    }

    const isOpen = () => !$('notif-panel').classList.contains('hidden');

    function open() {
        $('notif-panel').classList.remove('hidden');
        $('notif-panel').classList.add('flex');
        $('nav-notif-btn').setAttribute('aria-expanded', 'true');
        render();
        load();
    }

    function close(returnFocus = false) {
        toggleMoreMenu(false);
        $('notif-panel').classList.add('hidden');
        $('notif-panel').classList.remove('flex');
        $('nav-notif-btn').setAttribute('aria-expanded', 'false');
        if (returnFocus) $('nav-notif-btn').focus();
    }

    // The sentence, with the member's name in bold: "<b>Ana</b> wants to rent Tiger from…".
    function sentenceHTML(item, name) {
        const body = String(item.body || '');
        if (item.kind === 'message') {
            const text = name && body.startsWith(`${name}: `) ? body.slice(name.length + 2) : body.replace(/^[^:]{1,80}:\s/, '');
            const who = escapeHTML(name || 'A member');
            return text === 'sent a photo'
                ? `<strong class="font-bold">${who}</strong> sent you a photo.`
                : `<strong class="font-bold">${who}</strong> sent you a message: “${escapeHTML(text)}”`;
        }
        if (name && body.startsWith(name)) return `<strong class="font-bold">${escapeHTML(name)}</strong>${escapeHTML(body.slice(name.length))}`;
        // RentHub's own notices (listing and ID reviews, reports, two-step login): the title in bold.
        return `<strong class="font-bold">${escapeHTML(item.title)}</strong>${body ? ` · ${escapeHTML(body)}` : ''}`;
    }

    function itemHTML(item) {
        const [icon, badgeTone, circleTone] = ICONS[item.kind] || DEFAULT_ICON;
        const unread = !item.read_at;
        const name = item.actor_id ? names.get(item.actor_id) || '' : '';
        const photo = item.actor_id ? window.rentHubAvatars?.photoFor(item.actor_id) : null;
        const avatar = item.actor_id
            ? `<span class="relative h-14 w-14 shrink-0">
                    <span class="flex h-14 w-14 items-center justify-center overflow-hidden rounded-full bg-slate-200 text-lg font-bold text-slate-700">${window.rentHubAvatars ? window.rentHubAvatars.avatarContent(name || 'R', photo) : escapeHTML((name || 'R').charAt(0))}</span>
                    <span class="absolute -bottom-0.5 -right-0.5 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white ${badgeTone} text-white"><i data-lucide="${icon}" class="h-3.5 w-3.5"></i></span>
                </span>`
            : `<span class="flex h-14 w-14 shrink-0 items-center justify-center rounded-full ${circleTone}"><i data-lucide="${icon}" class="h-6 w-6"></i></span>`;
        return `
            <li>
                <button type="button" data-notif-id="${escapeHTML(item.id)}" class="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-slate-100">
                    ${avatar}
                    <span class="min-w-0 flex-1">
                        <span class="line-clamp-3 block text-[0.9375rem] leading-snug ${unread ? 'text-slate-900' : 'text-slate-500'}">${sentenceHTML(item, name)}</span>
                        <span class="mt-0.5 block text-xs ${unread ? 'font-bold text-brand-600' : 'text-slate-400'}">${escapeHTML(timeAgo(item.created_at))}</span>
                    </span>
                    ${unread ? '<span class="h-3 w-3 shrink-0 rounded-full bg-brand-600" aria-label="Unread"></span>' : '<span class="w-3 shrink-0"></span>'}
                </button>
            </li>`;
    }

    function render() {
        const unread = items.filter(item => !item.read_at).length;
        const badge = $('notif-badge');
        badge.textContent = unread > 99 ? '99+' : String(unread);
        badge.classList.toggle('hidden', unread === 0);
        badge.classList.toggle('flex', unread > 0);
        $('nav-notif-btn').setAttribute('aria-label', unread ? `Notifications, ${unread} unread` : 'Notifications');
        $('notif-read-all').disabled = unread === 0;
        for (const button of document.querySelectorAll('[data-notif-filter]')) {
            button.setAttribute('aria-selected', String(button.dataset.notifFilter === filter));
        }

        const list = $('notif-list');
        if (!available) {
            list.innerHTML = '<p class="p-6 text-center text-sm text-slate-500">Notifications are not set up yet.</p>';
            return;
        }
        const shown = filter === 'unread' ? items.filter(item => !item.read_at) : items;
        if (!shown.length) {
            list.innerHTML = `<div class="flex flex-col items-center gap-2 p-8 text-center text-sm text-slate-500">
                <i data-lucide="bell-off" class="h-8 w-8 text-slate-300"></i>
                ${filter === 'unread' ? 'You\'re all caught up.' : 'No notifications yet. Rental requests, replies, chats and reviews of your listings show up here.'}
            </div>`;
            lucide.createIcons({ root: list });
            return;
        }
        // "New": the last 24 hours. "Earlier": everything before.
        const dayAgo = Date.now() - 86400000;
        const fresh = shown.filter(item => new Date(item.created_at).getTime() >= dayAgo);
        const earlier = shown.filter(item => new Date(item.created_at).getTime() < dayAgo);
        const group = (label, entries) => entries.length
            ? `<h3 class="px-2 pb-1 pt-3 text-base font-bold text-slate-900">${label}</h3><ul>${entries.map(itemHTML).join('')}</ul>`
            : '';
        list.innerHTML = group('New', fresh) + group('Earlier', earlier);
        lucide.createIcons({ root: list });
    }

    // Names and profile photos of the members the notifications are about.
    async function loadPeople() {
        const ids = [...new Set(items.map(item => item.actor_id).filter(Boolean))];
        const missing = ids.filter(id => !names.has(id));
        const tasks = [window.rentHubAvatars?.loadProfilePhotos(options.client, ids)];
        if (missing.length) {
            tasks.push(options.client.from('profiles').select('id, display_name').in('id', missing).then(({ data }) => {
                for (const id of missing) names.set(id, '');
                for (const row of data || []) names.set(row.id, row.display_name || '');
            }));
        }
        await Promise.allSettled(tasks);
    }

    async function load() {
        if (!options.user || loading) return;
        loading = true;
        try {
            const { data, error } = await options.client
                .from('notifications')
                .select('id, kind, title, body, link, read_at, created_at, actor_id')
                .order('created_at', { ascending: false })
                .limit(50);
            if (error) {
                // The table is missing until the latest supabase-schema.sql runs.
                if (error.code === 'PGRST205' || /notifications/.test(error.message)) available = false;
                else console.warn('Notifications could not load:', error.message);
            } else {
                available = true;
                items = data || [];
                render();
                await loadPeople();
            }
            render();
        } finally {
            loading = false;
        }
    }

    async function markRead(ids) {
        if (!ids.length) return;
        const readAt = new Date().toISOString();
        for (const item of items) if (ids.includes(item.id)) item.read_at = readAt;
        render();
        const { error } = await options.client.from('notifications').update({ read_at: readAt }).in('id', ids);
        if (error) console.warn('Notifications could not be marked read:', error.message);
    }

    function markAllRead() {
        return markRead(items.filter(item => !item.read_at).map(item => item.id));
    }

    async function openItem(id) {
        const item = items.find(entry => entry.id === id);
        if (!item) return;
        if (!item.read_at) await markRead([id]);
        if (!item.link) return;
        close();
        if (options.onNavigate?.(item.link)) return;
        // Links are site addresses ("/home?open=…"); older ones were relative ("index.html?open=…").
        window.location.assign(item.link.startsWith('/') ? item.link : `/${item.link}`);
    }

    function subscribe() {
        if (channel) return;
        channel = options.client
            .channel(`notifications-${options.user.id}`)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${options.user.id}` }, payload => {
                load();
                // Lets the page refresh whatever the notification is about (a rental, a listing review, an ID check...).
                if (payload.eventType === 'INSERT' && payload.new) {
                    window.dispatchEvent(new CustomEvent('renthub:notification', { detail: payload.new }));
                }
            })
            .subscribe();
    }

    function init(config) {
        options = config;
        if (!config.user || !config.mount) return;
        build();
        load();
        subscribe();
        window.setInterval(() => {
            if (document.visibilityState === 'visible') load();
        }, 60000);
    }

    // Sends the rental emails the member's last action queued. Failures only show in the console:
    // the request itself already went through.
    async function sendEmails() {
        if (!options.client) return;
        try {
            const { error } = await options.client.functions.invoke('notification-emails', { body: {} });
            if (error) console.warn('Notification emails could not be sent:', error.message);
        } catch (error) {
            console.warn('Notification emails could not be sent:', error.message);
        }
    }

    window.rentHubNotifications = { init, sendEmails, refresh: load };
})();
