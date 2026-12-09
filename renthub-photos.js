// Listing photos, shared by the marketplace ("List an item") and the profile page (editing a listing).
// A listing has 1 to 10 photos in the public listing-images bucket, stored as <owner id>/<random>.<ext>.
// The first photo is the cover shown on cards.
(function () {
    const MAX_PHOTOS = 10;
    const MAX_BYTES = 10 * 1024 * 1024;
    const BUCKET = 'listing-images';
    const EXTENSION_BY_TYPE = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

    function escapeAttribute(value) {
        return String(value ?? '').replace(/[&<>"']/g, character => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[character]);
    }

    // The https photo URLs of a listing row, cover first. Older rows only have image_url.
    function listingPhotoUrls(listing) {
        const urls = Array.isArray(listing?.image_urls) && listing.image_urls.length
            ? listing.image_urls
            : (listing?.image_url ? [listing.image_url] : []);
        return [...new Set(urls.filter(url => typeof url === 'string' && /^https:\/\//i.test(url)))].slice(0, MAX_PHOTOS);
    }

    // The storage path of a photo this member uploaded, or null for anything else (such as an outside URL).
    function ownedPhotoPath(url, userId) {
        try {
            const prefix = `/storage/v1/object/public/${BUCKET}/`;
            const pathname = new URL(url).pathname;
            if (!pathname.startsWith(prefix)) return null;
            const path = decodeURIComponent(pathname.slice(prefix.length));
            return path.startsWith(`${userId}/`) ? path : null;
        } catch {
            return null;
        }
    }

    // Uploads the files in order and returns their public URLs. If one fails, the ones already
    // uploaded are removed again and the error is thrown.
    async function uploadListingPhotos(client, userId, files) {
        const uploadedPaths = [];
        try {
            const urls = [];
            for (const file of files) {
                const extension = EXTENSION_BY_TYPE[file.type];
                if (!extension || file.size > MAX_BYTES) throw new Error(`"${file.name}" must be a JPEG, PNG or WebP photo up to 10 MB.`);
                const path = `${userId}/${crypto.randomUUID()}.${extension}`;
                const { error } = await client.storage.from(BUCKET).upload(path, file, {
                    cacheControl: '3600',
                    contentType: file.type,
                    upsert: false
                });
                if (error) throw new Error(`Photo upload failed: ${error.message}`);
                uploadedPaths.push(path);
                urls.push(client.storage.from(BUCKET).getPublicUrl(path).data.publicUrl);
            }
            return { urls, paths: uploadedPaths };
        } catch (error) {
            if (uploadedPaths.length) await client.storage.from(BUCKET).remove(uploadedPaths).catch(() => {});
            throw error;
        }
    }

    async function removeListingPhotos(client, paths) {
        if (!paths.length) return null;
        try {
            const { error } = await client.storage.from(BUCKET).remove(paths);
            return error ? error.message : null;
        } catch (error) {
            return error.message;
        }
    }

    // A grid of photo tiles plus an "Add photos" tile. Holds photos already saved (by URL) and
    // newly chosen files until the form is saved.
    class PhotoPicker {
        constructor(container, { onError = () => {}, onChange = () => {} } = {}) {
            this.container = container;
            this.onError = onError;
            this.onChange = onChange;
            this.photos = [];
            this.inputId = `${container.id || 'photo-picker'}-input`;
            container.addEventListener('click', event => {
                const remove = event.target.closest('[data-photo-remove]');
                if (remove) {
                    this.removeAt(Number(remove.dataset.photoRemove));
                    return;
                }
                const cover = event.target.closest('[data-photo-cover]');
                if (cover) this.makeCover(Number(cover.dataset.photoCover));
            });
            container.addEventListener('change', event => {
                if (event.target.id === this.inputId) {
                    this.addFiles([...event.target.files]);
                    event.target.value = '';
                }
            });
            this.render();
        }

        get count() {
            return this.photos.length;
        }

        setExisting(urls) {
            this.reset();
            this.photos = urls.slice(0, MAX_PHOTOS).map(url => ({ url }));
            this.render();
        }

        reset() {
            this.photos.forEach(photo => photo.previewUrl && URL.revokeObjectURL(photo.previewUrl));
            this.photos = [];
            this.render();
        }

        addFiles(files) {
            const problems = [];
            for (const file of files) {
                if (this.photos.length >= MAX_PHOTOS) {
                    problems.push(`Only ${MAX_PHOTOS} photos are allowed, so some were not added.`);
                    break;
                }
                if (!EXTENSION_BY_TYPE[file.type] || file.size > MAX_BYTES) {
                    problems.push(`"${file.name}" was skipped: use a JPEG, PNG or WebP photo up to 10 MB.`);
                    continue;
                }
                this.photos.push({ file, previewUrl: URL.createObjectURL(file) });
            }
            if (problems.length) this.onError([...new Set(problems)].join(' '));
            this.render();
        }

        removeAt(index) {
            const [photo] = this.photos.splice(index, 1);
            if (photo?.previewUrl) URL.revokeObjectURL(photo.previewUrl);
            this.render();
        }

        makeCover(index) {
            const [photo] = this.photos.splice(index, 1);
            if (photo) this.photos.unshift(photo);
            this.render();
        }

        // Saved photo URLs that are no longer in the picker.
        removedUrls(originalUrls) {
            const kept = new Set(this.photos.filter(photo => photo.url).map(photo => photo.url));
            return originalUrls.filter(url => !kept.has(url));
        }

        // Uploads the new files and returns every photo URL in the picker's order.
        async upload(client, userId) {
            const newFiles = this.photos.filter(photo => photo.file).map(photo => photo.file);
            const { urls, paths } = await uploadListingPhotos(client, userId, newFiles);
            let next = 0;
            return { urls: this.photos.map(photo => photo.url || urls[next++]), uploadedPaths: paths };
        }

        render() {
            const tiles = this.photos.map((photo, index) => `
                <div class="group relative aspect-square overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                    <img src="${escapeAttribute(photo.url || photo.previewUrl)}" alt="Listing photo ${index + 1}" class="h-full w-full object-cover">
                    ${index === 0
                        ? '<span class="absolute bottom-1.5 left-1.5 rounded-md bg-brand-600 px-1.5 py-0.5 text-[10px] font-bold text-white shadow">Cover</span>'
                        : `<button type="button" data-photo-cover="${index}" class="absolute bottom-1.5 left-1.5 min-h-0 min-w-0 rounded-md bg-[#0f172a]/75 px-1.5 py-0.5 text-[10px] font-bold text-white opacity-0 transition-opacity hover:bg-[#0f172a] focus:opacity-100 group-hover:opacity-100">Make cover</button>`}
                    <button type="button" data-photo-remove="${index}" aria-label="Remove photo ${index + 1}" class="absolute right-1.5 top-1.5 flex h-6 w-6 min-h-0 min-w-0 items-center justify-center rounded-full bg-[#0f172a]/75 text-white transition-colors hover:bg-rose-600">
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" class="h-3.5 w-3.5"><path d="M18 6 6 18M6 6l12 12"/></svg>
                    </button>
                </div>`).join('');
            const addTile = this.photos.length < MAX_PHOTOS ? `
                <label for="${this.inputId}" class="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 text-center text-slate-500 transition-colors hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="h-6 w-6"><path d="M12 5v14M5 12h14"/></svg>
                    <span class="text-xs font-bold">Add photos</span>
                    <input id="${this.inputId}" type="file" accept="image/jpeg,image/png,image/webp" multiple class="sr-only">
                </label>` : '';
            this.container.innerHTML = `
                <div class="grid grid-cols-3 gap-2 sm:grid-cols-5">${tiles}${addTile}</div>
                <p class="mt-2 text-xs text-slate-500">${this.photos.length} of ${MAX_PHOTOS} photos · JPEG, PNG or WebP up to 10 MB each. The first photo is the cover.</p>`;
            this.onChange(this);
        }
    }

    window.rentHubPhotos = { MAX_PHOTOS, PhotoPicker, listingPhotoUrls, ownedPhotoPath, uploadListingPhotos, removeListingPhotos };
})();
