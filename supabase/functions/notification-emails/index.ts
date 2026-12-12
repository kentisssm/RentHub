// RentHub notification-emails Edge Function.
//
// The database queues an email (notifications.email_status = 'queued') when:
//   - a renter sends a rental request: the owner is emailed;
//   - the owner approves it: the renter is emailed;
//   - a listing waits for approval, an ID is submitted for verification, or something is reported:
//     every RentHub admin is emailed (kinds admin_listing, admin_identity, admin_report).
// Members can turn the rental emails off in Settings > Notifications.
//
// The page calls this function right after sending a request, approving one, posting a listing,
// submitting an ID or sending a report. It sends the emails the
// caller's action queued, plus any queued more than 2 minutes ago (for example when a page closed before
// calling it). Recipients and wording come from the database, never from the caller.
//
// Mail is sent with Resend when RESEND_API_KEY is set, otherwise over SMTP (SMTP_HOST, SMTP_PORT,
// SMTP_USER, SMTP_PASS), the same secrets as contact-verification. MAIL_FROM sets the sender and
// SITE_URL the link in the email (default https://renthubph.web.app).

import { createClient } from 'jsr:@supabase/supabase-js@2';

const BATCH_SIZE = 20;
const STALE_AFTER_MS = 2 * 60 * 1000;
const GIVE_UP_AFTER_MS = 24 * 60 * 60 * 1000;

const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

function reply(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

function escapeHtml(value: string) {
    return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}

async function sendMail(to: string, subject: string, heading: string, body: string, link: string, forAdmin = false) {
    const from = Deno.env.get('MAIL_FROM') || 'RentHub PH <onboarding@resend.dev>';
    const footer = forAdmin
        ? 'You get this email because you are a RentHub admin.'
        : 'You get this email because rental emails are on. Turn them off in RentHub under Settings > Notifications.';
    const text = [heading, '', body, '', `Open RentHub: ${link}`, '', footer].join('\n');
    const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#0f172a;line-height:1.5;max-width:520px">
        <h2 style="margin:0 0 16px">${escapeHtml(heading)}</h2>
        <p style="margin:0 0 20px">${escapeHtml(body)}</p>
        <p style="margin:0 0 24px"><a href="${escapeHtml(link)}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:10px">${forAdmin ? 'Open the admin dashboard' : 'Open RentHub'}</a></p>
        <p style="margin:0;color:#64748b;font-size:13px">${escapeHtml(footer)}</p>
    </div>`;

    const resendKey = Deno.env.get('RESEND_API_KEY');
    if (resendKey) {
        const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ from, to: [to], subject, text, html })
        });
        if (!response.ok) throw new Error(`Resend ${response.status}: ${await response.text()}`);
        return;
    }

    const host = Deno.env.get('SMTP_HOST');
    if (!host) throw new Error('Email sending is not set up. Add RESEND_API_KEY or SMTP_HOST, SMTP_USER and SMTP_PASS to the function secrets.');
    const nodemailer = (await import('npm:nodemailer@6.9.16')).default;
    const port = Number(Deno.env.get('SMTP_PORT') || 465);
    const transport = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user: Deno.env.get('SMTP_USER'), pass: Deno.env.get('SMTP_PASS') }
    });
    await transport.sendMail({ from: Deno.env.get('MAIL_FROM') || { name: 'RentHub PH', address: Deno.env.get('SMTP_USER')! }, to, subject, text, html });
}

Deno.serve(async request => {
    if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
    if (request.method !== 'POST') return reply({ error: 'Use POST.' }, 405);

    try {
        const url = Deno.env.get('SUPABASE_URL')!;
        const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
            global: { headers: { Authorization: request.headers.get('Authorization') ?? '' } }
        });
        const { data: { user } } = await userClient.auth.getUser();
        if (!user) return reply({ error: 'Sign in first.' }, 401);

        const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
        const now = Date.now();
        const staleBefore = new Date(now - STALE_AFTER_MS).toISOString();
        const giveUpBefore = new Date(now - GIVE_UP_AFTER_MS).toISOString();

        const { data: queued, error: queueError } = await admin
            .from('notifications')
            .select('id')
            .eq('email_status', 'queued')
            .gte('created_at', giveUpBefore)
            .or(`actor_id.eq.${user.id},created_at.lt.${staleBefore}`)
            .order('created_at', { ascending: true })
            .limit(BATCH_SIZE);
        if (queueError) throw queueError;
        if (!queued?.length) return reply({ sent: 0, failed: 0 });

        // Claim them (queued -> sending) so two calls never send the same email twice.
        const { data: claimed, error: claimError } = await admin
            .from('notifications')
            .update({ email_status: 'sending' })
            .in('id', queued.map(row => row.id))
            .eq('email_status', 'queued')
            .select('id, user_id, kind, title, body, link');
        if (claimError) throw claimError;

        const site = (Deno.env.get('SITE_URL') || 'https://renthubph.web.app').replace(/\/+$/, '');
        let sent = 0;
        for (const item of claimed ?? []) {
            try {
                const { data: recipient, error } = await admin.auth.admin.getUserById(item.user_id);
                if (error || !recipient?.user?.email) throw new Error(error?.message || 'The member has no email address.');
                const forAdmin = String(item.kind).startsWith('admin_');
                const subject = forAdmin ? `[Admin] ${item.title} – RentHub PH` : `${item.title} – RentHub PH`;
                await sendMail(recipient.user.email, subject, item.title, item.body, `${site}/${String(item.link || 'home').replace(/^\/+/, '')}`, forAdmin);
                await admin.from('notifications').update({ email_status: 'sent', emailed_at: new Date().toISOString(), email_error: '' }).eq('id', item.id);
                sent += 1;
            } catch (sendError) {
                const message = sendError instanceof Error ? sendError.message : String(sendError);
                console.error(`Notification email ${item.id} failed:`, message);
                await admin.from('notifications').update({ email_status: 'failed', email_error: message.slice(0, 500) }).eq('id', item.id);
            }
        }
        return reply({ sent, failed: (claimed?.length ?? 0) - sent });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error('notification-emails failed:', message);
        return reply({ error: message }, 500);
    }
});
