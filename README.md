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
   - Add the secret `GEMINI_API_KEY` (from https://aistudio.google.com/apikey). Optional: `GEMINI_MODEL` (default `gemini-flash-latest`) and `GEMINI_FALLBACK_MODEL` (default `gemini-flash-lite-latest`, used when the main model is slow or busy; `none` turns it off). Admins can re-run a failed check from the ID verification tab.
   - Make yourself an admin in the SQL Editor:
     `insert into public.app_admins (user_id) select id from auth.users where email = 'you@example.com' on conflict do nothing;`
   - The check only reports whether the ID is a full (100%) match; nothing is approved automatically.
     Admins approve or reject every submission at `admin.html`.
4. In **Authentication > URL Configuration > Redirect URLs**, add your site's `login.html` so the
   sign-up confirmation email returns to the sign-in page.
5. Rental emails (the owner is emailed about a new rental request, the renter when it is approved):
   - Deploy the `notification-emails` Edge Function (`supabase/functions/notification-emails/index.ts`)
     the same way. It uses the same email secrets as `contact-verification`.
   - Optional secret `SITE_URL` (default `https://renthubph.web.app`) for the link in the emails.
   - Members can turn these emails, and the notification bell, off in Settings > Notifications.

## Listings: categories, rates and specifications

`renthub-rental.js` holds the 12 rental categories, the rate units (hour, day, week, month) and the fields of the
"Category Specifications" section. Both listing forms, the listing details and the admin review use it. The answers are saved
as one JSON object in `listings.specifications`. To add a field, add it to `SPECIFICATIONS` there; a new category also goes in
`listings_category_check` in `supabase-schema.sql`.

A booking is charged by rate unit (a started hour, week or 30-day month counts as a whole one), plus the service fee, the deposit
and the delivery fee when the renter chooses delivery. `price_booking` in `supabase-schema.sql` has the final say on the total.
The rate and the deposit are multiplied by the quantity the renter books; setup, operator and cleaning fees are added once.
Each request takes that many units of the listing until it is declined, cancelled or returned. `bookingOptions` and `bookingPrice`
in `renthub-rental.js` decide what the booking form asks and shows. The renter's choices are saved in `booking_requests`.

Properties can't be picked up or delivered: "Property Rentals & Spaces" listings have a check-in method (`CHECK_INS`) instead of a
handover option, always a quantity of 1 and no delivery fee. `listings_rental_terms_check` enforces this.

## Business names

A member with an approved ID can ask to be shown under a business or brand name (My Profile > Business name, `renthub-business.js`).
They send a registration document, plus a supporting document when the brand differs from the registered name or they are a representative.
Admins review it in the dashboard under **Businesses**. Approval sets `profiles.business_name`, which becomes the `display_name`
everywhere; the member's own name is kept in `business_verifications.personal_name` and returns when the approval ends.

## Continue with Google

1. In Google Cloud Console (APIs & Services > Credentials), create an OAuth client ID of type "Web application".
   Add the redirect URI shown in Supabase > Authentication > Providers > Google
   (`https://ajoskyugppxtacubuvri.supabase.co/auth/v1/callback`) and `https://renthubph.web.app/login`.
   The live site uses the second one, so Google's page names the site instead of the Supabase address;
   localhost and previews use the first. If the client ID changes, also change `GOOGLE_CLIENT_ID` in `login.html`.
2. In Supabase > Authentication > Providers > Google, turn it on and paste the client ID and client secret.
3. In Supabase > Authentication > URL Configuration, make sure `https://renthubph.web.app/**` is in the Redirect URLs.

Google confirms the email address itself, so Google sign-ins need no confirmation email. A member who already has an
account with the same email is signed in to that account.

## Admin accounts

Admins sign in on the normal sign-in page and are taken to `admin.html`. Use a separate email and
password for the admin account:

1. Sign up on the site with the admin email and password (and confirm the email).
2. In the Supabase SQL Editor, make it the super admin (there is only one; a previous one becomes a normal admin):

   ```sql
   begin;
   update public.app_admins set role = 'co_admin' where role = 'super_admin';
   insert into public.app_admins (user_id, role)
   select id, 'super_admin' from auth.users where lower(email) = lower('admin@example.com')
   on conflict (user_id) do update set role = 'super_admin';
   commit;
   ```

The super admin adds and removes **admins** with the buttons in the Accounts tab. Admins (stored as `co_admin`) have full
access to the dashboard, but can't add or remove other admins.

The admin dashboard has four tabs:

- **Listings**: new listings wait here until an admin approves them. Admins can also decline a listing
  (the owner sees the reason and can edit it to resubmit) or remove a live one.
- **ID verification**: the member's email, legal details, ID photos, profile photo and signature, and the
  automatic check, to approve or reject.
- **Accounts**: lock or unlock, ban or unban, turn a member's authenticator app off or back on, and
  delete accounts. A locked member can still sign in and look around, but anything they try to do
  (post, rent, message, verify, change settings) shows "Your account is locked". A banned member is
  signed out right away (even on pages already open), can't sign in, loses all access to their account,
  and their listings are hidden.
- **Reports**: listing and member reports. Dismiss them, remove the listing, or ban the account.
  The reporter is notified of the outcome.

Admin accounts can't be locked, banned or deleted from the dashboard; the super admin has to remove their admin access first.

Every admin gets a notification and an email when a listing waits for approval, an ID is submitted for verification, or a member sends a report. The emails go out through the `notification-emails` Edge Function, so it needs the same mail secrets as the rental emails.
A deleted member's uploaded photos stay in Storage; remove them from the Supabase dashboard if needed.
