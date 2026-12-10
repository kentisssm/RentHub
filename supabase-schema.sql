create table if not exists public.profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    display_name text not null check (char_length(display_name) between 1 and 80),
    created_at timestamptz not null default now()
);

create table if not exists public.listings (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null references public.profiles (id) on delete cascade,
    name text not null check (char_length(name) between 1 and 120),
    category text not null check (category in (
        'Real Estate & Spaces',
        'Vehicles & Mobility',
        'Electronics & Tech',
        'Tools & Heavy Equipment',
        'Event & Party Supplies',
        'Apparel & Accessories',
        'Outdoor & Recreation',
        'Home & Appliances',
        'Musical Instruments & Studio Gear',
        'Medical & Mobility Aids'
    )),
    price_php numeric(10, 2) not null check (price_php >= 1),
    deposit_php numeric(10, 2) not null default 0 check (deposit_php >= 0),
    available boolean not null default true,
    location text not null check (char_length(location) between 1 and 160),
    specs text not null default '' check (char_length(specs) <= 160),
    description text not null check (char_length(description) between 1 and 2000),
    image_url text check (image_url is null or image_url ~* '^https://'),
    created_at timestamptz not null default now()
);

alter table public.listings drop constraint if exists listings_category_check;
alter table public.listings drop constraint if exists listings_price_php_check;
alter table public.listings
    add constraint listings_price_php_check check (price_php >= 1);

update public.listings
set category = case category
    when 'Cameras & Gear' then 'Electronics & Tech'
    when 'Power Tools' then 'Tools & Heavy Equipment'
    when 'Appliances' then 'Home & Appliances'
    when 'Event Equipment' then 'Event & Party Supplies'
    when 'Student Supplies' then 'Electronics & Tech'
    else category
end
where category in (
    'Cameras & Gear',
    'Power Tools',
    'Appliances',
    'Event Equipment',
    'Student Supplies'
);

alter table public.listings
    add constraint listings_category_check check (category in (
        'Real Estate & Spaces',
        'Vehicles & Mobility',
        'Electronics & Tech',
        'Tools & Heavy Equipment',
        'Event & Party Supplies',
        'Apparel & Accessories',
        'Outdoor & Recreation',
        'Home & Appliances',
        'Musical Instruments & Studio Gear',
        'Medical & Mobility Aids'
    ));

-- Up to 10 photos per listing, cover first. image_url keeps a copy of the cover for older pages.
create or replace function public.all_https_urls(urls text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
    select coalesce(bool_and(url ~* '^https://'), true) from unnest(urls) as url;
$$;

alter table public.listings
    add column if not exists image_urls text[] not null default '{}';
alter table public.listings drop constraint if exists listings_image_urls_check;
alter table public.listings
    add constraint listings_image_urls_check
    check (cardinality(image_urls) <= 10 and public.all_https_urls(image_urls));

update public.listings
set image_urls = array[image_url]
where image_url is not null and cardinality(image_urls) = 0;

-- The owner sets the platform service & protection fee (percent of the rental subtotal) per listing.
alter table public.listings
    add column if not exists service_fee_pct numeric(5, 2) not null default 5;
alter table public.listings drop constraint if exists listings_service_fee_pct_check;
alter table public.listings
    add constraint listings_service_fee_pct_check check (service_fee_pct between 0 and 100);

create table if not exists public.booking_requests (
    id uuid primary key default gen_random_uuid(),
    listing_id uuid not null references public.listings (id) on delete cascade,
    renter_id uuid not null references public.profiles (id) on delete cascade,
    owner_id uuid not null references public.profiles (id) on delete cascade,
    start_date date not null,
    end_date date not null,
    days integer not null check (days > 0),
    total_php numeric(10, 2) not null check (total_php >= 0),
    handover text not null,
    status text not null default 'pending'
        check (status in ('pending', 'accepted', 'declined', 'cancelled')),
    created_at timestamptz not null default now(),
    check (renter_id <> owner_id)
);

-- Pick-up and return times chosen by the renter (optional for older bookings).
alter table public.booking_requests
    add column if not exists pickup_time time,
    add column if not exists return_time time;

-- A renter asks the owner to cancel a booking or move it to new dates; the owner accepts or declines.
create table if not exists public.booking_change_requests (
    id uuid primary key default gen_random_uuid(),
    booking_id uuid not null references public.booking_requests (id) on delete cascade,
    renter_id uuid not null references public.profiles (id) on delete cascade,
    owner_id uuid not null references public.profiles (id) on delete cascade,
    kind text not null check (kind in ('cancel', 'modify')),
    new_start_date date,
    new_end_date date,
    note text not null default '' check (char_length(note) <= 500),
    status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
    created_at timestamptz not null default now(),
    responded_at timestamptz
);

-- Return dates are inclusive: a same-day rental (return date = start date) is allowed.
-- Replace the older "end after start" checks with named ones that allow the same day.
do $$
declare
    old_check record;
begin
    for old_check in
        select conname, conrelid::regclass as table_name
        from pg_constraint
        where contype = 'c'
            and conrelid in ('public.booking_requests'::regclass, 'public.booking_change_requests'::regclass)
            and (pg_get_constraintdef(oid) like '%(end_date > start_date)%'
                or pg_get_constraintdef(oid) like '%(new_end_date > new_start_date)%')
    loop
        execute format('alter table %s drop constraint %I', old_check.table_name, old_check.conname);
    end loop;
end;
$$;

alter table public.booking_requests drop constraint if exists booking_requests_dates_check;
alter table public.booking_requests
    add constraint booking_requests_dates_check check (end_date >= start_date);
alter table public.booking_change_requests drop constraint if exists booking_change_requests_dates_check;
alter table public.booking_change_requests
    add constraint booking_change_requests_dates_check check (
        kind = 'cancel'
        or (new_start_date is not null and new_end_date is not null and new_end_date >= new_start_date)
    );

create unique index if not exists booking_change_requests_one_pending_idx
on public.booking_change_requests (booking_id) where status = 'pending';
create index if not exists booking_change_requests_owner_status_idx
on public.booking_change_requests (owner_id, status, created_at desc);

create table if not exists public.rental_reviews (
    id uuid primary key default gen_random_uuid(),
    booking_id uuid not null unique references public.booking_requests (id) on delete cascade,
    listing_id uuid not null references public.listings (id) on delete cascade,
    renter_id uuid not null references public.profiles (id) on delete cascade,
    owner_id uuid not null references public.profiles (id) on delete cascade,
    rating integer not null check (rating between 1 and 5),
    comment text not null check (char_length(comment) between 1 and 1000),
    created_at timestamptz not null default now()
);

-- Completion flow: after the return date/time the renter applies for completion (with a review),
-- then the owner confirms the item came back. The review is published on confirmation.
alter table public.booking_requests
    add column if not exists completion_requested_at timestamptz,
    add column if not exists completed_at timestamptz;
alter table public.rental_reviews
    add column if not exists published_at timestamptz;

-- Reviews written before this flow existed: treat those rentals as completed and publish them.
update public.booking_requests as bookings
set completion_requested_at = reviews.created_at,
    completed_at = reviews.created_at
from public.rental_reviews as reviews
where reviews.booking_id = bookings.id
    and bookings.completion_requested_at is null;
update public.rental_reviews
set published_at = created_at
where published_at is null
    and booking_id in (select id from public.booking_requests where completed_at is not null);

create table if not exists public.conversations (
    id uuid primary key default gen_random_uuid(),
    listing_id uuid not null references public.listings (id) on delete cascade,
    renter_id uuid not null references public.profiles (id) on delete cascade,
    owner_id uuid not null references public.profiles (id) on delete cascade,
    last_message text not null default '',
    updated_at timestamptz not null default now(),
    created_at timestamptz not null default now(),
    unique (listing_id, renter_id, owner_id),
    check (renter_id <> owner_id)
);

-- Who sent the latest message, so the client can show an unread badge only for messages from others.
alter table public.conversations
    add column if not exists last_sender_id uuid references public.profiles (id) on delete set null;

create table if not exists public.messages (
    id uuid primary key default gen_random_uuid(),
    conversation_id uuid not null references public.conversations (id) on delete cascade,
    sender_id uuid not null references public.profiles (id) on delete cascade,
    body text not null default '',
    created_at timestamptz not null default now()
);

-- Photos in chat: stored privately in the chat-images bucket under <conversation id>/...
alter table public.messages
    add column if not exists image_path text;
alter table public.messages drop constraint if exists messages_body_check;
alter table public.messages drop constraint if exists messages_content_check;
alter table public.messages
    add constraint messages_content_check check (
        char_length(body) <= 2000
        and (char_length(body) >= 1 or image_path is not null)
    );

create index if not exists listings_created_at_idx on public.listings (created_at desc);
create index if not exists listings_owner_id_idx on public.listings (owner_id);
create index if not exists booking_requests_owner_status_idx on public.booking_requests (owner_id, status, created_at desc);
create index if not exists booking_requests_renter_created_idx on public.booking_requests (renter_id, created_at desc);
create index if not exists messages_conversation_created_idx on public.messages (conversation_id, created_at);

-- A listing is booked from the moment someone sends a request (pending) or it is accepted,
-- until its return date. Declined or cancelled requests free it again.
-- The return type changed (rented_until added), so the old version must be dropped first.
drop function if exists public.get_currently_rented_listing_ids();
create function public.get_currently_rented_listing_ids()
returns table (listing_id uuid, rented_until date)
language sql
stable
security definer
set search_path = ''
as $$
    select requests.listing_id, max(requests.end_date) as rented_until
    from public.booking_requests as requests
    where requests.status in ('pending', 'accepted')
        and requests.end_date >= current_date
        and requests.completed_at is null
    group by requests.listing_id;
$$;

create or replace function public.is_listing_available_for_dates(
    p_listing_id uuid,
    p_start_date date,
    p_end_date date
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select p_end_date >= p_start_date
        and exists (
            select 1
            from public.listings
            where id = p_listing_id
                and available
        )
        -- While booked (pending or accepted, not yet returned) nobody else can book it.
        and not exists (
            select 1
            from public.booking_requests
            where listing_id = p_listing_id
                and status in ('pending', 'accepted')
                and end_date >= current_date
                and completed_at is null
        );
$$;

create or replace function public.enforce_booking_date_availability()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    -- Declining or cancelling must always be allowed, even when the dates overlap.
    if new.status not in ('pending', 'accepted') then
        return new;
    end if;

    perform pg_advisory_xact_lock(hashtextextended(new.listing_id::text, 0));

    -- New requests: the listing must not already be booked by anyone until its return date.
    if tg_op = 'INSERT' and exists (
        select 1
        from public.booking_requests as existing
        where existing.listing_id = new.listing_id
            and existing.status in ('pending', 'accepted')
            and existing.end_date >= current_date
            and existing.completed_at is null
    ) then
        raise exception 'This listing is already booked. It becomes available again after the current rental ends.';
    end if;

    -- Accepting: never allow two accepted rentals with overlapping dates.
    if exists (
        select 1
        from public.booking_requests as existing
        where existing.listing_id = new.listing_id
            and existing.status = 'accepted'
            and existing.start_date <= new.end_date
            and existing.end_date >= new.start_date
            and existing.completed_at is null
            and existing.id <> new.id
    ) then
        raise exception 'This listing is unavailable for the selected dates.';
    end if;

    return new;
end;
$$;

drop trigger if exists enforce_booking_date_availability_before_insert on public.booking_requests;
create trigger enforce_booking_date_availability_before_insert
before insert on public.booking_requests
for each row execute function public.enforce_booking_date_availability();

drop trigger if exists enforce_booking_date_availability_before_update on public.booking_requests;
create trigger enforce_booking_date_availability_before_update
before update of status, listing_id, start_date, end_date on public.booking_requests
for each row execute function public.enforce_booking_date_availability();

create or replace function public.set_conversation_last_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    update public.conversations
    set last_message = case when new.body = '' and new.image_path is not null then '📷 Photo' else new.body end,
        last_sender_id = new.sender_id,
        updated_at = new.created_at
    where id = new.conversation_id;
    return new;
end;
$$;

drop trigger if exists set_conversation_last_message_after_insert on public.messages;
create trigger set_conversation_last_message_after_insert
after insert on public.messages
for each row execute function public.set_conversation_last_message();

-- The owner accepts or declines a change request. Accepting cancels the booking or moves it to the
-- new dates (recalculating days and total); the date-availability trigger still blocks overlaps.
create or replace function public.respond_to_booking_change(p_request_id uuid, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    change_request public.booking_change_requests%rowtype;
    booking public.booking_requests%rowtype;
    daily_rate numeric(10, 2);
    security_deposit numeric(10, 2);
    fee_pct numeric(5, 2);
begin
    select * into change_request
    from public.booking_change_requests
    where id = p_request_id
    for update;

    if not found or change_request.owner_id <> (select auth.uid()) then
        raise exception 'This change request could not be found.';
    end if;
    if change_request.status <> 'pending' then
        raise exception 'This change request has already been answered.';
    end if;

    if not p_accept then
        update public.booking_change_requests
        set status = 'declined', responded_at = now()
        where id = change_request.id;
        return;
    end if;

    select * into booking
    from public.booking_requests
    where id = change_request.booking_id
    for update;

    if not found or booking.status not in ('pending', 'accepted') then
        raise exception 'This booking is no longer active.';
    end if;

    if change_request.kind = 'cancel' then
        update public.booking_requests
        set status = 'cancelled'
        where id = booking.id;
    else
        if change_request.new_start_date < current_date then
            raise exception 'The requested start date has already passed.';
        end if;

        select price_php, deposit_php, service_fee_pct
        into daily_rate, security_deposit, fee_pct
        from public.listings
        where id = booking.listing_id;

        update public.booking_requests
        set start_date = change_request.new_start_date,
            end_date = change_request.new_end_date,
            days = greatest(change_request.new_end_date - change_request.new_start_date, 1),
            total_php = round((daily_rate * greatest(change_request.new_end_date - change_request.new_start_date, 1) * (1 + fee_pct / 100)) + security_deposit, 2)
        where id = booking.id;
    end if;

    update public.booking_change_requests
    set status = 'accepted', responded_at = now()
    where id = change_request.id;
end;
$$;

-- The owner cancels an active booking or moves it to new dates directly.
-- An ongoing rental may keep its (past) start date, e.g. to extend the return date.
create or replace function public.owner_change_booking(
    p_booking_id uuid,
    p_cancel boolean,
    p_start_date date default null,
    p_end_date date default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    booking public.booking_requests%rowtype;
    daily_rate numeric(10, 2);
    security_deposit numeric(10, 2);
    fee_pct numeric(5, 2);
begin
    select * into booking
    from public.booking_requests
    where id = p_booking_id
    for update;

    if not found or booking.owner_id <> (select auth.uid()) then
        raise exception 'This booking could not be found.';
    end if;
    if booking.status not in ('pending', 'accepted') or booking.end_date < current_date then
        raise exception 'This booking is no longer active.';
    end if;

    if p_cancel then
        update public.booking_requests
        set status = 'cancelled'
        where id = booking.id;
    else
        if p_start_date is null or p_end_date is null or p_end_date < p_start_date then
            raise exception 'The return date cannot be before the start date.';
        end if;
        if p_start_date < current_date and p_start_date <> booking.start_date then
            raise exception 'The new start date cannot be in the past.';
        end if;
        if p_end_date < current_date then
            raise exception 'The new return date cannot be in the past.';
        end if;

        select price_php, deposit_php, service_fee_pct
        into daily_rate, security_deposit, fee_pct
        from public.listings
        where id = booking.listing_id;

        update public.booking_requests
        set start_date = p_start_date,
            end_date = p_end_date,
            days = greatest(p_end_date - p_start_date, 1),
            total_php = round((daily_rate * greatest(p_end_date - p_start_date, 1) * (1 + fee_pct / 100)) + security_deposit, 2)
        where id = booking.id;
    end if;

    -- A renter request still waiting on this booking is settled by the owner's action.
    update public.booking_change_requests
    set status = case when p_cancel and kind = 'cancel' then 'accepted' else 'declined' end,
        responded_at = now()
    where booking_id = booking.id
        and status = 'pending';
end;
$$;

-- Renter applies for completion once the return date and time (Philippine time) have passed,
-- submitting a 1-5 star review at the same time. The review stays private until the owner confirms.
create or replace function public.request_rental_completion(p_booking_id uuid, p_rating integer, p_comment text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    booking public.booking_requests%rowtype;
begin
    select * into booking
    from public.booking_requests
    where id = p_booking_id
    for update;

    if not found or booking.renter_id <> (select auth.uid()) then
        raise exception 'This rental could not be found.';
    end if;
    if booking.status <> 'accepted' then
        raise exception 'Only accepted rentals can be completed.';
    end if;
    if booking.completion_requested_at is not null then
        raise exception 'You already applied for completion of this rental.';
    end if;
    if booking.end_date + coalesce(booking.return_time, time '23:59:59') > (now() at time zone 'Asia/Manila') then
        raise exception 'You can apply for completion after the return date and time.';
    end if;
    if p_rating is null or p_rating not between 1 and 5 then
        raise exception 'Choose a rating from 1 to 5 stars.';
    end if;
    if p_comment is null or char_length(btrim(p_comment)) not between 1 and 1000 then
        raise exception 'Write a short review (up to 1000 characters).';
    end if;

    insert into public.rental_reviews (booking_id, listing_id, renter_id, owner_id, rating, comment)
    values (booking.id, booking.listing_id, booking.renter_id, booking.owner_id, p_rating, btrim(p_comment))
    on conflict (booking_id) do update
    set rating = excluded.rating,
        comment = excluded.comment;

    update public.booking_requests
    set completion_requested_at = now()
    where id = booking.id;
end;
$$;

-- Owner confirms the item was returned: the rental is completed and the review is published.
create or replace function public.confirm_rental_completion(p_booking_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    booking public.booking_requests%rowtype;
begin
    select * into booking
    from public.booking_requests
    where id = p_booking_id
    for update;

    if not found or booking.owner_id <> (select auth.uid()) then
        raise exception 'This rental could not be found.';
    end if;
    if booking.completion_requested_at is null then
        raise exception 'The renter has not applied for completion yet.';
    end if;
    if booking.completed_at is not null then
        raise exception 'This rental is already completed.';
    end if;

    update public.booking_requests
    set completed_at = now()
    where id = booking.id;

    update public.rental_reviews
    set published_at = now()
    where booking_id = booking.id
        and published_at is null;
end;
$$;

-- Public, booking-free summary of each listing's availability. Bookings are private (RLS), so other
-- visitors can't receive their realtime events; this table changes whenever a listing's bookings do,
-- letting every visitor see "Booked until ..." update live.
create table if not exists public.listing_availability (
    listing_id uuid primary key references public.listings (id) on delete cascade,
    booked_until date,
    updated_at timestamptz not null default now()
);

create or replace function public.refresh_listing_availability(p_listing_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
    insert into public.listing_availability (listing_id, booked_until, updated_at)
    select listings.id,
        (
            select max(requests.end_date)
            from public.booking_requests as requests
            where requests.listing_id = listings.id
                and requests.status in ('pending', 'accepted')
                and requests.end_date >= current_date
                and requests.completed_at is null
        ),
        now()
    from public.listings
    where listings.id = p_listing_id
    on conflict (listing_id) do update
    set booked_until = excluded.booked_until,
        updated_at = excluded.updated_at;
$$;

create or replace function public.sync_listing_availability()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if tg_op = 'DELETE' then
        perform public.refresh_listing_availability(old.listing_id);
        return null;
    end if;
    perform public.refresh_listing_availability(new.listing_id);
    if tg_op = 'UPDATE' and old.listing_id <> new.listing_id then
        perform public.refresh_listing_availability(old.listing_id);
    end if;
    return null;
end;
$$;

drop trigger if exists sync_listing_availability_after_change on public.booking_requests;
create trigger sync_listing_availability_after_change
after insert or update or delete on public.booking_requests
for each row execute function public.sync_listing_availability();

select public.refresh_listing_availability(id) from public.listings;

create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    insert into public.profiles (id, display_name)
    values (
        new.id,
        left(coalesce(
            nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
            nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
            'RentHub member'
        ), 80)
    );
    return new;
end;
$$;

drop trigger if exists create_profile_after_signup on auth.users;
create trigger create_profile_after_signup
after insert on auth.users
for each row execute function public.create_profile_for_new_user();

insert into public.profiles (id, display_name)
select
    users.id,
    left(coalesce(
        nullif(trim(users.raw_user_meta_data ->> 'display_name'), ''),
        nullif(split_part(coalesce(users.email, ''), '@', 1), ''),
        'RentHub member'
    ), 80)
from auth.users as users
on conflict (id) do nothing;

create or replace function public.calculate_booking_request_total()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    daily_rate numeric(10, 2);
    security_deposit numeric(10, 2);
    fee_pct numeric(5, 2);
begin
    select price_php, deposit_php, service_fee_pct
    into daily_rate, security_deposit, fee_pct
    from public.listings
    where id = new.listing_id
        and owner_id = new.owner_id
        and available;

    if not found then
        raise exception 'This listing is no longer available for rental requests.';
    end if;

    new.days := greatest(new.end_date - new.start_date, 1);
    new.total_php := round((daily_rate * new.days * (1 + fee_pct / 100)) + security_deposit, 2);
    return new;
end;
$$;

drop trigger if exists calculate_booking_request_total_before_insert on public.booking_requests;
create trigger calculate_booking_request_total_before_insert
before insert on public.booking_requests
for each row execute function public.calculate_booking_request_total();

alter table public.profiles enable row level security;
alter table public.listings enable row level security;
alter table public.booking_requests enable row level security;
alter table public.rental_reviews enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.booking_change_requests enable row level security;
alter table public.listing_availability enable row level security;

drop policy if exists "Public can view profile names" on public.profiles;
create policy "Public can view profile names"
on public.profiles for select to anon, authenticated
using (true);

drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
on public.profiles for update to authenticated
using (id = (select auth.uid()))
with check (id = (select auth.uid()));

drop policy if exists "Anyone can view listings" on public.listings;
create policy "Anyone can view listings"
on public.listings for select to anon, authenticated
using (true);

drop policy if exists "Owners can create listings" on public.listings;
create policy "Owners can create listings"
on public.listings for insert to authenticated
with check (owner_id = (select auth.uid()));

drop policy if exists "Owners can update their listings" on public.listings;
create policy "Owners can update their listings"
on public.listings for update to authenticated
using (owner_id = (select auth.uid()))
with check (owner_id = (select auth.uid()));

drop policy if exists "Owners can delete their listings" on public.listings;
create policy "Owners can delete their listings"
on public.listings for delete to authenticated
using (owner_id = (select auth.uid()));

drop policy if exists "Renter and owner can view booking requests" on public.booking_requests;
create policy "Renter and owner can view booking requests"
on public.booking_requests for select to authenticated
using (renter_id = (select auth.uid()) or owner_id = (select auth.uid()));

drop policy if exists "Renters can create booking requests" on public.booking_requests;
create policy "Renters can create booking requests"
on public.booking_requests for insert to authenticated
with check (
    renter_id = (select auth.uid())
    and owner_id <> (select auth.uid())
    and status = 'pending'
    and start_date >= current_date
    and exists (
        select 1
        from public.listings
        where listings.id = booking_requests.listing_id
            and listings.owner_id = booking_requests.owner_id
            and listings.available
    )
);

drop policy if exists "Renters can cancel pending requests" on public.booking_requests;
create policy "Renters can cancel pending requests"
on public.booking_requests for update to authenticated
using (renter_id = (select auth.uid()) and status = 'pending')
with check (renter_id = (select auth.uid()) and status = 'cancelled');

drop policy if exists "Owners can respond to pending requests" on public.booking_requests;
create policy "Owners can respond to pending requests"
on public.booking_requests for update to authenticated
using (owner_id = (select auth.uid()) and status = 'pending')
with check (owner_id = (select auth.uid()) and status in ('accepted', 'declined'));

drop policy if exists "Anyone can view rental reviews" on public.rental_reviews;
drop policy if exists "Anyone can view published rental reviews" on public.rental_reviews;
create policy "Anyone can view published rental reviews"
on public.rental_reviews for select to anon, authenticated
using (
    published_at is not null
    or renter_id = (select auth.uid())
    or owner_id = (select auth.uid())
);

-- Reviews are now written only through request_rental_completion().
drop policy if exists "Renters can review completed accepted bookings" on public.rental_reviews;

drop policy if exists "Participants can view conversations" on public.conversations;
create policy "Participants can view conversations"
on public.conversations for select to authenticated
using (renter_id = (select auth.uid()) or owner_id = (select auth.uid()));

drop policy if exists "Members can start conversations with listing owners" on public.conversations;
create policy "Members can start conversations with listing owners"
on public.conversations for insert to authenticated
with check (
    renter_id = (select auth.uid())
    and owner_id <> (select auth.uid())
    and exists (
        select 1
        from public.listings
        where listings.id = conversations.listing_id
            and listings.owner_id = conversations.owner_id
    )
);

drop policy if exists "Conversation participants can view messages" on public.messages;
create policy "Conversation participants can view messages"
on public.messages for select to authenticated
using (
    exists (
        select 1 from public.conversations
        where conversations.id = messages.conversation_id
            and (conversations.renter_id = (select auth.uid()) or conversations.owner_id = (select auth.uid()))
    )
);

drop policy if exists "Conversation participants can send messages" on public.messages;
create policy "Conversation participants can send messages"
on public.messages for insert to authenticated
with check (
    sender_id = (select auth.uid())
    and (image_path is null or image_path like messages.conversation_id::text || '/%')
    and exists (
        select 1 from public.conversations
        where conversations.id = messages.conversation_id
            and (conversations.renter_id = (select auth.uid()) or conversations.owner_id = (select auth.uid()))
    )
);

drop policy if exists "Anyone can view listing availability" on public.listing_availability;
create policy "Anyone can view listing availability"
on public.listing_availability for select to anon, authenticated
using (true);

drop policy if exists "Participants can view booking change requests" on public.booking_change_requests;
create policy "Participants can view booking change requests"
on public.booking_change_requests for select to authenticated
using (renter_id = (select auth.uid()) or owner_id = (select auth.uid()));

drop policy if exists "Renters can request booking changes" on public.booking_change_requests;
create policy "Renters can request booking changes"
on public.booking_change_requests for insert to authenticated
with check (
    renter_id = (select auth.uid())
    and status = 'pending'
    and (kind = 'cancel' or new_start_date >= current_date)
    and exists (
        select 1
        from public.booking_requests
        where booking_requests.id = booking_change_requests.booking_id
            and booking_requests.renter_id = booking_change_requests.renter_id
            and booking_requests.owner_id = booking_change_requests.owner_id
            and booking_requests.status in ('pending', 'accepted')
            and booking_requests.end_date >= current_date
    )
);

revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to anon, authenticated;
grant update (display_name) on public.profiles to authenticated;

revoke all on public.listings from anon, authenticated;
grant select on public.listings to anon, authenticated;
grant insert, delete on public.listings to authenticated;
grant update (name, category, price_php, deposit_php, service_fee_pct, available, location, specs, description, image_url, image_urls)
    on public.listings to authenticated;

revoke all on public.booking_requests from anon, authenticated;
grant select, insert on public.booking_requests to authenticated;
grant update (status) on public.booking_requests to authenticated;

revoke all on public.rental_reviews from anon, authenticated;
grant select on public.rental_reviews to anon, authenticated;
revoke all on function public.request_rental_completion(uuid, integer, text) from public;
grant execute on function public.request_rental_completion(uuid, integer, text) to authenticated;
revoke all on function public.confirm_rental_completion(uuid) from public;
grant execute on function public.confirm_rental_completion(uuid) to authenticated;

revoke all on public.conversations from anon, authenticated;
grant select, insert on public.conversations to authenticated;
revoke all on public.messages from anon, authenticated;
grant select, insert on public.messages to authenticated;
revoke all on function public.get_currently_rented_listing_ids() from public;
grant execute on function public.get_currently_rented_listing_ids() to anon, authenticated;
revoke all on function public.is_listing_available_for_dates(uuid, date, date) from public;
grant execute on function public.is_listing_available_for_dates(uuid, date, date) to anon, authenticated;
revoke all on public.listing_availability from anon, authenticated;
grant select on public.listing_availability to anon, authenticated;
revoke all on function public.refresh_listing_availability(uuid) from public, anon, authenticated;
revoke all on function public.sync_listing_availability() from public, anon, authenticated;

revoke all on public.booking_change_requests from anon, authenticated;
grant select on public.booking_change_requests to authenticated;
grant insert (booking_id, renter_id, owner_id, kind, new_start_date, new_end_date, note) on public.booking_change_requests to authenticated;
revoke all on function public.respond_to_booking_change(uuid, boolean) from public;
grant execute on function public.respond_to_booking_change(uuid, boolean) to authenticated;
revoke all on function public.owner_change_booking(uuid, boolean, date, date) from public;
grant execute on function public.owner_change_booking(uuid, boolean, date, date) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
    'listing-images',
    'listing-images',
    true,
    10485760,
    array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set
    public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- Private bucket for chat photos. Files are stored as <conversation id>/<random>.<ext> and only the
-- two people in that conversation can upload or view them (the page uses short-lived signed URLs).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
    'chat-images',
    'chat-images',
    false,
    10485760,
    array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
set
    public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Chat participants can upload photos" on storage.objects;
create policy "Chat participants can upload photos"
on storage.objects for insert to authenticated
with check (
    bucket_id = 'chat-images'
    and exists (
        select 1 from public.conversations
        where conversations.id::text = (storage.foldername(name))[1]
            and (conversations.renter_id = (select auth.uid()) or conversations.owner_id = (select auth.uid()))
    )
);

drop policy if exists "Chat participants can view photos" on storage.objects;
create policy "Chat participants can view photos"
on storage.objects for select to authenticated
using (
    bucket_id = 'chat-images'
    and exists (
        select 1 from public.conversations
        where conversations.id::text = (storage.foldername(name))[1]
            and (conversations.renter_id = (select auth.uid()) or conversations.owner_id = (select auth.uid()))
    )
);

drop policy if exists "Listing owners can upload their own images" on storage.objects;
create policy "Listing owners can upload their own images"
on storage.objects for insert to authenticated
with check (
    bucket_id = 'listing-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
);

-- Owners can list their own photo files (used to clean them up when the account is deleted).
drop policy if exists "Listing owners can view their own images" on storage.objects;
create policy "Listing owners can view their own images"
on storage.objects for select to authenticated
using (
    bucket_id = 'listing-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "Listing owners can remove their own images" on storage.objects;
create policy "Listing owners can remove their own images"
on storage.objects for delete to authenticated
using (
    bucket_id = 'listing-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
);

-- Profile photo and signature. Each member has at most one of each, stored privately in the
-- profile-documents bucket as <user id>/photo.png or <user id>/signature.png. There is no review
-- step: every upload is approved automatically. Members cannot set the status themselves.
create table if not exists public.profile_documents (
    user_id uuid not null references public.profiles (id) on delete cascade,
    kind text not null check (kind in ('photo', 'signature')),
    file_path text not null,
    width integer not null check (width between 1 and 4000),
    height integer not null check (height between 1 and 4000),
    size_bytes integer not null check (size_bytes between 1 and 10485760),
    status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
    updated_at timestamptz not null default now(),
    primary key (user_id, kind),
    check (file_path = user_id::text || '/' || kind || '.png')
);

-- Profile photos may be up to 10 MB (tables created before this keep the old 2 MB check otherwise).
alter table public.profile_documents drop constraint if exists profile_documents_size_bytes_check;
alter table public.profile_documents
    add constraint profile_documents_size_bytes_check check (size_bytes between 1 and 10485760);

create or replace function public.reset_profile_document_review()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.updated_at := now();
    if tg_op = 'INSERT' or current_user in ('authenticated', 'anon') then
        new.status := 'approved';
    end if;
    return new;
end;
$$;

drop trigger if exists reset_profile_document_review_before_write on public.profile_documents;
create trigger reset_profile_document_review_before_write
before insert or update on public.profile_documents
for each row execute function public.reset_profile_document_review();

-- Uploads made while there was a review step: approve them.
update public.profile_documents set status = 'approved' where status = 'pending';

alter table public.profile_documents enable row level security;

drop policy if exists "Members can view their own documents" on public.profile_documents;
create policy "Members can view their own documents"
on public.profile_documents for select to authenticated
using (user_id = (select auth.uid()));

-- Profile photos are shown as members' avatars, so everyone can see them unless a review rejected
-- them. Signatures stay private to their owner.
drop policy if exists "Anyone can view profile photos" on public.profile_documents;
create policy "Anyone can view profile photos"
on public.profile_documents for select to anon, authenticated
using (kind = 'photo' and status <> 'rejected');

drop policy if exists "Members can add their own documents" on public.profile_documents;
create policy "Members can add their own documents"
on public.profile_documents for insert to authenticated
with check (user_id = (select auth.uid()));

drop policy if exists "Members can replace their own documents" on public.profile_documents;
create policy "Members can replace their own documents"
on public.profile_documents for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

drop policy if exists "Members can remove their own documents" on public.profile_documents;
create policy "Members can remove their own documents"
on public.profile_documents for delete to authenticated
using (user_id = (select auth.uid()));

revoke all on public.profile_documents from anon, authenticated;
grant select, delete on public.profile_documents to authenticated;
grant select on public.profile_documents to anon;
grant insert (user_id, kind, file_path, width, height, size_bytes) on public.profile_documents to authenticated;
grant update (user_id, kind, file_path, width, height, size_bytes) on public.profile_documents to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
    'profile-documents',
    'profile-documents',
    false,
    10485760,
    array['image/png']
)
on conflict (id) do update
set
    public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Members can upload their own profile documents" on storage.objects;
create policy "Members can upload their own profile documents"
on storage.objects for insert to authenticated
with check (
    bucket_id = 'profile-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "Members can view their own profile documents" on storage.objects;
create policy "Members can view their own profile documents"
on storage.objects for select to authenticated
using (
    bucket_id = 'profile-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "Anyone can view profile photos" on storage.objects;
create policy "Anyone can view profile photos"
on storage.objects for select to anon, authenticated
using (
    bucket_id = 'profile-documents'
    and exists (
        select 1 from public.profile_documents as documents
        where documents.file_path = storage.objects.name
            and documents.kind = 'photo'
            and documents.status <> 'rejected'
    )
);

drop policy if exists "Members can replace their own profile documents" on storage.objects;
create policy "Members can replace their own profile documents"
on storage.objects for update to authenticated
using (
    bucket_id = 'profile-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
)
with check (
    bucket_id = 'profile-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "Members can remove their own profile documents" on storage.objects;
create policy "Members can remove their own profile documents"
on storage.objects for delete to authenticated
using (
    bucket_id = 'profile-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
);

-- Identity verification. A member submits their legal information and photos of one valid ID.
-- There is no review step: a complete, valid submission is verified at once (blue check). Someone with
-- database access can still set status to 'rejected' with a note. Members can read and change only
-- their own submission, and every change they save is verified again automatically.
-- ID photos live privately in the identity-documents bucket under <user id>/.
create table if not exists public.identity_verifications (
    user_id uuid primary key references public.profiles (id) on delete cascade,
    first_name text not null check (char_length(btrim(first_name)) between 1 and 80),
    middle_name text not null default '' check (char_length(middle_name) <= 80),
    last_name text not null check (char_length(btrim(last_name)) between 1 and 80),
    suffix text not null default '' check (char_length(suffix) <= 10),
    birth_date date not null,
    sex text not null check (sex in ('female', 'male')),
    nationality text not null check (char_length(btrim(nationality)) between 2 and 60),
    phone text not null check (phone ~ '^(\+639|09)[0-9]{9}$'),
    address_line text not null check (char_length(btrim(address_line)) between 3 and 160),
    barangay text not null check (char_length(btrim(barangay)) between 2 and 80),
    city text not null check (char_length(btrim(city)) between 2 and 80),
    province text not null check (char_length(btrim(province)) between 2 and 80),
    postal_code text not null check (postal_code ~ '^[0-9]{4}$'),
    id_type text not null check (id_type in (
        'PhilSys National ID',
        'Passport',
        'Driver''s License',
        'UMID',
        'SSS ID',
        'PRC ID',
        'Postal ID',
        'Voter''s ID',
        'PhilHealth ID',
        'TIN ID',
        'Senior Citizen ID'
    )),
    id_number text not null check (char_length(btrim(id_number)) between 3 and 40),
    id_expiry date,
    id_front_path text not null,
    id_back_path text,
    status text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
    review_note text not null default '' check (char_length(review_note) <= 500),
    submitted_at timestamptz not null default now(),
    reviewed_at timestamptz,
    check (id_front_path like user_id::text || '/id-front.%'),
    check (id_back_path is null or id_back_path like user_id::text || '/id-back.%')
);

-- Result of the automatic ID check (verify-identity Edge Function), shown to the reviewer.
alter table public.identity_verifications add column if not exists ai_check jsonb;
alter table public.identity_verifications add column if not exists ai_checked_at timestamptz;

-- RentHub admins review identity verifications. Add one with:
--   insert into public.app_admins (user_id) select id from auth.users where email = 'you@example.com';
create table if not exists public.app_admins (
    user_id uuid primary key references auth.users (id) on delete cascade,
    added_at timestamptz not null default now()
);
alter table public.app_admins enable row level security;
revoke all on public.app_admins from public, anon, authenticated;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (select 1 from public.app_admins where user_id = (select auth.uid()));
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;

-- Whether another account already uses this ID. Security definer: members cannot see others' rows.
create or replace function public.identity_number_in_use(p_user_id uuid, p_id_type text, p_id_number text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.identity_verifications other
        where other.user_id <> p_user_id
            and other.id_type = p_id_type
            and other.status in ('pending', 'verified')
            and upper(regexp_replace(other.id_number, '[^A-Za-z0-9]', '', 'g'))
                = upper(regexp_replace(p_id_number, '[^A-Za-z0-9]', '', 'g'))
    );
$$;

revoke all on function public.identity_number_in_use(uuid, text, text) from public, anon;
-- The verification trigger runs as the member, so members need to call it (it only answers yes or no,
-- which the "already used" error message tells them anyway).
grant execute on function public.identity_number_in_use(uuid, text, text) to authenticated;

create or replace function public.prepare_identity_verification()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    settings record;
begin
    if current_user in ('authenticated', 'anon') then
        -- Name, birthday and mobile number come only from Settings: they replace
        -- whatever the verification form sent, and must be filled in there first.
        select first_name, middle_name, last_name, birth_date, phone into settings
        from public.account_details
        where user_id = new.user_id;
        if not found or coalesce(settings.first_name, '') = '' or coalesce(settings.last_name, '') = '' then
            raise exception 'Add your first and last name in Settings > Personal details first.';
        end if;
        if settings.birth_date is null then
            raise exception 'Add your birthday in Settings > Personal details first.';
        end if;
        if coalesce(settings.phone, '') = '' then
            raise exception 'Add your mobile number in Settings > Login and security first.';
        end if;
        new.first_name := settings.first_name;
        new.middle_name := coalesce(settings.middle_name, '');
        new.last_name := settings.last_name;
        new.birth_date := settings.birth_date;
        new.phone := settings.phone;

        -- A member's own change: the details must be valid, then it waits for the ID check and review.
        if new.birth_date > current_date - interval '18 years' then
            raise exception 'You must be at least 18 years old to verify your identity.';
        end if;
        if new.birth_date < date '1900-01-01' then
            raise exception 'Enter your real date of birth.';
        end if;
        if new.id_expiry is not null and new.id_expiry < current_date then
            raise exception 'This ID has expired. Please use a valid, unexpired ID.';
        end if;
        -- One ID can belong to only one account.
        if public.identity_number_in_use(new.user_id, new.id_type, new.id_number) then
            raise exception 'This ID is already used by another RentHub account.';
        end if;
        new.status := 'pending';
        new.review_note := '';
        new.reviewed_at := null;
        new.submitted_at := now();
        new.ai_check := null;
        new.ai_checked_at := null;
    elsif tg_op = 'UPDATE' and new.status is distinct from old.status then
        -- A reviewer's decision.
        new.reviewed_at := case when new.status = 'pending' then null else now() end;
    end if;
    return new;
end;
$$;

drop trigger if exists prepare_identity_verification_before_write on public.identity_verifications;
create trigger prepare_identity_verification_before_write
before insert or update on public.identity_verifications
for each row execute function public.prepare_identity_verification();


alter table public.identity_verifications enable row level security;

drop policy if exists "Members can view their own verification" on public.identity_verifications;
create policy "Members can view their own verification"
on public.identity_verifications for select to authenticated
using (user_id = (select auth.uid()));

drop policy if exists "Admins can view all verifications" on public.identity_verifications;
create policy "Admins can view all verifications"
on public.identity_verifications for select to authenticated
using ((select public.is_admin()));

drop policy if exists "Members can submit their own verification" on public.identity_verifications;
create policy "Members can submit their own verification"
on public.identity_verifications for insert to authenticated
with check (user_id = (select auth.uid()));

drop policy if exists "Members can update their own verification" on public.identity_verifications;
create policy "Members can update their own verification"
on public.identity_verifications for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

revoke all on public.identity_verifications from anon, authenticated;
grant select on public.identity_verifications to authenticated;
grant insert (user_id, first_name, middle_name, last_name, suffix, birth_date, sex, nationality, phone,
    address_line, barangay, city, province, postal_code, id_type, id_number, id_expiry, id_front_path, id_back_path)
    on public.identity_verifications to authenticated;
grant update (user_id, first_name, middle_name, last_name, suffix, birth_date, sex, nationality, phone,
    address_line, barangay, city, province, postal_code, id_type, id_number, id_expiry, id_front_path, id_back_path)
    on public.identity_verifications to authenticated;

-- An admin approves or rejects a submission (the admin review page uses this).
create or replace function public.review_identity_verification(p_user_id uuid, p_status text, p_note text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if not public.is_admin() then
        raise exception 'Only RentHub admins can review identity verifications.';
    end if;
    if p_status not in ('verified', 'rejected') then
        raise exception 'Choose approve or reject.';
    end if;
    if p_status = 'rejected' and coalesce(btrim(p_note), '') = '' then
        raise exception 'Give the member a reason for the rejection.';
    end if;
    update public.identity_verifications
    set status = p_status,
        review_note = left(coalesce(btrim(p_note), ''), 500)
    where user_id = p_user_id;
    if not found then
        raise exception 'That submission no longer exists.';
    end if;
end;
$$;

revoke all on function public.review_identity_verification(uuid, text, text) from public, anon;
grant execute on function public.review_identity_verification(uuid, text, text) to authenticated;

-- The only thing anyone else learns: which of the given members are verified.
create or replace function public.get_verified_member_ids(p_user_ids uuid[])
returns table (user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
    select verifications.user_id
    from public.identity_verifications as verifications
    where verifications.user_id = any (p_user_ids)
        and verifications.status = 'verified';
$$;

revoke all on function public.get_verified_member_ids(uuid[]) from public;
grant execute on function public.get_verified_member_ids(uuid[]) to anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
    'identity-documents',
    'identity-documents',
    false,
    10485760,
    array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set
    public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Members can upload their own ID photos" on storage.objects;
create policy "Members can upload their own ID photos"
on storage.objects for insert to authenticated
with check (
    bucket_id = 'identity-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "Members can view their own ID photos" on storage.objects;
create policy "Members can view their own ID photos"
on storage.objects for select to authenticated
using (
    bucket_id = 'identity-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "Admins can view ID photos" on storage.objects;
create policy "Admins can view ID photos"
on storage.objects for select to authenticated
using (
    bucket_id = 'identity-documents'
    and (select public.is_admin())
);

drop policy if exists "Members can replace their own ID photos" on storage.objects;
create policy "Members can replace their own ID photos"
on storage.objects for update to authenticated
using (
    bucket_id = 'identity-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
)
with check (
    bucket_id = 'identity-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "Members can remove their own ID photos" on storage.objects;
create policy "Members can remove their own ID photos"
on storage.objects for delete to authenticated
using (
    bucket_id = 'identity-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
);

do $$
declare
    realtime_table text;
begin
    if exists (
        select 1
        from pg_publication
        where pubname = 'supabase_realtime'
    ) and not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
            and schemaname = 'public'
            and tablename = 'booking_requests'
    ) then
        alter publication supabase_realtime add table public.booking_requests;
    end if;
    if exists (
        select 1
        from pg_publication
        where pubname = 'supabase_realtime'
    ) and not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
            and schemaname = 'public'
            and tablename = 'messages'
    ) then
        alter publication supabase_realtime add table public.messages;
    end if;

    -- Live updates for listings, availability, reviews, change requests and conversations.
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
        for realtime_table in
            select unnest(array['listings', 'listing_availability', 'rental_reviews', 'booking_change_requests', 'conversations'])
        loop
            if not exists (
                select 1
                from pg_publication_tables
                where pubname = 'supabase_realtime'
                    and schemaname = 'public'
                    and tablename = realtime_table
            ) then
                execute format('alter publication supabase_realtime add table public.%I', realtime_table);
            end if;
        end loop;
    end if;
end;
$$;

-- Chat archive and "delete for me": each member's own settings per conversation.
-- archived_at: hidden from the main chat list until a newer message arrives.
-- cleared_at: messages up to this time are hidden for this member, and the chat is hidden until a newer message.
create table if not exists public.conversation_settings (
    user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
    conversation_id uuid not null references public.conversations (id) on delete cascade,
    archived_at timestamptz,
    cleared_at timestamptz,
    updated_at timestamptz not null default now(),
    primary key (user_id, conversation_id)
);

alter table public.conversation_settings enable row level security;

drop policy if exists "Members can view their chat settings" on public.conversation_settings;
create policy "Members can view their chat settings"
on public.conversation_settings for select to authenticated
using (user_id = (select auth.uid()));

drop policy if exists "Members can save settings for their chats" on public.conversation_settings;
create policy "Members can save settings for their chats"
on public.conversation_settings for insert to authenticated
with check (
    user_id = (select auth.uid())
    and exists (
        select 1 from public.conversations c
        where c.id = conversation_id
            and (select auth.uid()) in (c.renter_id, c.owner_id)
    )
);

drop policy if exists "Members can update their chat settings" on public.conversation_settings;
create policy "Members can update their chat settings"
on public.conversation_settings for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

drop policy if exists "Members can remove their chat settings" on public.conversation_settings;
create policy "Members can remove their chat settings"
on public.conversation_settings for delete to authenticated
using (user_id = (select auth.uid()));

revoke all on public.conversation_settings from anon, authenticated;
grant select, insert, update, delete on public.conversation_settings to authenticated;

-- Public profile: only what any visitor may see. Legal details stay private; a verified
-- member's city and province are shown so renters know roughly where they are.
create or replace function public.get_public_profile(p_user_id uuid)
returns table (
    id uuid,
    display_name text,
    member_since timestamptz,
    verified boolean,
    city text,
    province text
)
language sql
stable
security definer
set search_path = public
as $$
    select
        p.id,
        p.display_name,
        p.created_at,
        coalesce(iv.status = 'verified', false),
        case when iv.status = 'verified' then iv.city end,
        case when iv.status = 'verified' then iv.province end
    from public.profiles p
    left join public.identity_verifications iv on iv.user_id = p.id
    where p.id = p_user_id;
$$;

revoke all on function public.get_public_profile(uuid) from public;
grant execute on function public.get_public_profile(uuid) to anon, authenticated;

-- Account details edited in Settings: legal-style name parts, birthday and mobile number.
-- Kept apart from profiles (which everyone can read) so only the member can see or change them.
create table if not exists public.account_details (
    user_id uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
    first_name text not null default '' check (char_length(first_name) <= 80),
    middle_name text not null default '' check (char_length(middle_name) <= 80),
    last_name text not null default '' check (char_length(last_name) <= 80),
    birth_date date check (birth_date is null or birth_date >= date '1900-01-01'),
    phone text not null default '' check (phone = '' or phone ~ '^(\+639|09)[0-9]{9}$'),
    updated_at timestamptz not null default now()
);

create or replace function public.touch_account_details()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if new.birth_date is not null and new.birth_date > current_date then
        raise exception 'Your birthday cannot be in the future.';
    end if;
    new.updated_at := now();
    return new;
end;
$$;

drop trigger if exists touch_account_details_before_write on public.account_details;
create trigger touch_account_details_before_write
before insert or update on public.account_details
for each row execute function public.touch_account_details();

alter table public.account_details enable row level security;

drop policy if exists "Members can view their account details" on public.account_details;
create policy "Members can view their account details"
on public.account_details for select to authenticated
using (user_id = (select auth.uid()));

drop policy if exists "Members can add their account details" on public.account_details;
create policy "Members can add their account details"
on public.account_details for insert to authenticated
with check (user_id = (select auth.uid()));

drop policy if exists "Members can update their account details" on public.account_details;
create policy "Members can update their account details"
on public.account_details for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

-- Changes saved in Settings are copied into the member's identity verification, which cannot edit them.
create or replace function public.sync_identity_from_account_details()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    update public.identity_verifications
    set first_name = case when new.first_name <> '' and new.last_name <> '' then new.first_name else first_name end,
        middle_name = case when new.first_name <> '' and new.last_name <> '' then new.middle_name else middle_name end,
        last_name = case when new.first_name <> '' and new.last_name <> '' then new.last_name else last_name end,
        birth_date = coalesce(new.birth_date, birth_date),
        phone = case when new.phone <> '' then new.phone else phone end
    where user_id = new.user_id;
    return null;
end;
$$;

drop trigger if exists sync_identity_from_account_details_after_write on public.account_details;
create trigger sync_identity_from_account_details_after_write
after insert or update on public.account_details
for each row execute function public.sync_identity_from_account_details();

revoke all on function public.sync_identity_from_account_details() from public, anon, authenticated;

-- Backup contacts: up to 5 backup emails and 5 backup numbers. A backup email can receive the
-- confirmation codes for contact changes. The contact-verification Edge Function checks each value.
alter table public.account_details add column if not exists backup_emails text[] not null default '{}';
alter table public.account_details add column if not exists backup_phones text[] not null default '{}';
alter table public.account_details drop constraint if exists account_details_backup_emails_limit;
alter table public.account_details add constraint account_details_backup_emails_limit
    check (cardinality(backup_emails) <= 5);
alter table public.account_details drop constraint if exists account_details_backup_phones_limit;
alter table public.account_details add constraint account_details_backup_phones_limit
    check (cardinality(backup_phones) <= 5);

-- Earlier versions kept a single backup email and number: move them into the lists.
do $$
begin
    if exists (select 1 from information_schema.columns
               where table_schema = 'public' and table_name = 'account_details' and column_name = 'backup_email') then
        execute $sql$update public.account_details set backup_emails = array[backup_email]
                     where backup_email <> '' and cardinality(backup_emails) = 0$sql$;
        alter table public.account_details drop column backup_email;
    end if;
    if exists (select 1 from information_schema.columns
               where table_schema = 'public' and table_name = 'account_details' and column_name = 'backup_phone') then
        execute $sql$update public.account_details set backup_phones = array[backup_phone]
                     where backup_phone <> '' and cardinality(backup_phones) = 0$sql$;
        alter table public.account_details drop column backup_phone;
    end if;
end;
$$;

-- Mobile numbers and backup contacts change only through the contact-verification Edge Function,
-- after a code sent by email is confirmed, so members can read them here but not write them.
revoke all on public.account_details from anon, authenticated;
grant select on public.account_details to authenticated;
-- Username: a second way to sign in besides the email. Lowercase letters, numbers, dots and
-- underscores, 3 to 30 characters, unique. It stays private; the username-login Edge Function looks
-- it up with the service role so a username never reveals the member's email.
alter table public.account_details add column if not exists username text;
alter table public.account_details drop constraint if exists account_details_username_format;
alter table public.account_details add constraint account_details_username_format
    check (username is null or username ~ '^[a-z0-9._]{3,30}$');
create unique index if not exists account_details_username_key on public.account_details (username);

grant insert (user_id, first_name, middle_name, last_name, birth_date, username) on public.account_details to authenticated;
grant update (first_name, middle_name, last_name, birth_date, username) on public.account_details to authenticated;

-- Pending contact changes waiting for their emailed code. Only the Edge Function (service role) uses it.
create table if not exists public.contact_change_requests (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    target text not null check (target in ('email', 'backup_email', 'phone', 'backup_phone')),
    operation text not null check (operation in ('set', 'delete')),
    value text not null default '',
    stage text not null default 'current' check (stage in ('current', 'new')),
    sent_to text not null,
    code_hash text not null,
    attempts integer not null default 0,
    expires_at timestamptz not null,
    created_at timestamptz not null default now()
);

-- For a backup email or number: which one is being updated or deleted (empty when adding one).
alter table public.contact_change_requests add column if not exists item text not null default '';

create index if not exists contact_change_requests_user_idx on public.contact_change_requests (user_id, created_at desc);

alter table public.contact_change_requests enable row level security;
revoke all on public.contact_change_requests from public, anon, authenticated;

-- Settings > Manage Account > Delete account. Removes the signed-in member's login; everything tied to
-- their profile (listings, bookings, chats, reviews, verification, settings) is deleted with it.
-- The page removes the member's own uploaded files from storage first.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    me uuid := auth.uid();
begin
    if me is null then
        raise exception 'Sign in to delete your account.';
    end if;
    delete from auth.users where id = me;
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- Two-step login (authenticator app). A member who turned it on must also enter the app code
-- before their session can read or change anything: a password alone is not enough.
create or replace function public.two_step_satisfied()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
        or not exists (
            select 1 from auth.mfa_factors
            where user_id = auth.uid() and status = 'verified'
        );
$$;

revoke all on function public.two_step_satisfied() from public;
grant execute on function public.two_step_satisfied() to anon, authenticated;

do $$
declare
    t record;
begin
    for t in select tablename from pg_tables where schemaname = 'public' loop
        execute format('drop policy if exists "Two-step login required" on public.%I', t.tablename);
        execute format(
            'create policy "Two-step login required" on public.%I as restrictive for all to authenticated '
            'using ((select public.two_step_satisfied())) with check ((select public.two_step_satisfied()))',
            t.tablename);
    end loop;
end;
$$;

drop policy if exists "Two-step login required" on storage.objects;
create policy "Two-step login required"
on storage.objects as restrictive for all to authenticated
using ((select public.two_step_satisfied()))
with check ((select public.two_step_satisfied()));

notify pgrst, 'reload schema';
