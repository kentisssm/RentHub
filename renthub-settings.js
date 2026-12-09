// Account settings dialog (personal details, password, language), shared by the marketplace and the
// profile page so Settings opens where the member is instead of sending them back to the marketplace.
// Expects supabase-js, lucide and renthub-i18n.js.
//
// window.rentHubSettings.open({
//     client,             // the Supabase client
//     user,               // the signed-in auth user, or null (then only Language can be changed)
//     displayName,        // the member's current display name
//     onNameSaved,        // called with the new display name after it is saved
//     onSignInRequired,   // called with a reason when a signed-out visitor picks Personal or Security
//     returnFocus         // element to focus when the dialog closes
// })
(function () {
    const SECTIONS = ['personal', 'security', 'language'];
    const inputClass = 'min-h-11 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-500/10';
    const primaryButton = 'min-h-11 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-60';
    const tabClass = 'min-h-10 shrink-0 rounded-lg px-3 text-left text-sm font-semibold sm:w-full';

    let options = {};
    let built = false;
    const $ = id => document.getElementById(id);

    function markup() {
        return `
        <div id="settings-modal" class="fixed inset-0 z-[60] hidden items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="settings-title">
            <section class="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
                <header class="flex items-center justify-between border-b border-slate-200 px-5 py-4 sm:px-6">
                    <div>
                        <h2 id="settings-title" class="text-xl font-extrabold tracking-tight text-slate-900">Settings</h2>
                        <p class="mt-1 text-sm text-slate-500">Manage your account and language preferences.</p>
                    </div>
                    <button type="button" data-settings-close class="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100" aria-label="Close settings">
                        <i data-lucide="x" class="h-5 w-5"></i>
                    </button>
                </header>
                <div class="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto sm:grid-cols-[12rem_minmax(0,1fr)] sm:overflow-hidden">
                    <nav class="flex flex-wrap gap-2 border-b border-slate-200 p-3 sm:flex-col sm:border-b-0 sm:border-r sm:p-4" role="tablist" aria-label="Settings sections">
                        <button id="settings-tab-personal" type="button" role="tab" aria-controls="settings-panel-personal" data-settings-tab="personal" class="${tabClass}">Personal Details</button>
                        <button id="settings-tab-security" type="button" role="tab" aria-controls="settings-panel-security" data-settings-tab="security" class="${tabClass}">Password and Security</button>
                        <button id="settings-tab-language" type="button" role="tab" aria-controls="settings-panel-language" data-settings-tab="language" class="${tabClass}">Language</button>
                    </nav>
                    <div class="min-h-0 overflow-y-auto p-5 sm:p-6">
                        <p id="settings-status" class="mb-5 hidden rounded-xl border px-4 py-3 text-sm" role="status" aria-live="polite"></p>

                        <section id="settings-panel-personal" role="tabpanel" aria-labelledby="settings-tab-personal">
                            <h3 class="text-lg font-bold text-slate-900">Personal Details</h3>
                            <p class="mt-1 text-sm text-slate-500">Update the name and email used for your account.</p>
                            <form id="settings-personal-form" class="mt-5 space-y-4">
                                <div>
                                    <label for="settings-display-name" class="mb-1.5 block text-sm font-semibold text-slate-700">Display name</label>
                                    <input id="settings-display-name" type="text" required minlength="1" maxlength="80" autocomplete="name" class="${inputClass}">
                                </div>
                                <div>
                                    <label for="settings-email" class="mb-1.5 block text-sm font-semibold text-slate-700">Email address</label>
                                    <input id="settings-email" type="email" required autocomplete="email" class="${inputClass}">
                                    <p class="mt-1.5 text-xs text-slate-500">Email changes take effect after you confirm the message sent to the new address.</p>
                                </div>
                                <button id="save-personal-details" type="submit" class="${primaryButton}">Save changes</button>
                            </form>
                        </section>

                        <section id="settings-panel-security" class="hidden" role="tabpanel" aria-labelledby="settings-tab-security">
                            <h3 class="text-lg font-bold text-slate-900">Password and Security</h3>
                            <p class="mt-1 text-sm text-slate-500">Choose a new password with at least 8 characters.</p>
                            <form id="settings-password-form" class="mt-5 space-y-4">
                                <div>
                                    <label for="settings-new-password" class="mb-1.5 block text-sm font-semibold text-slate-700">New password</label>
                                    <input id="settings-new-password" type="password" required minlength="8" autocomplete="new-password" class="${inputClass}">
                                </div>
                                <div>
                                    <label for="settings-confirm-password" class="mb-1.5 block text-sm font-semibold text-slate-700">Confirm new password</label>
                                    <input id="settings-confirm-password" type="password" required minlength="8" autocomplete="new-password" class="${inputClass}">
                                </div>
                                <button id="save-account-password" type="submit" class="${primaryButton}">Update password</button>
                            </form>
                        </section>

                        <section id="settings-panel-language" class="hidden" role="tabpanel" aria-labelledby="settings-tab-language">
                            <h3 class="text-lg font-bold text-slate-900">Language</h3>
                            <p class="mt-1 text-sm text-slate-500">Choose the language used throughout RentHub.</p>
                            <form id="settings-language-form" class="mt-5 space-y-4">
                                <div>
                                    <label for="settings-language" class="mb-1.5 block text-sm font-semibold text-slate-700">Interface language</label>
                                    <select id="settings-language" class="${inputClass} bg-white">
                                        <option value="en">English</option>
                                        <option value="fil">Filipino</option>
                                    </select>
                                </div>
                                <button id="save-language-preference" type="submit" class="${primaryButton}">Save language</button>
                            </form>
                        </section>
                    </div>
                </div>
            </section>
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
            if (tab) setTab(tab.dataset.settingsTab);
        });
        $('settings-personal-form').addEventListener('submit', savePersonalDetails);
        $('settings-password-form').addEventListener('submit', savePassword);
        $('settings-language-form').addEventListener('submit', saveLanguage);
        // Capture on window so Escape closes only this dialog, before the page's own Escape handling.
        window.addEventListener('keydown', event => {
            if (event.key === 'Escape' && isOpen()) {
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
        $('settings-display-name').value = options.displayName || '';
        $('settings-email').value = options.user?.email || '';
        $('settings-language').value = window.rentHubI18n?.getLanguage?.() || 'en';
        $('settings-password-form').reset();
        $('settings-status').classList.add('hidden');
        setTab(options.user ? 'personal' : 'language');

        const modal = $('settings-modal');
        modal.classList.remove('hidden');
        modal.classList.add('flex');
        lucide.createIcons({ root: modal });
        (options.user ? $('settings-display-name') : $('settings-language')).focus();
    }

    function close() {
        if (!built) return;
        const modal = $('settings-modal');
        modal.classList.add('hidden');
        modal.classList.remove('flex');
        options.returnFocus?.focus?.();
    }

    function setTab(active) {
        if (!options.user && active !== 'language') {
            options.onSignInRequired?.(active === 'personal' ? 'edit your personal details' : 'change your password');
            return;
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
        }
        $('settings-status').classList.add('hidden');
    }

    function showStatus(message, isSuccess) {
        const status = $('settings-status');
        status.textContent = message;
        status.className = isSuccess
            ? 'mb-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900'
            : 'mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800';
    }

    async function savePersonalDetails(event) {
        event.preventDefault();
        const { client, user } = options;
        if (!user) return options.onSignInRequired?.('update your personal details');

        const displayName = $('settings-display-name').value.trim();
        const email = $('settings-email').value.trim();
        if (!displayName || displayName.length > 80) {
            showStatus('Enter a display name between 1 and 80 characters.', false);
            return;
        }

        const saveButton = $('save-personal-details');
        const nameChanged = displayName !== (options.displayName || '');
        const emailChanged = email.toLowerCase() !== (user.email || '').toLowerCase();
        saveButton.disabled = true;
        saveButton.textContent = 'Saving...';
        let nameSaved = false;

        try {
            if (nameChanged) {
                const { data, error } = await client
                    .from('profiles')
                    .update({ display_name: displayName })
                    .eq('id', user.id)
                    .select('id')
                    .maybeSingle();
                if (error) {
                    throw new Error(`Could not save your profile. Apply the latest supabase-schema.sql if profile updates are not enabled. Details: ${error.message}`);
                }
                if (!data) throw new Error('Your profile was not updated. Refresh the page and try again.');
                options.displayName = displayName;
                options.onNameSaved?.(displayName);
                nameSaved = true;
            }

            if (emailChanged) {
                const { error } = await client.auth.updateUser({ email });
                if (error) {
                    const prefix = nameSaved ? 'Your name was saved, but the email change could not be started.' : 'The email change could not be started.';
                    throw new Error(`${prefix} Details: ${error.message}`);
                }
                showStatus(
                    nameSaved
                        ? 'Your name was saved. Check the new email address to confirm the change.'
                        : 'Check the new email address to confirm the change.',
                    true
                );
                return;
            }

            showStatus(nameSaved ? 'Personal details saved.' : 'No changes to save.', true);
        } catch (error) {
            showStatus(error.message, false);
        } finally {
            saveButton.disabled = false;
            saveButton.textContent = 'Save changes';
        }
    }

    async function savePassword(event) {
        event.preventDefault();
        if (!options.user) return options.onSignInRequired?.('change your password');

        const password = $('settings-new-password').value;
        if (password !== $('settings-confirm-password').value) {
            showStatus('The passwords do not match.', false);
            return;
        }

        const saveButton = $('save-account-password');
        saveButton.disabled = true;
        saveButton.textContent = 'Updating...';
        try {
            const { error } = await options.client.auth.updateUser({ password });
            if (error) throw error;
            $('settings-password-form').reset();
            showStatus('Password updated.', true);
        } catch (error) {
            showStatus(`Unable to update your password: ${error.message}`, false);
        } finally {
            saveButton.disabled = false;
            saveButton.textContent = 'Update password';
        }
    }

    function saveLanguage(event) {
        event.preventDefault();
        try {
            window.rentHubI18n.setLanguage($('settings-language').value);
            showStatus('Language updated.', true);
        } catch (error) {
            showStatus(`Unable to save the language preference: ${error.message}`, false);
        }
    }

    window.rentHubSettings = { open, close, isOpen };
})();
