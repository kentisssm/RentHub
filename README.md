# RentHub

## Setup

1. Run `supabase-schema.sql` in the Supabase SQL Editor.
2. Deploy the `contact-verification` Edge Function (Settings > Login and Security > Contact information
   uses it to email confirmation codes):
   - In the Supabase dashboard, open **Edge Functions**, create a function named `contact-verification`,
     and paste in `supabase/functions/contact-verification/index.ts`. Or, with the Supabase CLI:
     `supabase functions deploy contact-verification`.
   - Under **Edge Functions > Secrets**, add one way to send email:
     - **Resend:** `RESEND_API_KEY`, and `MAIL_FROM` such as `RentHub <no-reply@your-domain.com>`
       (a domain verified in Resend; without one, Resend only delivers to your own address).
     - **SMTP**, for example Gmail with an app password: `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`,
       `SMTP_USER=you@gmail.com`, `SMTP_PASS=<app password>`, and optionally `MAIL_FROM`.
3. Identity verification check (optional but recommended):
   - Deploy the `verify-identity` Edge Function the same way (`supabase/functions/verify-identity/index.ts`).
   - Add the secret `GEMINI_API_KEY` (from https://aistudio.google.com/apikey). Optional: `GEMINI_MODEL`.
   - Make yourself an admin in the SQL Editor:
     `insert into public.app_admins (user_id) select id from auth.users where email = 'you@example.com';`
   - Review submissions that were not approved automatically at `admin.html`.
4. In **Authentication > URL Configuration > Redirect URLs**, add your site's `login.html` so the
   sign-up confirmation email returns to the sign-in page.
