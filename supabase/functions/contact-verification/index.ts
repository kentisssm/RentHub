// RentHub contact-verification Edge Function.
//
// Every change to a member's contact information is confirmed with a 6-digit code sent by email:
//   1. "start"  – the code goes to the member's login email or, if they choose, one of their backup emails.
//                 With two-step login on, via "authenticator" confirms with an authenticator code the member
//                 entered in the last 5 minutes instead, and the change is applied right away.
//   2. "verify" – a right code applies the change. A new login email gets a second code of its own
//                 first, and the change is applied only once that one is confirmed too.
//
// Targets: email (login email), backup_email, phone (mobile number), backup_phone.
// Members can have up to MAX_BACKUPS backup emails and MAX_BACKUPS backup numbers; for those, "item"
// names the backup being updated or deleted (empty when adding one).
// Operations: set (add or update) and delete.
//
// Mail is sent with Resend when RESEND_API_KEY is set, otherwise over SMTP (SMTP_HOST, SMTP_PORT,
// SMTP_USER, SMTP_PASS — e.g. Gmail with an app password on port 465). MAIL_FROM sets the sender.
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.

import { createClient } from 'jsr:@supabase/supabase-js@2';

const CODE_TTL_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const MAX_REQUESTS_PER_15_MIN = 5;
const MAX_BACKUPS = 5;
const AUTHENTICATOR_WINDOW_SECONDS = 5 * 60;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^(\+639|09)[0-9]{9}$/;
const TARGETS = ['email', 'backup_email', 'phone', 'backup_phone'];
const LABELS: Record<string, string> = {
    email: 'login email',
    backup_email: 'backup email',
    phone: 'mobile number',
    backup_phone: 'backup mobile number'
};

const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

class UserError extends Error {
    constructor(message: string, public status = 400) {
        super(message);
    }
}

function reply(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

function randomCode() {
    const value = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
    return String(value).padStart(6, '0');
}

async function hashCode(requestId: string, code: string) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${requestId}:${code}`));
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

function escapeHtml(value: string) {
    return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}

async function sendMail(to: string, subject: string, lines: string[], code?: string) {
    const from = Deno.env.get('MAIL_FROM') || 'RentHub PH <onboarding@resend.dev>';
    const expires = `This request will expire in ${CODE_TTL_MINUTES} minutes.`;
    const ignore = 'If you did not initiate this request, you can safely ignore this email and your account will remain unchanged.';
    const text = [
        ...(code ? ['Confirmation Email', ''] : []),
        ...lines.flatMap(line => [line, '']),
        ...(code ? ['Enter this code to confirm:', '', code, '', expires, '', ignore] : [])
    ].join('\n').trim();
    const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#0f172a;line-height:1.5;max-width:520px">
        <h2 style="margin:0 0 16px">${code ? 'Confirmation Email' : 'RentHub PH'}</h2>
        ${lines.map(line => `<p style="margin:0 0 12px">${escapeHtml(line)}</p>`).join('')}
        ${code ? `<p style="margin:20px 0 6px">Enter this code to confirm:</p>
        <p style="margin:0 0 20px;font-size:30px;font-weight:bold;letter-spacing:6px">${code}</p>
        <p style="margin:0 0 12px;color:#475569">${expires}</p>
        <p style="margin:20px 0 0;color:#64748b;font-size:13px">${ignore}</p>` : ''}
    </div>`;

    const resendKey = Deno.env.get('RESEND_API_KEY');
    if (resendKey) {
        const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ from, to: [to], subject, text, html })
        });
        if (!response.ok) throw new Error(`The email could not be sent (${response.status}): ${await response.text()}`);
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

function normalize(target: string, value: unknown) {
    const raw = typeof value === 'string' ? value.trim() : '';
    if (target.endsWith('email')) {
        const email = raw.toLowerCase();
        if (!EMAIL_PATTERN.test(email) || email.length > 254) throw new UserError('Enter a valid email address.');
        return email;
    }
    const phone = raw.replace(/[\s-]/g, '');
    if (!PHONE_PATTERN.test(phone)) throw new UserError('Enter a Philippine mobile number like 09XX XXX XXXX or +639XX XXX XXXX.');
    return phone;
}

// The token was already checked by getUser(); these only read its claims.
function tokenClaims(request: Request) {
    try {
        const token = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
        const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        return JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, '=')));
    } catch {
        return {};
    }
}

function tokenAssurance(request: Request) {
    return tokenClaims(request).aal ?? 'aal1';
}

// True when the member entered an authenticator code in the last few minutes (Supabase records it in "amr").
function recentAuthenticatorCode(request: Request) {
    const methods = tokenClaims(request).amr;
    const now = Date.now() / 1000;
    return Array.isArray(methods) && methods.some(entry =>
        entry?.method === 'totp' && now - Number(entry.timestamp) <= AUTHENTICATOR_WINDOW_SECONDS);
}

function samePhone(a: string, b: string) {
    const local = (phone: string) => phone.replace(/^\+63/, '0');
    return Boolean(a && b) && local(a) === local(b);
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
        if (!user) throw new UserError('Sign in again to change your contact information.', 401);
        // With two-step login on, a session that has not entered the authenticator code can't change contacts.
        const hasTwoStep = (user.factors ?? []).some(factor => factor.status === 'verified');
        if (hasTwoStep && tokenAssurance(request) !== 'aal2') {
            throw new UserError('Enter the code from your authenticator app first. Sign out and sign in again.', 401);
        }

        const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
        // A locked account (admin.html > Accounts) can look around but not change anything.
        const { data: lock } = await admin.from('account_moderation').select('locked').eq('user_id', user.id).maybeSingle();
        if (lock?.locked) throw new UserError('Your account is locked.', 403);
        const { data: row } = await admin
            .from('account_details')
            .select('phone, backup_emails, backup_phones')
            .eq('user_id', user.id)
            .maybeSingle();
        const contacts = {
            email: (user.email || '').toLowerCase(),
            phone: (row?.phone || '') as string,
            backup_emails: (row?.backup_emails || []) as string[],
            backup_phones: (row?.backup_phones || []) as string[]
        };
        const allEmails = [contacts.email, ...contacts.backup_emails];
        const allPhones = [contacts.phone, ...contacts.backup_phones].filter(Boolean);
        const body = await request.json().catch(() => ({}));

        // Applies a confirmed change and replies with the member's contacts.
        // deno-lint-ignore no-explicit-any
        const applyChange = async (pending: any) => {
            const target = pending.target as string;
            const item = (pending.item || '') as string;
            let phone = contacts.phone;
            let backupEmails = [...contacts.backup_emails];
            let backupPhones = [...contacts.backup_phones];
            let newEmail = '';
            if (target === 'email') {
                // Deleting the login email: the first backup email takes its place.
                newEmail = pending.operation === 'set' ? pending.value : contacts.backup_emails[0];
                if (!newEmail) throw new UserError('Add a backup email first. It becomes your login email when this one is deleted.');
                const { error } = await admin.auth.admin.updateUserById(user.id, { email: newEmail, email_confirm: true });
                if (error) {
                    throw new UserError(/already|registered|exists/i.test(error.message)
                        ? 'That email is already used by another RentHub account.'
                        : `Your login email could not be changed: ${error.message}`);
                }
                backupEmails = backupEmails.filter(address => address !== newEmail);
            } else if (target === 'phone') {
                // Deleting the mobile number: the first backup number takes its place.
                phone = pending.operation === 'set' ? pending.value : (backupPhones.shift() ?? '');
            } else {
                const list = target === 'backup_email' ? backupEmails : backupPhones;
                const at = item ? list.indexOf(item) : -1;
                if (item && at < 0) throw new UserError(`That ${LABELS[target]} is no longer on your account. Go back and try again.`);
                if (pending.operation === 'delete') list.splice(at, 1);
                else if (at >= 0) list[at] = pending.value;
                else if (list.length >= MAX_BACKUPS) throw new UserError(`You can have up to ${MAX_BACKUPS} ${LABELS[target]}s. Delete one first.`);
                else list.push(pending.value);
            }

            const details = { phone, backup_emails: backupEmails, backup_phones: backupPhones };
            const { error: saveError } = row
                ? await admin.from('account_details').update(details).eq('user_id', user.id)
                : await admin.from('account_details').insert({ user_id: user.id, ...details });
            if (saveError) throw saveError;
            if (pending.id) await admin.from('contact_change_requests').delete().eq('id', pending.id);

            // Let the old login email know it is no longer used to sign in.
            if (target === 'email') {
                await sendMail(contacts.email, 'Your RentHub PH login email was changed', [
                    `Your RentHub login email was changed to ${newEmail}.`,
                    'If you did not make this change, reply to this email or contact RentHub support right away.'
                ]).catch(() => {});
            }

            // Let the new backup email know it was added.
            if (target === 'backup_email' && pending.operation === 'set') {
                await sendMail(pending.value, 'This email was added to a RentHub PH account', [
                    `${contacts.email} added this address as the backup email of their RentHub account.`,
                    'If this is not yours, you can ignore this email.'
                ]).catch(() => {});
            }

            const { data: fresh } = await admin
                .from('account_details')
                .select('phone, backup_emails, backup_phones')
                .eq('user_id', user.id)
                .maybeSingle();
            const { data: { user: updated } } = await admin.auth.admin.getUserById(user.id);
            return reply({
                done: true,
                contacts: {
                    email: updated?.email || contacts.email,
                    phone: fresh?.phone || '',
                    backup_emails: fresh?.backup_emails || [],
                    backup_phones: fresh?.backup_phones || []
                }
            });
        };

        if (body.step === 'start') {
            const target = String(body.target);
            const operation = String(body.operation);
            if (!TARGETS.includes(target) || !['set', 'delete'].includes(operation)) throw new UserError('Unknown contact change.');

            // For a backup: the one being updated or deleted (empty when adding a new one).
            const backups = target === 'backup_email' ? contacts.backup_emails : contacts.backup_phones;
            const item = target.startsWith('backup_') ? String(body.item ?? '') : '';
            if (item && !backups.includes(item)) throw new UserError(`That ${LABELS[target]} is no longer on your account. Go back and try again.`);
            const existing = target === 'email' ? contacts.email : target === 'phone' ? contacts.phone : item;

            let value = '';
            if (operation === 'set') {
                value = normalize(target, body.value);
                if (target === 'email' && value === contacts.email) throw new UserError('That is already your login email.');
                if (target.endsWith('email') && allEmails.includes(value)) throw new UserError('That email is already on your account.');
                if (!target.endsWith('email') && allPhones.some(phone => samePhone(value, phone))) {
                    throw new UserError('That number is already on your account.');
                }
                if (target.startsWith('backup_') && !item && backups.length >= MAX_BACKUPS) {
                    throw new UserError(`You can have up to ${MAX_BACKUPS} ${LABELS[target]}s. Delete one first.`);
                }
            } else {
                if (target === 'email' && !contacts.backup_emails.length) throw new UserError('Add a backup email first. It becomes your login email when this one is deleted.');
                if (!existing) throw new UserError(`There is no ${LABELS[target]} to delete.`);
            }

            const via = String(body.via ?? 'primary').toLowerCase();

            // Confirmed with the authenticator app instead of an emailed code.
            if (via === 'authenticator') {
                if (!hasTwoStep) throw new UserError('Turn on two-step login first to confirm with your authenticator app.');
                if (!recentAuthenticatorCode(request)) throw new UserError('Enter the code from your authenticator app again, then retry.', 401);
                if (target === 'email' && operation === 'set') {
                    // A new login email still confirms it belongs to the member.
                    await admin.from('contact_change_requests').update({ expires_at: new Date().toISOString() }).eq('user_id', user.id);
                    const id = crypto.randomUUID();
                    const newCode = randomCode();
                    const { error } = await admin.from('contact_change_requests').insert({
                        id, user_id: user.id, target, operation, value, item, stage: 'new', sent_to: value,
                        code_hash: await hashCode(id, newCode),
                        expires_at: new Date(Date.now() + CODE_TTL_MINUTES * 60_000).toISOString()
                    });
                    if (error) throw error;
                    await sendMail(value, 'Confirmation Email', [
                        `A request was made to use ${value} as the login email of the RentHub account ${contacts.email}. Confirm that this email address is yours.`
                    ], newCode);
                    return reply({ next: 'new', request_id: id, sent_to: value });
                }
                return await applyChange({ target, operation, value, item });
            }

            const sendTo = via === 'primary' ? contacts.email : contacts.backup_emails.find(address => address === via);
            if (!sendTo) throw new UserError('Choose your login email or one of your backup emails for the code.');

            const since = new Date(Date.now() - 15 * 60_000).toISOString();
            const { count } = await admin
                .from('contact_change_requests')
                .select('id', { count: 'exact', head: true })
                .eq('user_id', user.id)
                .gte('created_at', since);
            if ((count ?? 0) >= MAX_REQUESTS_PER_15_MIN) throw new UserError('Too many codes were requested. Wait 15 minutes and try again.', 429);

            // Only the newest change can be confirmed.
            await admin.from('contact_change_requests').update({ expires_at: new Date().toISOString() }).eq('user_id', user.id);

            const id = crypto.randomUUID();
            const code = randomCode();
            const { error } = await admin.from('contact_change_requests').insert({
                id,
                user_id: user.id,
                target,
                operation,
                value,
                item,
                stage: 'current',
                sent_to: sendTo,
                code_hash: await hashCode(id, code),
                expires_at: new Date(Date.now() + CODE_TTL_MINUTES * 60_000).toISOString()
            });
            if (error) throw error;

            const label = LABELS[target];
            const summary = operation === 'delete'
                ? `A request was made to delete the ${label} ${existing} from your RentHub account.`
                : existing
                    ? `A request was made to change the ${label} on your RentHub account to ${value}.`
                    : `A request was made to link ${value} as the ${label} on your RentHub account.`;
            await sendMail(sendTo, 'Confirmation Email', [
                `${summary} If this wasn't you, please review your security settings right away.`
            ], code);
            return reply({ request_id: id, sent_to: sendTo });
        }

        if (body.step === 'verify') {
            const { data: pending } = await admin
                .from('contact_change_requests')
                .select('*')
                .eq('id', String(body.request_id))
                .eq('user_id', user.id)
                .maybeSingle();
            if (!pending || new Date(pending.expires_at) < new Date()) throw new UserError('This code has expired. Go back and request a new one.');
            if (pending.attempts >= MAX_ATTEMPTS) throw new UserError('Too many wrong codes. Go back and request a new one.');

            const code = String(body.code ?? '').replace(/\D/g, '');
            if (code.length !== 6 || await hashCode(pending.id, code) !== pending.code_hash) {
                await admin.from('contact_change_requests').update({ attempts: pending.attempts + 1 }).eq('id', pending.id);
                const left = MAX_ATTEMPTS - pending.attempts - 1;
                throw new UserError(left > 0 ? `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong codes. Go back and request a new one.');
            }

            // A new login email must confirm it belongs to the member before it is used to sign in.
            // A backup email only needs the code sent to the current email.
            const addsEmail = pending.operation === 'set' && pending.target === 'email';
            if (addsEmail && pending.stage === 'current') {
                const newCode = randomCode();
                await admin.from('contact_change_requests').update({
                    stage: 'new',
                    sent_to: pending.value,
                    attempts: 0,
                    code_hash: await hashCode(pending.id, newCode),
                    expires_at: new Date(Date.now() + CODE_TTL_MINUTES * 60_000).toISOString()
                }).eq('id', pending.id);
                await sendMail(pending.value, 'Confirmation Email', [
                    `A request was made to use ${pending.value} as the login email of the RentHub account ${contacts.email}. Confirm that this email address is yours.`
                ], newCode);
                return reply({ next: 'new', request_id: pending.id, sent_to: pending.value });
            }

            return await applyChange(pending);

        }

        throw new UserError('Unknown step.');
    } catch (error) {
        const status = error instanceof UserError ? error.status : 500;
        return reply({ error: error instanceof Error ? error.message : String(error) }, status);
    }
});
