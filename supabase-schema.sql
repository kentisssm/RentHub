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
        'Property Rentals & Spaces',
        'Vehicles & Mobility',
        'Event & Party Supplies',
        'Electronics, Cameras & AV',
        'Tools & Home Improvement',
        'Home Goods & Appliances',
        'Outdoor & Sporting Goods',
        'Apparel & Costumes',
        'Musical Instruments & Studio Gear',
        'Family & Baby Gear',
        'Office & Commercial Equipment',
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

-- Older category names move to the rental-focused list (the same names are in renthub-rental.js).
update public.listings
set category = case category
    when 'Cameras & Gear' then 'Electronics, Cameras & AV'
    when 'Student Supplies' then 'Electronics, Cameras & AV'
    when 'Electronics & Tech' then 'Electronics, Cameras & AV'
    when 'Power Tools' then 'Tools & Home Improvement'
    when 'Tools & Heavy Equipment' then 'Tools & Home Improvement'
    when 'Appliances' then 'Home Goods & Appliances'
    when 'Home & Appliances' then 'Home Goods & Appliances'
    when 'Event Equipment' then 'Event & Party Supplies'
    when 'Real Estate & Spaces' then 'Property Rentals & Spaces'
    when 'Outdoor & Recreation' then 'Outdoor & Sporting Goods'
    when 'Apparel & Accessories' then 'Apparel & Costumes'
    else category
end
where category in (
    'Cameras & Gear', 'Student Supplies', 'Electronics & Tech', 'Power Tools', 'Tools & Heavy Equipment',
    'Appliances', 'Home & Appliances', 'Event Equipment', 'Real Estate & Spaces', 'Outdoor & Recreation',
    'Apparel & Accessories'
);

alter table public.listings
    add constraint listings_category_check check (category in (
        'Property Rentals & Spaces',
        'Vehicles & Mobility',
        'Event & Party Supplies',
        'Electronics, Cameras & AV',
        'Tools & Home Improvement',
        'Home Goods & Appliances',
        'Outdoor & Sporting Goods',
        'Apparel & Costumes',
        'Musical Instruments & Studio Gear',
        'Family & Baby Gear',
        'Office & Commercial Equipment',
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

-- Rental terms. price_php is the price for one rate_unit; min_duration and max_duration count the same unit
-- (no max_duration = no limit). handover_option is empty only on listings made before it existed.
-- specifications holds the category-specific answers (renthub-rental.js), e.g. {"transmission": "Automatic"}.
alter table public.listings
    add column if not exists rate_unit text not null default 'day',
    add column if not exists quantity integer not null default 1,
    add column if not exists min_duration integer not null default 1,
    add column if not exists max_duration integer,
    add column if not exists handover_option text,
    add column if not exists delivery_fee_php numeric(10, 2) not null default 0,
    add column if not exists renter_requirements text[] not null default '{}',
    add column if not exists specifications jsonb not null default '{}'::jsonb;
alter table public.listings drop constraint if exists listings_rental_terms_check;
-- Properties can't be picked up or delivered: they have a check-in method instead, and one listing is one property.
update public.listings
set handover_option = case when handover_option in ('in_person', 'self_checkin', 'caretaker') then handover_option else 'in_person' end,
    delivery_fee_php = 0,
    quantity = 1
where category = 'Property Rentals & Spaces'
    and (handover_option is null or handover_option not in ('in_person', 'self_checkin', 'caretaker') or delivery_fee_php <> 0 or quantity <> 1);
alter table public.listings
    add constraint listings_rental_terms_check check (
        rate_unit in ('hour', 'day', 'week', 'month')
        and quantity between 1 and 9999
        and min_duration between 1 and 9999
        and (max_duration is null or max_duration between min_duration and 9999)
        and case when category = 'Property Rentals & Spaces'
            then handover_option is not null and handover_option in ('in_person', 'self_checkin', 'caretaker') and quantity = 1 and delivery_fee_php = 0
            else handover_option is null or handover_option in ('pickup', 'delivery', 'meetup')
        end
        and delivery_fee_php >= 0
        and renter_requirements <@ array['2 Valid IDs Required', 'Signed Rental Agreement', 'Proof of Billing', 'Security Deposit Required']
    );
alter table public.listings drop constraint if exists listings_specifications_check;
alter table public.listings
    add constraint listings_specifications_check
    check (jsonb_typeof(specifications) = 'object' and char_length(specifications::text) <= 8000);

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

-- What the renter chose in the booking form. selected_add_ons holds 'setup', 'operator' and 'cleaning';
-- add_ons_php is their price when the request was sent. agreed_requirements is what the renter said yes to.
alter table public.booking_requests
    add column if not exists quantity integer not null default 1,
    add column if not exists delivery_address text not null default '',
    add column if not exists meetup_location text not null default '',
    add column if not exists driver_preference text,
    add column if not exists guests integer,
    add column if not exists selected_add_ons text[] not null default '{}',
    add column if not exists add_ons_php numeric(10, 2) not null default 0,
    add column if not exists renter_note text not null default '',
    add column if not exists agreed_requirements text[] not null default '{}';
alter table public.booking_requests drop constraint if exists booking_requests_options_check;
alter table public.booking_requests
    add constraint booking_requests_options_check check (
        quantity between 1 and 9999
        and char_length(delivery_address) <= 300
        and char_length(meetup_location) <= 300
        and (driver_preference is null or driver_preference in ('Self-Drive', 'With Driver'))
        and (guests is null or guests between 1 and 99999)
        and selected_add_ons <@ array['setup', 'operator', 'cleaning']
        and add_ons_php >= 0
        and char_length(renter_note) <= 1000
    );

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

-- Units of a listing nobody has requested (pending) or rented (accepted, not yet returned).
create or replace function public.get_free_units(p_listing_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
    select greatest(0, listings.quantity - coalesce((
        select sum(requests.quantity)
        from public.booking_requests as requests
        where requests.listing_id = listings.id
            and requests.status in ('pending', 'accepted')
            and requests.end_date >= current_date
            and requests.completed_at is null
    ), 0))::integer
    from public.listings
    where listings.id = p_listing_id;
$$;

revoke all on function public.get_free_units(uuid) from public;
grant execute on function public.get_free_units(uuid) to anon, authenticated;

-- A request takes as many units as its quantity. A listing is booked while all its units are requested (pending)
-- or accepted, until the return date that frees a unit again. Declined or cancelled requests free them again.
-- The return type changed (rented_until added), so the old version must be dropped first.
drop function if exists public.get_currently_rented_listing_ids();
create function public.get_currently_rented_listing_ids()
returns table (listing_id uuid, rented_until date)
language sql
stable
security definer
set search_path = ''
as $$
    -- Latest return first: the request that takes the last unit is the first one to free a unit again.
    select active.listing_id, active.end_date as rented_until
    from (
        select requests.listing_id, requests.end_date, requests.quantity,
            sum(requests.quantity) over (partition by requests.listing_id order by requests.end_date desc, requests.id) as taken
        from public.booking_requests as requests
        where requests.status in ('pending', 'accepted')
            and requests.end_date >= current_date
            and requests.completed_at is null
    ) as active
    join public.listings on listings.id = active.listing_id
    where active.taken >= listings.quantity
        and active.taken - active.quantity < listings.quantity;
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
        -- While every unit is booked (pending or accepted, not yet returned) nobody else can book it.
        and public.get_free_units(p_listing_id) > 0;
$$;

create or replace function public.enforce_booking_date_availability()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    units integer;
    free integer;
begin
    -- Declining or cancelling must always be allowed, even when the dates overlap.
    if new.status not in ('pending', 'accepted') then
        return new;
    end if;

    perform pg_advisory_xact_lock(hashtextextended(new.listing_id::text, 0));

    select coalesce((select quantity from public.listings where id = new.listing_id), 1) into units;

    -- New requests: enough units must be free.
    if tg_op = 'INSERT' then
        free := coalesce(public.get_free_units(new.listing_id), 0);
        if free = 0 then
            raise exception 'This listing is already booked. It becomes available again after the current rental ends.';
        end if;
        if new.quantity > free then
            raise exception 'Only % of this item can be booked right now. Choose a smaller quantity.', free;
        end if;
    end if;

    -- Accepting: never more accepted units with overlapping dates than the owner has.
    if new.quantity + (
        select coalesce(sum(existing.quantity), 0)
        from public.booking_requests as existing
        where existing.listing_id = new.listing_id
            and existing.status = 'accepted'
            and existing.start_date <= new.end_date
            and existing.end_date >= new.start_date
            and existing.completed_at is null
            and existing.id <> new.id
    ) > units then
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

-- What a rental costs: (price x rate units x quantity) + service fee + deposit x quantity + delivery fee if the
-- renter chose delivery. A started hour, week or 30-day month counts as a whole one. Add-ons come on top
-- (booking_requests.add_ons_php). The booking form (bookingPrice in renthub-rental.js) shows the same sum.
drop function if exists public.price_booking(uuid, date, date, time, time, text);
create or replace function public.price_booking(
    p_listing_id uuid,
    p_start_date date,
    p_end_date date,
    p_pickup_time time,
    p_return_time time,
    p_handover text,
    p_quantity integer
)
returns table (units integer, total numeric)
language sql
stable
set search_path = ''
as $$
    select billed.units::integer,
        round(listings.price_php * billed.units::integer * p_quantity * (1 + listings.service_fee_pct / 100)
            + listings.deposit_php * p_quantity
            + case when listings.handover_option = 'delivery' and p_handover = 'Delivery' then listings.delivery_fee_php else 0 end, 2)
    from public.listings
    cross join lateral (
        select greatest(1, case listings.rate_unit
            when 'hour' then ceil(extract(epoch from
                (p_end_date + coalesce(p_return_time, time '00:00')) - (p_start_date + coalesce(p_pickup_time, time '00:00'))) / 3600)
            when 'week' then ceil((p_end_date - p_start_date) / 7.0)
            when 'month' then ceil((p_end_date - p_start_date) / 30.0)
            else p_end_date - p_start_date
        end) as units
    ) as billed
    where listings.id = p_listing_id;
$$;

revoke all on function public.price_booking(uuid, date, date, time, time, text, integer) from public, anon;
grant execute on function public.price_booking(uuid, date, date, time, time, text, integer) to authenticated;

-- A number from a listing's specifications; empty when it is missing or not a number.
create or replace function public.specification_number(p_specifications jsonb, p_key text)
returns numeric
language sql
immutable
set search_path = ''
as $$
    select case when jsonb_typeof(p_specifications -> p_key) = 'number' then (p_specifications ->> p_key)::numeric end;
$$;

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
    new_total numeric;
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

        select price.total + booking.add_ons_php into new_total
        from public.price_booking(booking.listing_id, change_request.new_start_date, change_request.new_end_date,
            booking.pickup_time, booking.return_time, booking.handover, booking.quantity) as price;

        update public.booking_requests
        set start_date = change_request.new_start_date,
            end_date = change_request.new_end_date,
            days = greatest(change_request.new_end_date - change_request.new_start_date, 1),
            total_php = new_total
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
    new_total numeric;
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

        select price.total + booking.add_ons_php into new_total
        from public.price_booking(booking.listing_id, p_start_date, p_end_date,
            booking.pickup_time, booking.return_time, booking.handover, booking.quantity) as price;

        update public.booking_requests
        set start_date = p_start_date,
            end_date = p_end_date,
            days = greatest(p_end_date - p_start_date, 1),
            total_php = new_total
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
        (select rented_until from public.get_currently_rented_listing_ids() as rented where rented.listing_id = listings.id),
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

-- More or fewer units can free or fill a listing.
create or replace function public.sync_listing_quantity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    perform public.refresh_listing_availability(new.id);
    return null;
end;
$$;

revoke all on function public.sync_listing_quantity() from public, anon, authenticated;

drop trigger if exists sync_listing_quantity_after_update on public.listings;
create trigger sync_listing_quantity_after_update
after update of quantity on public.listings
for each row when (old.quantity is distinct from new.quantity)
execute function public.sync_listing_quantity();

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
            nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), -- "Continue with Google"
            nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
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
    listing public.listings%rowtype;
    price record;
    capacity numeric;
    shown_total numeric := new.total_php;
begin
    select * into listing
    from public.listings
    where id = new.listing_id
        and owner_id = new.owner_id
        and available;

    if not found then
        raise exception 'This listing is no longer available for rental requests.';
    end if;

    new.days := greatest(new.end_date - new.start_date, 1);

    if listing.handover_option is not null and new.handover <> all (case listing.handover_option
        when 'pickup' then array['Pickup']
        when 'meetup' then array['Meet-up']
        when 'in_person' then array['In-Person Key Handover']
        when 'self_checkin' then array['Self Check-in (Lockbox / Smart Lock)']
        when 'caretaker' then array['Caretaker / Receptionist Check-in']
        else array['Pickup', 'Delivery']
    end) then
        raise exception 'The owner does not offer that handover method. Refresh the page and choose again.';
    end if;

    -- The address or place only goes with the handover method it belongs to.
    new.delivery_address := case when new.handover in ('Delivery', 'Courier Delivery') then btrim(new.delivery_address) else '' end;
    new.meetup_location := case when new.handover in ('Meet-up', 'Meetup / Pickup') then btrim(new.meetup_location) else '' end;
    new.renter_note := btrim(new.renter_note);
    if new.handover = 'Delivery' and new.delivery_address = '' then
        raise exception 'Enter the delivery address.';
    end if;

    if not coalesce(new.agreed_requirements, '{}') @> listing.renter_requirements then
        raise exception 'Agree to the owner''s requirements first. If you do not see them, refresh the page.';
    end if;
    new.agreed_requirements := listing.renter_requirements;

    if listing.specifications ->> 'driver_option' is distinct from 'Both' then
        new.driver_preference := null;
    elsif new.driver_preference is null then
        raise exception 'Choose self-drive or with driver. If you do not see the choice, refresh the page.';
    end if;

    capacity := public.specification_number(listing.specifications, 'max_capacity_pax') * new.quantity;
    if new.guests > capacity then
        raise exception 'This space fits up to % guests.', capacity;
    end if;

    -- Optional add-ons count only if the owner offers them; a separate cleaning fee is always included.
    new.selected_add_ons := array_remove(array[
        case when 'setup' = any (new.selected_add_ons) and listing.specifications ->> 'setup_teardown_service' = 'Extra Fee' then 'setup' end,
        case when 'operator' = any (new.selected_add_ons) and listing.specifications -> 'sound_operator_available' = 'true'::jsonb then 'operator' end,
        case when listing.specifications ->> 'cleaning_option' = 'Separate Fee' then 'cleaning' end
    ], null);
    select coalesce(sum(greatest(0, public.specification_number(listing.specifications, add_on || '_fee_php'))), 0)
    into new.add_ons_php
    from unnest(new.selected_add_ons) as add_on;

    select * into price from public.price_booking(new.listing_id, new.start_date, new.end_date,
        new.pickup_time, new.return_time, new.handover, new.quantity);
    if price.units < listing.min_duration then
        raise exception 'This listing must be rented for at least % %.', listing.min_duration,
            listing.rate_unit || case when listing.min_duration = 1 then '' else 's' end;
    end if;
    if price.units > listing.max_duration then
        raise exception 'This listing can be rented for up to % %.', listing.max_duration,
            listing.rate_unit || case when listing.max_duration = 1 then '' else 's' end;
    end if;
    new.total_php := price.total + new.add_ons_php;
    -- The owner may have changed the price while the form was open: never charge more or less than the renter saw.
    if abs(shown_total - new.total_php) > 0.02 then
        raise exception 'The price of this listing has changed. Refresh the page to see the new total.';
    end if;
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

-- Who can see a listing depends on its admin approval: see "Anyone can view approved listings" below.
drop policy if exists "Anyone can view listings" on public.listings;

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
grant update (name, category, price_php, deposit_php, service_fee_pct, available, location, specs, description, image_url, image_urls,
    rate_unit, quantity, min_duration, max_duration, handover_option, delivery_fee_php, renter_requirements, specifications)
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

-- Two levels. The super admin (one account, set in the SQL Editor; see README.md) can make members
-- admins and take it back. Admins (stored as 'co_admin') can do everything else in the dashboard.
alter table public.app_admins add column if not exists role text not null default 'co_admin';
alter table public.app_admins add column if not exists added_by uuid references auth.users (id) on delete set null;
alter table public.app_admins drop constraint if exists app_admins_role_check;
alter table public.app_admins add constraint app_admins_role_check check (role in ('super_admin', 'co_admin'));
create unique index if not exists app_admins_one_super_admin on public.app_admins (role) where role = 'super_admin';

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

-- ---------------------------------------------------------------- Business names
-- A member with a verified ID can ask to be shown under their business or brand name. They send proof
-- (photos in identity-documents/<user id>/business-...), an admin reviews it, and once approved
-- profiles.business_name is set: every page, notification and email then shows it as the display name.
-- The member's own name is kept in business_verifications.personal_name, which only they and admins can read.
alter table public.profiles add column if not exists business_name text;
alter table public.profiles drop constraint if exists profiles_business_name_check;
alter table public.profiles add constraint profiles_business_name_check
    check (business_name is null or char_length(business_name) between 2 and 80);

create table if not exists public.business_verifications (
    user_id uuid primary key references public.profiles (id) on delete cascade,
    business_name text not null check (char_length(business_name) between 2 and 80),
    registered_name text not null check (char_length(registered_name) between 2 and 160),
    document_type text not null check (document_type in (
        'DTI Business Name Certificate',
        'SEC Certificate of Registration',
        'CDA Certificate of Registration',
        'Mayor''s / Business Permit',
        'BIR Certificate of Registration (Form 2303)'
    )),
    registration_number text not null check (char_length(registration_number) between 3 and 60),
    member_role text not null check (member_role in ('Owner', 'Authorized representative')),
    proof_path text not null check (proof_path like user_id::text || '/business-proof%'),
    extra_path text check (extra_path is null or extra_path like user_id::text || '/business-extra%'),
    personal_name text not null default '',
    status text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
    review_note text not null default '' check (char_length(review_note) <= 500),
    submitted_at timestamptz not null default now(),
    reviewed_at timestamptz
);

-- Names are compared without capitals, spaces or punctuation: "Lens Hub" and "LENS-HUB" are the same.
create or replace function public.name_key(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
    select lower(regexp_replace(coalesce(p_name, ''), '[^[:alnum:]]', '', 'g'));
$$;

-- One approved business per name.
create unique index if not exists profiles_business_name_key on public.profiles (public.name_key(business_name)) where business_name is not null;

create or replace function public.business_name_in_use(p_user_id uuid, p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.profiles
        where business_name is not null
            and id <> p_user_id
            and public.name_key(business_name) = public.name_key(p_name)
    );
$$;

revoke all on function public.business_name_in_use(uuid, text) from public, anon;
grant execute on function public.business_name_in_use(uuid, text) to authenticated;

create or replace function public.prepare_business_verification()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if current_user in ('authenticated', 'anon') then
        -- A member's own submission: it always waits for an admin.
        if tg_op = 'UPDATE' and old.status = 'verified' then
            raise exception 'This business name is already approved. Stop using it first to submit another one.';
        end if;
        if not exists (select 1 from public.identity_verifications where user_id = new.user_id and status = 'verified') then
            raise exception 'Verify your identity first. A business name needs a verified person behind it.';
        end if;
        new.business_name := regexp_replace(btrim(new.business_name), '\s+', ' ', 'g');
        new.registered_name := regexp_replace(btrim(new.registered_name), '\s+', ' ', 'g');
        new.registration_number := btrim(new.registration_number);
        if char_length(public.name_key(new.business_name)) < 2 then
            raise exception 'Enter the business name with letters or numbers.';
        end if;
        if public.name_key(new.business_name) like '%renthub%' then
            raise exception 'A business name can''t contain "RentHub".';
        end if;
        if public.business_name_in_use(new.user_id, new.business_name) then
            raise exception 'Another verified business already uses this name.';
        end if;
        -- The certificate alone must prove the name and the owner; otherwise a second document has to.
        if new.extra_path is null
            and (new.member_role <> 'Owner' or public.name_key(new.business_name) <> public.name_key(new.registered_name)) then
            raise exception 'Add a supporting document that connects you to this business name.';
        end if;
        new.status := 'pending';
        new.review_note := '';
        new.reviewed_at := null;
        new.submitted_at := now();
    elsif tg_op = 'UPDATE' and new.status is distinct from old.status then
        new.reviewed_at := case when new.status = 'pending' then null else now() end;
    end if;
    return new;
end;
$$;

drop trigger if exists prepare_business_verification_before_write on public.business_verifications;
create trigger prepare_business_verification_before_write
before insert or update on public.business_verifications
for each row execute function public.prepare_business_verification();

-- While a business name is approved it is the display name, whatever the member saves in Settings.
-- Their own name is kept aside and comes back when the business name ends.
create or replace function public.apply_business_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if new.business_name is not null then
        if old.business_name is null or new.display_name is distinct from old.display_name then
            update public.business_verifications
            set personal_name = case when old.business_name is null then old.display_name else new.display_name end
            where user_id = new.id;
        end if;
        new.display_name := new.business_name;
    elsif old.business_name is not null then
        new.display_name := coalesce(
            (select nullif(personal_name, '') from public.business_verifications where user_id = new.id), new.display_name);
    elsif new.display_name is distinct from old.display_name and public.business_name_in_use(new.id, new.display_name) then
        raise exception 'This name belongs to a verified business on RentHub.';
    end if;
    return new;
end;
$$;

revoke all on function public.apply_business_name() from public, anon, authenticated;

drop trigger if exists apply_business_name_before_update on public.profiles;
create trigger apply_business_name_before_update
before update of display_name, business_name on public.profiles
for each row execute function public.apply_business_name();

alter table public.business_verifications enable row level security;

drop policy if exists "Members can view their own business verification" on public.business_verifications;
create policy "Members can view their own business verification"
on public.business_verifications for select to authenticated
using (user_id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists "Members can submit their own business verification" on public.business_verifications;
create policy "Members can submit their own business verification"
on public.business_verifications for insert to authenticated
with check (user_id = (select auth.uid()));

drop policy if exists "Members can update their own business verification" on public.business_verifications;
create policy "Members can update their own business verification"
on public.business_verifications for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

revoke all on public.business_verifications from anon, authenticated;
grant select on public.business_verifications to authenticated;
grant insert (user_id, business_name, registered_name, document_type, registration_number, member_role, proof_path, extra_path)
    on public.business_verifications to authenticated;
grant update (user_id, business_name, registered_name, document_type, registration_number, member_role, proof_path, extra_path)
    on public.business_verifications to authenticated;

-- An admin approves, declines, or takes back a business name. p_submitted_at is the version the admin
-- looked at: if the member changed it since, it has to be looked at again.
create or replace function public.review_business_verification(p_user_id uuid, p_status text, p_note text, p_submitted_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    business public.business_verifications%rowtype;
begin
    if not public.is_admin() then
        raise exception 'Only RentHub admins can review business names.';
    end if;
    if p_status not in ('verified', 'rejected') then
        raise exception 'Choose approve or reject.';
    end if;
    select * into business from public.business_verifications where user_id = p_user_id for update;
    if not found then
        raise exception 'That submission no longer exists.';
    end if;
    if business.submitted_at is distinct from p_submitted_at then
        raise exception 'The member changed this submission. Check the new version first.';
    end if;
    if p_status = 'verified' then
        if not exists (select 1 from public.identity_verifications where user_id = p_user_id and status = 'verified') then
            raise exception 'Approve this member''s ID first.';
        end if;
        if public.business_name_in_use(p_user_id, business.business_name) then
            raise exception 'Another verified business already uses this name.';
        end if;
    end if;
    update public.business_verifications
    set status = p_status,
        review_note = left(coalesce(btrim(p_note), ''), 500)
    where user_id = p_user_id;
    update public.profiles
    set business_name = case when p_status = 'verified' then business.business_name end
    where id = p_user_id;
end;
$$;

revoke all on function public.review_business_verification(uuid, text, text, timestamptz) from public, anon;
grant execute on function public.review_business_verification(uuid, text, text, timestamptz) to authenticated;

-- The member withdraws the request or goes back to their own name.
create or replace function public.remove_my_business_name()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    update public.profiles set business_name = null where id = (select auth.uid()) and business_name is not null;
    delete from public.business_verifications where user_id = (select auth.uid());
end;
$$;

revoke all on function public.remove_my_business_name() from public, anon;
grant execute on function public.remove_my_business_name() to authenticated;

-- Public profile: only what any visitor may see. Legal details stay private; a verified
-- member's city and province are shown so renters know roughly where they are.
-- Dropped first: its columns changed, which "create or replace" does not allow.
drop function if exists public.get_public_profile(uuid);
create function public.get_public_profile(p_user_id uuid)
returns table (
    id uuid,
    display_name text,
    member_since timestamptz,
    verified boolean,
    city text,
    province text,
    business boolean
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
        case when iv.status = 'verified' then iv.province end,
        p.business_name is not null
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

-- =====================================================================================================
-- Admin tools: listing approval, account lock/ban/delete, authenticator off/on, reports, notifications.
-- Admins are the accounts in public.app_admins. They sign in on login.html like everyone else and are
-- taken to admin.html. Use a separate email and password for an admin account.
-- =====================================================================================================

-- Listing approval: new listings wait for an admin before they appear in the marketplace.
-- Listings that existed before approval was added count as approved.
alter table public.listings add column if not exists approval_status text not null default 'approved';
alter table public.listings alter column approval_status set default 'pending';
alter table public.listings drop constraint if exists listings_approval_status_check;
alter table public.listings add constraint listings_approval_status_check
    check (approval_status in ('pending', 'approved', 'rejected', 'removed'));
alter table public.listings add column if not exists approval_note text not null default '';
alter table public.listings drop constraint if exists listings_approval_note_check;
alter table public.listings add constraint listings_approval_note_check check (char_length(approval_note) <= 500);
alter table public.listings add column if not exists approval_reviewed_at timestamptz;
create index if not exists listings_approval_status_idx on public.listings (approval_status, created_at desc);

-- Locked and banned accounts. A locked member can still sign in and look around, but can't change
-- anything (post, rent, message, verify, edit settings): see block_locked_account below. A banned member
-- can't sign in at all (Supabase Auth's ban), is signed out of open pages at once, can't read or change
-- anything with an old session ("Banned accounts have no access" below), and their listings are hidden.
create table if not exists public.account_moderation (
    user_id uuid primary key references auth.users (id) on delete cascade,
    locked boolean not null default false,
    banned boolean not null default false,
    reason text not null default '' check (char_length(reason) <= 500),
    updated_at timestamptz not null default now(),
    updated_by uuid references auth.users (id) on delete set null
);
alter table public.account_moderation enable row level security;
revoke all on public.account_moderation from public, anon, authenticated;

create or replace function public.is_account_banned(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (select 1 from public.account_moderation where user_id = p_user_id and banned);
$$;

revoke all on function public.is_account_banned(uuid) from public;
grant execute on function public.is_account_banned(uuid) to anon, authenticated;
-- The listing policy below asks it for visitors who are not signed in too (always false for them).
grant execute on function public.is_admin() to anon;

-- Everyone sees approved listings of members who are not banned; owners always see their own
-- (with its review status), and admins see all of them.
drop policy if exists "Anyone can view approved listings" on public.listings;
create policy "Anyone can view approved listings"
on public.listings for select to anon, authenticated
using (
    (approval_status = 'approved' and not public.is_account_banned(owner_id))
    or owner_id = (select auth.uid())
    or (select public.is_admin())
);

-- Only admins change a listing's review. A new listing always starts as pending, and editing a
-- declined listing sends it back for review.
create or replace function public.guard_listing_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if (select auth.uid()) is null or public.is_admin() then
        return new;
    end if;
    if tg_op = 'INSERT' then
        new.approval_status := 'pending';
        new.approval_note := '';
        new.approval_reviewed_at := null;
        return new;
    end if;
    -- Owners can't approve their own listings. The one change they may ask for: send a declined or
    -- removed listing back for review ("Resubmit for review", or editing it). An admin then decides again.
    if old.approval_status in ('rejected', 'removed')
        and (new.approval_status = 'pending'
            or (new.name, new.category, new.description, new.location, new.price_php, new.deposit_php, new.image_urls,
                new.rate_unit, new.specifications)
                is distinct from (old.name, old.category, old.description, old.location, old.price_php, old.deposit_php, old.image_urls,
                old.rate_unit, old.specifications)) then
        new.approval_status := 'pending';
        new.approval_reviewed_at := old.approval_reviewed_at;
        return new; -- the admin's last note stays visible to the admin reviewing it again
    end if;
    new.approval_status := old.approval_status;
    new.approval_note := old.approval_note;
    new.approval_reviewed_at := old.approval_reviewed_at;
    return new;
end;
$$;

drop trigger if exists guard_listing_approval_before_write on public.listings;
create trigger guard_listing_approval_before_write
before insert or update on public.listings
for each row execute function public.guard_listing_approval();

-- Authenticator apps an admin turned off. Turning it back on restores the same app, so the member
-- does not have to scan a new QR code.
create table if not exists public.disabled_mfa_factors (
    factor_id uuid primary key,
    user_id uuid not null references auth.users (id) on delete cascade,
    factor jsonb not null,
    disabled_at timestamptz not null default now(),
    disabled_by uuid references auth.users (id) on delete set null
);
alter table public.disabled_mfa_factors enable row level security;
revoke all on public.disabled_mfa_factors from public, anon, authenticated;

-- Reports from members about a listing or another member.
create table if not exists public.reports (
    id uuid primary key default gen_random_uuid(),
    reporter_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
    target_type text not null check (target_type in ('listing', 'user')),
    listing_id uuid references public.listings (id) on delete set null,
    reported_user_id uuid references public.profiles (id) on delete set null,
    listing_name text not null default '',
    reason text not null check (reason in (
        'scam', 'prohibited', 'misleading', 'offensive', 'harassment', 'fake_account', 'no_show', 'other'
    )),
    details text not null default '' check (char_length(details) <= 1000),
    status text not null default 'open' check (status in ('open', 'dismissed', 'actioned')),
    action text not null default '' check (action in ('', 'dismissed', 'listing_removed', 'account_banned')),
    admin_note text not null default '' check (char_length(admin_note) <= 500),
    created_at timestamptz not null default now(),
    resolved_at timestamptz,
    resolved_by uuid references auth.users (id) on delete set null
);
create index if not exists reports_status_created_idx on public.reports (status, created_at desc);
create index if not exists reports_reported_user_idx on public.reports (reported_user_id, status);

-- Fills in who is reported and stops self-reports, repeat reports and floods.
create or replace function public.prepare_report()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    me uuid := (select auth.uid());
    listing_owner uuid;
    listing_title text;
begin
    if me is null then
        raise exception 'Sign in to send a report.';
    end if;
    new.reporter_id := me;
    new.status := 'open';
    new.action := '';
    new.admin_note := '';
    new.resolved_at := null;
    new.resolved_by := null;
    new.details := left(btrim(coalesce(new.details, '')), 1000);
    if new.target_type = 'listing' then
        select owner_id, name into listing_owner, listing_title from public.listings where id = new.listing_id;
        if not found then
            raise exception 'That listing no longer exists.';
        end if;
        new.reported_user_id := listing_owner;
        new.listing_name := listing_title;
    else
        new.listing_id := null;
        new.listing_name := '';
        if not exists (select 1 from public.profiles where id = new.reported_user_id) then
            raise exception 'That member no longer exists.';
        end if;
    end if;
    if new.reported_user_id = me then
        raise exception 'You can''t report yourself or your own listing.';
    end if;
    if exists (
        select 1 from public.reports
        where reporter_id = me and status = 'open' and target_type = new.target_type
            and (case when new.target_type = 'listing' then listing_id = new.listing_id
                      else reported_user_id = new.reported_user_id end)
    ) then
        raise exception 'You already reported this. Our team is reviewing it.';
    end if;
    if (select count(*) from public.reports where reporter_id = me and created_at > now() - interval '1 hour') >= 10 then
        raise exception 'You have sent a lot of reports. Try again in an hour.';
    end if;
    return new;
end;
$$;

drop trigger if exists prepare_report_before_insert on public.reports;
create trigger prepare_report_before_insert
before insert on public.reports
for each row execute function public.prepare_report();

alter table public.reports enable row level security;
revoke all on public.reports from anon, authenticated;
grant select on public.reports to authenticated;
grant insert (target_type, listing_id, reported_user_id, reason, details) on public.reports to authenticated;

drop policy if exists "Members can send reports" on public.reports;
create policy "Members can send reports"
on public.reports for insert to authenticated
with check (reporter_id = (select auth.uid()));

drop policy if exists "Members see their reports and admins see all" on public.reports;
create policy "Members see their reports and admins see all"
on public.reports for select to authenticated
using (reporter_id = (select auth.uid()) or (select public.is_admin()));

-- Notifications. Settings > Notifications: "activity" shows every activity in the bell;
-- "rental_emails" emails the owner about a new rental request and the renter when it is approved.
create table if not exists public.notification_preferences (
    user_id uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
    activity boolean not null default true,
    rental_emails boolean not null default true,
    updated_at timestamptz not null default now()
);
alter table public.notification_preferences enable row level security;
revoke all on public.notification_preferences from anon, authenticated;
grant select, insert, update (user_id, activity, rental_emails, updated_at) on public.notification_preferences to authenticated;

drop policy if exists "Members manage their notification settings" on public.notification_preferences;
create policy "Members manage their notification settings"
on public.notification_preferences for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

-- Rows are written only by the triggers below. Emails marked "queued" are sent by the
-- notification-emails Edge Function.
create table if not exists public.notifications (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.profiles (id) on delete cascade,
    actor_id uuid references public.profiles (id) on delete set null,
    kind text not null,
    title text not null,
    body text not null default '',
    link text not null default '',
    show_in_app boolean not null default true,
    read_at timestamptz,
    created_at timestamptz not null default now(),
    email_status text not null default 'none' check (email_status in ('none', 'queued', 'sending', 'sent', 'failed')),
    email_error text not null default '',
    emailed_at timestamptz
);
create index if not exists notifications_user_created_idx on public.notifications (user_id, created_at desc);
create index if not exists notifications_email_queue_idx on public.notifications (created_at) where email_status = 'queued';

alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
grant select, delete on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

drop policy if exists "Members see their notifications" on public.notifications;
create policy "Members see their notifications"
on public.notifications for select to authenticated
using (user_id = (select auth.uid()) and show_in_app);

drop policy if exists "Members mark their notifications read" on public.notifications;
create policy "Members mark their notifications read"
on public.notifications for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

drop policy if exists "Members clear their notifications" on public.notifications;
create policy "Members clear their notifications"
on public.notifications for delete to authenticated
using (user_id = (select auth.uid()));


-- Adds a notification, following the member's settings. Nothing is sent to the member who did it.
create or replace function public.add_notification(
    p_user uuid, p_actor uuid, p_kind text, p_title text, p_body text, p_link text, p_email boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    want_app boolean;
    want_email boolean;
begin
    if p_user is null or p_user = p_actor then
        return;
    end if;
    select coalesce(bool_or(activity), true), coalesce(bool_or(rental_emails), true)
    into want_app, want_email
    from public.notification_preferences where user_id = p_user;
    want_email := p_email and want_email;
    if not want_app and not want_email then
        return;
    end if;
    insert into public.notifications (user_id, actor_id, kind, title, body, link, show_in_app, email_status)
    values (p_user, p_actor, p_kind, left(p_title, 200), left(coalesce(p_body, ''), 1000), coalesce(p_link, ''),
            want_app, case when want_email then 'queued' else 'none' end);
end;
$$;

revoke all on function public.add_notification(uuid, uuid, text, text, text, text, boolean) from public, anon, authenticated;

create or replace function public.peso(amount numeric)
returns text
language sql
immutable
set search_path = ''
as $$
    select 'PHP ' || to_char(amount, 'FM999,999,990.00');
$$;

create or replace function public.short_date(value date)
returns text
language sql
immutable
set search_path = ''
as $$
    select to_char(value, 'FMMon FMDD, YYYY');
$$;

-- Rental requests: new, approved, declined, cancelled, moved, returned and completed.
create or replace function public.notify_booking_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    actor uuid := (select auth.uid());
    item text;
    renter text;
    owner text;
    dates text;
begin
    select name into item from public.listings where id = new.listing_id;
    select display_name into renter from public.profiles where id = new.renter_id;
    select display_name into owner from public.profiles where id = new.owner_id;
    item := case when new.quantity > 1 then new.quantity || ' × ' else '' end || coalesce(item, 'your item');
    dates := public.short_date(new.start_date) || ' to ' || public.short_date(new.end_date);

    if tg_op = 'INSERT' then
        perform public.add_notification(new.owner_id, new.renter_id, 'rental_request', 'New rental request',
            format('%s wants to rent %s from %s (%s %s, %s total). Accept or decline it in Rental Requests.',
                coalesce(renter, 'A member'), item, dates, new.days, case when new.days = 1 then 'day' else 'days' end,
                public.peso(new.total_php)),
            '/home?open=requests', true);
        return new;
    end if;

    if new.status is distinct from old.status then
        if new.status = 'accepted' then
            perform public.add_notification(new.renter_id, coalesce(actor, new.owner_id), 'rental_accepted', 'Rental request approved',
                format('%s approved your request to rent %s from %s (%s total). Coordinate the handover in Chats.',
                    coalesce(owner, 'The owner'), item, dates, public.peso(new.total_php)),
                '/home?open=rentals', true);
        elsif new.status = 'declined' then
            perform public.add_notification(new.renter_id, coalesce(actor, new.owner_id), 'rental_declined', 'Rental request declined',
                format('%s declined your request to rent %s from %s.', coalesce(owner, 'The owner'), item, dates),
                '/home?open=rentals');
        elsif new.status = 'cancelled' then
            if actor = new.owner_id then
                -- Accepting the renter's own cancellation request sends "Cancellation approved" instead.
                if exists (select 1 from public.booking_change_requests
                           where booking_id = new.id and kind = 'cancel' and status in ('pending', 'accepted')) then
                    return new;
                end if;
                perform public.add_notification(new.renter_id, actor, 'rental_cancelled', 'Rental cancelled',
                    format('%s cancelled your rental of %s (%s).', coalesce(owner, 'The owner'), item, dates),
                    '/home?open=rentals');
            else
                perform public.add_notification(new.owner_id, coalesce(actor, new.renter_id), 'rental_cancelled', 'Rental request cancelled',
                    format('%s cancelled their request to rent %s (%s).', coalesce(renter, 'The renter'), item, dates),
                    '/home?open=requests');
            end if;
        end if;
    elsif (new.start_date, new.end_date) is distinct from (old.start_date, old.end_date) and actor = new.owner_id then
        perform public.add_notification(new.renter_id, actor, 'rental_changed', 'Rental dates changed',
            format('%s moved your rental of %s to %s.', coalesce(owner, 'The owner'), item, dates),
            '/home?open=rentals');
    end if;

    if old.completion_requested_at is null and new.completion_requested_at is not null then
        perform public.add_notification(new.owner_id, new.renter_id, 'rental_returned', 'Rental returned',
            format('%s says %s was returned. Confirm it to complete the rental.', coalesce(renter, 'The renter'), item),
            '/home?open=requests');
    end if;
    if old.completed_at is null and new.completed_at is not null then
        perform public.add_notification(new.renter_id, new.owner_id, 'rental_completed', 'Rental completed',
            format('%s confirmed the return of %s. Your review is now published.', coalesce(owner, 'The owner'), item),
            '/home?open=rentals');
    end if;
    return new;
end;
$$;

drop trigger if exists notify_booking_activity_after_write on public.booking_requests;
create trigger notify_booking_activity_after_write
after insert or update on public.booking_requests
for each row execute function public.notify_booking_activity();

-- A renter asks to cancel or move a booking, and the owner's answer.
create or replace function public.notify_booking_change_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    item text;
    renter text;
    owner text;
begin
    select listings.name into item
    from public.booking_requests join public.listings on listings.id = booking_requests.listing_id
    where booking_requests.id = new.booking_id;
    select display_name into renter from public.profiles where id = new.renter_id;
    select display_name into owner from public.profiles where id = new.owner_id;
    item := coalesce(item, 'your item');

    if tg_op = 'INSERT' then
        perform public.add_notification(new.owner_id, new.renter_id, 'change_request',
            case when new.kind = 'cancel' then 'Cancellation request' else 'Date change request' end,
            case when new.kind = 'cancel'
                then format('%s asked to cancel their rental of %s.', coalesce(renter, 'The renter'), item)
                else format('%s asked to move their rental of %s to %s through %s.', coalesce(renter, 'The renter'), item,
                    public.short_date(new.new_start_date), public.short_date(new.new_end_date)) end,
            '/home?open=requests');
    elsif new.status is distinct from old.status and new.status in ('accepted', 'declined') then
        perform public.add_notification(new.renter_id, new.owner_id, 'change_' || new.status,
            case when new.kind = 'cancel' then 'Cancellation ' else 'Date change ' end
                || case when new.status = 'accepted' then 'approved' else 'declined' end,
            format('%s %s your request to %s %s.', coalesce(owner, 'The owner'),
                case when new.status = 'accepted' then 'approved' else 'declined' end,
                case when new.kind = 'cancel' then 'cancel your rental of' else 'change the dates of' end, item),
            '/home?open=rentals');
    end if;
    return new;
end;
$$;

drop trigger if exists notify_booking_change_activity_after_write on public.booking_change_requests;
create trigger notify_booking_change_activity_after_write
after insert or update on public.booking_change_requests
for each row execute function public.notify_booking_change_activity();

-- New chat messages: one notification per chat, updated with the latest message until it is read.
create or replace function public.notify_message_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    chat public.conversations%rowtype;
    recipient uuid;
    sender text;
    chat_link text;
    preview text;
begin
    select * into chat from public.conversations where id = new.conversation_id;
    if not found then
        return new;
    end if;
    recipient := case when new.sender_id = chat.owner_id then chat.renter_id else chat.owner_id end;
    if exists (select 1 from public.notification_preferences where user_id = recipient and not activity) then
        return new;
    end if;
    select display_name into sender from public.profiles where id = new.sender_id;
    chat_link := '/home?open=chat&conversation=' || chat.id::text;
    preview := coalesce(sender, 'A member') || ': '
        || case when btrim(new.body) = '' then 'sent a photo' else left(btrim(new.body), 140) end;
    update public.notifications
    set body = preview, created_at = now(), actor_id = new.sender_id
    where user_id = recipient and kind = 'message' and link = chat_link and read_at is null;
    if not found then
        perform public.add_notification(recipient, new.sender_id, 'message', 'New message', preview, chat_link);
    end if;
    return new;
end;
$$;

drop trigger if exists notify_message_activity_after_insert on public.messages;
create trigger notify_message_activity_after_insert
after insert on public.messages
for each row execute function public.notify_message_activity();

-- An admin approves, declines or removes a listing.
create or replace function public.notify_listing_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if new.approval_status is not distinct from old.approval_status or new.approval_status = 'pending' then
        return new;
    end if;
    perform public.add_notification(new.owner_id, null, 'listing_' || new.approval_status,
        case new.approval_status
            when 'approved' then 'Your listing is live'
            when 'rejected' then 'Your listing was not approved'
            else 'Your listing was removed' end,
        case new.approval_status
            when 'approved' then format('%s was approved and now appears in the marketplace.', new.name)
            else format('%s: %s', new.name, coalesce(nullif(new.approval_note, ''), 'It does not follow the RentHub listing rules.'))
                || case when new.approval_status = 'rejected' then ' Edit the listing to send it for review again.' else '' end
        end,
        '/viewlisting');
    return new;
end;
$$;

drop trigger if exists notify_listing_review_after_update on public.listings;
create trigger notify_listing_review_after_update
after update of approval_status on public.listings
for each row execute function public.notify_listing_review();

-- Identity verification approved or declined by an admin.
create or replace function public.notify_identity_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if new.status is not distinct from old.status or new.status = 'pending' then
        return new;
    end if;
    perform public.add_notification(new.user_id, null, 'identity_' || new.status,
        case when new.status = 'verified' then 'Your identity is verified' else 'Identity verification declined' end,
        case when new.status = 'verified'
            then 'Your profile now shows the verified badge.'
            else coalesce(nullif(new.review_note, ''), 'Your ID could not be verified.') || ' You can submit it again from your profile.' end,
        '/profile');
    return new;
end;
$$;

drop trigger if exists notify_identity_review_after_update on public.identity_verifications;
create trigger notify_identity_review_after_update
after update of status on public.identity_verifications
for each row execute function public.notify_identity_review();

-- Business name approved, declined or taken back by an admin.
create or replace function public.notify_business_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if new.status is not distinct from old.status or new.status = 'pending' then
        return new;
    end if;
    perform public.add_notification(new.user_id, null, 'business_' || new.status,
        case when new.status = 'verified' then 'Your business name is approved'
            when old.status = 'verified' then 'Your business name was removed'
            else 'Business name declined' end,
        case when new.status = 'verified'
            then format('Other members now see "%s" instead of your name.', new.business_name)
            else coalesce(nullif(new.review_note, ''), 'Your documents did not prove this business name.') || ' You can submit it again from your profile.' end,
        '/profile');
    return new;
end;
$$;

drop trigger if exists notify_business_review_after_update on public.business_verifications;
create trigger notify_business_review_after_update
after update of status on public.business_verifications
for each row execute function public.notify_business_review();

-- ---------------------------------------------------------------- Admin functions (admin.html uses these)

create or replace function public.require_admin()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    if not public.is_admin() then
        raise exception 'Only RentHub admins can do this.';
    end if;
end;
$$;

revoke all on function public.require_admin() from public, anon;
grant execute on function public.require_admin() to authenticated;

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (select 1 from public.app_admins where user_id = (select auth.uid()) and role = 'super_admin');
$$;

revoke all on function public.is_super_admin() from public, anon;
grant execute on function public.is_super_admin() to authenticated;

-- Every account with what the admin needs to manage it.
-- Dropped first: its columns changed, which "create or replace" does not allow.
drop function if exists public.admin_list_accounts();
create or replace function public.admin_list_accounts()
returns table (
    id uuid,
    display_name text,
    email text,
    username text,
    created_at timestamptz,
    last_sign_in_at timestamptz,
    verification_status text,
    two_step text,
    locked boolean,
    banned boolean,
    moderation_reason text,
    listing_count bigint,
    open_report_count bigint,
    is_admin boolean,
    admin_role text,
    personal_name text -- the person behind a business name
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
    perform public.require_admin();
    return query
    select
        u.id,
        coalesce(p.display_name, ''),
        coalesce(u.email, '')::text,
        ad.username,
        u.created_at,
        u.last_sign_in_at,
        coalesce(iv.status, 'none'),
        case
            when exists (select 1 from auth.mfa_factors f where f.user_id = u.id and f.status = 'verified') then 'on'
            when exists (select 1 from public.disabled_mfa_factors d where d.user_id = u.id) then 'off'
            else 'none'
        end,
        coalesce(m.locked, false),
        coalesce(m.banned, false),
        coalesce(m.reason, ''),
        (select count(*) from public.listings l where l.owner_id = u.id),
        (select count(*) from public.reports r where r.reported_user_id = u.id and r.status = 'open'),
        exists (select 1 from public.app_admins a where a.user_id = u.id),
        coalesce((select a.role from public.app_admins a where a.user_id = u.id), ''),
        case when p.business_name is not null then coalesce(bv.personal_name, '') else '' end
    from auth.users u
    left join public.profiles p on p.id = u.id
    left join public.account_details ad on ad.user_id = u.id
    left join public.identity_verifications iv on iv.user_id = u.id
    left join public.business_verifications bv on bv.user_id = u.id
    left join public.account_moderation m on m.user_id = u.id
    order by u.created_at desc;
end;
$$;

revoke all on function public.admin_list_accounts() from public, anon;
grant execute on function public.admin_list_accounts() to authenticated;

-- Members an admin may act on: not admins (including the admin themself).
create or replace function public.require_manageable_member(p_user_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    perform public.require_admin();
    if not exists (select 1 from auth.users where id = p_user_id) then
        raise exception 'That account no longer exists.';
    end if;
    if exists (select 1 from public.app_admins where user_id = p_user_id) then
        raise exception 'Admin accounts can''t be changed here. The super admin has to remove their admin access first.';
    end if;
end;
$$;

revoke all on function public.require_manageable_member(uuid) from public, anon, authenticated;

-- lock / unlock / ban / unban. Locked members can only look around; banned members can't sign in.
create or replace function public.admin_moderate_account(p_user_id uuid, p_action text, p_reason text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    state public.account_moderation%rowtype;
begin
    perform public.require_manageable_member(p_user_id);
    if p_action not in ('lock', 'unlock', 'ban', 'unban') then
        raise exception 'Choose lock, unlock, ban or unban.';
    end if;
    insert into public.account_moderation (user_id) values (p_user_id) on conflict (user_id) do nothing;
    update public.account_moderation
    set locked = case p_action when 'lock' then true when 'unlock' then false else locked end,
        banned = case p_action when 'ban' then true when 'unban' then false else banned end,
        reason = case when p_action in ('lock', 'ban') then left(coalesce(btrim(p_reason), ''), 500) else reason end,
        updated_at = now(),
        updated_by = (select auth.uid())
    where user_id = p_user_id
    returning * into state;

    update auth.users
    set banned_until = case when state.banned then timestamptz '2999-12-31' else null end
    where id = p_user_id;
    if state.banned then
        delete from auth.sessions where user_id = p_user_id;
    end if;
end;
$$;

revoke all on function public.admin_moderate_account(uuid, text, text) from public, anon;
grant execute on function public.admin_moderate_account(uuid, text, text) to authenticated;

-- Makes a member a co-admin, or takes it back. Only the super admin can do this.
create or replace function public.admin_set_co_admin(p_user_id uuid, p_on boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if not public.is_super_admin() or not public.two_step_satisfied() then
        raise exception 'Only the super admin can add or remove admins.';
    end if;
    if p_on is null then
        raise exception 'Choose add or remove.';
    end if;
    if not exists (select 1 from auth.users where id = p_user_id) then
        raise exception 'That account no longer exists.';
    end if;
    if exists (select 1 from public.app_admins where user_id = p_user_id and role = 'super_admin') then
        raise exception 'The super admin can''t be changed here.';
    end if;
    if p_on then
        if exists (select 1 from public.account_moderation where user_id = p_user_id and (locked or banned)) then
            raise exception 'Unlock or unban this account before making it an admin.';
        end if;
        insert into public.app_admins (user_id, role, added_by)
        values (p_user_id, 'co_admin', (select auth.uid()))
        on conflict (user_id) do nothing;
        if found then
            perform public.add_notification(p_user_id, null, 'co_admin_on', 'You are now a RentHub admin',
                'You can review listings, IDs and reports, and manage accounts.', '/admin');
        end if;
    else
        delete from public.app_admins where user_id = p_user_id and role = 'co_admin';
        if found then
            perform public.add_notification(p_user_id, null, 'co_admin_off', 'Your admin access was removed',
                'You can still use RentHub as a member.', '/home');
        end if;
    end if;
end;
$$;

revoke all on function public.admin_set_co_admin(uuid, boolean) from public, anon;
grant execute on function public.admin_set_co_admin(uuid, boolean) to authenticated;

-- Deletes a member's login and everything tied to their profile.
create or replace function public.admin_delete_account(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    perform public.require_manageable_member(p_user_id);
    delete from auth.users where id = p_user_id;
end;
$$;

revoke all on function public.admin_delete_account(uuid) from public, anon;
grant execute on function public.admin_delete_account(uuid) to authenticated;

-- Turns a member's authenticator app off (kept aside) or back on (the same app is restored).
create or replace function public.admin_set_two_step(p_user_id uuid, p_on boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    perform public.require_manageable_member(p_user_id);
    if p_on then
        if not exists (select 1 from public.disabled_mfa_factors where user_id = p_user_id) then
            raise exception 'This member has no authenticator app to turn back on. They can set one up in Settings.';
        end if;
        insert into auth.mfa_factors
        select (jsonb_populate_record(null::auth.mfa_factors, d.factor)).*
        from public.disabled_mfa_factors d
        where d.user_id = p_user_id
        on conflict do nothing;
        delete from public.disabled_mfa_factors where user_id = p_user_id;
        perform public.add_notification(p_user_id, null, 'two_step_on', 'Two-step login turned back on',
            'A RentHub admin turned your authenticator app back on. Sign-ins need its code again.', '/home?open=settings');
    else
        insert into public.disabled_mfa_factors (factor_id, user_id, factor, disabled_by)
        select f.id, f.user_id, to_jsonb(f), (select auth.uid())
        from auth.mfa_factors f
        where f.user_id = p_user_id and f.status = 'verified'
        on conflict (factor_id) do update set factor = excluded.factor, disabled_at = now(), disabled_by = excluded.disabled_by;
        if not found then
            raise exception 'This member has not set up an authenticator app.';
        end if;
        delete from auth.mfa_factors where user_id = p_user_id;
        perform public.add_notification(p_user_id, null, 'two_step_off', 'Two-step login turned off',
            'A RentHub admin turned off your authenticator app. Contact RentHub if you did not ask for this.', '/home?open=settings');
    end if;
end;
$$;

revoke all on function public.admin_set_two_step(uuid, boolean) from public, anon;
grant execute on function public.admin_set_two_step(uuid, boolean) to authenticated;

-- Approve, decline or remove a listing. A note is required to decline or remove.
create or replace function public.admin_review_listing(p_listing_id uuid, p_status text, p_note text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    perform public.require_admin();
    if p_status not in ('approved', 'rejected', 'removed') then
        raise exception 'Choose approve, decline or remove.';
    end if;
    update public.listings
    set approval_status = p_status,
        approval_note = case when p_status = 'approved' then '' else left(coalesce(btrim(p_note), ''), 500) end,
        approval_reviewed_at = now()
    where id = p_listing_id;
    if not found then
        raise exception 'That listing no longer exists.';
    end if;
end;
$$;

revoke all on function public.admin_review_listing(uuid, text, text) from public, anon;
grant execute on function public.admin_review_listing(uuid, text, text) to authenticated;

-- Closes a report: dismiss it, remove the reported listing, or ban the reported member.
-- Removing or banning also closes the other open reports about the same listing or member.
create or replace function public.admin_resolve_report(p_report_id uuid, p_action text, p_note text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    report public.reports%rowtype;
    note text := left(coalesce(btrim(p_note), ''), 500);
    closed record;
    outcome text;
begin
    perform public.require_admin();
    if p_action not in ('dismiss', 'remove_listing', 'ban_user') then
        raise exception 'Choose dismiss, remove listing or ban account.';
    end if;
    select * into report from public.reports where id = p_report_id for update;
    if not found then
        raise exception 'That report no longer exists.';
    end if;
    if report.status <> 'open' then
        raise exception 'This report was already handled.';
    end if;

    if p_action = 'remove_listing' then
        if report.listing_id is null then
            raise exception 'The reported listing no longer exists.';
        end if;
        perform public.admin_review_listing(report.listing_id, 'removed',
            coalesce(nullif(note, ''), 'Removed after a member report.'));
        outcome := 'The listing was removed.';
    elsif p_action = 'ban_user' then
        if report.reported_user_id is null then
            raise exception 'The reported member no longer exists.';
        end if;
        perform public.admin_moderate_account(report.reported_user_id, 'ban',
            coalesce(nullif(note, ''), 'Banned after a member report.'));
        outcome := 'The account was banned.';
    else
        outcome := 'We reviewed it and did not find a rule violation.';
    end if;

    for closed in
        update public.reports
        set status = case when p_action = 'dismiss' then 'dismissed' else 'actioned' end,
            action = case p_action when 'dismiss' then 'dismissed' when 'remove_listing' then 'listing_removed' else 'account_banned' end,
            admin_note = note,
            resolved_at = now(),
            resolved_by = (select auth.uid())
        where id = report.id
            or (status = 'open' and p_action = 'remove_listing' and listing_id = report.listing_id)
            or (status = 'open' and p_action = 'ban_user' and reported_user_id = report.reported_user_id)
        returning reporter_id, target_type, listing_name
    loop
        perform public.add_notification(closed.reporter_id, null, 'report_resolved', 'Your report was reviewed',
            case when closed.target_type = 'listing' and closed.listing_name <> ''
                then format('Report about %s: %s', closed.listing_name, outcome)
                else 'Report about a member: ' || outcome end,
            '');
    end loop;
end;
$$;

revoke all on function public.admin_resolve_report(uuid, text, text) from public, anon;
grant execute on function public.admin_resolve_report(uuid, text, text) to authenticated;

-- Admins see every member's profile photo and signature next to their ID.
drop policy if exists "Admins can view profile documents" on public.profile_documents;
create policy "Admins can view profile documents"
on public.profile_documents for select to authenticated
using ((select public.is_admin()));

drop policy if exists "Admins can view profile document files" on storage.objects;
create policy "Admins can view profile document files"
on storage.objects for select to authenticated
using (bucket_id = 'profile-documents' and (select public.is_admin()));


-- Admins can read lock/ban states, so the admin dashboard gets live updates about them.
grant select on public.account_moderation to authenticated;
drop policy if exists "Admins can view account moderation" on public.account_moderation;
create policy "Admins can view account moderation"
on public.account_moderation for select to authenticated
using ((select public.is_admin()));

-- Members can read their own lock state, so a lock or unlock reaches their open pages live.
drop policy if exists "Members can view their own moderation state" on public.account_moderation;
create policy "Members can view their own moderation state"
on public.account_moderation for select to authenticated
using (user_id = (select auth.uid()));

-- Live updates: the notification bell, the member's ID status and the admin dashboard
-- (new members, ID submissions, reports, locks and bans) update without reloading.
do $$
declare
    realtime_table text;
begin
    if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
        return;
    end if;
    foreach realtime_table in array array['notifications', 'reports', 'identity_verifications', 'business_verifications', 'profiles', 'account_moderation'] loop
        if not exists (
            select 1 from pg_publication_tables
            where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = realtime_table
        ) then
            execute format('alter publication supabase_realtime add table public.%I', realtime_table);
        end if;
    end loop;
end;
$$;


-- Locked accounts: signed in, but every change they try is refused with "Your account is locked."
-- A trigger on each table catches direct changes and the ones made through functions alike.
-- Locks made before locked members could sign in: let them sign in again.
update auth.users
set banned_until = null
where id in (select user_id from public.account_moderation where locked and not banned);

create or replace function public.is_account_locked(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (select 1 from public.account_moderation where user_id = p_user_id and locked);
$$;

revoke all on function public.is_account_locked(uuid) from public, anon, authenticated;

-- The pages ask this to show the "Your account is locked" pop-up before an action.
create or replace function public.my_account_locked()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select public.is_account_locked((select auth.uid()));
$$;

revoke all on function public.my_account_locked() from public, anon;
grant execute on function public.my_account_locked() to authenticated;

create or replace function public.block_locked_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if (select auth.uid()) is not null and public.is_account_locked((select auth.uid())) then
        raise exception 'Your account is locked.' using errcode = 'P0001', hint = 'account_locked';
    end if;
    -- A banned member's old session can live for up to an hour after the ban: refuse it too.
    if (select auth.uid()) is not null and public.is_account_banned((select auth.uid())) then
        raise exception 'Your account was banned.' using errcode = 'P0001', hint = 'account_banned';
    end if;
    return coalesce(new, old);
end;
$$;

do $$
declare
    t record;
begin
    for t in
        select tablename from pg_tables
        where schemaname = 'public'
            and tablename not in ('notifications', 'notification_preferences', 'account_moderation',
                                  'disabled_mfa_factors', 'app_admins', 'contact_change_requests')
    loop
        execute format('drop trigger if exists block_locked_account_before_write on public.%I', t.tablename);
        execute format(
            'create trigger block_locked_account_before_write before insert or update or delete on public.%I '
            'for each row execute function public.block_locked_account()', t.tablename);
    end loop;
end;
$$;

-- Uploads (listing photos, ID photos, profile photo, chat photos) are refused too.
drop policy if exists "Locked accounts can't upload" on storage.objects;
create policy "Locked accounts can't upload"
on storage.objects as restrictive for insert to authenticated
with check (not (select public.my_account_locked()));
drop policy if exists "Locked accounts can't change files" on storage.objects;
create policy "Locked accounts can't change files"
on storage.objects as restrictive for update to authenticated
using (not (select public.my_account_locked()));
drop policy if exists "Locked accounts can't remove files" on storage.objects;
create policy "Locked accounts can't remove files"
on storage.objects as restrictive for delete to authenticated
using (not (select public.my_account_locked()));

-- Live updates everywhere: the member's own details, settings and photos reach their open pages at once.
do $$
declare
    realtime_table text;
begin
    if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
        return;
    end if;
    foreach realtime_table in array array['profile_documents', 'account_details', 'notification_preferences', 'conversation_settings'] loop
        if not exists (
            select 1 from pg_publication_tables
            where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = realtime_table
        ) then
            execute format('alter publication supabase_realtime add table public.%I', realtime_table);
        end if;
    end loop;
end;
$$;

-- When a listing is hidden (declined, removed, deleted) or its owner banned, visitors can no longer read
-- the row, so the normal live update never reaches them. This sends a public "listings changed" signal
-- (no private data, only the listing id) so open marketplace and profile pages refresh right away.
create or replace function public.signal_listings_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    payload jsonb;
    row_data jsonb;
begin
    if tg_op = 'DELETE' then
        row_data := to_jsonb(old);
    else
        row_data := to_jsonb(new);
    end if;
    if tg_table_name = 'listings' then
        if tg_op = 'UPDATE' and new.approval_status is not distinct from old.approval_status then
            return null;
        end if;
        payload := jsonb_build_object('listing_id', row_data ->> 'id', 'owner_id', row_data ->> 'owner_id');
    else
        if tg_op = 'UPDATE' and new.banned is not distinct from old.banned then
            return null;
        end if;
        payload := jsonb_build_object('owner_id', row_data ->> 'user_id');
    end if;
    begin
        perform realtime.send(payload, 'listings_changed', 'renthub-public', false);
    exception when others then
        null; -- Broadcast not available on this project: pages still catch up on their next check.
    end;
    return null;
end;
$$;

revoke all on function public.signal_listings_changed() from public, anon, authenticated;

drop trigger if exists signal_listings_changed on public.listings;
create trigger signal_listings_changed
after update or delete on public.listings
for each row execute function public.signal_listings_changed();

drop trigger if exists signal_listings_changed on public.account_moderation;
create trigger signal_listings_changed
after insert or update or delete on public.account_moderation
for each row execute function public.signal_listings_changed();


-- Admin alerts: every RentHub admin gets a notification and an email when there is something to review:
-- a listing waiting for approval, an ID verification, or a report. The email is sent by the
-- notification-emails Edge Function (the submitter's page calls it right after submitting).
create or replace function public.notify_admins(p_actor uuid, p_kind text, p_title text, p_body text, p_link text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    insert into public.notifications (user_id, actor_id, kind, title, body, link, show_in_app, email_status)
    select a.user_id, p_actor, p_kind, left(p_title, 200), left(coalesce(p_body, ''), 1000), coalesce(p_link, ''), true, 'queued'
    from public.app_admins a
    where a.user_id is distinct from p_actor
      and exists (select 1 from auth.users u where u.id = a.user_id);
end;
$$;

revoke all on function public.notify_admins(uuid, text, text, text, text) from public, anon, authenticated;

-- A listing posted, or a declined one edited and sent back for review.
create or replace function public.alert_admins_listing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    owner_name text;
    action text := 'posted';
begin
    if new.approval_status <> 'pending' then
        return new;
    end if;
    if tg_op = 'UPDATE' then
        if old.approval_status = 'pending' then
            return new;
        end if;
        action := format('resubmitted (it was %s)', case when old.approval_status = 'removed' then 'removed' else 'declined' end);
    end if;
    select display_name into owner_name from public.profiles where id = new.owner_id;
    perform public.notify_admins(new.owner_id, 'admin_listing',
        case when tg_op = 'INSERT' then 'New listing to review' else 'Listing resubmitted for review' end,
        format('%s %s "%s" (%s, %s per %s). Approve or decline it in the admin dashboard.',
            coalesce(owner_name, 'A member'), action,
            new.name, new.category, public.peso(new.price_php), new.rate_unit),
        '/admin/listings');
    return new;
end;
$$;

drop trigger if exists alert_admins_listing on public.listings;
create trigger alert_admins_listing
after insert or update of approval_status on public.listings
for each row execute function public.alert_admins_listing();

-- An ID verification submitted, or submitted again.
create or replace function public.alert_admins_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if new.status <> 'pending' or (tg_op = 'UPDATE' and old.status = 'pending' and new.submitted_at is not distinct from old.submitted_at) then
        return new;
    end if;
    perform public.notify_admins(new.user_id, 'admin_identity', 'New ID verification',
        format('%s submitted their ID (%s) for verification. Compare it with their details in the admin dashboard.',
            coalesce(nullif(btrim(concat_ws(' ', new.first_name, new.last_name)), ''), 'A member'),
            replace(coalesce(new.id_type, 'ID'), '_', ' ')),
        '/admin/ids');
    return new;
end;
$$;

drop trigger if exists alert_admins_identity on public.identity_verifications;
create trigger alert_admins_identity
after insert or update on public.identity_verifications
for each row execute function public.alert_admins_identity();

-- A business name submitted, or submitted again.
create or replace function public.alert_admins_business()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    member text;
begin
    if new.status <> 'pending' or (tg_op = 'UPDATE' and new.submitted_at is not distinct from old.submitted_at) then
        return new;
    end if;
    select display_name into member from public.profiles where id = new.user_id;
    perform public.notify_admins(new.user_id, 'admin_business', 'New business name to review',
        format('%s wants to be shown as "%s" (%s). Check the documents in the admin dashboard.',
            coalesce(member, 'A member'), new.business_name, new.document_type),
        '/admin/businesses');
    return new;
end;
$$;

drop trigger if exists alert_admins_business on public.business_verifications;
create trigger alert_admins_business
after insert or update on public.business_verifications
for each row execute function public.alert_admins_business();

-- A listing or a member reported.
create or replace function public.alert_admins_report()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    reporter_name text;
    target text;
begin
    select display_name into reporter_name from public.profiles where id = new.reporter_id;
    if new.target_type = 'listing' then
        target := format('the listing "%s"', coalesce(nullif(new.listing_name, ''), 'a listing'));
    else
        select format('the member %s', coalesce(display_name, 'a member')) into target from public.profiles where id = new.reported_user_id;
        target := coalesce(target, 'a member');
    end if;
    perform public.notify_admins(new.reporter_id, 'admin_report', 'New report',
        format('%s reported %s: %s%s', coalesce(reporter_name, 'A member'), target, replace(new.reason, '_', ' '),
            case when btrim(new.details) <> '' then format(' – "%s"', left(btrim(new.details), 200)) else '.' end),
        '/admin/reports');
    return new;
end;
$$;

drop trigger if exists alert_admins_report on public.reports;
create trigger alert_admins_report
after insert on public.reports
for each row execute function public.alert_admins_report();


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

-- Banned accounts: no access at all. A ban ends their sign-ins, but a page that is already open keeps a
-- working access token for up to an hour, so the database refuses that token everywhere: they can't read or
-- change any table, or view, upload or remove any file. The only thing left readable is their own row in
-- account_moderation, which is how an open page learns about the ban right away and signs itself out.
do $$
declare
    t record;
begin
    for t in select tablename from pg_tables where schemaname = 'public' and tablename <> 'account_moderation' loop
        execute format('drop policy if exists "Banned accounts have no access" on public.%I', t.tablename);
        execute format(
            'create policy "Banned accounts have no access" on public.%I as restrictive for all to authenticated '
            'using (not (select public.is_account_banned((select auth.uid())))) '
            'with check (not (select public.is_account_banned((select auth.uid()))))',
            t.tablename);
    end loop;
end;
$$;

drop policy if exists "Banned accounts have no access" on storage.objects;
create policy "Banned accounts have no access"
on storage.objects as restrictive for all to authenticated
using (not (select public.is_account_banned((select auth.uid()))))
with check (not (select public.is_account_banned((select auth.uid()))));

-- End the sign-ins of every account that is already banned.
delete from auth.sessions
where user_id in (select user_id from public.account_moderation where banned);

notify pgrst, 'reload schema';
