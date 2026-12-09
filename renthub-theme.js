// Light/dark theme for every RentHub page. Load it in <head> before the page paints, together with
// renthub-theme.css. Until the member picks a theme with a [data-theme-toggle] button, the page follows
// the device setting; their choice is then kept in localStorage.
(function () {
    const storageKey = 'renthub-theme';
    const root = document.documentElement;
    const systemDark = window.matchMedia('(prefers-color-scheme: dark)');

    function savedTheme() {
        try {
            const value = localStorage.getItem(storageKey);
            return value === 'light' || value === 'dark' ? value : null;
        } catch {
            return null;
        }
    }

    function currentTheme() {
        return savedTheme() || (systemDark.matches ? 'dark' : 'light');
    }

    function applyTheme(theme) {
        const dark = theme === 'dark';
        root.classList.toggle('dark', dark);
        root.style.colorScheme = dark ? 'dark' : 'light';
        document.querySelectorAll('meta[name="theme-color"]').forEach(meta => {
            meta.setAttribute('content', dark ? '#020617' : '#ffffff');
        });
        document.querySelectorAll('[data-theme-toggle]').forEach(button => {
            const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
            button.setAttribute('aria-label', label);
            button.setAttribute('title', label);
            button.setAttribute('aria-pressed', String(dark));
        });
    }

    function setTheme(theme) {
        try {
            localStorage.setItem(storageKey, theme);
        } catch {
            // Storage can be blocked; the theme still changes for this visit.
        }
        applyTheme(theme);
    }

    applyTheme(currentTheme());

    systemDark.addEventListener('change', () => {
        if (!savedTheme()) applyTheme(currentTheme());
    });
    // Another open RentHub tab changed the theme.
    window.addEventListener('storage', event => {
        if (event.key === storageKey) applyTheme(currentTheme());
    });
    document.addEventListener('click', event => {
        if (event.target.closest('[data-theme-toggle]')) setTheme(currentTheme() === 'dark' ? 'light' : 'dark');
    });
    document.addEventListener('DOMContentLoaded', () => applyTheme(currentTheme()));

    window.rentHubTheme = { get: currentTheme, set: setTheme };
})();
