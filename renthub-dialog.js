// RentHub confirmation dialog: a centered, on-brand replacement for window.confirm().
// Usage: if (!(await showConfirmDialog({ title, message, confirmText, tone: 'danger' }))) return;
(function () {
    let activeDialog = null;

    const tones = {
        primary: {
            icon: 'circle-help',
            iconClass: 'bg-brand-100 text-brand-600',
            buttonClass: 'bg-brand-600 hover:bg-brand-700 focus-visible:ring-brand-500'
        },
        success: {
            icon: 'package-check',
            iconClass: 'bg-emerald-100 text-emerald-600',
            buttonClass: 'bg-emerald-600 hover:bg-emerald-700 focus-visible:ring-emerald-500'
        },
        danger: {
            icon: 'triangle-alert',
            iconClass: 'bg-rose-100 text-rose-600',
            buttonClass: 'bg-rose-600 hover:bg-rose-700 focus-visible:ring-rose-500'
        }
    };

    window.showConfirmDialog = function showConfirmDialog({
        title = 'Are you sure?',
        message = '',
        confirmText = 'Confirm',
        cancelText = 'Cancel',
        tone = 'primary'
    } = {}) {
        if (activeDialog) activeDialog.close(false);
        const style = tones[tone] || tones.primary;
        const returnFocus = document.activeElement;

        const overlay = document.createElement('div');
        overlay.className = 'fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm';
        overlay.innerHTML = `
            <div role="alertdialog" aria-modal="true" aria-labelledby="renthub-dialog-title" aria-describedby="renthub-dialog-message"
                class="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-2xl shadow-slate-900/20">
                <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-full ${style.iconClass}">
                    <i data-lucide="${style.icon}" class="h-6 w-6"></i>
                </div>
                <h2 id="renthub-dialog-title" class="mt-4 text-lg font-bold text-slate-900"></h2>
                <p id="renthub-dialog-message" class="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-600"></p>
                <div class="mt-6 grid grid-cols-2 gap-3">
                    <button type="button" data-action="cancel"
                        class="min-h-11 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"></button>
                    <button type="button" data-action="confirm"
                        class="min-h-11 rounded-xl px-4 text-sm font-bold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${style.buttonClass}"></button>
                </div>
            </div>
        `;
        // Text is set with textContent so listing names etc. can never inject HTML.
        overlay.querySelector('#renthub-dialog-title').textContent = title;
        overlay.querySelector('#renthub-dialog-message').textContent = message;
        const cancelButton = overlay.querySelector('[data-action="cancel"]');
        const confirmButton = overlay.querySelector('[data-action="confirm"]');
        cancelButton.textContent = cancelText;
        confirmButton.textContent = confirmText;

        return new Promise(resolve => {
            const onKeydown = event => {
                if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    close(false);
                } else if (event.key === 'Tab') {
                    // Keep focus inside the dialog.
                    const first = cancelButton;
                    const last = confirmButton;
                    if (event.shiftKey && document.activeElement === first) {
                        event.preventDefault();
                        last.focus();
                    } else if (!event.shiftKey && document.activeElement === last) {
                        event.preventDefault();
                        first.focus();
                    }
                }
            };

            function close(result) {
                document.removeEventListener('keydown', onKeydown, true);
                overlay.remove();
                activeDialog = null;
                if (returnFocus && returnFocus.isConnected) returnFocus.focus();
                resolve(result);
            }

            activeDialog = { close };
            cancelButton.addEventListener('click', () => close(false));
            confirmButton.addEventListener('click', () => close(true));
            overlay.addEventListener('click', event => {
                if (event.target === overlay) close(false);
            });
            document.addEventListener('keydown', onKeydown, true);

            document.body.appendChild(overlay);
            if (window.lucide) window.lucide.createIcons({ root: overlay });
            cancelButton.focus();
        });
    };
})();
