// RentHub username-login Edge Function.
//
// Signs a member in with their username and password. The username is looked up with the service
// role, then the sign-in runs with the email it belongs to, so the email is never sent back to the
// browser. Wrong usernames and wrong passwords get the same answer, so usernames can't be probed.
//
// Called before the member is signed in: turn off "Verify JWT" for this function in Supabase.
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.

import { createClient } from 'jsr:@supabase/supabase-js@2';

const USERNAME_PATTERN = /^[a-z0-9._]{3,30}$/;
const WRONG = 'Invalid login credentials';

const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

function reply(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

Deno.serve(async request => {
    if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
    if (request.method !== 'POST') return reply({ error: 'Use POST.' }, 405);

    try {
        const body = await request.json().catch(() => ({}));
        const username = String(body.username ?? '').trim().toLowerCase().replace(/^@/, '');
        const password = String(body.password ?? '');
        if (!USERNAME_PATTERN.test(username) || !password) return reply({ error: WRONG }, 400);

        const url = Deno.env.get('SUPABASE_URL')!;
        const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
        const { data: row } = await admin
            .from('account_details')
            .select('user_id')
            .eq('username', username)
            .maybeSingle();
        if (!row) return reply({ error: WRONG }, 400);

        const { data: { user } } = await admin.auth.admin.getUserById(row.user_id);
        if (!user?.email) return reply({ error: WRONG }, 400);

        const auth = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { auth: { persistSession: false } });
        const { data, error } = await auth.auth.signInWithPassword({ email: user.email, password });
        if (error || !data.session) {
            // Pass on "confirm your email" and rate limits; everything else is a wrong login.
            const message = /confirm|rate|too many/i.test(error?.message || '') ? error!.message : WRONG;
            return reply({ error: message }, 400);
        }
        return reply({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
    } catch (error) {
        return reply({ error: error instanceof Error ? error.message : String(error) }, 500);
    }
});
