// Member identity on screen: avatars and the blue "verified" check.
// Avatars: the profile photo a member uploaded on their profile page, or their initial when
// there is none. Photos live privately in the profile-documents bucket; anyone may view a photo that a
// review has not rejected, through short-lived signed links fetched in one batch per page.
(function () {
    const BUCKET = 'profile-documents';
    const LINK_SECONDS = 6 * 60 * 60;
    const REFRESH_AFTER_MS = 5 * 60 * 60 * 1000;
    const RECHECK_MISSING_MS = 2 * 60 * 1000; // members without a photo may upload one at any time
    const cache = new Map(); // user id -> { url: string | null, at: time fetched }

    function escapeAttribute(value) {
        return String(value ?? '').replace(/[&<>"']/g, character => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[character]);
    }

    function initialOf(name) {
        return (Array.from(String(name || '').trim())[0] || 'R').toUpperCase();
    }

    // Fetches photo links for members not cached yet. Resolves to true when any new photo was found.
    async function loadProfilePhotos(client, userIds) {
        const now = Date.now();
        const ids = [...new Set(userIds.filter(Boolean).map(String))]
            .filter(id => {
                const cached = cache.get(id);
                return !cached || now - cached.at > (cached.url ? REFRESH_AFTER_MS : RECHECK_MISSING_MS);
            });
        if (!ids.length) return false;
        ids.forEach(id => cache.set(id, { url: null, at: now }));
        try {
            const { data, error } = await client
                .from('profile_documents')
                .select('user_id, file_path')
                .eq('kind', 'photo')
                .neq('status', 'rejected')
                .in('user_id', ids);
            if (error || !data?.length) return false;
            const { data: links, error: linkError } = await client.storage
                .from(BUCKET)
                .createSignedUrls(data.map(row => row.file_path), LINK_SECONDS);
            if (linkError || !links) return false;
            let found = false;
            data.forEach((row, index) => {
                const url = links[index]?.signedUrl;
                if (url) {
                    cache.set(String(row.user_id), { url, at: now });
                    found = true;
                }
            });
            return found;
        } catch {
            return false;
        }
    }

    function photoFor(userId) {
        return cache.get(String(userId))?.url || null;
    }

    function forget(userId) {
        cache.delete(String(userId));
    }

    // Inner HTML for an avatar box: the photo filling it, or the initial. If the photo fails to load,
    // the initial takes its place.
    function avatarContent(name, url) {
        const initial = escapeAttribute(initialOf(name));
        return url
            ? `<img src="${escapeAttribute(url)}" alt="" data-initial="${initial}" class="h-full w-full object-cover" onerror="this.parentNode.textContent=this.dataset.initial">`
            : initial;
    }

    // Fills an existing avatar element in place.
    function fillAvatar(element, name, url) {
        if (!element) return;
        element.innerHTML = avatarContent(name, url);
        element.classList.add('overflow-hidden');
    }

    // Which members passed identity verification (legal information matched their valid ID).
    const verified = new Map(); // user id -> boolean
    const businesses = new Set(); // user ids shown under an approved business name
    async function loadVerified(client, userIds) {
        const ids = [...new Set(userIds.filter(Boolean).map(String))].filter(id => !verified.has(id));
        if (!ids.length) return false;
        try {
            const [{ data, error }, named] = await Promise.all([
                client.rpc('get_verified_member_ids', { p_user_ids: ids }),
                client.from('profiles').select('id').in('id', ids).not('business_name', 'is', null)
            ]);
            if (error) return false;
            (named.data || []).forEach(row => businesses.add(String(row.id)));
            ids.forEach(id => verified.set(id, false));
            (data || []).forEach(row => verified.set(String(row.user_id), true));
            return (data || []).length > 0;
        } catch {
            return false;
        }
    }

    function isVerified(userId) {
        return verified.get(String(userId)) === true;
    }

    function isBusiness(userId) {
        return businesses.has(String(userId));
    }

    // The check beside a verified member's name: blue for a person, gold for an approved business name.
    function verifiedBadge(sizeClass = 'h-4 w-4', business = false) {
        const label = business ? 'Verified business' : 'Verified identity';
        return `<span class="inline-flex shrink-0" title="${label}"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="${sizeClass}" role="img" aria-label="${label}"><path fill="${business ? '#d97706' : '#2563eb'}" d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"/><path fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="m9 12 2 2 4-4"/></svg></span>`;
    }

    window.rentHubAvatars = { loadProfilePhotos, photoFor, forget, avatarContent, fillAvatar, initialOf, loadVerified, isVerified, isBusiness, verifiedBadge };
})();
