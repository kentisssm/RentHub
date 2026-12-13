// This publishable key is intended for browser use; row-level security is enforced by supabase-schema.sql.
window.rentHubSupabase = window.supabase.createClient(
    'https://ajoskyugppxtacubuvri.supabase.co',
    'sb_publishable_4JzUu-JS5BHbu8IYeJ5ZLA_dBRS5T59'
);

// Two-step login: a member who turned it on but has not entered the authenticator code yet
// (for example, they closed the sign-in page after the password) is sent back to finish signing in.
// Pages wait for rentHubTwoStepCheck (false while leaving for the sign-in page) before loading account data.
// Pages are served at clean addresses (/home, /login, /profile, /viewlisting, /admin...) and also as *.html.
window.rentHubPage = window.location.pathname.replace(/^\/+/, '').replace(/\.html$/, '').split('/')[0] || 'home';
window.rentHubTwoStepCheck = window.rentHubPage === 'login'
    ? Promise.resolve(true)
    : window.rentHubSupabase.auth.mfa.getAuthenticatorAssuranceLevel().then(({ data }) => {
        if (data && data.nextLevel === 'aal2' && data.currentLevel !== 'aal2') {
            const next = ['profile', 'viewlisting'].includes(window.rentHubPage) ? `?next=/${window.rentHubPage}` : '';
            window.location.replace(`/login${next}`);
            return false;
        }
        return true;
    }).catch(() => true);

// Locked accounts (/admin > Accounts > Lock): the member can sign in and look around, but every change
// (posting, renting, messaging, verifying, settings, uploads) shows the "Your account is locked" pop-up.
// The database refuses those changes too; this only stops them early and explains why.
// Banned accounts (Accounts > Ban) lose all access: an open page covers itself, signs out and goes to the
// sign-in page at once, and the database refuses the old session everywhere.
//   window.rentHubLock.guard()     // true (and shows the pop-up) when the account is locked
//   window.rentHubLock.isLocked()
(function () {
    const client = window.rentHubSupabase;
    const MESSAGE = 'Your account is locked.';
    const state = { locked: false, banned: false };
    const WRITES = ['insert', 'update', 'upsert', 'delete'];
    const EXEMPT_TABLES = new Set(['notifications', 'notification_preferences']); // reading and clearing the bell is fine
    const WRITE_FUNCTIONS = new Set(['respond_to_booking_change', 'owner_change_booking', 'request_rental_completion', 'confirm_rental_completion', 'delete_my_account']);
    const WRITE_EDGE_FUNCTIONS = new Set(['contact-verification', 'verify-identity']);
    const isLockError = error => Boolean(error) && (error.hint === 'account_locked' || /account is locked/i.test(error.message || ''));
    const isBanError = error => Boolean(error) && (error.hint === 'account_banned' || /account (was|is) banned/i.test(error.message || ''));
    const lockedError = () => Object.assign(new Error(MESSAGE), { code: 'ACCOUNT_LOCKED', hint: 'account_locked', details: '' });

    let popup = null;
    let returnFocus = null;
    function closePopup() {
        if (!popup || popup.classList.contains('hidden')) return;
        popup.classList.add('hidden');
        popup.classList.remove('flex');
        returnFocus?.focus?.();
    }
    function showPopup() {
        if (!popup) {
            popup = document.createElement('div');
            popup.className = 'fixed inset-0 z-[90] hidden items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm';
            popup.innerHTML = `
                <div role="alertdialog" aria-modal="true" aria-labelledby="account-locked-title" aria-describedby="account-locked-text"
                    class="w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-2xl">
                    <div class="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-rose-100 text-rose-600">
                        <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                    </div>
                    <h2 id="account-locked-title" class="mt-4 text-lg font-bold text-slate-900">Your account is locked</h2>
                    <p id="account-locked-text" class="mt-2 text-sm leading-relaxed text-slate-600">You can still look around RentHub, but you can't post, rent, message, verify or change your account while it is locked. Contact RentHub support if you think this is a mistake.</p>
                    <button type="button" data-locked-okay class="mt-6 min-h-12 w-full rounded-xl bg-brand-600 px-4 text-sm font-bold text-white hover:bg-brand-700">Okay</button>
                </div>`;
            const close = closePopup;
            popup.addEventListener('click', event => {
                if (event.target === popup || event.target.closest('[data-locked-okay]')) close();
            });
            popup.addEventListener('keydown', event => {
                if (event.key === 'Escape') {
                    event.stopPropagation();
                    close();
                }
            });
            document.body.appendChild(popup);
        }
        if (!popup.classList.contains('hidden')) return;
        returnFocus = document.activeElement;
        popup.classList.remove('hidden');
        popup.classList.add('flex');
        popup.querySelector('[data-locked-okay]').focus();
    }

    // Banned: cover the page so nothing can be pressed, end the session in this browser, go to sign-in.
    async function kickOut() {
        if (state.banned) return;
        state.banned = true;
        const cover = document.createElement('div');
        cover.setAttribute('role', 'alert');
        cover.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:1rem;background:#0f172a;color:#fff;text-align:center;font:600 1.125rem/1.6 Inter,system-ui,sans-serif';
        cover.textContent = 'Your account was banned. Signing you out…';
        (document.body || document.documentElement).appendChild(cover);
        for (const type of ['keydown', 'submit']) {
            window.addEventListener(type, event => {
                event.preventDefault();
                event.stopImmediatePropagation();
            }, true);
        }
        document.activeElement?.blur?.();
        try {
            // Don't let a slow connection keep the member on the page.
            await Promise.race([
                client.auth.signOut({ scope: 'local' }),
                new Promise(resolve => setTimeout(resolve, 3000))
            ]);
        } catch {
            // The saved session is removed below either way.
        }
        try {
            localStorage.removeItem(client.auth.storageKey);
        } catch {
            // Storage blocked: there is no saved session to remove.
        }
        window.location.replace('/login?banned=1');
    }

    // A real query: the database has the final say. If it says the account is locked, show the pop-up;
    // if the change went through, the account is no longer locked (unlocked after the page last checked).
    function watch(query) {
        if (!query || typeof query.then !== 'function') return query;
        const then = query.then.bind(query);
        query.then = (resolve, reject) => then(result => {
            if (isBanError(result?.error)) kickOut();
            else if (isLockError(result?.error)) setLocked(true, true);
            else if (!result?.error && state.locked) refresh();
            return result;
        }).then(resolve, reject);
        return query;
    }

    function setLocked(locked, show = false) {
        state.locked = locked;
        if (locked && show) showPopup();
        if (!locked) closePopup();
    }

    const from = client.from.bind(client);
    client.from = table => {
        const builder = from(table);
        if (EXEMPT_TABLES.has(table)) return builder;
        for (const method of WRITES) {
            const original = builder[method].bind(builder);
            builder[method] = (...args) => watch(original(...args));
        }
        return builder;
    };

    const rpc = client.rpc.bind(client);
    client.rpc = (name, ...args) => (WRITE_FUNCTIONS.has(name) ? watch(rpc(name, ...args)) : rpc(name, ...args));

    // Uploads, Edge Functions and account changes: when the page thinks the account is locked,
    // ask the database again first, so an account unlocked a moment ago works right away.
    const checked = original => async (...args) => {
        if (state.locked && (await refresh())) {
            showPopup();
            return { data: null, error: lockedError() };
        }
        const result = await original(...args);
        if (result?.error) refresh(); // Refused: maybe the account was just locked or banned.
        return result;
    };

    // storage and functions are created anew on each access: keep one of each so the checks stay in place.
    const storage = client.storage;
    const storageFrom = storage.from.bind(storage);
    storage.from = bucket => {
        const bucketApi = storageFrom(bucket);
        for (const method of ['upload', 'update', 'remove', 'move', 'copy']) {
            if (typeof bucketApi[method] !== 'function') continue;
            const original = bucketApi[method].bind(bucketApi);
            bucketApi[method] = checked(original);
        }
        return bucketApi;
    };
    Object.defineProperty(client, 'storage', { value: storage, configurable: true });

    const functions = client.functions;
    const invoke = functions.invoke.bind(functions);
    const checkedInvoke = checked(invoke);
    functions.invoke = (name, ...args) => (WRITE_EDGE_FUNCTIONS.has(name) ? checkedInvoke(name, ...args) : invoke(name, ...args));
    Object.defineProperty(client, 'functions', { value: functions, configurable: true });

    for (const [target, method] of [[client.auth, 'updateUser'], [client.auth.mfa, 'enroll'], [client.auth.mfa, 'unenroll']]) {
        const original = target[method].bind(target);
        target[method] = checked(original);
    }

    let channel = null;
    let channelUser = null;
    async function refresh() {
        if (state.banned) return true;
        try {
            const { data: { session } } = await client.auth.getSession();
            if (!session) {
                setLocked(false);
                listen(null);
                return false;
            }
            listen(session.user.id);
            const { data, error } = await from('account_moderation').select('locked, banned').eq('user_id', session.user.id).maybeSingle();
            if (!error) {
                if (data?.banned) kickOut();
                else setLocked(data?.locked === true);
            }
        } catch {
            // Can't tell: leave it to the database.
        }
        return state.locked;
    }

    // Live: the moment an admin locks or unlocks this account, the page knows (no reload needed).
    function listen(userId) {
        if (userId === channelUser) return;
        if (channel) client.removeChannel(channel);
        channel = null;
        channelUser = userId;
        if (!userId) return;
        channel = client.channel(`account-lock-${userId}`)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'account_moderation', filter: `user_id=eq.${userId}` }, payload => {
                if (payload.new?.banned === true) kickOut();
                else if (payload.new && typeof payload.new.locked === 'boolean') setLocked(payload.new.locked);
                else refresh();
            })
            .subscribe(status => {
                if (status === 'SUBSCRIBED') refresh();
            });
    }

    // The sign-in and admin pages don't need it.
    const checks = !['login', 'admin'].includes(window.rentHubPage);
    const ready = checks ? window.rentHubTwoStepCheck.then(ok => (ok ? refresh() : false)) : Promise.resolve(false);
    if (checks) {
        window.addEventListener('focus', refresh);
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') refresh();
        });
        // Backup for when live updates are cut off (weak signal, phone asleep).
        setInterval(() => {
            if (document.visibilityState === 'visible') refresh();
        }, 15000);
        client.auth.onAuthStateChange(event => {
            if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') setTimeout(refresh, 0);
        });
    }

    window.rentHubLock = {
        ready,
        refresh,
        isLocked: () => state.locked,
        show: showPopup,
        guard() {
            if (state.banned) return true;
            if (!state.locked) return false;
            showPopup();
            // Double-check with the database: if the account was just unlocked, close the pop-up at once.
            refresh();
            return true;
        }
    };
})();

// Live signals shared by the pages.
//   window.rentHubLive.onListingsChanged(callback)   // a listing was hidden, removed or deleted, or its owner banned
//   window.addEventListener('renthub:notification', event => event.detail.kind)   // sent by renthub-notifications.js
(function () {
    const client = window.rentHubSupabase;
    const listeners = new Set();
    let channel = null;
    function onListingsChanged(callback) {
        listeners.add(callback);
        if (!channel) {
            channel = client.channel('renthub-public')
                .on('broadcast', { event: 'listings_changed' }, ({ payload }) => {
                    for (const listener of listeners) {
                        try {
                            listener(payload || {});
                        } catch (error) {
                            console.warn('Live listing update failed:', error.message);
                        }
                    }
                })
                .subscribe();
        }
        return () => listeners.delete(callback);
    }
    window.rentHubLive = { onListingsChanged };
})();
