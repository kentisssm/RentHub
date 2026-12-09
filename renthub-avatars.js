// Member avatars: the profile photo a member uploaded on their profile page, or their initial when
// there is none. Photos live privately in the profile-documents bucket; anyone may view a photo that a
// review has not rejected, through short-lived signed links fetched in one batch per page.
(function () {
    const BUCKET = 'profile-documents';
    const LINK_SECONDS = 6 * 60 * 60;
    const REFRESH_AFTER_MS = 5 * 60 * 60 * 1000;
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
            .filter(id => !cache.has(id) || now - cache.get(id).at > REFRESH_AFTER_MS);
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

    window.rentHubAvatars = { loadProfilePhotos, photoFor, forget, avatarContent, fillAvatar, initialOf };
})();
