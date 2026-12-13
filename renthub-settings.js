// Account settings dialog, shared by the marketplace and the profile page so Settings opens where the
// member is. Sections:
//   Personal Details   – first, middle and last name, birthday
//   Login and Security – username, contact information (email and mobile number), password, two-step login
//   Notifications      – activity notifications (the bell) and rental request emails
//   Manage Account     – delete the account
//   Language
// Names, birthday and mobile number are kept in account_details, which only the member can read.
// Expects supabase-js, lucide and renthub-i18n.js.
//
// window.rentHubSettings.open({
//     client,             // the Supabase client
//     user,               // the signed-in auth user, or null (then only Language can be changed)
//     displayName,        // the member's current display name
//     onNameSaved,        // called with the new display name after the name is saved
//     onDetailsSaved,     // called with the saved name/birthday/mobile details (they also update identity verification)
//     onSignInRequired,   // called with a reason when a signed-out visitor picks a members-only section
//     returnFocus,        // element to focus when the dialog closes
//     section             // optional: the section to open, e.g. 'notifications'
// })
(function () {
    const SECTIONS = ['personal', 'security', 'notifications', 'account', 'language'];
    const PHONE_PATTERN = /^(\+639|09)[0-9]{9}$/;
    const inputClass = 'min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-500/10';
    const labelClass = 'mb-1.5 block text-sm font-semibold text-slate-700';
    const primaryButton = 'min-h-11 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-60';
    const tabClass = 'flex min-h-14 w-full items-center gap-3 rounded-xl px-4 text-left text-sm font-semibold sm:min-h-10 sm:rounded-lg sm:px-3';
    const cardClass = 'rounded-2xl border border-slate-200 bg-white p-4 sm:p-5';

    const listClass = 'mt-5 divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white';
    const secondaryButton = 'min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50';

    let options = {};
    let built = false;
    let details = null; // the member's saved account_details row (or defaults)
    const $ = id => document.getElementById(id);

    // A row showing an item's current value; pressing it opens that item's editor.
    function row(key, label) {
        return `
            <button type="button" id="settings-row-${key}" data-settings-edit="${key}" class="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50 focus-visible:bg-slate-50 sm:px-5">
                <span class="min-w-0 flex-1">
                    <span class="block text-sm font-semibold text-slate-900">${label}</span>
                    <span data-settings-value="${key}" class="mt-0.5 block truncate text-sm text-slate-500"></span>
                </span>
                <i data-lucide="chevron-right" class="h-5 w-5 shrink-0 text-slate-400"></i>
            </button>`;
    }

    // An on/off switch for a notification setting.
    function switchRow(key, label, hint) {
        return `
            <div class="flex items-center gap-4 px-4 py-4 sm:px-5">
                <span class="min-w-0 flex-1">
                    <span id="settings-notify-${key}-label" class="block text-sm font-semibold text-slate-900">${label}</span>
                    <span class="mt-0.5 block text-sm text-slate-500">${hint}</span>
                </span>
                <button type="button" role="switch" aria-checked="true" aria-labelledby="settings-notify-${key}-label" data-notify-pref="${key}"
                    class="group relative inline-flex h-7 w-12 shrink-0 items-center rounded-full bg-slate-300 transition-colors aria-checked:bg-brand-600 disabled:opacity-60">
                    <span class="absolute left-0.5 h-6 w-6 rounded-full shadow transition-transform group-aria-checked:translate-x-5" style="background:#fff"></span>
                </button>
            </div>`;
    }

    // The form for one item, hidden until its row is pressed.
    function editor(key, title, hint, fields, saveLabel = 'Save changes') {
        return `
            <form id="settings-edit-${key}" data-settings-editor="${key}" class="${cardClass} mt-5 hidden space-y-4" novalidate>
                <div class="flex items-start gap-2">
                    <button type="button" data-settings-back class="-ml-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100" aria-label="Back">
                        <i data-lucide="arrow-left" class="h-5 w-5"></i>
                    </button>
                    <div class="min-w-0 pt-1">
                        <h4 class="font-bold text-slate-900">${title}</h4>
                        <p class="mt-0.5 text-xs text-slate-500">${hint}</p>
                    </div>
                </div>
                ${fields}
                <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <button type="button" data-settings-back class="${secondaryButton}">Cancel</button>
                    <button type="submit" data-settings-save class="${primaryButton}">${saveLabel}</button>
                </div>
            </form>`;
    }

    function markup() {
        return `
        <div id="settings-modal" class="fixed inset-0 z-[60] hidden items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="settings-title">
            <section class="flex max-h-[92vh] supports-[height:100dvh]:max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
                <header class="flex items-center justify-between border-b border-slate-200 px-5 py-4 sm:px-6">
                    <div>
                        <h2 id="settings-title" class="text-xl font-extrabold tracking-tight text-slate-900">Settings</h2>
                        <p class="mt-1 text-sm text-slate-500">Manage your personal details, login and account.</p>
                    </div>
                    <button type="button" data-settings-close class="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100" aria-label="Close settings">
                        <i data-lucide="x" class="h-5 w-5"></i>
                    </button>
                </header>
                <div class="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto sm:grid-cols-[13rem_minmax(0,1fr)] sm:overflow-hidden">
                    <nav id="settings-nav" class="flex flex-col gap-2 p-4 sm:flex sm:border-r sm:border-slate-200" role="tablist" aria-label="Settings sections">
                        <button id="settings-tab-personal" type="button" role="tab" aria-controls="settings-panel-personal" data-settings-tab="personal" class="${tabClass}"><i data-lucide="user-round" class="h-5 w-5 shrink-0 sm:hidden"></i><span class="flex-1">Personal Details</span><i data-lucide="chevron-right" class="h-5 w-5 shrink-0 text-slate-400 sm:hidden"></i></button>
                        <button id="settings-tab-security" type="button" role="tab" aria-controls="settings-panel-security" data-settings-tab="security" class="${tabClass}"><i data-lucide="shield-check" class="h-5 w-5 shrink-0 sm:hidden"></i><span class="flex-1">Login and Security</span><i data-lucide="chevron-right" class="h-5 w-5 shrink-0 text-slate-400 sm:hidden"></i></button>
                        <button id="settings-tab-notifications" type="button" role="tab" aria-controls="settings-panel-notifications" data-settings-tab="notifications" class="${tabClass}"><i data-lucide="bell" class="h-5 w-5 shrink-0 sm:hidden"></i><span class="flex-1">Notifications</span><i data-lucide="chevron-right" class="h-5 w-5 shrink-0 text-slate-400 sm:hidden"></i></button>
                        <button id="settings-tab-account" type="button" role="tab" aria-controls="settings-panel-account" data-settings-tab="account" class="${tabClass}"><i data-lucide="user-cog" class="h-5 w-5 shrink-0 sm:hidden"></i><span class="flex-1">Manage Account</span><i data-lucide="chevron-right" class="h-5 w-5 shrink-0 text-slate-400 sm:hidden"></i></button>
                        <button id="settings-tab-language" type="button" role="tab" aria-controls="settings-panel-language" data-settings-tab="language" class="${tabClass}"><i data-lucide="languages" class="h-5 w-5 shrink-0 sm:hidden"></i><span class="flex-1">Language</span><i data-lucide="chevron-right" class="h-5 w-5 shrink-0 text-slate-400 sm:hidden"></i></button>
                    </nav>
                    <div id="settings-content" class="min-h-0 overflow-y-auto bg-slate-50 p-5 sm:block sm:p-6">
                        <button type="button" data-settings-menu class="-ml-1 mb-4 inline-flex min-h-10 items-center gap-1.5 rounded-lg px-1 text-sm font-semibold text-slate-600 hover:text-slate-900 sm:hidden">
                            <i data-lucide="arrow-left" class="h-5 w-5"></i>All settings
                        </button>
                        <p id="settings-status" class="mb-5 hidden rounded-xl border px-4 py-3 text-sm" role="status" aria-live="polite"></p>

                        <section id="settings-panel-personal" role="tabpanel" aria-labelledby="settings-tab-personal">
                            <h3 class="text-lg font-bold text-slate-900">Personal Details</h3>
                            <p class="mt-1 text-sm text-slate-500">Your name is shown to other members as your first and last name. Your birthday stays private. These details are also used for your identity verification.</p>
                            <div data-settings-list class="${listClass}">
                                ${row('first', 'First name')}
                                ${row('middle', 'Middle name')}
                                ${row('last', 'Last name')}
                                ${row('birthday', 'Birthday')}
                            </div>
                            ${editor('first', 'First name', 'Type it as it appears on your valid ID. Others see your first and last name.', `
                                <div>
                                    <label for="settings-first-name" class="${labelClass}">First name</label>
                                    <input id="settings-first-name" type="text" required maxlength="80" autocomplete="given-name" class="${inputClass}">
                                </div>`)}
                            ${editor('middle', 'Middle name', 'Optional. Type your full middle name as it appears on your valid ID.', `
                                <div>
                                    <label for="settings-middle-name" class="${labelClass}">Middle name <span class="font-normal text-slate-500">(optional)</span></label>
                                    <input id="settings-middle-name" type="text" maxlength="80" autocomplete="additional-name" class="${inputClass}">
                                </div>`)}
                            ${editor('last', 'Last name', 'Type it as it appears on your valid ID. Others see your first and last name.', `
                                <div>
                                    <label for="settings-last-name" class="${labelClass}">Last name</label>
                                    <input id="settings-last-name" type="text" required maxlength="80" autocomplete="family-name" class="${inputClass}">
                                </div>`)}
                            ${editor('birthday', 'Birthday', 'Private. Used only for your identity verification.', `
                                <div>
                                    <label for="settings-birth-date" class="${labelClass}">Birthday</label>
                                    <input id="settings-birth-date" type="date" min="1900-01-01" autocomplete="bday" class="${inputClass}">
                                </div>`)}
                        </section>

                        <section id="settings-panel-security" class="hidden" role="tabpanel" aria-labelledby="settings-tab-security">
                            <h3 class="text-lg font-bold text-slate-900">Login and Security</h3>
                            <p class="mt-1 text-sm text-slate-500">Keep your contact information current and your account protected.</p>

                            <div data-settings-list class="${listClass}">
                                ${row('username', 'Username')}
                                ${row('contact', 'Contact information')}
                                ${row('password', 'Change password')}
                                ${row('twostep', 'Two-step login')}
                            </div>
                            <div id="settings-contact" class="mt-5 hidden"></div>
                            <div id="settings-twostep" class="mt-5 hidden"></div>
                            ${editor('username', 'Username', 'Sign in with your username or your email. Use 3 to 30 lowercase letters, numbers, dots or underscores.', `
                                <div>
                                    <label for="settings-username" class="${labelClass}">Username</label>
                                    <div class="relative">
                                        <span class="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-400">@</span>
                                        <input id="settings-username" type="text" maxlength="31" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="juandelacruz" class="${inputClass} pl-8">
                                    </div>
                                    <p class="mt-1.5 text-xs text-slate-500">Leave it empty to remove your username.</p>
                                </div>`)}
                            ${editor('password', 'Change password', 'Use at least 8 characters.', `
                                <div>
                                    <label for="settings-new-password" class="${labelClass}">New password</label>
                                    <input id="settings-new-password" type="password" required minlength="8" autocomplete="new-password" class="${inputClass}">
                                </div>
                                <div>
                                    <label for="settings-confirm-password" class="${labelClass}">Confirm new password</label>
                                    <input id="settings-confirm-password" type="password" required minlength="8" autocomplete="new-password" class="${inputClass}">
                                </div>`, 'Update password')}
                        </section>

                        <section id="settings-panel-notifications" class="hidden" role="tabpanel" aria-labelledby="settings-tab-notifications">
                            <h3 class="text-lg font-bold text-slate-900">Notifications</h3>
                            <p class="mt-1 text-sm text-slate-500">Choose what RentHub tells you about.</p>
                            <div class="${listClass}">
                                ${switchRow('activity', 'Activity notifications', 'Show every activity in the bell: rental requests and replies, chats, reviews of your listings and ID, and reports.')}
                                ${switchRow('rental_emails', 'Rental request emails', 'Email me when someone asks to rent my item, and when an owner approves my request.')}
                            </div>
                        </section>

                        <section id="settings-panel-account" class="hidden" role="tabpanel" aria-labelledby="settings-tab-account">
                            <h3 class="text-lg font-bold text-slate-900">Manage Account</h3>
                            <p class="mt-1 text-sm text-slate-500">Control what happens to your RentHub account.</p>
                            <div class="mt-5 rounded-2xl border border-rose-200 bg-white p-4 sm:p-5">
                                <div class="flex items-start gap-3">
                                    <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600"><i data-lucide="trash-2" class="h-5 w-5"></i></span>
                                    <div class="min-w-0 flex-1">
                                        <h4 class="font-bold text-slate-900">Delete account</h4>
                                        <p class="mt-0.5 text-sm text-slate-600">Permanently delete your account, listings, rental requests, chats, reviews, photos and identity verification. This can't be undone.</p>
                                        <button id="delete-account-button" type="button" class="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-rose-700">
                                            <i data-lucide="trash-2" class="h-4 w-4"></i>
                                            Delete account
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </section>

                        <section id="settings-panel-language" class="hidden" role="tabpanel" aria-labelledby="settings-tab-language">
                            <h3 class="text-lg font-bold text-slate-900">Language</h3>
                            <p class="mt-1 text-sm text-slate-500">Choose the language used throughout RentHub.</p>
                            <form id="settings-language-form" class="${cardClass} mt-5 space-y-4">
                                <div>
                                    <label for="settings-language" class="${labelClass}">Interface language</label>
                                    <select id="settings-language" class="${inputClass}">
                                        <option value="en">English</option>
                                        <option value="fil">Filipino</option>
                                        <option value="th">ไทย (Thai)</option>
                                    </select>
                                </div>
                                <button id="save-language-preference" type="submit" class="${primaryButton}">Save language</button>
                            </form>
                        </section>
                    </div>
                </div>
            </section>
        </div>

        <div id="delete-account-modal" class="fixed inset-0 z-[70] hidden items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="delete-account-title">
            <form id="delete-account-form" class="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl" novalidate>
                <div class="flex items-start gap-4">
                    <span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600"><i data-lucide="triangle-alert" class="h-5 w-5"></i></span>
                    <div class="min-w-0">
                        <h2 id="delete-account-title" class="text-lg font-bold text-slate-900">Delete your account?</h2>
                        <p class="mt-1 text-sm leading-relaxed text-slate-600">Everything in your account will be deleted permanently. Enter your password to confirm.</p>
                    </div>
                </div>
                <div class="mt-5">
                    <label for="delete-account-password" class="${labelClass}">Password</label>
                    <input id="delete-account-password" type="password" required autocomplete="current-password" class="${inputClass}">
                    <div id="delete-account-code-field" class="mt-4 hidden">
                        <label for="delete-account-code" class="${labelClass}">Authenticator code</label>
                        <input id="delete-account-code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" class="${inputClass} text-center font-bold tracking-[0.3em]">
                    </div>
                    <p id="delete-account-error" class="mt-2 hidden text-sm font-medium text-rose-700" role="alert"></p>
                </div>
                <div class="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <button type="button" data-delete-cancel class="min-h-11 rounded-xl border border-slate-300 bg-slate-50 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-100">Cancel</button>
                    <button id="delete-account-confirm" type="submit" class="min-h-11 rounded-xl bg-rose-600 px-4 text-sm font-bold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60">Delete account</button>
                </div>
            </form>
        </div>

        <div id="settings-verify-modal" class="fixed inset-0 z-[70] hidden items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="settings-verify-title">
            <div id="settings-verify-box" class="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"></div>
        </div>`;
    }

    function build() {
        if (built) return;
        built = true;
        if (!$('settings-modal')) document.body.insertAdjacentHTML('beforeend', markup());
        const modal = $('settings-modal');
        modal.addEventListener('click', event => {
            if (event.target === modal || event.target.closest('[data-settings-close]')) close();
            const tab = event.target.closest('[data-settings-tab]');
            if (tab && setTab(tab.dataset.settingsTab)) showMobileView('panel');
            if (event.target.closest('[data-settings-menu]')) showMobileView('menu');
            const edit = event.target.closest('[data-settings-edit]');
            if (edit) openEditor(edit.dataset.settingsEdit);
            const back = event.target.closest('[data-settings-back]');
            if (back) closeEditor(back.closest('[data-settings-editor]').dataset.settingsEditor);
            if (event.target.closest('#settings-contact')) handleContactClick(event);
            if (event.target.closest('#settings-twostep')) handleTwoStepClick(event);
            const notifySwitch = event.target.closest('[data-notify-pref]');
            if (notifySwitch) toggleNotificationPref(notifySwitch.dataset.notifyPref);
        });
        for (const key of ['first', 'middle', 'last']) $(`settings-edit-${key}`).addEventListener('submit', event => saveName(event, key));
        $('settings-edit-birthday').addEventListener('submit', saveBirthday);
        $('settings-edit-username').addEventListener('submit', saveUsername);
        $('settings-contact').addEventListener('submit', handleContactSubmit);
        $('settings-twostep').addEventListener('submit', handleTwoStepSubmit);
        $('settings-edit-password').addEventListener('submit', savePassword);
        $('delete-account-button').addEventListener('click', openDeletePrompt);
        $('delete-account-form').addEventListener('submit', deleteAccount);
        $('delete-account-modal').addEventListener('click', event => {
            if (event.target.id === 'delete-account-modal' || event.target.closest('[data-delete-cancel]')) closeDeletePrompt();
        });
        $('settings-language-form').addEventListener('submit', saveLanguage);
        $('settings-verify-modal').addEventListener('click', handleVerifyClick);
        $('settings-verify-modal').addEventListener('submit', handleVerifyCode);
        // Capture on window so Escape closes only this dialog, before the page's own Escape handling.
        window.addEventListener('keydown', event => {
            if (event.key !== 'Escape') return;
            const openEditorForm = isOpen() && document.querySelector('[data-settings-editor]:not(.hidden)');
            if (deletePromptOpen()) {
                event.stopPropagation();
                closeDeletePrompt();
            } else if (verifyPopupOpen()) {
                event.stopPropagation();
                closeVerifyPopup();
            } else if (isOpen() && !$('settings-twostep').classList.contains('hidden')) {
                event.stopPropagation();
                twoStepBack();
            } else if (isOpen() && mobileQuery.matches && mobileView === 'panel' && !openEditorForm && $('settings-contact').classList.contains('hidden')) {
                // On phones, Escape in a section goes back to the list of sections.
                event.stopPropagation();
                showMobileView('menu');
            } else if (isOpen() && !$('settings-contact').classList.contains('hidden')) {
                event.stopPropagation();
                contactBack();
            } else if (openEditorForm) {
                // Escape inside an editor goes back to the list first.
                event.stopPropagation();
                closeEditor(openEditorForm.dataset.settingsEditor);
            } else if (isOpen()) {
                event.stopPropagation();
                close();
            }
        }, true);
    }

    function isOpen() {
        return built && !$('settings-modal').classList.contains('hidden');
    }

    function open(nextOptions = {}) {
        build();
        options = nextOptions;
        $('settings-language').value = window.rentHubI18n?.getLanguage?.() || 'en';
        $('settings-status').classList.add('hidden');
        const section = options.user && SECTIONS.includes(options.section) ? options.section : null;
        setTab(section || (options.user ? 'personal' : 'language'));
        showMobileView(section ? 'panel' : 'menu', false);

        const modal = $('settings-modal');
        modal.classList.remove('hidden');
        modal.classList.add('flex');
        lucide.createIcons({ root: modal });
        twoStepFactor = null;
        if (options.user) {
            fillDetails(defaultsFromName(options.displayName));
            loadDetails();
            loadTwoStep();
            loadNotificationPrefs();
            startLive();
        }
        if (mobileQuery.matches) $('settings-tab-personal').focus();
        else (options.user ? $('settings-row-first') : $('settings-language')).focus();
    }

    // --- Live updates ---
    // While Settings is open, changes made elsewhere (another device, an admin turning two-step login
    // off or on) show at once. Nothing the member is editing right now is replaced.
    let liveChannel = null;
    let liveUserId = null;
    let liveTimer = null;
    function editingSomething() {
        return Boolean(document.querySelector('[data-settings-editor]:not(.hidden)'))
            || !$('settings-contact').classList.contains('hidden')
            || twoStepView.name !== 'status'
            || deletePromptOpen()
            || verifyPopupOpen();
    }
    function refreshLive() {
        clearTimeout(liveTimer);
        liveTimer = setTimeout(async () => {
            if (!isOpen() || !options.user) return;
            if (!document.querySelector('[data-notify-pref]:disabled')) await loadNotificationPrefs(true).catch(() => {});
            if (editingSomething()) return;
            await Promise.all([loadDetails(), loadTwoStep()]).catch(() => {});
        }, 300);
    }
    function startLive() {
        if (liveUserId === options.user.id) return;
        if (liveChannel) options.client.removeChannel(liveChannel);
        liveUserId = options.user.id;
        const own = `user_id=eq.${liveUserId}`;
        liveChannel = options.client
            .channel(`settings-live-${liveUserId}`)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'account_details', filter: own }, refreshLive)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'notification_preferences', filter: own }, refreshLive)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'identity_verifications', filter: own }, refreshLive)
            .subscribe();
        if (startLive.listening) return;
        startLive.listening = true;
        window.addEventListener('renthub:notification', event => {
            if ((event.detail?.kind || '').startsWith('two_step_')) refreshLive();
        });
        window.addEventListener('focus', refreshLive);
        setInterval(() => {
            if (document.visibilityState === 'visible' && isOpen()) refreshLive();
        }, 20000);
    }

    // --- Notifications ---
    let notifyPrefs = { activity: true, rental_emails: true };

    function renderNotificationPrefs(disabled = false) {
        for (const button of document.querySelectorAll('[data-notify-pref]')) {
            button.setAttribute('aria-checked', String(notifyPrefs[button.dataset.notifyPref] !== false));
            button.disabled = disabled;
        }
    }

    async function loadNotificationPrefs(quiet = false) {
        if (!quiet) {
            notifyPrefs = { activity: true, rental_emails: true };
            renderNotificationPrefs(true);
        }
        const { data, error } = await options.client
            .from('notification_preferences')
            .select('activity, rental_emails')
            .eq('user_id', options.user.id)
            .maybeSingle();
        if (error) {
            if (!quiet) renderNotificationPrefs(true);
            return;
        }
        notifyPrefs = { activity: data?.activity ?? true, rental_emails: data?.rental_emails ?? true };
        renderNotificationPrefs();
    }

    async function toggleNotificationPref(key) {
        if (!options.user || !(key in notifyPrefs)) return;
        const previous = { ...notifyPrefs };
        notifyPrefs = { ...notifyPrefs, [key]: !notifyPrefs[key] };
        renderNotificationPrefs(true);
        const { error } = await options.client
            .from('notification_preferences')
            .upsert({ user_id: options.user.id, ...notifyPrefs, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
        if (error) {
            notifyPrefs = previous;
            renderNotificationPrefs();
            showStatus(`Your notification settings could not be saved: ${error.message}`, false);
            return;
        }
        renderNotificationPrefs();
        const label = key === 'activity' ? 'Activity notifications' : 'Rental request emails';
        showStatus(`${label} turned ${notifyPrefs[key] ? 'on' : 'off'}.`, true);
    }

    // --- Rows and editors ---
    const EDITOR_FIELDS = { first: 'first_name', middle: 'middle_name', last: 'last_name', birthday: 'birth_date', username: 'username' };

    function formatBirthday(value) {
        if (!value) return '';
        const [year, month, day] = value.split('-').map(Number);
        const locale = ({ fil: 'fil-PH', th: 'th-TH-u-ca-gregory' })[window.rentHubI18n?.getLanguage?.()] || 'en-PH';
        return new Date(year, month - 1, day).toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric' });
    }

    function renderRows() {
        if (!built) return;
        const values = {
            first: details?.first_name || 'Not set',
            middle: details?.middle_name || 'Not added',
            last: details?.last_name || 'Not set',
            birthday: formatBirthday(details?.birth_date) || 'Not set',
            username: details?.username ? `@${details.username}` : 'Not set',
            contact: [options.user?.email, details?.phone || 'No mobile number'].filter(Boolean).join(' · '),
            password: 'Use a strong password you don\'t use anywhere else',
            twostep: twoStepFactor ? 'On · Authenticator app' : 'Off'
        };
        for (const [key, text] of Object.entries(values)) {
            const value = document.querySelector(`[data-settings-value="${key}"]`);
            if (value) value.textContent = text;
        }
    }

    function openEditor(key) {
        if (!options.user) return options.onSignInRequired?.('change your account details');
        if (window.rentHubLock?.guard()) return;
        if (key === 'contact') return openContact();
        if (key === 'twostep') return openTwoStep();
        const form = $(`settings-edit-${key}`);
        const panel = form.closest('[role="tabpanel"]');
        resetEditors(panel);
        form.reset();
        if (EDITOR_FIELDS[key]) form.querySelector('input').value = details?.[EDITOR_FIELDS[key]] || '';
        if (key === 'birthday') $('settings-birth-date').max = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
        panel.querySelector('[data-settings-list]').classList.add('hidden');
        form.classList.remove('hidden');
        $('settings-status').classList.add('hidden');
        form.querySelector('input').focus();
    }

    function closeEditor(key) {
        const form = $(`settings-edit-${key}`);
        if (form.querySelector('[data-settings-save]').disabled) return; // not while saving
        resetEditors(form.closest('[role="tabpanel"]'));
        $(`settings-row-${key}`).focus();
    }

    // Back to the list of rows, with every editor in the panel closed.
    function resetEditors(panel) {
        for (const form of panel.querySelectorAll('[data-settings-editor]')) {
            form.classList.add('hidden');
            form.reset();
        }
        for (const box of panel.querySelectorAll('#settings-contact, #settings-twostep')) {
            box.classList.add('hidden');
            box.innerHTML = '';
        }
        panel.querySelector('[data-settings-list]')?.classList.remove('hidden');
    }

    // After a save: back to the rows, showing the new values.
    function finishEdit(key, message) {
        renderRows();
        resetEditors($(`settings-edit-${key}`).closest('[role="tabpanel"]'));
        showStatus(message, true);
        $(`settings-row-${key}`).focus({ preventScroll: true });
    }

    function close() {
        if (!built) return;
        closeDeletePrompt(false);
        closeVerifyPopup(false);
        const modal = $('settings-modal');
        modal.classList.add('hidden');
        modal.classList.remove('flex');
        options.returnFocus?.focus?.();
    }

    function setTab(active) {
        if (!options.user && active !== 'language') {
            const reasons = { personal: 'edit your personal details', security: 'change your login details', notifications: 'change your notifications', account: 'manage your account' };
            options.onSignInRequired?.(reasons[active]);
            return false;
        }
        for (const section of SECTIONS) {
            const selected = section === active;
            const tab = $(`settings-tab-${section}`);
            tab.setAttribute('aria-selected', String(selected));
            tab.classList.toggle('bg-brand-50', selected);
            tab.classList.toggle('text-brand-700', selected);
            tab.classList.toggle('bg-slate-100', !selected);
            tab.classList.toggle('text-slate-600', !selected);
            tab.classList.toggle('hover:bg-slate-200', !selected);
            $(`settings-panel-${section}`).classList.toggle('hidden', !selected);
            resetEditors($(`settings-panel-${section}`));
        }
        $('settings-status').classList.add('hidden');
        return true;
    }

    // Phones show either the list of sections or one open section; wider screens show both side by side.
    const mobileQuery = window.matchMedia('(max-width: 639px)');
    let mobileView = 'menu';

    function showMobileView(view, moveFocus = true) {
        mobileView = view;
        const nav = $('settings-nav');
        const content = $('settings-content');
        nav.classList.toggle('hidden', view === 'panel');
        nav.classList.toggle('flex', view !== 'panel');
        content.classList.toggle('hidden', view === 'menu');
        if (!moveFocus || !mobileQuery.matches) return;
        if (view === 'panel') {
            content.scrollTop = 0;
            content.querySelector('[data-settings-menu]').focus();
        } else {
            nav.querySelector('[aria-selected="true"]')?.focus();
        }
    }

    function showStatus(message, isSuccess) {
        const status = $('settings-status');
        status.textContent = message;
        status.className = isSuccess
            ? 'mb-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900'
            : 'mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800';
        status.scrollIntoView({ block: 'nearest' });
    }

    function setBusy(button, busy, busyText, idleText) {
        button.disabled = busy;
        button.textContent = busy ? busyText : idleText;
    }

    // --- Account details (first/middle/last name, birthday, mobile number) ---
    // Until saved once, the display name is split into first and last name as a starting point.
    function defaultsFromName(displayName) {
        const parts = String(displayName || '').trim().split(/\s+/).filter(Boolean);
        return {
            first_name: parts.length > 1 ? parts.slice(0, -1).join(' ') : (parts[0] || ''),
            middle_name: '',
            last_name: parts.length > 1 ? parts[parts.length - 1] : '',
            birth_date: null,
            phone: ''
        };
    }

    function fillDetails(row) {
        details = row;
        renderRows();
    }

    async function loadDetails() {
        const userId = options.user.id;
        const { data, error } = await options.client
            .from('account_details')
            .select('first_name, middle_name, last_name, birth_date, phone, backup_emails, backup_phones, username')
            .eq('user_id', userId)
            .maybeSingle();
        if (options.user?.id !== userId || !isOpen()) return;
        if (error) {
            showStatus('Names, birthday and mobile number need the latest supabase-schema.sql. Run it in the Supabase SQL Editor, then refresh.', false);
            return;
        }
        if (data) {
            fillDetails(data);
            return;
        }
        // Nothing saved yet: start from the identity verification name and birthday, if any.
        // (Mobile numbers are added under Contact information, confirmed by email.)
        const { data: verification } = await options.client
            .from('identity_verifications')
            .select('first_name, middle_name, last_name, birth_date')
            .eq('user_id', userId)
            .maybeSingle();
        if (verification && options.user?.id === userId && isOpen()) fillDetails({ ...details, ...verification });
    }

    async function saveDetails(changes) {
        // Update the member's row, or add it the first time. (An upsert would also try to
        // update user_id, which members are not allowed to change.)
        const table = () => options.client.from('account_details');
        let { data: updated, error } = await table()
            .update(changes)
            .eq('user_id', options.user.id)
            .select('user_id');
        if (!error && !updated?.length) {
            // First save: keep the details shown so far (e.g. the name from sign-up) along with the change.
            const shown = {
                first_name: details?.first_name || '',
                middle_name: details?.middle_name || '',
                last_name: details?.last_name || '',
                birth_date: details?.birth_date || null
            };
            ({ error } = await table().insert({ user_id: options.user.id, ...shown, ...changes }));
        }
        if (error) {
            // Only a missing table means the schema has not been run; show anything else as it is.
            if (error.code === '42P01' || error.code === 'PGRST205') {
                throw new Error('Run the latest supabase-schema.sql in the Supabase SQL Editor to save these details.');
            }
            throw error;
        }
        details = { ...details, ...changes };
        options.onDetailsSaved?.(details);
    }

    async function saveName(event, key) {
        event.preventDefault();
        if (!options.user) return options.onSignInRequired?.('update your personal details');

        const column = EDITOR_FIELDS[key];
        const labels = { first: 'first name', middle: 'middle name', last: 'last name' };
        const value = $(`settings-edit-${key}`).querySelector('input').value.trim().replace(/\s+/g, ' ');
        if (!value && key !== 'middle') return showStatus(`Enter your ${labels[key]}.`, false);
        if (value.length > 80) return showStatus(`Your ${labels[key]} can be up to 80 characters.`, false);
        if (value === (details?.[column] || '')) return closeEditor(key);

        const button = $(`settings-edit-${key}`).querySelector('[data-settings-save]');
        setBusy(button, true, 'Saving...', 'Save changes');
        try {
            await saveDetails({ [column]: value });

            // Other members see "First Last" as the display name.
            const displayName = `${details.first_name || ''} ${details.last_name || ''}`.trim().slice(0, 80);
            if (key !== 'middle' && details.first_name && details.last_name && displayName !== (options.displayName || '')) {
                const { data, error } = await options.client
                    .from('profiles')
                    .update({ display_name: displayName })
                    .eq('id', options.user.id)
                    .select('id, display_name') // an approved business name stays the display name
                    .maybeSingle();
                if (error) throw new Error(`Your details were saved, but your display name could not be updated: ${error.message}`);
                if (!data) throw new Error('Your details were saved, but your display name was not updated. Refresh the page and try again.');
                options.displayName = data.display_name;
                options.onNameSaved?.(data.display_name);
            }
            setBusy(button, false, 'Saving...', 'Save changes');
            finishEdit(key, `Your ${labels[key]} was saved.`);
        } catch (error) {
            showStatus(error.message, false);
        } finally {
            setBusy(button, false, 'Saving...', 'Save changes');
        }
    }

    async function saveUsername(event) {
        event.preventDefault();
        if (!options.user) return options.onSignInRequired?.('change your username');
        const value = $('settings-username').value.trim().toLowerCase().replace(/^@/, '');
        if (value && !/^[a-z0-9._]{3,30}$/.test(value)) {
            return showStatus('Use 3 to 30 lowercase letters, numbers, dots or underscores, with no spaces.', false);
        }
        if (value === (details?.username || '')) return closeEditor('username');

        const button = $('settings-edit-username').querySelector('[data-settings-save]');
        setBusy(button, true, 'Saving...', 'Save changes');
        try {
            try {
                await saveDetails({ username: value || null });
            } catch (error) {
                if (error.code === '23505') throw new Error(`@${value} is already taken. Try another username.`);
                if (error.code === '23514') throw new Error('Use 3 to 30 lowercase letters, numbers, dots or underscores, with no spaces.');
                if (/username/.test(error.message)) throw new Error('Run the latest supabase-schema.sql in the Supabase SQL Editor to turn on usernames.');
                throw error;
            }
            setBusy(button, false, 'Saving...', 'Save changes');
            finishEdit('username', value ? `Your username is now @${value}. You can use it to sign in.` : 'Your username was removed.');
        } catch (error) {
            showStatus(error.message, false);
        } finally {
            setBusy(button, false, 'Saving...', 'Save changes');
        }
    }

    async function saveBirthday(event) {
        event.preventDefault();
        if (!options.user) return options.onSignInRequired?.('update your personal details');

        const input = $('settings-birth-date');
        const birthDate = input.value || null;
        if (!birthDate && input.validity.badInput) return showStatus('Enter a complete date.', false);
        if (birthDate && (birthDate < '1900-01-01' || birthDate > input.max)) {
            return showStatus('Enter a real birthday that is not in the future.', false);
        }
        if (birthDate === (details?.birth_date || null)) return closeEditor('birthday');

        const button = $('settings-edit-birthday').querySelector('[data-settings-save]');
        setBusy(button, true, 'Saving...', 'Save changes');
        try {
            await saveDetails({ birth_date: birthDate });
            setBusy(button, false, 'Saving...', 'Save changes');
            finishEdit('birthday', 'Your birthday was saved.');
        } catch (error) {
            showStatus(error.message, false);
        } finally {
            setBusy(button, false, 'Saving...', 'Save changes');
        }
    }

    // --- Contact information ---
    // Login email, mobile number, and up to MAX_BACKUPS backup emails and backup numbers. Every change is
    // confirmed with a 6-digit code emailed by the contact-verification Edge Function to the login email or
    // a backup email (the member chooses); a new login email also confirms with a code of its own.
    const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const MAX_BACKUPS = 5;
    const CONTACTS = {
        email: { label: 'Login email', icon: 'mail', noun: 'email' },
        backup_email: { label: 'Backup email', icon: 'mail', noun: 'email' },
        phone: { label: 'Mobile number', icon: 'smartphone', noun: 'number' },
        backup_phone: { label: 'Backup number', icon: 'smartphone', noun: 'number' }
    };
    let contactView = { name: 'list' };

    const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

    function currentContacts() {
        return {
            email: options.user?.email || '',
            phone: details?.phone || '',
            backup_emails: Array.isArray(details?.backup_emails) ? details.backup_emails : [],
            backup_phones: Array.isArray(details?.backup_phones) ? details.backup_phones : []
        };
    }

    // The address or number a view is about: the login email or mobile number, or the chosen backup.
    function contactValue(target, item, contacts = currentContacts()) {
        if (target === 'email') return contacts.email;
        if (target === 'phone') return contacts.phone;
        const list = target === 'backup_email' ? contacts.backup_emails : contacts.backup_phones;
        return list.includes(item) ? item : '';
    }

    function contactHeader(title, hint = '', large = false) {
        return `
            <div class="flex items-start gap-2">
                <button type="button" data-contact-back class="-ml-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100" aria-label="Back">
                    <i data-lucide="arrow-left" class="h-5 w-5"></i>
                </button>
                <div class="min-w-0 pt-1">
                    <h4 class="${large ? 'break-all text-xl font-extrabold' : 'font-bold'} text-slate-900">${esc(title)}</h4>
                    ${hint ? `<p class="mt-0.5 text-xs text-slate-500">${hint}</p>` : ''}
                </div>
            </div>`;
    }

    function contactButtons(submitLabel) {
        return `
            <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button type="button" data-contact-back class="${secondaryButton}">Cancel</button>
                <button type="submit" data-contact-submit class="${primaryButton}">${submitLabel}</button>
            </div>`;
    }

    // What happens to a backup when the main email or number is deleted.
    function deleteNote(target, contacts) {
        if (target === 'email') {
            return contacts.backup_emails[0]
                ? `Your backup email <strong class="font-semibold text-slate-700">${esc(contacts.backup_emails[0])}</strong> becomes your login email.`
                : 'Add a backup email first. It becomes your login email when this one is deleted.';
        }
        if (target === 'phone' && contacts.backup_phones[0]) {
            return `Your backup number <strong class="font-semibold text-slate-700">${esc(contacts.backup_phones[0])}</strong> becomes your mobile number.`;
        }
        return '';
    }

    function contactRow(target, value) {
        return `
            <button type="button" data-contact-open="${target}" data-contact-item="${esc(value)}" class="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50 focus-visible:bg-slate-50 sm:px-5">
                <i data-lucide="${CONTACTS[target].icon}" class="h-5 w-5 shrink-0 text-slate-500"></i>
                <span class="min-w-0 flex-1">
                    <span class="block truncate text-sm font-semibold text-slate-900">${esc(value)}</span>
                    <span class="mt-0.5 block text-xs text-slate-500">${CONTACTS[target].label}</span>
                </span>
                <i data-lucide="chevron-right" class="h-5 w-5 shrink-0 text-slate-400"></i>
            </button>`;
    }

    function contactMarkup(view) {
        const contacts = currentContacts();

        if (view.name === 'list') {
            const rows = [
                contacts.email ? contactRow('email', contacts.email) : '',
                ...contacts.backup_emails.map(value => contactRow('backup_email', value)),
                contacts.phone ? contactRow('phone', contacts.phone) : '',
                ...contacts.backup_phones.map(value => contactRow('backup_phone', value))
            ].join('');
            const additions = [];
            if (contacts.backup_emails.length < MAX_BACKUPS) additions.push(['backup_email', 'Add backup email', contacts.backup_emails.length]);
            if (!contacts.phone) additions.push(['phone', 'Add mobile number', -1]);
            else if (contacts.backup_phones.length < MAX_BACKUPS) additions.push(['backup_phone', 'Add backup number', contacts.backup_phones.length]);
            const addRows = additions.map(([target, label, count]) => `
                <button type="button" data-contact-add="${target}" class="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left text-sm font-semibold text-brand-700 hover:bg-slate-50 focus-visible:bg-slate-50 sm:px-5">
                    <i data-lucide="plus" class="h-5 w-5 shrink-0"></i><span class="flex-1">${label}</span>
                    ${count >= 0 ? `<span class="text-xs font-medium text-slate-400">${count}/${MAX_BACKUPS}</span>` : ''}
                </button>`).join('');
            return `
                ${contactHeader('Contact information', 'Your login email is used to sign in. Every change is confirmed with a code sent to your email.')}
                <div class="${listClass}">${rows}</div>
                ${addRows ? `<div class="${listClass} mt-3">${addRows}</div>` : ''}
                <p class="mt-3 text-xs text-slate-500">You can add up to 5 backup emails and 5 backup numbers. With a backup email, you choose which email gets your confirmation codes.</p>`;
        }

        const info = CONTACTS[view.target];
        const current = contactValue(view.target, view.item, contacts);

        if (view.name === 'detail') {
            const canDelete = view.target !== 'email' || contacts.backup_emails.length > 0;
            const note = deleteNote(view.target, contacts);
            return `
                ${contactHeader(current, info.label, true)}
                <div class="${listClass}">
                    <button type="button" data-contact-start="set" class="flex min-h-14 w-full items-center px-4 text-left text-sm font-semibold text-brand-700 hover:bg-slate-50 focus-visible:bg-slate-50 sm:px-5">Update ${info.noun}</button>
                    <button type="button" data-contact-start="delete" ${canDelete ? '' : 'disabled'} class="flex min-h-14 w-full items-center px-4 text-left text-sm font-semibold text-rose-600 hover:bg-slate-50 focus-visible:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 sm:px-5">Delete ${info.noun}</button>
                </div>
                ${note ? `<p class="mt-3 text-xs text-slate-500">${note}</p>` : ''}`;
        }

        if (view.name === 'start') {
            const isEmail = info.noun === 'email';
            const title = view.operation === 'delete'
                ? `Delete ${info.label.toLowerCase()}`
                : `${current ? 'Update' : 'Add'} ${info.label.toLowerCase()}`;
            const field = view.operation === 'set'
                ? `<div>
                        <label for="settings-contact-value" class="${labelClass}">New ${isEmail ? 'email address' : 'mobile number'}</label>
                        <input id="settings-contact-value" ${isEmail
                            ? 'type="email" autocomplete="email" inputmode="email"'
                            : 'type="tel" autocomplete="tel" inputmode="tel" placeholder="09XX XXX XXXX"'} required class="${inputClass}">
                        ${view.target === 'email' ? '<p class="mt-1.5 text-xs text-slate-500">After the first code, we also send a code to this new email to confirm it is yours.</p>' : ''}
                    </div>`
                : `<p class="text-sm text-slate-700">Delete <strong class="font-semibold">${esc(current)}</strong> from your account? ${deleteNote(view.target, contacts)}</p>`;
            return `
                <form id="settings-contact-start" class="${cardClass} space-y-4" novalidate>
                    ${contactHeader(title)}
                    ${field}
                    ${contactButtons('Continue')}
                </form>`;
        }

        // view.name === 'code'
        const message = view.stage === 'new'
            ? `Now confirm the new email. We sent a 6-digit code to <strong class="font-semibold text-slate-900">${esc(view.sentTo)}</strong>.`
            : `We sent a 6-digit code to <strong class="font-semibold text-slate-900">${esc(view.sentTo)}</strong>.`;
        return `
            <form id="settings-contact-code" class="${cardClass} space-y-4" novalidate>
                ${contactHeader('Enter the code')}
                <p class="text-sm text-slate-600">${message}</p>
                <div>
                    <label for="settings-contact-code-input" class="${labelClass}">Confirmation code</label>
                    <input id="settings-contact-code-input" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required class="${inputClass} text-center text-lg font-bold tracking-[0.4em]">
                    <p class="mt-1.5 text-xs text-slate-500">It expires in 10 minutes. Can't find it? Check your spam folder.</p>
                </div>
                ${contactButtons('Confirm')}
            </form>`;
    }

    function showContactView(view) {
        contactView = view;
        const box = $('settings-contact');
        box.innerHTML = contactMarkup(view);
        lucide.createIcons({ root: box });
        (box.querySelector('input:not([type="radio"])') || box.querySelector('button:not([disabled])'))?.focus();
    }

    function openContact() {
        const panel = $('settings-panel-security');
        resetEditors(panel);
        panel.querySelector('[data-settings-list]').classList.add('hidden');
        $('settings-contact').classList.remove('hidden');
        $('settings-status').classList.add('hidden');
        showContactView({ name: 'list' });
    }

    function contactBusy() {
        return Boolean($('settings-contact').querySelector('[data-contact-submit]:disabled'));
    }

    function contactBack() {
        if (contactBusy()) return;
        $('settings-status').classList.add('hidden');
        const { name, target, item } = contactView;
        if (name === 'list') {
            resetEditors($('settings-panel-security'));
            $('settings-row-contact').focus();
        } else if (name === 'detail' || !contactValue(target, item)) {
            showContactView({ name: 'list' });
        } else {
            showContactView({ name: 'detail', target, item });
        }
    }

    function handleContactClick(event) {
        if (event.target.closest('[data-contact-back]')) return contactBack();
        const open = event.target.closest('[data-contact-open]');
        if (open) return showContactView({ name: 'detail', target: open.dataset.contactOpen, item: open.dataset.contactItem });
        const add = event.target.closest('[data-contact-add]');
        if (add) return showContactView({ name: 'start', target: add.dataset.contactAdd, operation: 'set' });
        const start = event.target.closest('[data-contact-start]');
        if (start && !start.disabled) {
            $('settings-status').classList.add('hidden');
            showContactView({ name: 'start', target: contactView.target, item: contactView.item, operation: start.dataset.contactStart });
        }
    }

    async function callContactFunction(body) {
        const { data, error } = await options.client.functions.invoke('contact-verification', { body });
        if (error) {
            let message = '';
            try {
                message = (await error.context?.json?.())?.error || '';
            } catch {
                // Not a JSON reply.
            }
            if (!message && (error.name === 'FunctionsFetchError' || error.context?.status === 404)) {
                message = 'Contact changes are not set up yet. Deploy the contact-verification Edge Function in Supabase.';
            }
            throw new Error(message || error.message);
        }
        if (data?.error) throw new Error(data.error);
        return data;
    }

    function contactSuccessMessage(target, operation, contacts) {
        if (target === 'email') {
            return operation === 'set'
                ? `Your login email is now ${contacts.email}. Use it the next time you sign in.`
                : `Your old login email was deleted. ${contacts.email} is your login email now.`;
        }
        const messages = {
            backup_email: ['Backup email saved.', 'Backup email removed.'],
            phone: ['Mobile number saved.', 'Mobile number deleted.'],
            backup_phone: ['Backup number saved.', 'Backup number removed.']
        };
        return messages[target][operation === 'set' ? 0 : 1];
    }

    async function handleContactSubmit(event) {
        event.preventDefault();
        if (!options.user) return options.onSignInRequired?.('update your contact information');
        const form = event.target;
        const button = form.querySelector('[data-contact-submit]');
        const { target, operation, item } = contactView;

        if (form.id === 'settings-contact-start') {
            const body = { step: 'start', target, operation, item: target.startsWith('backup_') ? item || '' : '' };
            if (operation === 'set') {
                const raw = $('settings-contact-value').value.trim();
                if (CONTACTS[target].noun === 'email') {
                    if (!EMAIL_PATTERN.test(raw)) return showStatus('Enter a valid email address.', false);
                    body.value = raw.toLowerCase();
                } else {
                    body.value = raw.replace(/[\s-]/g, '');
                    if (!PHONE_PATTERN.test(body.value)) return showStatus('Enter a Philippine mobile number like 09XX XXX XXXX or +639XX XXX XXXX.', false);
                }
            }
            $('settings-status').classList.add('hidden');
            // More than one way to confirm: let the member choose in a pop-up.
            if (twoStepFactor || currentContacts().backup_emails.length) return openVerifyPopup(body);
            await sendContactCode({ ...body, via: 'primary' }, button);
            return;
        }

        if (form.id === 'settings-contact-code') {
            const code = $('settings-contact-code-input').value.replace(/\D/g, '');
            if (code.length !== 6) return showStatus('Enter the 6-digit code from the email.', false);
            setBusy(button, true, 'Confirming...', 'Confirm');
            try {
                const data = await callContactFunction({ step: 'verify', request_id: contactView.requestId, code });
                if (data.next === 'new') {
                    showContactView({ ...contactView, requestId: data.request_id, sentTo: data.sent_to, stage: 'new' });
                    showStatus('Code confirmed. One more step: confirm the new email address.', true);
                    return;
                }
                finishContactChange(data.contacts, target, operation);
            } catch (error) {
                setBusy(button, false, 'Confirming...', 'Confirm');
                showStatus(error.message, false);
                $('settings-contact-code-input')?.select();
            }
        }
    }

    // Emails a code for the change and shows where to enter it.
    async function sendContactCode(body, button) {
        const { target, operation, item } = contactView;
        if (button) setBusy(button, true, 'Sending...', 'Continue');
        try {
            const data = await callContactFunction(body);
            $('settings-status').classList.add('hidden');
            showContactView({ name: 'code', target, item, operation, requestId: data.request_id, sentTo: data.sent_to, stage: 'current' });
            return true;
        } catch (error) {
            if (button) setBusy(button, false, 'Sending...', 'Continue');
            showStatus(error.message, false);
            return false;
        }
    }

    function finishContactChange(contacts, target, operation) {
        details = { ...details, phone: contacts.phone, backup_emails: contacts.backup_emails, backup_phones: contacts.backup_phones };
        if (contacts.email && contacts.email !== options.user.email) {
            options.user = { ...options.user, email: contacts.email };
            options.client.auth.refreshSession().catch(() => {});
        }
        options.onDetailsSaved?.(details);
        renderRows();
        showContactView({ name: 'list' });
        showStatus(contactSuccessMessage(target, operation, contacts), true);
    }

    // --- Choose how to verify a contact change: an emailed code or the authenticator app ---
    let verifyRequest = null; // the change waiting for the member's choice

    function verifyPopupOpen() {
        return built && !$('settings-verify-modal').classList.contains('hidden');
    }

    function verifyOption(attributes, icon, title, subtitle) {
        return `
            <button type="button" ${attributes} class="flex min-h-16 w-full items-center gap-3 rounded-xl border border-slate-200 px-4 py-3 text-left hover:bg-slate-50 focus-visible:bg-slate-50 disabled:opacity-60">
                <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700"><i data-lucide="${icon}" class="h-5 w-5"></i></span>
                <span class="min-w-0 flex-1">
                    <span class="block truncate text-sm font-semibold text-slate-900">${esc(title)}</span>
                    <span class="mt-0.5 block text-xs text-slate-500">${subtitle}</span>
                </span>
                <i data-lucide="chevron-right" class="h-5 w-5 shrink-0 text-slate-400"></i>
            </button>`;
    }

    function renderVerifyPopup(step) {
        const box = $('settings-verify-box');
        const contacts = currentContacts();
        if (step === 'authenticator') {
            box.innerHTML = `
                <form id="settings-verify-code-form" class="space-y-4" novalidate>
                    <div class="flex items-start gap-2">
                        <button type="button" data-verify-back class="-ml-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100" aria-label="Back">
                            <i data-lucide="arrow-left" class="h-5 w-5"></i>
                        </button>
                        <div class="min-w-0 pt-1">
                            <h2 id="settings-verify-title" class="text-lg font-bold text-slate-900">Enter authenticator code</h2>
                            <p class="mt-0.5 text-sm text-slate-500">Open your authenticator app and enter the 6-digit code for RentHub PH.</p>
                        </div>
                    </div>
                    <div>
                        <label for="settings-verify-code" class="${labelClass}">Code from the app</label>
                        <input id="settings-verify-code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required placeholder="123456" class="${inputClass} text-center text-lg font-bold tracking-[0.4em]">
                        <p id="settings-verify-error" class="mt-2 hidden text-sm font-medium text-rose-700" role="alert"></p>
                    </div>
                    <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                        <button type="button" data-verify-close class="${secondaryButton}">Cancel</button>
                        <button type="submit" id="settings-verify-submit" class="${primaryButton}">Verify</button>
                    </div>
                </form>`;
        } else {
            const choices = [
                twoStepFactor ? verifyOption('data-verify-method="authenticator"', 'smartphone', 'Authenticator app', 'Enter the 6-digit code from your app') : '',
                verifyOption('data-verify-email="primary"', 'mail', contacts.email, 'Email a code to your login email'),
                ...contacts.backup_emails.map(address => verifyOption(`data-verify-email="${esc(address)}"`, 'mail', address, 'Email a code to this backup email'))
            ].join('');
            box.innerHTML = `
                <div class="flex items-start justify-between gap-3">
                    <div>
                        <h2 id="settings-verify-title" class="text-lg font-bold text-slate-900">Choose how to verify</h2>
                        <p class="mt-0.5 text-sm text-slate-500">Confirm it's you before we save this change.</p>
                    </div>
                    <button type="button" data-verify-close class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100" aria-label="Close">
                        <i data-lucide="x" class="h-5 w-5"></i>
                    </button>
                </div>
                <div class="mt-5 space-y-2">${choices}</div>
                <p id="settings-verify-error" class="mt-3 hidden text-sm font-medium text-rose-700" role="alert"></p>`;
        }
        lucide.createIcons({ root: box });
        (box.querySelector('input') || box.querySelector('[data-verify-method], [data-verify-email]'))?.focus();
    }

    function openVerifyPopup(body) {
        verifyRequest = body;
        const modal = $('settings-verify-modal');
        modal.classList.remove('hidden');
        modal.classList.add('flex');
        renderVerifyPopup('choose');
    }

    function closeVerifyPopup(restoreFocus = true) {
        if (!built || !verifyPopupOpen() || $('settings-verify-modal').querySelector('button:disabled')) return;
        const modal = $('settings-verify-modal');
        modal.classList.add('hidden');
        modal.classList.remove('flex');
        $('settings-verify-box').innerHTML = '';
        verifyRequest = null;
        if (restoreFocus) $('settings-contact').querySelector('[data-contact-submit]')?.focus();
    }

    function showVerifyError(message) {
        const error = $('settings-verify-error');
        error.textContent = message;
        error.classList.remove('hidden');
    }

    async function handleVerifyClick(event) {
        if (event.target.id === 'settings-verify-modal' || event.target.closest('[data-verify-close]')) return closeVerifyPopup();
        if (event.target.closest('[data-verify-back]')) return renderVerifyPopup('choose');
        if (event.target.closest('[data-verify-method="authenticator"]')) return renderVerifyPopup('authenticator');
        const emailChoice = event.target.closest('[data-verify-email]');
        if (!emailChoice || emailChoice.disabled) return;
        const buttons = $('settings-verify-box').querySelectorAll('button');
        buttons.forEach(button => { button.disabled = true; });
        emailChoice.querySelector('.text-xs').textContent = 'Sending code...';
        const body = { ...verifyRequest, via: emailChoice.dataset.verifyEmail };
        const sent = await sendContactCode(body, null);
        buttons.forEach(button => { button.disabled = false; });
        if (sent) closeVerifyPopup(false);
        else {
            renderVerifyPopup('choose');
            showVerifyError($('settings-status').textContent);
            $('settings-status').classList.add('hidden');
        }
    }

    async function handleVerifyCode(event) {
        event.preventDefault();
        const code = $('settings-verify-code').value.replace(/\D/g, '');
        if (code.length !== 6) return showVerifyError('Enter the 6-digit code from your authenticator app.');
        const button = $('settings-verify-submit');
        setBusy(button, true, 'Verifying...', 'Verify');
        const { target, operation, item } = contactView;
        try {
            const { error } = await options.client.auth.mfa.challengeAndVerify({ factorId: twoStepFactor.id, code });
            if (error) {
                throw new Error(/invalid|incorrect|expired/i.test(error.message)
                    ? 'That code is not right. Codes change every 30 seconds, so enter the one showing now.'
                    : error.message);
            }
            const data = await callContactFunction({ ...verifyRequest, via: 'authenticator' });
            setBusy(button, false, 'Verifying...', 'Verify');
            closeVerifyPopup(false);
            if (data.next === 'new') {
                showContactView({ name: 'code', target, item, operation, requestId: data.request_id, sentTo: data.sent_to, stage: 'new' });
                showStatus('Verified. One more step: confirm the new email address.', true);
                return;
            }
            finishContactChange(data.contacts, target, operation);
        } catch (error) {
            setBusy(button, false, 'Verifying...', 'Verify');
            showVerifyError(error.message);
            $('settings-verify-code').select();
        }
    }

    // --- Two-step login (authenticator app) ---
    let twoStepFactor = null;     // the member's verified authenticator, or null when two-step login is off
    let twoStepView = { name: 'status' };

    async function loadTwoStep() {
        const userId = options.user.id;
        const { data, error } = await options.client.auth.mfa.listFactors();
        if (error || options.user?.id !== userId) return;
        twoStepFactor = data.totp[0] || null;
        renderRows();
    }

    function twoStepMarkup(view) {
        const header = (title, hint) => `
            <div class="flex items-start gap-2">
                <button type="button" data-twostep-back class="-ml-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100" aria-label="Back">
                    <i data-lucide="arrow-left" class="h-5 w-5"></i>
                </button>
                <div class="min-w-0 pt-1">
                    <h4 class="font-bold text-slate-900">${title}</h4>
                    <p class="mt-0.5 text-xs leading-relaxed text-slate-500">${hint}</p>
                </div>
            </div>`;
        const codeField = (id, label) => `
            <div>
                <label for="${id}" class="${labelClass}">${label}</label>
                <input id="${id}" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required placeholder="123456" class="${inputClass} text-center text-lg font-bold tracking-[0.4em]">
            </div>`;
        const buttons = submitLabel => `
            <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button type="button" data-twostep-back class="${secondaryButton}">Cancel</button>
                <button type="submit" data-twostep-submit class="${primaryButton}">${submitLabel}</button>
            </div>`;

        if (view.name === 'setup') {
            return `
                <form id="settings-twostep-setup" class="${cardClass} space-y-4" novalidate>
                    ${header('Turn on two-step login', 'Scan the QR code with an authenticator app, then enter the 6-digit code it shows.')}
                    <ol class="list-decimal space-y-1 pl-5 text-sm text-slate-600">
                        <li>Install an authenticator app, like Google Authenticator or Microsoft Authenticator.</li>
                        <li>In the app, tap <strong class="font-semibold text-slate-900">+</strong> and scan this QR code.</li>
                    </ol>
                    <div class="flex justify-center">
                        <img src="${esc(view.qr)}" alt="QR code for your authenticator app" class="h-48 w-48 rounded-xl border border-slate-200 bg-white p-2">
                    </div>
                    <p class="text-center text-xs text-slate-500">Can't scan it? Enter this key in the app instead:<br>
                        <span class="mt-1 inline-block select-all break-all rounded-lg bg-slate-100 px-2 py-1 font-mono text-sm font-semibold text-slate-800">${esc(view.secret)}</span></p>
                    ${codeField('settings-twostep-code', 'Code from the app')}
                    ${buttons('Turn on')}
                </form>`;
        }
        if (view.name === 'disable') {
            return `
                <form id="settings-twostep-disable" class="${cardClass} space-y-4" novalidate>
                    ${header('Turn off two-step login', 'Enter the code from your authenticator app to confirm. Your account will then only need your password.')}
                    ${codeField('settings-twostep-code', 'Code from the app')}
                    ${buttons('Turn off')}
                </form>`;
        }
        return `
            <div class="${cardClass} space-y-4">
                ${header('Two-step login', 'Each time you sign in, RentHub asks for your password and a 6-digit code from an app on your phone. Someone who learns your password still can\'t get in.')}
                <div class="flex items-center gap-3 rounded-xl ${twoStepFactor ? 'bg-emerald-50 text-emerald-900' : 'bg-slate-50 text-slate-700'} px-4 py-3 text-sm">
                    <i data-lucide="${twoStepFactor ? 'shield-check' : 'shield'}" class="h-5 w-5 shrink-0"></i>
                    <span class="font-semibold">${twoStepFactor ? 'Two-step login is on.' : 'Two-step login is off.'}</span>
                </div>
                ${twoStepFactor
                    ? '<p class="text-xs leading-relaxed text-slate-500">Keep the authenticator app on your phone. If you lose your phone, contact RentHub support from your account email to turn it off.</p>'
                    : ''}
                <div class="flex justify-end">
                    <button type="button" data-twostep-action="${twoStepFactor ? 'disable' : 'enable'}" class="${twoStepFactor ? secondaryButton : primaryButton}">${twoStepFactor ? 'Turn off' : 'Turn on'}</button>
                </div>
            </div>`;
    }

    function showTwoStepView(view) {
        twoStepView = view;
        const box = $('settings-twostep');
        box.innerHTML = twoStepMarkup(view);
        lucide.createIcons({ root: box });
        (box.querySelector('input') || box.querySelector('[data-twostep-action]'))?.focus();
    }

    function openTwoStep() {
        const panel = $('settings-panel-security');
        resetEditors(panel);
        panel.querySelector('[data-settings-list]').classList.add('hidden');
        $('settings-twostep').classList.remove('hidden');
        $('settings-status').classList.add('hidden');
        showTwoStepView({ name: 'status' });
    }

    function twoStepBusy() {
        return Boolean($('settings-twostep').querySelector('[data-twostep-submit]:disabled, [data-twostep-action]:disabled'));
    }

    async function twoStepBack() {
        if (twoStepBusy()) return;
        $('settings-status').classList.add('hidden');
        if (twoStepView.name === 'setup') {
            // Drop the half-finished setup so it doesn't linger on the account.
            options.client.auth.mfa.unenroll({ factorId: twoStepView.factorId }).catch(() => {});
        }
        if (twoStepView.name === 'status') {
            resetEditors($('settings-panel-security'));
            $('settings-row-twostep').focus();
        } else {
            showTwoStepView({ name: 'status' });
        }
    }

    async function handleTwoStepClick(event) {
        if (event.target.closest('[data-twostep-back]')) return twoStepBack();
        const action = event.target.closest('[data-twostep-action]');
        if (!action || action.disabled) return;
        $('settings-status').classList.add('hidden');
        if (action.dataset.twostepAction === 'disable') return showTwoStepView({ name: 'disable' });

        action.disabled = true;
        action.textContent = 'Preparing...';
        try {
            const mfa = options.client.auth.mfa;
            // Clear any earlier setup that was never finished.
            const { data: existing } = await mfa.listFactors();
            for (const factor of existing?.all || []) {
                if (factor.factor_type === 'totp' && factor.status !== 'verified') await mfa.unenroll({ factorId: factor.id });
            }
            const { data, error } = await mfa.enroll({ factorType: 'totp', friendlyName: 'RentHub PH', issuer: 'RentHub PH' });
            if (error) throw error;
            showTwoStepView({ name: 'setup', factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
        } catch (error) {
            action.disabled = false;
            action.textContent = 'Turn on';
            showStatus(/disabled|not enabled/i.test(error.message)
                ? 'Two-step login is not turned on in Supabase yet. Enable TOTP under Authentication → Multi-Factor.'
                : `Unable to start two-step login: ${error.message}`, false);
        }
    }

    async function handleTwoStepSubmit(event) {
        event.preventDefault();
        if (!options.user) return options.onSignInRequired?.('change your login details');
        const form = event.target;
        const button = form.querySelector('[data-twostep-submit]');
        const idle = button.textContent;
        const code = $('settings-twostep-code').value.replace(/\D/g, '');
        if (code.length !== 6) return showStatus('Enter the 6-digit code from your authenticator app.', false);

        const turningOn = form.id === 'settings-twostep-setup';
        const factorId = turningOn ? twoStepView.factorId : twoStepFactor?.id;
        setBusy(button, true, turningOn ? 'Turning on...' : 'Turning off...', idle);
        try {
            const mfa = options.client.auth.mfa;
            const { error } = await mfa.challengeAndVerify({ factorId, code });
            if (error) {
                throw new Error(/invalid|incorrect|expired/i.test(error.message)
                    ? 'That code is not right. Codes change every 30 seconds, so enter the one showing now.'
                    : error.message);
            }
            if (!turningOn) {
                const { error: removeError } = await mfa.unenroll({ factorId });
                if (removeError) throw removeError;
                await options.client.auth.refreshSession().catch(() => {});
            }
            await loadTwoStep();
            showTwoStepView({ name: 'status' });
            showStatus(turningOn
                ? 'Two-step login is on. Next time you sign in, enter the code from your authenticator app.'
                : 'Two-step login is off.', true);
        } catch (error) {
            setBusy(button, false, '', idle);
            showStatus(error.message, false);
            $('settings-twostep-code')?.select();
        }
    }

    async function savePassword(event) {
        event.preventDefault();
        if (!options.user) return options.onSignInRequired?.('change your password');

        const password = $('settings-new-password').value;
        if (password.length < 8) return showStatus('Use at least 8 characters for your password.', false);
        if (password !== $('settings-confirm-password').value) return showStatus('The passwords do not match.', false);

        const button = $('settings-edit-password').querySelector('[data-settings-save]');
        setBusy(button, true, 'Updating...', 'Update password');
        try {
            const { error } = await options.client.auth.updateUser({ password });
            if (error) throw error;
            setBusy(button, false, 'Updating...', 'Update password');
            finishEdit('password', 'Password updated.');
        } catch (error) {
            showStatus(`Unable to update your password: ${error.message}`, false);
        } finally {
            setBusy(button, false, 'Updating...', 'Update password');
        }
    }

    // --- Delete account ---
    // Removes the member's own uploaded files, then delete_my_account() removes the login; the
    // database deletes everything tied to the profile with it.
    async function removeOwnFiles(bucket, folder) {
        const { data, error } = await options.client.storage.from(bucket).list(folder, { limit: 1000 });
        if (error || !data?.length) return;
        const paths = data.filter(item => item.name && item.id).map(item => `${folder}/${item.name}`);
        if (paths.length) await options.client.storage.from(bucket).remove(paths);
    }

    function deletePromptOpen() {
        return built && !$('delete-account-modal').classList.contains('hidden');
    }

    function openDeletePrompt() {
        if (!options.user) return options.onSignInRequired?.('delete your account');
        if (window.rentHubLock?.guard()) return;
        const modal = $('delete-account-modal');
        $('delete-account-form').reset();
        $('delete-account-error').classList.add('hidden');
        $('delete-account-code-field').classList.toggle('hidden', !twoStepFactor);
        modal.classList.remove('hidden');
        modal.classList.add('flex');
        lucide.createIcons({ root: modal });
        $('delete-account-password').focus();
    }

    function closeDeletePrompt(restoreFocus = true) {
        if (!built || $('delete-account-confirm').disabled) return; // not while deleting
        const modal = $('delete-account-modal');
        if (modal.classList.contains('hidden')) return;
        modal.classList.add('hidden');
        modal.classList.remove('flex');
        $('delete-account-form').reset();
        if (restoreFocus) $('delete-account-button').focus();
    }

    function showDeleteError(message) {
        const error = $('delete-account-error');
        error.textContent = message;
        error.classList.remove('hidden');
    }

    async function deleteAccount(event) {
        event.preventDefault();
        if (!options.user) return options.onSignInRequired?.('delete your account');
        const password = $('delete-account-password').value;
        if (!password) return showDeleteError('Enter your password.');
        const code = $('delete-account-code').value.replace(/\D/g, '');
        if (twoStepFactor && code.length !== 6) return showDeleteError('Enter the 6-digit code from your authenticator app.');

        const button = $('delete-account-confirm');
        setBusy(button, true, 'Deleting...', 'Delete account');
        const userId = options.user.id;
        try {
            // Confirm the password by signing in again with it.
            const { error: passwordError } = await options.client.auth.signInWithPassword({ email: options.user.email, password });
            if (passwordError) {
                throw new Error(/invalid/i.test(passwordError.message) ? 'That password is incorrect.' : passwordError.message);
            }
            // Signing in again needs the authenticator code too when two-step login is on.
            if (twoStepFactor) {
                const { error: codeError } = await options.client.auth.mfa.challengeAndVerify({ factorId: twoStepFactor.id, code });
                if (codeError) throw new Error('That authenticator code is not right. Enter the one showing now.');
            }

            // Best effort: files left behind are only reachable by this account, which is being removed.
            await Promise.all([
                removeOwnFiles('listing-images', userId),
                removeOwnFiles('profile-documents', userId),
                removeOwnFiles('identity-documents', userId)
            ].map(task => task.catch(() => {})));

            const { error } = await options.client.rpc('delete_my_account');
            if (error) {
                if (/delete_my_account/.test(error.message)) {
                    throw new Error('Run the latest supabase-schema.sql in the Supabase SQL Editor to turn on account deletion.');
                }
                throw error;
            }
            try {
                await options.client.auth.signOut({ scope: 'local' });
            } catch {
                // The login no longer exists; the local session is cleared either way.
            }
            try {
                localStorage.removeItem('renthub-cart');
                localStorage.removeItem(`renthub-chat-read:${userId}`);
            } catch {
                // Storage unavailable: nothing to clear.
            }
            window.location.assign('/home');
        } catch (error) {
            setBusy(button, false, 'Deleting...', 'Delete account');
            showDeleteError(error.message);
            $('delete-account-password').select();
        }
    }

    function saveLanguage(event) {
        event.preventDefault();
        try {
            window.rentHubI18n.setLanguage($('settings-language').value);
            renderRows();
            showStatus('Language updated.', true);
        } catch (error) {
            showStatus(`Unable to save the language preference: ${error.message}`, false);
        }
    }

    window.rentHubSettings = { open, close, isOpen };
})();
