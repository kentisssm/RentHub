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
    const $ = id => document.getElementById(id);

    const ICONS = {
        rental_request: ['inbox', 'bg-amber-100 text-amber-700'],
        rental_accepted: ['calendar-check', 'bg-emerald-100 text-emerald-700'],
        rental_declined: ['calendar-x', 'bg-rose-100 text-rose-700'],
        rental_cancelled: ['calendar-x', 'bg-rose-100 text-rose-700'],
        rental_changed: ['calendar-clock', 'bg-sky-100 text-sky-700'],
        rental_returned: ['package-check', 'bg-sky-100 text-sky-700'],
        rental_completed: ['badge-check', 'bg-emerald-100 text-emerald-700'],
        change_request: ['calendar-clock', 'bg-amber-100 text-amber-700'],
        change_accepted: ['calendar-check', 'bg-emerald-100 text-emerald-700'],
        change_declined: ['calendar-x', 'bg-rose-100 text-rose-700'],
        message: ['message-square-text', 'bg-brand-100 text-brand-700'],
        listing_approved: ['circle-check', 'bg-emerald-100 text-emerald-700'],
        listing_rejected: ['circle-x', 'bg-rose-100 text-rose-700'],
        listing_removed: ['ban', 'bg-rose-100 text-rose-700'],
        identity_verified: ['badge-check', 'bg-emerald-100 text-emerald-700'],
        identity_rejected: ['shield-alert', 'bg-rose-100 text-rose-700'],
        report_resolved: ['flag', 'bg-slate-100 text-slate-700'],
        two_step_off: ['shield-off', 'bg-amber-100 text-amber-700'],
        two_step_on: ['shield-check', 'bg-emerald-100 text-emerald-700']
    };

    const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

    function timeAgo(value) {
        const seconds = Math.max(0, (Date.now() - new Date(value).getTime()) / 1000);
        if (seconds < 60) return 'Just now';
        if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
        if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
        if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
        return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    }

    function build() {
        const size = options.size === 11 ? 11 : 10;
        options.mount.innerHTML = `
            <div id="notif-menu-container" class="relative">
                <button id="nav-notif-btn" type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="notif-panel" aria-label="Notifications" title="Notifications"
                    class="group relative flex h-${size} w-${size} min-h-${size} min-w-${size} items-center justify-center rounded-xl p-0">
                    <span class="hdr-btn h-${size} w-${size}" aria-hidden="true"><i data-lucide="bell" class="h-5 w-5"></i></span>
                    <span id="notif-badge" class="absolute -right-1.5 -top-1.5 hidden min-h-4 min-w-4 items-center justify-center rounded-full border-2 border-white bg-rose-600 px-1 text-[9px] font-bold leading-none text-white">0</span>
                </button>
                <section id="notif-panel" role="dialog" aria-modal="false" aria-labelledby="notif-title"
                    class="fixed inset-x-2 top-16 z-50 hidden max-h-[75vh] supports-[height:100dvh]:max-h-[75dvh] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl shadow-slate-900/10 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96">
                    <header class="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
                        <h2 id="notif-title" class="text-lg font-bold text-slate-900">Notifications</h2>
                        <div class="flex items-center gap-1">
                            <button id="notif-read-all" type="button" class="min-h-9 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold text-brand-700 hover:bg-brand-50">Mark all read</button>
                            <button id="notif-settings" type="button" class="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200" aria-label="Notification settings" title="Notification settings"><i data-lucide="settings" class="h-4 w-4"></i></button>
                            <button id="notif-close" type="button" class="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200" aria-label="Close notifications"><i data-lucide="x" class="h-4 w-4"></i></button>
                        </div>
                    </header>
                    <ul id="notif-list" class="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto"></ul>
                </section>
            </div>`;
        lucide.createIcons({ root: options.mount });

        $('nav-notif-btn').addEventListener('click', () => (isOpen() ? close() : open()));
        $('notif-close').addEventListener('click', () => close(true));
        $('notif-read-all').addEventListener('click', markAllRead);
        $('notif-settings').addEventListener('click', () => {
            close();
            options.onOpenSettings?.();
        });
        $('notif-list').addEventListener('click', event => {
            const entry = event.target.closest('[data-notif-id]');
            if (entry) openItem(entry.dataset.notifId);
        });
        document.addEventListener('click', event => {
            if (isOpen() && !event.target.closest('#notif-menu-container')) close();
        });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && isOpen()) close(true);
        });
        window.addEventListener('focus', load);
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
        $('notif-panel').classList.add('hidden');
        $('notif-panel').classList.remove('flex');
        $('nav-notif-btn').setAttribute('aria-expanded', 'false');
        if (returnFocus) $('nav-notif-btn').focus();
    }

    function render() {
        const unread = items.filter(item => !item.read_at).length;
        const badge = $('notif-badge');
        badge.textContent = unread > 99 ? '99+' : String(unread);
        badge.classList.toggle('hidden', unread === 0);
        badge.classList.toggle('flex', unread > 0);
        $('nav-notif-btn').setAttribute('aria-label', unread ? `Notifications, ${unread} unread` : 'Notifications');
        $('notif-read-all').classList.toggle('invisible', unread === 0);

        const list = $('notif-list');
        if (!available) {
            list.innerHTML = '<li class="p-6 text-center text-sm text-slate-500">Notifications are not set up yet.</li>';
            return;
        }
        if (!items.length) {
            list.innerHTML = `<li class="flex flex-col items-center gap-2 p-8 text-center text-sm text-slate-500">
                <i data-lucide="bell-off" class="h-8 w-8 text-slate-300"></i>
                No notifications yet. Rental requests, replies, chats and reviews of your listings show up here.
            </li>`;
            lucide.createIcons({ root: list });
            return;
        }
        list.innerHTML = items.map(item => {
            const [icon, tone] = ICONS[item.kind] || ['bell', 'bg-slate-100 text-slate-700'];
            return `
                <li>
                    <button type="button" data-notif-id="${escapeHTML(item.id)}" class="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-slate-50 ${item.read_at ? '' : 'bg-brand-50/50'}">
                        <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${tone}"><i data-lucide="${icon}" class="h-5 w-5"></i></span>
                        <span class="min-w-0 flex-1">
                            <span class="block text-sm font-bold text-slate-900">${escapeHTML(item.title)}</span>
                            <span class="mt-0.5 line-clamp-3 block text-sm text-slate-600">${escapeHTML(item.body)}</span>
                            <span class="mt-1 block text-xs ${item.read_at ? 'text-slate-400' : 'font-semibold text-brand-700'}">${escapeHTML(timeAgo(item.created_at))}</span>
                        </span>
                        ${item.read_at ? '' : '<span class="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-brand-600" aria-label="Unread"></span>'}
                    </button>
                </li>`;
        }).join('');
        lucide.createIcons({ root: list });
    }

    async function load() {
        if (!options.user || loading) return;
        loading = true;
        try {
            const { data, error } = await options.client
                .from('notifications')
                .select('id, kind, title, body, link, read_at, created_at')
                .order('created_at', { ascending: false })
                .limit(50);
            if (error) {
                // The table is missing until the latest supabase-schema.sql runs.
                if (error.code === 'PGRST205' || /notifications/.test(error.message)) available = false;
                else console.warn('Notifications could not load:', error.message);
            } else {
                available = true;
                items = data || [];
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
        window.location.assign(item.link);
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
