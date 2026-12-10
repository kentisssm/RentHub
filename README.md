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
3. In **Authentication > URL Configuration > Redirect URLs**, add your site's `login.html` so the
   sign-up confirmation email returns to the sign-in page.
