// Rental categories, rate units and the category-specific fields, shared by both listing forms
// ("List an Item" on /home, add/edit listing on /viewlisting), the listing details, the cart and the admin review.
//   const fields = new rentHubRental.RentalFields(form, { prefix, category, rateUnit, deposit });
//   fields.reset();  fields.load(listing);  fields.values();   // values() throws an Error with a clear message
// Category-specific answers are saved as one JSON object in listings.specifications, e.g.
//   { "transmission": "Automatic", "seating_capacity": 5 }
// To add a field or a category, change the lists below (a new category also goes in supabase-schema.sql).
(function () {
    // Most to least rented.
    const CATEGORIES = [
        { name: 'Property Rentals & Spaces', icon: 'building-2' },
        { name: 'Vehicles & Mobility', icon: 'car-front' },
        { name: 'Event & Party Supplies', icon: 'party-popper' },
        { name: 'Electronics, Cameras & AV', icon: 'camera' },
        { name: 'Tools & Home Improvement', icon: 'hammer' },
        { name: 'Home Goods & Appliances', icon: 'house' },
        { name: 'Outdoor & Sporting Goods', icon: 'tent-tree' },
        { name: 'Apparel & Costumes', icon: 'shirt' },
        { name: 'Musical Instruments & Studio Gear', icon: 'music-2' },
        { name: 'Family & Baby Gear', icon: 'baby' },
        { name: 'Office & Commercial Equipment', icon: 'printer' },
        { name: 'Medical & Mobility Aids', icon: 'heart-pulse' }
    ];
    // Names used before the rental-focused list (supabase-schema.sql renames them in the database).
    const OLD_CATEGORIES = {
        'Real Estate & Spaces': 'Property Rentals & Spaces',
        'Electronics & Tech': 'Electronics, Cameras & AV',
        'Tools & Heavy Equipment': 'Tools & Home Improvement',
        'Home & Appliances': 'Home Goods & Appliances',
        'Outdoor & Recreation': 'Outdoor & Sporting Goods',
        'Apparel & Accessories': 'Apparel & Costumes'
    };
    const categoryName = name => OLD_CATEGORIES[name] || name;

    const UNITS = {
        hour: { label: 'Per Hour', one: 'hour', many: 'hours', perDay: 24 },
        day: { label: 'Per Day', one: 'day', many: 'days', perDay: 1 },
        week: { label: 'Per Week', one: 'week', many: 'weeks', perDay: 1 / 7 },
        month: { label: 'Per Month', one: 'month', many: 'months', perDay: 1 / 30 }
    };
    const unitOf = key => UNITS[key] || UNITS.day;
    const countUnits = (count, key) => `${count} ${count === 1 ? unitOf(key).one : unitOf(key).many}`;

    const HANDOVERS = { pickup: 'Pickup Only', delivery: 'Delivery Available', meetup: 'Meet-up' };
    // Properties can't be picked up or delivered. They have a check-in method, and one listing is one property.
    const PROPERTY = 'Property Rentals & Spaces';
    const CHECK_INS = {
        in_person: 'In-Person Key Handover',
        self_checkin: 'Self Check-in (Lockbox / Smart Lock)',
        caretaker: 'Caretaker / Receptionist Check-in'
    };
    const isProperty = category => categoryName(category) === PROPERTY;
    const isCheckIn = handover => Object.values(CHECK_INS).includes(handover); // a booking's handover
    const REQUIREMENTS = ['2 Valid IDs Required', 'Signed Rental Agreement', 'Proof of Billing', 'Security Deposit Required'];

    const text = (key, label, example) => ({ key, label, type: 'text', example });
    const number = (key, label, options = {}) => ({ key, label, type: 'number', ...options });
    const choice = (key, label, options) => ({ key, label, type: 'select', options });
    const fee = (key, label, showWhen, hint) => ({ key, label, type: 'money', showWhen, hint });

    const SPECIFICATIONS = {
        'Property Rentals & Spaces': [
            choice('space_type', 'Space Type', ['Condo', 'House', 'Studio', 'Event Hall', 'Parking Space', 'Commercial']),
            number('floor_area_sqm', 'Floor Area (sqm)', { decimals: true }),
            number('max_capacity_pax', 'Max Capacity (pax)', { min: 1 }),
            number('bedrooms', 'Bedrooms'),
            number('bathrooms', 'Bathrooms'),
            { key: 'included_utilities', label: 'Included Utilities', type: 'checks', options: ['Wi-Fi', 'Aircon', 'Electricity', 'Water'] }
        ],
        'Vehicles & Mobility': [
            choice('transmission', 'Transmission', ['Automatic', 'Manual', 'N/A']),
            choice('fuel_type', 'Fuel Type', ['Gasoline', 'Diesel', 'Electric', 'Hybrid']),
            choice('driver_option', 'Driver Option', ['Self-Drive', 'With Driver', 'Both']),
            number('seating_capacity', 'Seating Capacity', { min: 1 }),
            choice('number_coding_day', 'Number Coding Day', ['None', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']),
            number('daily_mileage_limit_km', 'Daily Mileage Limit (km)', { decimals: true })
        ],
        'Event & Party Supplies': [
            text('dimensions', 'Dimensions / Size', '10x10 ft tent, 6-ft table'),
            choice('setup_teardown_service', 'Setup & Teardown Service', ['Not Included', 'Included in Price', 'Extra Fee']),
            fee('setup_fee_php', 'Setup Fee', { key: 'setup_teardown_service', is: 'Extra Fee' }, 'Added once per booking when the renter asks for it.')
        ],
        'Electronics, Cameras & AV': [
            text('brand_model', 'Brand & Exact Model', 'Canon EOS R50'),
            text('battery_storage_specs', 'Battery / Storage Specs', '2x batteries, 128GB SD card'),
            choice('power_requirement', 'Power Requirement', ['Battery-Operated', '220V Outlet', 'Both'])
        ],
        'Tools & Home Improvement': [
            choice('power_source', 'Power Source', ['Cordless Battery', 'Corded 220V', 'Gas', 'Manual']),
            text('brand_power_rating', 'Brand & Power Rating', 'Bosch 18V / 1500W'),
            text('consumables_included', 'Consumables Included', 'Drill bits, cutting blades')
        ],
        'Home Goods & Appliances': [
            text('dimensions', 'Dimensions (L × W × H)', '60 × 55 × 85 cm'),
            text('wattage_voltage', 'Wattage / Voltage', '220V Inverter'),
            number('weight_kg', 'Weight (kg)', { decimals: true })
        ],
        'Outdoor & Sporting Goods': [
            text('size_capacity', 'Size / Capacity', '4-person tent, Medium frame'),
            text('weight_skill_rating', 'Weight / Skill Rating', 'Up to 100 kg, Beginner')
        ],
        'Apparel & Costumes': [
            choice('size', 'Size', ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', 'Free Size']),
            text('exact_measurements', 'Exact Measurements', 'Bust, Waist, Length'),
            choice('gender_fit', 'Gender / Fit', ['Women', 'Men', 'Unisex', 'Kids']),
            choice('cleaning_option', 'Cleaning / Dry-Clean Fee', ['Included', 'Separate Fee']),
            fee('cleaning_fee_php', 'Cleaning Fee', { key: 'cleaning_option', is: 'Separate Fee' }, 'Added once to every booking.')
        ],
        'Musical Instruments & Studio Gear': [
            text('brand_model', 'Brand & Model', 'Yamaha F310'),
            text('included_cables_stands', 'Included Cables / Stands', 'XLR cables, mic stand, power supply'),
            { key: 'sound_operator_available', label: 'Sound Operator Option', type: 'check', checkLabel: 'Sound engineer/operator available for extra fee' },
            fee('operator_fee_php', 'Operator Fee', { key: 'sound_operator_available', is: true }, 'Added once per booking when the renter asks for it.')
        ],
        'Family & Baby Gear': [
            text('recommended_age_weight', 'Recommended Age / Weight Range', '0–3 yrs, up to 15 kg'),
            text('sanitization_method', 'Sanitization Method', 'Steam-cleaned & UV sterilized')
        ],
        'Office & Commercial Equipment': [
            text('connectivity_specs', 'Connectivity / Specs', 'Wi-Fi, Bluetooth, Ink included'),
            text('dimensions', 'Dimensions', '45 × 40 × 30 cm')
        ],
        'Medical & Mobility Aids': [
            number('max_user_weight_kg', 'Max User Weight Capacity (kg)', { min: 1, decimals: true }),
            text('adjustable_dimensions', 'Adjustable Dimensions / Seat Width', '18-inch seat, height 85–95 cm'),
            { key: 'sanitation_confirmed', label: 'Sanitation Confirmation', type: 'check', checkLabel: 'Sanitized and disinfected prior to release' }
        ]
    };

    const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
    const toMoney = value => Math.round(Number(value) * 100) / 100;
    const pesos = amount => `₱${amount.toLocaleString('en-PH')}`;

    // ---------------------------------------------------------------- Database columns
    const COLUMNS = 'rate_unit, quantity, min_duration, max_duration, handover_option, delivery_fee_php, renter_requirements, specifications';
    const COLUMN_PATTERN = new RegExp(COLUMNS.split(', ').join('|'));
    // True when the database does not have these columns yet (supabase-schema.sql not run).
    const isMissingColumns = error => Boolean(error) && ['42703', 'PGRST204'].includes(error.code) && COLUMN_PATTERN.test(error.message || '');
    const withoutColumns = columns => columns.replace(`, ${COLUMNS}`, '');
    function explainError(message) {
        const outdated = (COLUMN_PATTERN.test(message) && /column|schema cache/i.test(message)) || /listings_(category|rental_terms)_check/.test(message);
        return outdated ? `${message} Run the latest supabase-schema.sql in Supabase to turn on the new categories and rental details.` : message;
    }

    // A listing row -> the same shape everywhere, with safe defaults for listings made before these fields.
    function fromListing(listing) {
        const specifications = listing.specifications;
        const property = isProperty(listing.category);
        const handovers = property ? CHECK_INS : HANDOVERS;
        return {
            rateUnit: UNITS[listing.rate_unit] ? listing.rate_unit : 'day',
            quantity: property ? 1 : Math.max(1, Number(listing.quantity) || 1),
            minDuration: Math.max(1, Number(listing.min_duration) || 1),
            maxDuration: Number(listing.max_duration) || null,
            handoverOption: handovers[listing.handover_option] ? listing.handover_option : property ? 'in_person' : null,
            deliveryFeePHP: property ? 0 : Number(listing.delivery_fee_php) || 0,
            requirements: (listing.renter_requirements || []).filter(item => REQUIREMENTS.includes(item)),
            specifications: specifications && typeof specifications === 'object' && !Array.isArray(specifications) ? specifications : {}
        };
    }

    // ---------------------------------------------------------------- Showing a listing
    // [{ key, label, value }] for the filled-in specifications. Values are plain text: escape them before use in HTML.
    function specificationEntries(category, specifications, formatMoney = pesos) {
        const answers = specifications || {};
        return (SPECIFICATIONS[categoryName(category)] || []).flatMap(field => {
            const answer = answers[field.key];
            if (answer === undefined || answer === null || answer === '' || answer === false) return [];
            if (field.showWhen && answers[field.showWhen.key] !== field.showWhen.is) return [];
            if (field.type === 'checks') return Array.isArray(answer) && answer.length ? [{ key: field.key, label: field.label, value: answer.map(String).join(', ') }] : [];
            if (field.type === 'check') return [{ key: field.key, label: field.label, value: field.checkLabel }];
            if (field.type === 'money') return [{ key: field.key, label: field.label, value: formatMoney(Number(answer) || 0) }];
            return [{ key: field.key, label: field.label, value: String(answer) }];
        });
    }

    function durationText({ rateUnit, minDuration, maxDuration }) {
        if (maxDuration) return minDuration === maxDuration ? countUnits(minDuration, rateUnit) : `${minDuration}–${countUnits(maxDuration, rateUnit)}`;
        return minDuration > 1 ? `At least ${countUnits(minDuration, rateUnit)}` : 'No limit';
    }

    // [{ label, value }] for the rental terms every listing has.
    function termEntries(rental, formatMoney = pesos) {
        const checkIn = CHECK_INS[rental.handoverOption];
        const entries = [{ label: 'Rental Duration', value: durationText(rental) }];
        if (checkIn) {
            entries.push({ label: 'Check-in / Access Method', value: checkIn });
        } else {
            entries.unshift({ label: 'Quantity Available', value: String(rental.quantity) });
        }
        if (rental.handoverOption && !checkIn) {
            const deliveryFee = rental.handoverOption !== 'delivery' ? ''
                : rental.deliveryFeePHP > 0 ? ` (${formatMoney(rental.deliveryFeePHP)} delivery fee)` : ' (free delivery)';
            entries.push({ label: 'Handover / Delivery', value: `${HANDOVERS[rental.handoverOption]}${deliveryFee}` });
        }
        if (rental.requirements.length) entries.push({ label: 'Renter Requirements', value: rental.requirements.join(', ') });
        return entries;
    }

    // ---------------------------------------------------------------- Booking math (price_booking in the database does the same)
    // How many rate units a rental is billed for. A started hour, week or 30-day month counts as a whole one.
    function billedUnits(rateUnit, startDate, startTime, endDate, endTime) {
        if (rateUnit === 'hour') {
            const milliseconds = new Date(`${endDate}T${endTime || '00:00'}:00Z`) - new Date(`${startDate}T${startTime || '00:00'}:00Z`);
            return Math.max(1, Math.ceil(milliseconds / 3600000));
        }
        const days = Math.max(1, Math.round((new Date(`${endDate}T00:00:00Z`) - new Date(`${startDate}T00:00:00Z`)) / 86400000));
        if (rateUnit === 'week') return Math.ceil(days / 7);
        if (rateUnit === 'month') return Math.ceil(days / 30);
        return days;
    }

    // '' when the length is allowed, otherwise what is wrong with it.
    function durationProblem({ rateUnit, minDuration, maxDuration }, units) {
        if (units < minDuration) return `This listing must be rented for at least ${countUnits(minDuration, rateUnit)}.`;
        if (maxDuration && units > maxDuration) return `This listing can be rented for up to ${countUnits(maxDuration, rateUnit)}.`;
        return '';
    }

    // What the renter can choose when booking. Listings made before handover options keep the two old choices.
    function bookingHandovers(rental) {
        if (CHECK_INS[rental.handoverOption]) return [CHECK_INS[rental.handoverOption]];
        if (rental.handoverOption === 'pickup') return ['Pickup'];
        if (rental.handoverOption === 'meetup') return ['Meet-up'];
        if (rental.handoverOption === 'delivery') return ['Pickup', 'Delivery'];
        return ['Meetup / Pickup', 'Courier Delivery'];
    }
    const deliveryFeeFor = (rental, handover) => (rental.handoverOption === 'delivery' && handover === 'Delivery' ? rental.deliveryFeePHP : 0);
    const needsDeliveryAddress = handover => ['Delivery', 'Courier Delivery'].includes(handover);
    const needsMeetupLocation = handover => ['Meet-up', 'Meetup / Pickup'].includes(handover);

    // The extras a renter can add, by the key saved in booking_requests.selected_add_ons.
    const ADD_ONS = {
        setup: { label: 'Setup & Teardown Service', question: 'Include Setup & Teardown Service' },
        operator: { label: 'Sound Engineer / Operator', question: 'Request Sound Engineer / Operator' },
        cleaning: { label: 'Cleaning Fee' }
    };

    // What the booking form asks for this listing, from the owner's specifications.
    function bookingOptions(rental) {
        const answers = rental.specifications;
        const addOn = (key, included) => ({ key, ...ADD_ONS[key], feePHP: Math.max(0, Number(answers[`${key}_fee_php`]) || 0), included });
        const addOns = [];
        if (answers.setup_teardown_service === 'Extra Fee') addOns.push(addOn('setup', false));
        if (answers.sound_operator_available === true) addOns.push(addOn('operator', false));
        if (answers.cleaning_option === 'Separate Fee') addOns.push(addOn('cleaning', true)); // the renter cannot leave it out
        return {
            addOns,
            choosesDriver: answers.driver_option === 'Both',
            codingDay: answers.number_coding_day && answers.number_coding_day !== 'None' ? answers.number_coding_day : null,
            mileageLimitKm: Number(answers.daily_mileage_limit_km) || null,
            maxCapacityPax: Number(answers.max_capacity_pax) || null
        };
    }

    // The price breakdown. addOnKeys are the optional extras the renter ticked. The deposit is per item.
    function bookingPrice({ pricePHP, depositPHP, serviceFeePct, rental }, { units, quantity, handover, addOnKeys }) {
        const addOns = bookingOptions(rental).addOns.filter(({ key, included }) => included || addOnKeys.includes(key));
        const subtotal = pricePHP * units * quantity;
        const serviceFee = subtotal * serviceFeePct / 100;
        const deposit = depositPHP * quantity;
        const deliveryFee = deliveryFeeFor(rental, handover);
        const total = toMoney(subtotal + serviceFee + deposit + deliveryFee + addOns.reduce((sum, { feePHP }) => sum + feePHP, 0));
        return { addOns, subtotal, serviceFee, deposit, deliveryFee, total };
    }

    // The renter's choices saved with a booking (supabase-schema.sql).
    const BOOKING_COLUMNS = 'quantity, delivery_address, meetup_location, driver_preference, guests, selected_add_ons, add_ons_php, renter_note, agreed_requirements';
    const BOOKING_COLUMN_PATTERN = new RegExp(BOOKING_COLUMNS.split(', ').join('|'));
    const isMissingBookingColumns = error => Boolean(error) && ['42703', 'PGRST204'].includes(error.code) && BOOKING_COLUMN_PATTERN.test(error.message || '');

    // [{ label, value }] of those choices, for the owner's and the renter's booking cards.
    function bookingEntries(booking, formatMoney = pesos) {
        const addOns = (booking.selected_add_ons || []).map(key => ADD_ONS[key]?.label || key);
        return [
            { label: 'Quantity', value: booking.quantity > 1 ? String(booking.quantity) : '' },
            { label: isCheckIn(booking.handover) ? 'Check-in Method' : 'Handover', value: booking.handover },
            { label: 'Delivery Address', value: booking.delivery_address },
            { label: 'Preferred Meet-up Location', value: booking.meetup_location },
            { label: 'Driver Preference', value: booking.driver_preference },
            { label: 'Number of Guests / Pax', value: booking.guests ? String(booking.guests) : '' },
            { label: 'Add-ons', value: addOns.length ? `${addOns.join(', ')} (${formatMoney(Number(booking.add_ons_php) || 0)})` : '' },
            { label: 'Agreed to provide', value: (booking.agreed_requirements || []).join(', ') },
            { label: 'Message / Purpose of Rental', value: booking.renter_note }
        ].filter(({ value }) => value);
    }

    // ---------------------------------------------------------------- The form fields
    const INPUT = 'min-h-11 w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-sm focus:border-brand-500 outline-none';
    const LABEL = 'block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5';
    const HINT = 'mt-1 text-xs text-slate-500';
    const checkbox = (id, name, value, label) => `
        <label for="${id}" class="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
            <input type="checkbox" id="${id}" name="${name}" value="${escapeHTML(value)}" class="h-4 w-4 shrink-0 accent-brand-600"><span>${escapeHTML(label)}</span>
        </label>`;

    const PROPERTY_WORDING = {
        name: { label: 'Property or Space Title *', placeholder: 'e.g., 2-Bedroom Modern House in Bulacan' },
        location: { label: 'Property / Venue Address *', placeholder: 'e.g., Poblacion, Pulilan, Bulacan' }
    };

    class RentalFields {
        // form has empty elements marked data-rental="terms", "handover", "requirements" and "specifications".
        constructor(form, { prefix, category, rateUnit, deposit }) {
            this.prefix = prefix;
            this.category = category;
            this.rateUnit = rateUnit;
            this.deposit = deposit;
            this.slot = name => form.querySelector(`[data-rental="${name}"]`);
            this.input = key => document.getElementById(`${prefix}-${key}`);
            category.innerHTML = CATEGORIES.map(({ name }) => `<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`).join('');
            rateUnit.innerHTML = Object.entries(UNITS).map(([key, unit]) => `<option value="${key}">${unit.label}</option>`).join('');
            this.renderUniversalFields();
            // The wording for items; properties use PROPERTY_WORDING instead.
            this.itemWording = Object.fromEntries(Object.keys(PROPERTY_WORDING).map(key => [key, {
                label: this.label(key).textContent, placeholder: this.input(key).getAttribute('placeholder') || ''
            }]));
            this.reset();
            category.addEventListener('change', () => {
                this.updateCategory();
                this.renderSpecifications(); // a new category starts empty
            });
            rateUnit.addEventListener('change', () => this.updateUnit());
            this.input('handover').addEventListener('change', () => this.updateDeliveryFee());
            this.slot('specifications').addEventListener('change', () => this.updateConditionalFields());
        }

        label(key) {
            return document.querySelector(`label[for="${this.prefix}-${key}"]`);
        }

        // Properties and items ask for a different name, address and handover; properties have no quantity.
        updateCategory() {
            const property = isProperty(this.category.value);
            for (const [key, wording] of Object.entries(property ? PROPERTY_WORDING : this.itemWording)) {
                this.label(key).textContent = wording.label;
                this.input(key).placeholder = wording.placeholder;
            }
            const handovers = property ? CHECK_INS : HANDOVERS;
            const handover = this.input('handover');
            if (!handovers[handover.value]) {
                handover.innerHTML = Object.entries(handovers).map(([key, label]) => `<option value="${key}">${label}</option>`).join('');
            }
            this.label('handover').textContent = property ? 'Check-in / Access Method *' : 'Handover / Delivery Option *';
            const terms = this.slot('terms');
            if (property) this.input('quantity').value = 1;
            for (const element of terms.querySelectorAll('[data-rental-items-only]')) element.classList.toggle('hidden', property);
            terms.firstElementChild.classList.toggle('sm:grid-cols-3', !property);
            this.updateDeliveryFee();
        }

        renderUniversalFields() {
            const id = key => `${this.prefix}-${key}`;
            this.slot('terms').innerHTML = `
                <div class="grid grid-cols-2 items-end gap-4 sm:grid-cols-3">
                    <div data-rental-items-only class="col-span-2 sm:col-span-1">
                        <label for="${id('quantity')}" class="${LABEL}">Quantity Available *</label>
                        <input type="number" id="${id('quantity')}" required min="1" max="9999" step="1" value="1" inputmode="numeric" class="${INPUT}">
                    </div>
                    <div>
                        <label for="${id('min-duration')}" class="${LABEL}"><span>Minimum Duration</span> <span data-rental-unit></span></label>
                        <input type="number" id="${id('min-duration')}" min="1" max="9999" step="1" inputmode="numeric" placeholder="1" class="${INPUT}">
                    </div>
                    <div>
                        <label for="${id('max-duration')}" class="${LABEL}"><span>Maximum Duration</span> <span data-rental-unit></span></label>
                        <input type="number" id="${id('max-duration')}" min="1" max="9999" step="1" inputmode="numeric" placeholder="No limit" class="${INPUT}">
                    </div>
                </div>
                <p data-rental-items-only class="${HINT}">The rental rate and the security deposit are for one item. Renters can book several.</p>`;
            this.slot('handover').innerHTML = `
                <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                        <label for="${id('handover')}" class="${LABEL}">Handover / Delivery Option *</label>
                        <select id="${id('handover')}" required class="${INPUT}">
                            <!-- Filled by updateCategory -->
                        </select>
                    </div>
                    <div data-rental-delivery class="hidden">
                        <label for="${id('delivery-fee')}" class="${LABEL}">Delivery Fee (PHP ₱) *</label>
                        <input type="number" id="${id('delivery-fee')}" min="0" max="9999999" step="0.01" inputmode="decimal" placeholder="e.g., 150" class="${INPUT}">
                        <p class="${HINT}">Added to the total when the renter chooses delivery. Enter 0 for free delivery.</p>
                    </div>
                </div>`;
            this.slot('requirements').innerHTML = `
                <fieldset>
                    <legend class="${LABEL}">Renter Requirements</legend>
                    <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        ${REQUIREMENTS.map((label, index) => checkbox(id(`requirement-${index}`), id('requirements'), label, label)).join('')}
                    </div>
                </fieldset>`;
        }

        updateUnit() {
            for (const element of this.slot('terms').querySelectorAll('[data-rental-unit]')) element.textContent = `(${unitOf(this.rateUnit.value).many})`;
        }

        updateDeliveryFee() {
            const shown = this.input('handover').value === 'delivery';
            const field = this.input('delivery-fee');
            this.slot('handover').querySelector('[data-rental-delivery]').classList.toggle('hidden', !shown);
            field.required = shown;
            field.disabled = !shown;
            if (!shown) field.value = '';
        }

        renderSpecifications(answers = {}) {
            const fields = SPECIFICATIONS[this.category.value] || [];
            this.slot('specifications').innerHTML = `
                <section class="rounded-2xl border border-slate-200 bg-slate-50 p-4" aria-labelledby="${this.prefix}-spec-heading">
                    <h4 id="${this.prefix}-spec-heading" class="text-sm font-bold text-slate-900">Category Specifications</h4>
                    <p class="mt-0.5 text-xs text-slate-500">${escapeHTML(this.category.value)}</p>
                    <div class="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">${fields.map(field => this.specificationHTML(field)).join('')}</div>
                </section>`;
            for (const field of fields) {
                const answer = answers[field.key];
                if (answer === undefined || answer === null) continue;
                if (field.type === 'checks') for (const box of this.specificationBoxes(field)) box.checked = Array.isArray(answer) && answer.includes(box.value);
                else if (field.type === 'check') this.specificationInput(field).checked = answer === true;
                else this.specificationInput(field).value = String(answer);
            }
            this.updateConditionalFields();
        }

        specificationInput(field) {
            return this.input(`spec-${field.key}`);
        }

        specificationBoxes(field) {
            return [...this.slot('specifications').querySelectorAll(`input[name="${this.prefix}-spec-${field.key}"]`)];
        }

        specificationHTML(field) {
            const id = `${this.prefix}-spec-${field.key}`;
            const label = escapeHTML(field.label);
            if (field.type === 'checks') {
                return `<fieldset class="sm:col-span-2"><legend class="${LABEL}">${label}</legend>
                    <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">${field.options.map((option, index) => checkbox(`${id}-${index}`, id, option, option)).join('')}</div></fieldset>`;
            }
            if (field.type === 'check') {
                return `<fieldset class="sm:col-span-2"><legend class="${LABEL}">${label}</legend>${checkbox(id, id, 'yes', field.checkLabel)}</fieldset>`;
            }
            let input;
            if (field.type === 'select') {
                input = `<select id="${id}" class="${INPUT}"><option value="">Choose…</option>${field.options.map(option => `<option value="${escapeHTML(option)}">${escapeHTML(option)}</option>`).join('')}</select>`;
            } else if (field.type === 'text') {
                input = `<input type="text" id="${id}" maxlength="160" placeholder="e.g., ${escapeHTML(field.example)}" class="${INPUT}">`;
            } else {
                const decimals = field.type === 'money' || field.decimals;
                input = `<input type="number" id="${id}" min="${field.min ?? 0}" max="9999999" step="${decimals ? '0.01' : '1'}" inputmode="${decimals ? 'decimal' : 'numeric'}" class="${INPUT}">`;
            }
            const money = field.type === 'money';
            return `<div ${field.showWhen ? `data-rental-conditional="${field.key}" class="hidden"` : ''}>
                <label for="${id}" class="${LABEL}">${label}${money ? ' (PHP ₱) *' : ''}</label>${input}
                ${money ? `<p class="${HINT}">${field.hint}</p>` : ''}
            </div>`;
        }

        // Fee inputs appear only with the choice that needs them, and empty themselves when it changes.
        updateConditionalFields() {
            const fields = SPECIFICATIONS[this.category.value] || [];
            for (const field of fields.filter(item => item.showWhen)) {
                const source = this.input(`spec-${field.showWhen.key}`);
                const shown = (source.type === 'checkbox' ? source.checked : source.value) === field.showWhen.is;
                const input = this.specificationInput(field);
                this.slot('specifications').querySelector(`[data-rental-conditional="${field.key}"]`).classList.toggle('hidden', !shown);
                input.required = shown;
                input.disabled = !shown;
                if (!shown) input.value = '';
            }
        }

        reset() {
            this.load({ category: CATEGORIES[0].name });
        }

        load(listing) {
            const rental = fromListing(listing);
            this.category.value = categoryName(listing.category);
            this.updateCategory();
            this.rateUnit.value = rental.rateUnit;
            this.input('quantity').value = rental.quantity;
            this.input('min-duration').value = rental.minDuration > 1 ? rental.minDuration : '';
            this.input('max-duration').value = rental.maxDuration ?? '';
            this.input('handover').value = rental.handoverOption || 'pickup'; // older items have none
            this.updateDeliveryFee();
            if (rental.handoverOption === 'delivery') this.input('delivery-fee').value = rental.deliveryFeePHP;
            REQUIREMENTS.forEach((label, index) => { this.input(`requirement-${index}`).checked = rental.requirements.includes(label); });
            this.updateUnit();
            this.renderSpecifications(rental.specifications);
        }

        // Database columns for the listing. Throws when something is missing or does not add up.
        values() {
            const fail = (input, message) => {
                input.focus();
                throw new Error(message);
            };
            const whole = (key, label, fallback) => {
                const input = this.input(key);
                if (input.value.trim() === '' && fallback !== undefined) return fallback;
                const value = Number(input.value);
                if (!Number.isInteger(value) || value < 1 || value > 9999) fail(input, `${label} must be a whole number from 1 to 9999.`);
                return value;
            };
            const quantity = whole('quantity', 'Quantity available');
            const minDuration = whole('min-duration', 'Minimum duration', 1);
            const maxDuration = whole('max-duration', 'Maximum duration', null);
            if (maxDuration !== null && maxDuration < minDuration) fail(this.input('max-duration'), 'The maximum duration cannot be shorter than the minimum duration.');

            const handover = this.input('handover').value;
            const deliveryInput = this.input('delivery-fee');
            const deliveryFee = handover === 'delivery' ? toMoney(deliveryInput.value) : 0;
            if (handover === 'delivery' && (deliveryInput.value.trim() === '' || !(deliveryFee >= 0))) fail(deliveryInput, 'Enter the delivery fee, or 0 for free delivery.');

            const requirements = REQUIREMENTS.filter((label, index) => this.input(`requirement-${index}`).checked);
            if (requirements.includes('Security Deposit Required') && !(Number(this.deposit.value) > 0)) {
                fail(this.deposit, 'You require a security deposit, so enter its amount.');
            }
            return {
                rate_unit: this.rateUnit.value,
                quantity,
                min_duration: minDuration,
                max_duration: maxDuration,
                handover_option: handover,
                delivery_fee_php: deliveryFee,
                renter_requirements: requirements,
                specifications: this.specificationValues(fail)
            };
        }

        // Only the answers that were filled in, with numbers as numbers and checkboxes as true.
        specificationValues(fail) {
            const answers = {};
            for (const field of SPECIFICATIONS[this.category.value] || []) {
                if (field.type === 'checks') {
                    const chosen = this.specificationBoxes(field).filter(box => box.checked).map(box => box.value);
                    if (chosen.length) answers[field.key] = chosen;
                    continue;
                }
                const input = this.specificationInput(field);
                if (input.disabled) continue;
                if (field.type === 'check') {
                    if (input.checked) answers[field.key] = true;
                    continue;
                }
                const value = input.value.trim();
                if (!value) {
                    if (input.required) fail(input, `Enter the ${field.label.toLowerCase()}.`);
                    continue;
                }
                if (field.type === 'number' || field.type === 'money') {
                    const amount = toMoney(value);
                    if (!Number.isFinite(amount) || amount < (field.min ?? 0)) fail(input, `${field.label} must be ${field.min ?? 0} or more.`);
                    answers[field.key] = amount;
                } else {
                    answers[field.key] = value;
                }
            }
            return answers;
        }
    }

    window.rentHubRental = {
        isProperty, isCheckIn,
        CATEGORIES, COLUMNS, SPECIFICATIONS, RentalFields, categoryName, unitOf, countUnits, fromListing, specificationEntries, termEntries,
        billedUnits, durationProblem, bookingHandovers, needsDeliveryAddress, needsMeetupLocation, bookingOptions, bookingPrice,
        BOOKING_COLUMNS, isMissingBookingColumns, bookingEntries, isMissingColumns, withoutColumns, explainError
    };
})();
