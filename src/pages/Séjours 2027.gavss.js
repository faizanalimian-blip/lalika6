// Home page "Séjours 2027": the list of trips, fed from the Trips collection.
//
// ELEMENTS THIS PAGE NEEDS (set these IDs in the editor)
//   Repeater, NOT connected to a dataset ... #tripsRepeater
//   Inside each repeater item:
//     #tripImage (image)
//     #tripPlaces (text, the "Plus que 3 places" badge on the image)
//     #tripLodging (text next to the house icon, e.g. "Refuge")
//     #tripLocation (text next to the pin icon)
//     #tripLevel (text next to the mountain icon)
//     #tripTitle (text, the title)
//     #tripDates (text, the paragraph under the title)
//     #tripPrice (text, the amount after "Price:")
//     #tripButton (button: "Réserver", or "Liste d'attente" when the trip is full)
//   The 5 filters (dropdowns), all optional, the page works without them:
//     #levelFilter     "Choisis la difficulté"           Niveau 1, 2, 3
//     #activityFilter  "Choisis l'activité"              En étoile, Rando, Raquette...
//     #guideFilter     "Choisis l'accompagnateur-trice"  the guide: Caroline, Jose, Michelle
//     #durationFilter  "Choisis la durée"                Court séjour, Voyage
//     #monthFilter     "Choisis quand partir"            Hiver, Printemps, Vacances scolaires, Week-end
//   Also optional:
//     #emptyText (text, shown when there is no trip to display)
//
// The button opens the page "Réservation" at /reservation?trip=<slug>.
//
// DEBUG: this page writes "[debug home]" lines to the browser console (F12, tab Console) and the
// backend writes "[debug trips]" lines to the Wix Logs. Set DEBUG below to false to silence the page.
import wixLocation from 'wix-location-frontend';
import wixWindowFrontend from 'wix-window-frontend';
import { getTrips, getTripsDebug } from 'backend/trips/trips.web';

const BOOKING_PATH = '/reservation';

// ---------------------------------------------------------------------
// Debug logs (temporary). Everything below is safe to leave on: it only reads and logs.
// ---------------------------------------------------------------------
const DEBUG = true;
const debug = (...args) => {
    if (DEBUG) {
        console.log('[debug home]', ...args);
    }
};
const debugError = (label, error) => {
    if (DEBUG) {
        console.error('[debug home] ERROR', label, '| message:', error && error.message, '| code:', error && error.code, '| stack:', error && error.stack);
    }
};
// Reads something that might not exist on this page, without ever throwing.
const safe = (read, fallback = 'unknown') => {
    try {
        const value = read();
        return value === undefined ? fallback : value;
    } catch (error) {
        return fallback;
    }
};

// The elements inside a repeater item, with one property each is expected to have.
// An ID that is missing or on the wrong kind of element has neither that property nor an id.
const ITEM_ELEMENTS = [
    { id: '#tripImage', prop: 'src' },
    { id: '#tripPlaces', prop: 'text' },
    { id: '#tripLodging', prop: 'text' },
    { id: '#tripLocation', prop: 'text' },
    { id: '#tripLevel', prop: 'text' },
    { id: '#tripTitle', prop: 'text' },
    { id: '#tripDates', prop: 'text' },
    { id: '#tripPrice', prop: 'text' },
    { id: '#tripButton', prop: 'label' }
];

// Every dropdown starts with the choice "Tout" (= no filter). The other choices are the values
// found in the trips, shown in the order below (the order of the old site); a value that is not in
// the list yet goes after them, alphabetically. The placeholder text ("Choisis la difficulté"...)
// is the one set in the editor.
const ALL = 'all';
const FILTERS = [
    {
        id: '#levelFilter',
        valuesOf: (trip) => trip.filterLevel,
        order: ['Niveau 1', 'Niveau 2', 'Niveau 3']
    },
    {
        id: '#activityFilter',
        valuesOf: (trip) => trip.filterActivity,
        order: ['En itinérance', 'En étoile', 'Rando', 'Raquette', 'Semi-itinérance', 'Trekking']
    },
    {
        id: '#guideFilter',
        valuesOf: (trip) => [trip.guide],
        order: ['Caroline', 'Jose', 'Michelle']
    },
    {
        id: '#durationFilter',
        valuesOf: (trip) => trip.filterDuration,
        order: ['Court séjour', 'Voyage']
    },
    {
        id: '#monthFilter',
        valuesOf: (trip) => trip.filterWhen,
        order: ['Hiver', 'Printemps', 'Vacances scolaires', 'Week-end']
    }
];

let allTrips = [];
let cardsReady = 0;
let repeaterChecked = false;

debug('page file loaded');

$w.onReady(async function () {
    debug('page ready | view mode:', safe(() => wixWindowFrontend.viewMode), '| address:', safe(() => wixLocation.url));
    describePage();
    try {
        setUpRepeater();
        await loadTrips();
    } catch (error) {
        // A problem in the list must never break the rest of the page.
        debugError('the trips list crashed', error);
        console.error('Trips list is not ready', error);
    }
    debug('page code finished');
});

// ---------------------------------------------------------------------
// Repeater: how one trip card is filled. Runs once for every trip shown.
// ---------------------------------------------------------------------
function setUpRepeater() {
    debug('#tripsRepeater', isRepeater() ? 'found' : 'NOT FOUND: no repeater with this ID on the page');
    $w('#tripsRepeater').onItemReady(($item, trip, index) => {
        cardsReady += 1;
        debug('card', safe(() => index, '?'), 'is being filled:', trip && trip.title);
        checkItemElements($item);

        // Each field is set on its own: one wrong ID never stops the rest of the card.
        setProp($item, '#tripImage', 'src', trip.image);
        setProp($item, '#tripImage', 'alt', trip.title);
        setProp($item, '#tripPlaces', 'text', trip.placesBadge);
        setProp($item, '#tripLodging', 'text', trip.lodging);
        setProp($item, '#tripLocation', 'text', trip.location);
        setProp($item, '#tripLevel', 'text', trip.level || '');
        setProp($item, '#tripTitle', 'text', trip.title);
        setProp($item, '#tripDates', 'text', trip.dates);
        setProp($item, '#tripPrice', 'text', trip.priceText);
        setProp($item, '#tripButton', 'label', trip.isFull ? "Liste d'attente" : 'Réserver');

        // A full trip opens the same booking page, which then offers the waitlist.
        clickOn($item, '#tripButton', () => openBooking(trip));
        clickOn($item, '#tripImage', () => openDetails(trip));
        clickOn($item, '#tripTitle', () => openDetails(trip));
    });
}

function setProp($item, id, prop, value) {
    try {
        $item(id)[prop] = value;
    } catch (error) {
        debugError(`could not set ${prop} of ${id}`, error);
    }
}

function clickOn($item, id, handler) {
    try {
        $item(id).onClick(handler);
    } catch (error) {
        debugError(`could not attach a click to ${id}`, error);
    }
}

// ---------------------------------------------------------------------
// Data: load the trips, fill the five filters, show the list.
// ---------------------------------------------------------------------
async function loadTrips() {
    debug('asking the backend for the trips (getTrips)...');
    const startedAt = Date.now();
    try {
        allTrips = await getTrips();
    } catch (error) {
        debugError('getTrips() FAILED', error);
        console.error('Could not load trips', error);
        showMessage('Impossible de charger les séjours pour le moment.');
        return;
    }
    if (!Array.isArray(allTrips)) {
        debug('getTrips() did not return a list, it returned:', typeof allTrips);
        allTrips = [];
    }
    debug('getTrips() answered in', Date.now() - startedAt, 'ms with', allTrips.length, 'trips');
    await debugBackendCounts();

    allTrips.forEach((trip) => {
        debug('trip', JSON.stringify({
            title: trip.title,
            slug: trip.slug,
            guide: trip.guide,
            level: trip.filterLevel,
            when: trip.filterWhen,
            duration: trip.filterDuration,
            activity: trip.filterActivity,
            full: trip.isFull
        }));
    });

    FILTERS.forEach((filter) => {
        try {
            if (!isDropdown(filter.id)) {
                debug(filter.id, 'NOT FOUND: no dropdown with this ID on the page');
                return;
            }
            const options = [{ label: 'Tout', value: ALL }, ...choicesFor(filter)];
            $w(filter.id).options = options;
            $w(filter.id).onChange(() => {
                debug(filter.id, 'changed to', JSON.stringify(safe(() => $w(filter.id).value)));
                showTrips();
            });
            debug(
                filter.id, 'found | options set:', options.length, '(' + options.map((option) => option.label).join(' / ') + ')',
                '| read back:', safe(() => $w(filter.id).options.length), 'options, value', JSON.stringify(safe(() => $w(filter.id).value))
            );
        } catch (error) {
            debugError(`${filter.id} could not be set up`, error);
        }
    });

    showTrips();
}

// Gives the repeater the trips that match the chosen filters.
function showTrips() {
    // A trip is shown when it matches every filter that has a choice made.
    const chosen = FILTERS.map((filter) => ({ filter, value: filterValue(filter.id) })).filter((one) => one.value !== '');
    const visible = allTrips.filter((trip) => chosen.every(({ filter, value }) => filter.valuesOf(trip).includes(value)));
    debug('showing', visible.length, 'of', allTrips.length, 'trips | filters chosen:', chosen.map(({ filter, value }) => `${filter.id}=${value}`).join(', ') || 'none');

    if (visible.length === 0) {
        showMessage('Aucun séjour ne correspond à ces filtres.');
        return;
    }
    if (hasEmptyText()) {
        $w('#emptyText').collapse();
    }
    $w('#tripsRepeater').expand();
    $w('#tripsRepeater').data = visible;
    debugRepeater();
}

function showMessage(message) {
    debug('no list shown, message:', message, '| #emptyText', hasEmptyText() ? 'exists' : 'is NOT on the page, so nobody sees this message');
    if (hasEmptyText()) {
        $w('#emptyText').text = message;
        $w('#emptyText').expand();
    }
    $w('#tripsRepeater').collapse();
}

// The filters and #emptyText are optional: a page without them still shows the list.
function isRepeater() {
    return typeof $w('#tripsRepeater').onItemReady === 'function';
}

function isDropdown(id) {
    return typeof $w(id).onChange === 'function';
}

function hasEmptyText() {
    return typeof $w('#emptyText').expand === 'function';
}

// "" when nothing is chosen or "Tout" is chosen.
function filterValue(id) {
    const value = isDropdown(id) ? $w(id).value : '';
    return value && value !== ALL ? value : '';
}

// The distinct values the trips have for this filter, as dropdown choices.
function choicesFor(filter) {
    const found = new Set();
    allTrips.forEach((trip) => filter.valuesOf(trip).filter(Boolean).forEach((value) => found.add(value)));
    const position = (value) => (filter.order.includes(value) ? filter.order.indexOf(value) : filter.order.length);
    return [...found]
        .sort((a, b) => position(a) - position(b) || a.localeCompare(b, 'fr'))
        .map((value) => ({ label: value, value }));
}

// ---------------------------------------------------------------------
// Debug helpers (only read and log)
// ---------------------------------------------------------------------

// Lists the repeaters, dropdowns and datasets that really exist on the page, and says which of
// the IDs this page needs are not among them.
function describePage() {
    if (!DEBUG) {
        return;
    }
    const idsByType = {};
    ['Repeater', 'Dropdown', 'Dataset'].forEach((type) => {
        try {
            const found = $w(type);
            if (!found || typeof found.forEach !== 'function') {
                debug(`${type}s on this page: cannot be listed`);
                return;
            }
            idsByType[type] = [];
            found.forEach((element) => idsByType[type].push('#' + element.id));
            debug(`${type}s on this page (${idsByType[type].length}):`, idsByType[type].join(', ') || 'none');
        } catch (error) {
            debug(`${type}s on this page: cannot be listed (${error && error.message})`);
        }
    });
    if (idsByType.Repeater && !idsByType.Repeater.includes('#tripsRepeater')) {
        debug('MISSING: no repeater has the ID #tripsRepeater. Repeaters found:', idsByType.Repeater.join(', ') || 'none');
    }
    if (idsByType.Dropdown) {
        const missing = FILTERS.map((filter) => filter.id).filter((id) => !idsByType.Dropdown.includes(id));
        debug('filter dropdowns missing from the page:', missing.join(', ') || 'none');
    }
    if (idsByType.Dataset && idsByType.Dataset.length) {
        debug('NOTE: datasets on this page (a dataset on a collection that does not exist logs "collection does not exist"):', idsByType.Dataset.join(', '));
    }
}

// Logs, once, which element IDs the first repeater item has and which are missing.
function checkItemElements($item) {
    if (!DEBUG || repeaterChecked) {
        return;
    }
    repeaterChecked = true;
    const missing = ITEM_ELEMENTS.filter(({ id, prop }) => {
        try {
            const element = $item(id);
            return typeof element[prop] === 'undefined' && !(typeof element.id === 'string' && element.id);
        } catch (error) {
            return true;
        }
    }).map(({ id }) => id);
    debug('repeater item elements missing:', missing.length ? missing.join(', ') : 'none');
}

// What the backend sees in the CMS at each step, to compare with what the page received.
async function debugBackendCounts() {
    if (!DEBUG || typeof getTripsDebug !== 'function') {
        return;
    }
    try {
        const counts = await getTripsDebug();
        debug('backend counts:', JSON.stringify(counts));
        if (counts && counts.error) {
            debug('the backend could not count the trips:', counts.error);
        } else if (counts && counts.trips === 0) {
            debug(
                'HINT: the backend sees 0 rows in Trips. View mode is', safe(() => wixWindowFrontend.viewMode),
                '. In the editor Preview the code reads the Sandbox copy of the CMS, which can be empty while the live collection has the trips.',
                'In the CMS use Sync (live to sandbox), or test on the published site.'
            );
        } else if (counts && counts.trips > 0 && counts.upcoming === 0) {
            debug('HINT: the trips exist but none is published with a start date from today on (today is', counts.today + ')');
        }
    } catch (error) {
        debugError('getTripsDebug() failed', error);
    }
}

// What the repeater looks like after it received its data, and later how many cards were built.
function debugRepeater() {
    if (!DEBUG) {
        return;
    }
    debug(
        'repeater data set:', safe(() => $w('#tripsRepeater').data.length), 'items | collapsed:', safe(() => $w('#tripsRepeater').collapsed),
        '| hidden:', safe(() => $w('#tripsRepeater').hidden), '| cards filled so far:', cardsReady
    );
    if (!debugRepeater.timerSet) {
        debugRepeater.timerSet = true;
        setTimeout(() => {
            debug(
                'one second later: cards filled:', cardsReady, '| repeater collapsed:', safe(() => $w('#tripsRepeater').collapsed),
                '| hidden:', safe(() => $w('#tripsRepeater').hidden)
            );
        }, 1000);
    }
}

// ---------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------
function openBooking(trip) {
    debug('opening the booking page for', trip.slug);
    wixLocation.to(`${BOOKING_PATH}?trip=${encodeURIComponent(trip.slug)}`);
}

function openDetails(trip) {
    debug('opening the details page for', trip.slug, '->', trip.detailPageUrl || 'no detail page set');
    if (trip.detailPageUrl) {
        wixLocation.to(trip.detailPageUrl);
    }
}
