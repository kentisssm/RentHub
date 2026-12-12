// This publishable key is intended for browser use; row-level security is enforced by supabase-schema.sql.
window.rentHubSupabase = window.supabase.createClient(
    'https://ajoskyugppxtacubuvri.supabase.co',
    'sb_publishable_4JzUu-JS5BHbu8IYeJ5ZLA_dBRS5T59'
);

// Two-step login: a member who turned it on but has not entered the authenticator code yet
// (for example, they closed the sign-in page after the password) is sent back to finish signing in.
// Pages wait for rentHubTwoStepCheck (false while leaving for the sign-in page) before loading account data.
window.rentHubTwoStepCheck = /\/login\.html$/.test(window.location.pathname)
    ? Promise.resolve(true)
    : window.rentHubSupabase.auth.mfa.getAuthenticatorAssuranceLevel().then(({ data }) => {
        if (data && data.nextLevel === 'aal2' && data.currentLevel !== 'aal2') {
            const next = /\/profile\.html$/.test(window.location.pathname) ? '?next=profile.html' : '';
            window.location.replace(`login.html${next}`);
            return false;
        }
        return true;
    }).catch(() => true);

// Locked accounts (admin.html > Accounts > Lock): the member can sign in and look around, but every change
// (posting, renting, messaging, verifying, settings, uploads) shows the "Your account is locked" pop-up.
// The database refuses those changes too; this only stops them early and explains why.
//   window.rentHubLock.guard()     // true (and shows the pop-up) when the account is locked
//   window.rentHubLock.isLocked()
(function () {
    const client = window.rentHubSupabase;
    const MESSAGE = 'Your account is locked.';
    const state = { locked: false };
    const WRITES = ['insert', 'update', 'upsert', 'delete'];
    const EXEMPT_TABLES = new Set(['notifications', 'notification_preferences']); // reading and clearing the bell is fine
    const WRITE_FUNCTIONS = new Set(['respond_to_booking_change', 'owner_change_booking', 'request_rental_completion', 'confirm_rental_completion', 'delete_my_account']);
    const WRITE_EDGE_FUNCTIONS = new Set(['contact-verification', 'verify-identity']);
    const isLockError = error => Boolean(error) && (error.hint === 'account_locked' || /account is locked/i.test(error.message || ''));
    const lockedError = () => Object.assign(new Error(MESSAGE), { code: 'ACCOUNT_LOCKED', hint: 'account_locked', details: '' });

    let popup = null;
    let returnFocus = null;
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
            const close = () => {
                popup.classList.add('hidden');
                popup.classList.remove('flex');
                returnFocus?.focus?.();
            };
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

    // Stands in for a query a locked account may not run: whatever is chained on it, it answers with the error.
    function refused() {
        showPopup();
        const result = { data: null, error: lockedError(), count: null, status: 423, statusText: 'Locked' };
        const stub = new Proxy(function () {}, {
            get: (_, prop) => prop === 'then'
                ? (resolve, reject) => Promise.resolve(result).then(resolve, reject)
                : () => stub,
            apply: () => stub
        });
        return stub;
    }

    // A real query: if the server says the account is locked (locked after the page opened), show the pop-up.
    function watch(query) {
        if (!query || typeof query.then !== 'function') return query;
        const then = query.then.bind(query);
        query.then = (resolve, reject) => then(result => {
            if (isLockError(result?.error)) {
                state.locked = true;
                showPopup();
            }
            return result;
        }).then(resolve, reject);
        return query;
    }

    const from = client.from.bind(client);
    client.from = table => {
        const builder = from(table);
        if (EXEMPT_TABLES.has(table)) return builder;
        for (const method of WRITES) {
            const original = builder[method].bind(builder);
            builder[method] = (...args) => (state.locked ? refused() : watch(original(...args)));
        }
        return builder;
    };

    const rpc = client.rpc.bind(client);
    client.rpc = (name, ...args) => (state.locked && WRITE_FUNCTIONS.has(name) ? refused() : watch(rpc(name, ...args)));

    const lockedAnswer = async () => {
        showPopup();
        return { data: null, error: lockedError() };
    };

    // storage and functions are created anew on each access: keep one of each so the checks stay in place.
    const storage = client.storage;
    const storageFrom = storage.from.bind(storage);
    storage.from = bucket => {
        const bucketApi = storageFrom(bucket);
        for (const method of ['upload', 'update', 'remove', 'move', 'copy']) {
            if (typeof bucketApi[method] !== 'function') continue;
            const original = bucketApi[method].bind(bucketApi);
            bucketApi[method] = (...args) => (state.locked ? lockedAnswer() : original(...args));
        }
        return bucketApi;
    };
    Object.defineProperty(client, 'storage', { value: storage, configurable: true });

    const functions = client.functions;
    const invoke = functions.invoke.bind(functions);
    functions.invoke = (name, ...args) => (state.locked && WRITE_EDGE_FUNCTIONS.has(name) ? lockedAnswer() : invoke(name, ...args));
    Object.defineProperty(client, 'functions', { value: functions, configurable: true });

    for (const [target, method] of [[client.auth, 'updateUser'], [client.auth.mfa, 'enroll'], [client.auth.mfa, 'unenroll']]) {
        const original = target[method].bind(target);
        target[method] = (...args) => (state.locked ? lockedAnswer() : original(...args));
    }

    async function refresh() {
        try {
            const { data: { session } } = await client.auth.getSession();
            if (!session) {
                state.locked = false;
                return false;
            }
            const { data, error } = await rpc('my_account_locked');
            state.locked = !error && data === true;
        } catch {
            // Can't tell: leave it to the database.
        }
        return state.locked;
    }

    // The sign-in and admin pages don't need it.
    const checks = !/\/(login|admin)\.html$/.test(window.location.pathname);
    const ready = checks ? window.rentHubTwoStepCheck.then(ok => (ok ? refresh() : false)) : Promise.resolve(false);
    if (checks) window.addEventListener('focus', refresh);

    window.rentHubLock = {
        ready,
        refresh,
        isLocked: () => state.locked,
        show: showPopup,
        guard() {
            if (!state.locked) return false;
            showPopup();
            return true;
        }
    };
})();
