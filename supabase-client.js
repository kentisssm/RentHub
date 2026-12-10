// This publishable key is intended for browser use; row-level security is enforced by supabase-schema.sql.
window.rentHubSupabase = window.supabase.createClient(
    'https://ajoskyugppxtacubuvri.supabase.co',
    'sb_publishable_4JzUu-JS5BHbu8IYeJ5ZLA_dBRS5T59'
);

// Two-step login: a member who turned it on but has not entered the authenticator code yet
// (for example, they closed the sign-in page after the password) is sent back to finish signing in.
// Pages wait for rentHubTwoStepCheck (false while leaving for the sign-in page) before loading account data.
window.rentHubTwoStepCheck = /\/login\.html$/.test(window.location.pathname)
    ? Promise.resolve(true)
    : window.rentHubSupabase.auth.mfa.getAuthenticatorAssuranceLevel().then(({ data }) => {
        if (data && data.nextLevel === 'aal2' && data.currentLevel !== 'aal2') {
            const next = /\/profile\.html$/.test(window.location.pathname) ? '?next=profile.html' : '';
            window.location.replace(`login.html${next}`);
            return false;
        }
        return true;
    }).catch(() => true);
