// "Business name" on the member's own profile page: show a verified business or brand name instead of
// the member's own name. The member sends proof, an admin reviews it in /admin/businesses, and the database
// (review_business_verification in supabase-schema.sql) swaps the display name once it is approved.
//   rentHubBusiness.init({ client, userId, container, shrinkPhoto, formatDate });
//   rentHubBusiness.load();   // again after anything changed; keeps a form that is being filled in
(function () {
    const BUCKET = 'identity-documents'; // private: only the member and admins can open these photos
    const MAX_BYTES = 10 * 1024 * 1024;
    const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
    // Also in the business_verifications table's check.
    const DOCUMENT_TYPES = [
        'DTI Business Name Certificate',
        'SEC Certificate of Registration',
        'CDA Certificate of Registration',
        "Mayor's / Business Permit",
        'BIR Certificate of Registration (Form 2303)'
    ];
    const ROLES = ['Owner', 'Authorized representative'];

    let options = null;
    let record = null;
    let identityVerified = false;
    let editing = false;
    let shownVersion = ''; // what the status card shows
    let saved = {}; // signed links of the photos already sent
    const chosen = { proof: null, extra: null }; // { file, previewUrl }

    const $ = id => document.getElementById(id);
    const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
    // The same comparison as name_key in the database.
    const nameKey = value => String(value || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

    function init(settings) {
        options = settings;
        options.container.addEventListener('click', onClick);
        options.container.addEventListener('submit', submit);
        options.container.addEventListener('input', updateExtraLabel);
        options.container.addEventListener('change', event => {
            const side = event.target.dataset.businessFile;
            if (side) chooseFile(side, event.target.files[0]);
        });
    }

    async function load() {
        const { client, userId, container } = options;
        const [business, identity] = await Promise.all([
            client.from('business_verifications').select('*').eq('user_id', userId).maybeSingle(),
            client.from('identity_verifications').select('status').eq('user_id', userId).maybeSingle()
        ]);
        if (business.error) {
            const missing = ['42P01', 'PGRST205'].includes(business.error.code);
            container.innerHTML = `<p class="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">${missing
                ? 'Business names are not set up yet. Run the latest supabase-schema.sql in Supabase to turn them on.'
                : `Your business name could not be loaded: ${escapeHTML(business.error.message)}`}</p>`;
            return;
        }
        if (editing) return; // never redraw a form that is being filled in
        const verified = identity.data?.status === 'verified';
        const version = JSON.stringify([business.data, verified]);
        if (version === shownVersion) return; // nothing new: leave the page alone
        record = business.data;
        identityVerified = verified;
        saved = {};
        const paths = [record?.proof_path, record?.extra_path].filter(Boolean);
        if (paths.length && record.status !== 'verified') {
            const { data: links } = await client.storage.from(BUCKET).createSignedUrls(paths, 3600);
            const link = path => links?.find(item => item.path === path)?.signedUrl || null;
            saved = { proof: link(record.proof_path), extra: record.extra_path ? link(record.extra_path) : null };
        }
        if (editing) return;
        shownVersion = version;
        renderStatus();
    }

    const button = (action, icon, label, tone) =>
        `<button type="button" data-business-action="${action}" class="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold ${tone}"><i data-lucide="${icon}" class="h-4 w-4"></i><span>${label}</span></button>`;
    const PLAIN = 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50';
    const PRIMARY = 'bg-brand-600 text-white hover:bg-brand-700';

    function renderStatus(error = '') {
        const { container } = options;
        const errorHTML = `<p id="business-status-error" class="${error ? '' : 'hidden'} mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">${escapeHTML(error)}</p>`;
        if (!record) {
            container.innerHTML = `
                <div class="flex flex-col gap-4 rounded-2xl border border-slate-300/80 bg-white p-5 shadow-md shadow-slate-900/[0.06] sm:flex-row sm:items-center sm:p-6">
                    <span class="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-700"><i data-lucide="store" class="h-6 w-6"></i></span>
                    <div class="min-w-0 flex-1">
                        <h3 class="text-lg font-extrabold text-slate-900">Renting out as a business?</h3>
                        <p class="mt-0.5 text-sm text-slate-600">${identityVerified
                            ? 'Send your business registration. Once an admin approves it, your brand appears instead of your name, with a gold check.'
                            : 'Verify your identity first. Once your ID is approved, you can add your business name here.'}</p>
                    </div>
                    ${identityVerified ? button('edit', 'plus', 'Add business name', PRIMARY) : ''}
                </div>`;
            lucide.createIcons({ root: container });
            return;
        }
        const style = {
            pending: { box: 'border-amber-200 bg-amber-50', icon: 'clock', iconBox: 'bg-amber-100 text-amber-700', title: 'Under review', text: 'A RentHub admin is checking your documents. Other members see your own name until it is approved.' },
            verified: { box: 'border-amber-200 bg-amber-50', icon: 'badge-check', iconBox: 'bg-amber-500 text-white', title: 'Verified business', text: 'Other members see this business name instead of your own name. Admins can still see who you are.' },
            rejected: { box: 'border-rose-200 bg-rose-50', icon: 'circle-x', iconBox: 'bg-rose-100 text-rose-700', title: 'Business name declined', text: 'Other members see your own name. Check the reason, fix it, then send it again.' }
        }[record.status];
        const row = (label, value) => `<div class="min-w-0"><dt class="text-xs font-semibold uppercase tracking-wider text-slate-500">${label}</dt><dd class="mt-0.5 break-words text-sm font-semibold text-slate-900">${escapeHTML(value || '—')}</dd></div>`;
        container.innerHTML = `
            <article class="overflow-hidden rounded-2xl border border-slate-300/80 bg-white shadow-md shadow-slate-900/[0.06]">
                <div class="flex flex-col gap-4 border-b p-5 sm:flex-row sm:items-center sm:p-6 ${style.box}">
                    <span class="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${style.iconBox}"><i data-lucide="${style.icon}" class="h-6 w-6"></i></span>
                    <div class="min-w-0 flex-1">
                        <h3 class="text-lg font-extrabold text-slate-900">${style.title}</h3>
                        <p class="mt-0.5 text-sm text-slate-600">${style.text}</p>
                        ${record.status === 'rejected' && record.review_note ? `<p class="mt-2 rounded-lg bg-white/70 px-3 py-2 text-sm font-medium text-rose-800"><span>Reason:</span> <span>${escapeHTML(record.review_note)}</span></p>` : ''}
                    </div>
                    <div class="flex flex-wrap gap-2">
                        ${record.status === 'verified' ? '' : button('edit', 'pencil', record.status === 'rejected' ? 'Fix and resubmit' : 'Update information', PLAIN)}
                        ${button('remove', 'undo-2', record.status === 'verified' ? 'Use my own name' : 'Cancel request', PLAIN)}
                    </div>
                </div>
                <div class="p-5 sm:p-6">
                    <dl class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                        ${row('Business or brand name', record.business_name)}
                        ${row('Registered name', record.registered_name)}
                        ${row('Document', `${record.document_type} · ${record.registration_number}`)}
                        ${row('Submitted', options.formatDate(record.submitted_at, true))}
                    </dl>
                    ${errorHTML}
                </div>
            </article>`;
        lucide.createIcons({ root: container });
    }

    const LABEL = 'mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-700';
    const INPUT = 'min-h-11 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-brand-500';

    function renderForm() {
        const { container } = options;
        const value = column => escapeHTML(record?.[column] || '');
        const select = (id, column, items) => `<select id="${id}" required class="${INPUT}"><option value="">Choose…</option>${items.map(item =>
            `<option value="${escapeHTML(item)}" ${record?.[column] === item ? 'selected' : ''}>${escapeHTML(item)}</option>`).join('')}</select>`;
        container.innerHTML = `
            <form id="business-form" novalidate class="rounded-2xl border border-slate-300/80 border-t-4 border-t-amber-500 bg-white p-5 shadow-md shadow-slate-900/[0.06] sm:p-7">
                <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                        <label for="business-name" class="${LABEL}">Business or brand name *</label>
                        <input id="business-name" required minlength="2" maxlength="80" value="${value('business_name')}" placeholder="e.g., Lens Hub Camera Rentals" class="${INPUT}">
                        <p class="mt-1 text-xs text-slate-500">This is what other members will see.</p>
                    </div>
                    <div>
                        <label for="business-registered" class="${LABEL}">Registered name *</label>
                        <input id="business-registered" required minlength="2" maxlength="160" value="${value('registered_name')}" class="${INPUT}">
                        <p class="mt-1 text-xs text-slate-500">Exactly as written on the certificate or permit.</p>
                    </div>
                    <div><label for="business-document" class="${LABEL}">Proof of registration *</label>${select('business-document', 'document_type', DOCUMENT_TYPES)}</div>
                    <div>
                        <label for="business-number" class="${LABEL}">Registration or permit number *</label>
                        <input id="business-number" required minlength="3" maxlength="60" autocomplete="off" value="${value('registration_number')}" class="${INPUT}">
                    </div>
                    <div><label for="business-role" class="${LABEL}">Your role *</label>${select('business-role', 'member_role', ROLES)}</div>
                </div>
                <div class="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                        <p class="${LABEL}">Photo of the certificate or permit *</p>
                        <div data-business-upload="proof"></div>
                    </div>
                    <div>
                        <p class="${LABEL}"><span>Supporting document</span> <span id="business-extra-mark"></span></p>
                        <div data-business-upload="extra"></div>
                        <p class="mt-2 text-xs text-slate-500">Needed when the brand is different from the registered name, or you are a representative: a trademark certificate, an authorization letter, or a receipt or store photo showing the brand.</p>
                    </div>
                </div>
                <p class="mt-2 text-xs text-slate-500">JPEG, PNG or WebP up to 10 MB each. Make sure the text is easy to read. Only admins can see these photos.</p>
                <label class="mt-6 flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
                    <input id="business-consent" type="checkbox" required class="mt-0.5 h-4 w-4 shrink-0 accent-brand-600">
                    <span>I own this business or am allowed to represent it, and these documents are real. Using someone else's brand can get my account banned.</span>
                </label>
                <p id="business-form-error" class="mt-4 hidden rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert"></p>
                <div class="mt-6 flex flex-col-reverse gap-2 border-t border-slate-200 pt-5 sm:flex-row sm:justify-end">
                    ${button('cancel', 'x', 'Cancel', PLAIN)}
                    <button id="business-submit" type="submit" class="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-600 px-6 text-sm font-bold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60"><i data-lucide="send" class="h-4 w-4"></i><span>Submit for review</span></button>
                </div>
            </form>`;
        renderUpload('proof');
        renderUpload('extra');
        updateExtraLabel();
        lucide.createIcons({ root: container });
    }

    function renderUpload(side) {
        const preview = chosen[side]?.previewUrl || saved[side];
        const box = options.container.querySelector(`[data-business-upload="${side}"]`);
        box.innerHTML = `
            <label class="relative flex aspect-[16/10] cursor-pointer items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-slate-300 ${preview ? '' : 'bg-slate-50 hover:border-brand-300 hover:bg-brand-50'} focus-within:border-brand-500">
                ${preview
                    ? `<img src="${escapeHTML(preview)}" alt="Your document" class="h-full w-full bg-slate-100 object-contain"><span class="absolute bottom-2 right-2 rounded-lg bg-[#0f172a]/75 px-2.5 py-1 text-xs font-bold text-white">Replace photo</span>`
                    : '<span class="flex flex-col items-center gap-1.5 text-center text-slate-500"><i data-lucide="file-text" class="h-8 w-8"></i><span class="text-sm font-bold">Upload photo</span><span class="text-xs">Tap to choose a file</span></span>'}
                <input type="file" accept="image/jpeg,image/png,image/webp" data-business-file="${side}" aria-label="${side === 'proof' ? 'Photo of the certificate or permit' : 'Supporting document'}" class="sr-only">
            </label>`;
        lucide.createIcons({ root: box });
    }

    // The certificate alone is enough only when it carries the same name and the member owns the business.
    const needsExtra = () => $('business-role').value === 'Authorized representative'
        || nameKey($('business-name').value) !== nameKey($('business-registered').value);

    function updateExtraLabel() {
        const mark = $('business-extra-mark');
        if (mark) mark.textContent = needsExtra() ? '*' : '(optional)';
    }

    function showError(message) {
        const box = $('business-form-error');
        box.textContent = message;
        box.classList.toggle('hidden', !message);
    }

    function forgetChosen() {
        for (const side of ['proof', 'extra']) {
            if (chosen[side]) URL.revokeObjectURL(chosen[side].previewUrl);
            chosen[side] = null;
        }
    }

    function chooseFile(side, file) {
        if (!file) return;
        if (!EXTENSIONS[file.type] || file.size > MAX_BYTES) return showError('Photos must be JPEG, PNG or WebP files up to 10 MB.');
        if (chosen[side]) URL.revokeObjectURL(chosen[side].previewUrl);
        chosen[side] = { file, previewUrl: URL.createObjectURL(file) };
        showError('');
        renderUpload(side);
    }

    async function onClick(event) {
        const action = event.target.closest('[data-business-action]')?.dataset.businessAction;
        if (!action) return;
        if (action === 'cancel') {
            editing = false;
            forgetChosen();
            renderStatus();
            load();
        } else if (action === 'edit') {
            if (window.rentHubLock?.guard()) return;
            editing = true;
            renderForm();
            $('business-name').focus();
        } else if (action === 'remove') {
            if (!window.rentHubLock?.guard()) await remove();
        }
    }

    async function remove() {
        const approved = record.status === 'verified';
        if (!(await window.showConfirmDialog(approved
            ? { title: 'Use your own name again?', message: `Other members will see your own name instead of "${record.business_name}". To use a business name later, you need to send the documents again.`, confirmText: 'Use my own name' }
            : { title: 'Cancel this request?', message: 'Your business name request and its photos will be deleted.', confirmText: 'Cancel request' }))) return;
        const paths = [record.proof_path, record.extra_path].filter(Boolean);
        const { error } = await options.client.rpc('remove_my_business_name');
        if (error) return renderStatus(`Your business name could not be removed: ${error.message}`);
        options.client.storage.from(BUCKET).remove(paths).catch(() => {});
        record = null;
        saved = {};
        renderStatus();
        options.onNameChanged?.();
    }

    async function submit(event) {
        event.preventDefault();
        if (window.rentHubLock?.guard()) return;
        if (!event.target.checkValidity()) return event.target.reportValidity();
        if (!chosen.proof && !record?.proof_path) return showError('Upload a photo of your certificate or permit.');
        if (needsExtra() && !chosen.extra && !record?.extra_path) return showError('Add a supporting document that connects you to this business name.');

        const { client, userId, shrinkPhoto } = options;
        const send = $('business-submit');
        send.disabled = true;
        send.querySelector('span').textContent = 'Submitting…';
        showError('');
        const old = { proof: record?.proof_path || null, extra: record?.extra_path || null };
        const paths = { ...old };
        const uploaded = [];
        try {
            // New names each time, so the photos of the version an admin is reading never change.
            await Promise.all(['proof', 'extra'].filter(side => chosen[side]).map(async side => {
                const file = await shrinkPhoto(chosen[side].file);
                const path = `${userId}/business-${side}-${Date.now()}.${EXTENSIONS[file.type]}`;
                const { error } = await client.storage.from(BUCKET).upload(path, file, { contentType: file.type, cacheControl: '0' });
                if (error) throw new Error(`A photo could not be uploaded: ${error.message}`);
                uploaded.push(path);
                paths[side] = path;
            }));
            const { error } = await client.from('business_verifications').upsert({
                user_id: userId,
                business_name: $('business-name').value.trim(),
                registered_name: $('business-registered').value.trim(),
                document_type: $('business-document').value,
                registration_number: $('business-number').value.trim(),
                member_role: $('business-role').value,
                proof_path: paths.proof,
                extra_path: paths.extra
            }, { onConflict: 'user_id' });
            if (error) throw error;
            window.rentHubNotifications?.sendEmails(); // emails the admins about the new review
            const stale = ['proof', 'extra'].filter(side => old[side] && old[side] !== paths[side]).map(side => old[side]);
            if (stale.length) client.storage.from(BUCKET).remove(stale).catch(() => {});
            editing = false;
            forgetChosen();
            await load();
        } catch (error) {
            if (uploaded.length) client.storage.from(BUCKET).remove(uploaded).catch(() => {});
            if ($('business-form')) {
                showError(`Your business name could not be submitted: ${error.message}`);
                send.disabled = false;
                send.querySelector('span').textContent = 'Submit for review';
            }
        }
    }

    window.rentHubBusiness = { init, load };
})();
