// Report dialog: members report a listing or another member to the RentHub admins (admin.html > Reports).
// Expects supabase-js and lucide.
//
// window.rentHubReport.open({
//     client,            // the Supabase client
//     user,              // the signed-in auth user, or null
//     type,              // 'listing' or 'user'
//     listingId,         // for a listing report
//     userId,            // for a member report
//     name,              // listing name or member name, shown in the dialog
//     onSignInRequired   // called when a signed-out visitor tries to report
// })
(function () {
    const REASONS = {
        listing: [
            ['scam', 'Scam or fraud'],
            ['prohibited', 'Prohibited or illegal item'],
            ['misleading', 'Misleading photos, price or description'],
            ['offensive', 'Offensive content'],
            ['other', 'Something else']
        ],
        user: [
            ['scam', 'Scam or fraud'],
            ['harassment', 'Harassment or abusive messages'],
            ['fake_account', 'Fake account or pretending to be someone'],
            ['no_show', 'Did not show up or return an item'],
            ['other', 'Something else']
        ]
    };

    let options = {};
    let returnFocus = null;
    const $ = id => document.getElementById(id);
    const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

    function build() {
        if ($('report-modal')) return;
        document.body.insertAdjacentHTML('beforeend', `
            <div id="report-modal" class="fixed inset-0 z-[70] hidden items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="report-title">
                <form id="report-form" class="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl" novalidate>
                    <div class="flex items-start gap-4">
                        <span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600"><i data-lucide="flag" class="h-5 w-5"></i></span>
                        <div class="min-w-0 flex-1">
                            <h2 id="report-title" class="text-lg font-bold text-slate-900">Report</h2>
                            <p id="report-subtitle" class="mt-0.5 break-words text-sm text-slate-600"></p>
                        </div>
                    </div>
                    <fieldset class="mt-5">
                        <legend class="mb-2 text-sm font-semibold text-slate-700">What's wrong?</legend>
                        <div id="report-reasons" class="space-y-2"></div>
                    </fieldset>
                    <div class="mt-4">
                        <label for="report-details" class="mb-1.5 block text-sm font-semibold text-slate-700">Details <span class="font-normal text-slate-500">(optional)</span></label>
                        <textarea id="report-details" rows="3" maxlength="1000" placeholder="Tell us what happened. Only RentHub admins see this." class="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-500/10"></textarea>
                    </div>
                    <p id="report-status" class="mt-4 hidden rounded-xl border px-4 py-3 text-sm" role="status" aria-live="polite"></p>
                    <div class="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                        <button type="button" data-report-close class="min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
                        <button id="report-submit" type="submit" class="min-h-11 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-60">Send report</button>
                    </div>
                </form>
            </div>`);
        const modal = $('report-modal');
        modal.addEventListener('click', event => {
            if (event.target === modal || event.target.closest('[data-report-close]')) close();
        });
        modal.addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                close();
            }
        });
        $('report-form').addEventListener('submit', submit);
    }

    function showStatus(message, ok) {
        const status = $('report-status');
        status.textContent = message;
        status.className = `mt-4 rounded-xl border px-4 py-3 text-sm ${ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-rose-200 bg-rose-50 text-rose-800'}`;
    }

    function open(config) {
        options = config;
        if (!config.user) {
            config.onSignInRequired?.(config.type === 'listing' ? 'report a listing' : 'report a member');
            return;
        }
        if (window.rentHubLock?.guard()) return;
        build();
        returnFocus = document.activeElement;
        const isListing = config.type === 'listing';
        $('report-title').textContent = isListing ? 'Report listing' : 'Report member';
        $('report-subtitle').textContent = `${config.name || (isListing ? 'This listing' : 'This member')}. Reports are private: the ${isListing ? 'owner' : 'member'} won't know who sent it.`;
        $('report-reasons').innerHTML = REASONS[isListing ? 'listing' : 'user'].map(([value, label], index) => `
            <label class="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-slate-200 px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 has-[:checked]:border-rose-300 has-[:checked]:bg-rose-50">
                <input type="radio" name="report-reason" value="${escapeHTML(value)}" ${index === 0 ? 'checked' : ''} class="h-4 w-4 accent-rose-600">
                ${escapeHTML(label)}
            </label>`).join('');
        $('report-details').value = '';
        $('report-status').classList.add('hidden');
        $('report-submit').disabled = false;
        $('report-submit').classList.remove('hidden');
        const modal = $('report-modal');
        modal.classList.remove('hidden');
        modal.classList.add('flex');
        lucide.createIcons({ root: modal });
        modal.querySelector('input[name="report-reason"]').focus();
    }

    function close() {
        const modal = $('report-modal');
        if (!modal) return;
        modal.classList.add('hidden');
        modal.classList.remove('flex');
        returnFocus?.focus?.();
    }

    async function submit(event) {
        event.preventDefault();
        const reason = $('report-form').querySelector('input[name="report-reason"]:checked')?.value;
        if (!reason) return showStatus('Choose what is wrong.', false);
        const isListing = options.type === 'listing';
        const button = $('report-submit');
        button.disabled = true;
        const { error } = await options.client.from('reports').insert({
            target_type: options.type,
            listing_id: isListing ? options.listingId : null,
            reported_user_id: isListing ? null : options.userId,
            reason,
            details: $('report-details').value.trim()
        });
        if (error) {
            button.disabled = false;
            const missing = error.code === 'PGRST205' || /relation .*reports|Could not find the table/.test(error.message);
            return showStatus(missing ? 'Reporting is not set up yet. Please try again later.' : error.message, false);
        }
        window.rentHubNotifications?.sendEmails(); // emails the admins about the report
        button.classList.add('hidden');
        showStatus('Thanks. Your report was sent to the RentHub team. You will get a notification once it is reviewed.', true);
        window.setTimeout(close, 2500);
    }

    window.rentHubReport = { open, close };
})();
