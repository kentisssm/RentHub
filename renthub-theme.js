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

// While any pop-up is showing, the page behind it can't scroll. Pop-ups are full-screen fixed layers,
// plus the chat and cart panels when phones show them pinned to the screen. Phones (iOS Safari in
// particular) ignore overflow: hidden for touch scrolling, so the page itself is pinned in place
// and put back at the same scroll position afterwards.
(function () {
    let locked = false;
    let savedScroll = 0;

    function popupShowing() {
        for (const layer of document.querySelectorAll('.fixed.inset-0')) {
            if (layer.getClientRects().length) return true;
        }
        for (const panel of document.querySelectorAll('#chat-drawer, #cart-drawer')) {
            if (panel.getClientRects().length && getComputedStyle(panel).position === 'fixed') return true;
        }
        return false;
    }

    // Mutation observers already batch changes, so this runs once per round of changes.
    function update() {
        const lock = popupShowing();
        if (lock === locked) return;
        locked = lock;
        const root = document.documentElement;
        const body = document.body;
        if (lock) {
            savedScroll = window.scrollY;
            // Keep the page from shifting sideways when its scrollbar disappears.
            const scrollbar = window.innerWidth - root.clientWidth;
            body.style.paddingRight = scrollbar > 0 ? `${scrollbar}px` : '';
            body.style.position = 'fixed';
            body.style.top = `-${savedScroll}px`;
            body.style.left = '0';
            body.style.right = '0';
            body.style.width = '100%';
            root.classList.add('scroll-locked');
        } else {
            for (const property of ['paddingRight', 'position', 'top', 'left', 'right', 'width']) body.style[property] = '';
            root.classList.remove('scroll-locked');
            window.scrollTo({ top: savedScroll, behavior: 'instant' });
        }
    }

    function start() {
        update();
        new MutationObserver(update).observe(document.body, {
            subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden']
        });
        // Rotating a phone or resizing can turn the chat or cart panel into a pinned sheet or back.
        window.addEventListener('resize', update);
    }

    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start);
})();

// Currency: prices are stored in pesos and can be shown in pesos (₱) or US dollars ($). Like the theme,
// the choice is remembered, and every [data-currency-toggle] button switches it. Pages re-show their
// prices on the "renthub:currency" event. The dollar rate is fetched once every 12 hours.
(function () {
    const STORAGE_KEY = 'renthub-currency';
    const RATE_KEY = 'renthub-usd-rate';
    const FALLBACK_USD_PER_PHP = 0.0172; // used until a live rate loads
    let currency = 'PHP';
    let usdPerPhp = FALLBACK_USD_PER_PHP;

    try {
        if (localStorage.getItem(STORAGE_KEY) === 'USD') currency = 'USD';
        const saved = JSON.parse(localStorage.getItem(RATE_KEY) || 'null');
        if (saved && Number(saved.rate) > 0) usdPerPhp = Number(saved.rate);
    } catch {
        // Storage unavailable: pesos and the fallback rate.
    }

    function format(amountPhp) {
        const amount = Number(amountPhp) || 0;
        if (currency === 'USD') {
            return '$' + (amount * usdPerPhp).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        }
        return '₱' + Math.round(amount).toLocaleString('en-PH');
    }

    function updateButtons() {
        const next = currency === 'PHP' ? 'US dollars ($)' : 'Philippine pesos (₱)';
        for (const button of document.querySelectorAll('[data-currency-toggle]')) {
            const label = button.querySelector('[data-currency-symbol]') || button;
            label.textContent = currency === 'PHP' ? '₱' : '$';
            button.setAttribute('aria-label', `Show prices in ${next}`);
            button.title = `Show prices in ${next}`;
        }
    }

    function set(value) {
        currency = value === 'USD' ? 'USD' : 'PHP';
        try {
            localStorage.setItem(STORAGE_KEY, currency);
        } catch {
            // Not remembered, but still switched for this page.
        }
        updateButtons();
        document.dispatchEvent(new CustomEvent('renthub:currency', { detail: { currency } }));
    }

    async function refreshRate() {
        try {
            const saved = JSON.parse(localStorage.getItem(RATE_KEY) || 'null');
            if (saved && Date.now() - saved.at < 12 * 60 * 60 * 1000) return;
        } catch {
            // Fetch a fresh rate.
        }
        try {
            const response = await fetch('https://open.er-api.com/v6/latest/PHP');
            const data = await response.json();
            const rate = Number(data?.rates?.USD);
            if (!(rate > 0)) return;
            usdPerPhp = rate;
            try {
                localStorage.setItem(RATE_KEY, JSON.stringify({ rate, at: Date.now() }));
            } catch {
                // Not cached; fetched again next time.
            }
            if (currency === 'USD') document.dispatchEvent(new CustomEvent('renthub:currency', { detail: { currency } }));
        } catch {
            // Offline or blocked: keep the last known rate.
        }
    }

    document.addEventListener('click', event => {
        if (event.target.closest('[data-currency-toggle]')) set(currency === 'PHP' ? 'USD' : 'PHP');
    });
    document.addEventListener('DOMContentLoaded', () => {
        updateButtons();
        refreshRate();
    });

    window.rentHubCurrency = { get: () => currency, set, format };
})();
