
import { products } from './products.js';
import { firebaseConfig, wishlistId } from './firebase-config.js';

const $ = id => document.getElementById(id);

const state = {
    category: 'Alle',
    sort: 'priority',
    favoritesOnly: false,
    reservations: {},
    own: {},
    ownLoaded: new Set(),
    busy: new Set(),
    sdk: null,
    db: null,
    auth: null,
    user: null,
    ready: false
};

const configured = Boolean(
    firebaseConfig.apiKey &&
    firebaseConfig.projectId &&
    firebaseConfig.appId
);


// =========================================
// HJELPEFUNKSJONER
// =========================================

const money = n =>
    n === 0
        ? 'Valgfritt beløp'
        : new Intl.NumberFormat('nb-NO', {
            style: 'currency',
            currency: 'NOK',
            maximumFractionDigits: 0
        }).format(n);

const escapeHtml = s =>
    String(s).replace(/[&<>"']/g, c => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[c]));

const toast = message => {
    const el = $('toast');

    el.textContent = message;
    el.classList.add('show');

    clearTimeout(toast.timer);

    toast.timer = setTimeout(() => {
        el.classList.remove('show');
    }, 3200);
};

const favorites = () => {
    try {
        return JSON.parse(
            localStorage.getItem('wishlist-favorites') || '[]'
        );
    } catch {
        return [];
    }
};

const setFavorites = a => {
    localStorage.setItem(
        'wishlist-favorites',
        JSON.stringify(a)
    );
};


// =========================================
// KATEGORIER OG FILTRE
// =========================================

function filters() {
    const categories = [
        'Alle',
        ...new Set(products.map(p => p.category))
    ];

    $('filters').innerHTML = categories.map(c => `
        <button
            class="filter ${state.category === c ? 'active' : ''}"
            data-cat="${escapeHtml(c)}"
        >
            ${escapeHtml(c)}
        </button>
    `).join('') + `
        <button
            class="filter ${state.favoritesOnly ? 'active' : ''}"
            data-fav="1"
        >
            ♡ Favoritter
        </button>
    `;
}


// =========================================
// VISE PRODUKTENE
// =========================================

function render() {
    filters();

    let list = products.filter(p =>
        (state.category === 'Alle' ||
            p.category === state.category) &&
        (!state.favoritesOnly ||
            favorites().includes(p.id))
    );

    list.sort((a, b) =>
        state.sort === 'priceAsc'
            ? a.price - b.price
            : state.sort === 'priceDesc'
                ? b.price - a.price
                : state.sort === 'name'
                    ? a.name.localeCompare(b.name, 'no')
                    : a.priority - b.priority
    );

    $('totalCount').textContent = `(${products.length})`;
    $('empty').hidden = list.length > 0;


    // Informasjon om TCGjakt

    let tcgInfo = document.getElementById('tcgInfo');

    if (!tcgInfo) {
        tcgInfo = document.createElement('div');
        tcgInfo.id = 'tcgInfo';
        tcgInfo.className = 'tcg-info';

        $('productGrid').before(tcgInfo);
    }

    tcgInfo.hidden = state.category !== 'Pokémon TCG';

    tcgInfo.innerHTML = `
        <strong>Om TCGjakt</strong>
        <p>
            Pokémon-produktene lenker til TCGjakt, hvor du kan
            sammenligne priser fra ulike butikker. Du står fritt
            til å kjøpe produktene fra hvilken som helst pålitelig
            butikk. Sjekk pris og lagerstatus før bestilling.
        </p>
    `;


    // Produktkort

    $('productGrid').innerHTML = list.map(p => {

        const fav = favorites().includes(p.id);
        const data = state.reservations[p.id];

        const purchased =
            data?.purchased ?? (p.purchased === true);

        const count = data?.count ?? 0;
        const limit = data?.maxReservations;

        const reserved = Boolean(
            data && limit !== null && count >= limit
        );

        const own = state.own[p.id] === true;
        const blocked = groupBlocked(p);

        const ready =
            state.ready &&
            data &&
            state.ownLoaded.has(p.id);

        const busy = state.busy.has(p.id);

        return `
            <article class="product">

                <div class="product-image ${purchased ? 'purchased' : ''}">

                    <img
                        src="${escapeHtml(p.image)}"
                        alt="${escapeHtml(p.name)}"
                        loading="lazy"
                        onerror="this.style.opacity='.15'"
                    >

                    ${purchased
                        ? '<div class="purchased-banner">✓ KJØPT</div>'
                        : ''
                    }

                    <span class="pill ${p.priority === 1 ? 'fav' : ''}">

                        ${purchased
                            ? '✓ Kjøpt'
                            : reserved
                                ? '✓ Reservert'
                                : blocked
                                    ? 'Alternativ valgt'
                                    : p.priority === 1
                                        ? '✦ Mest ønsket'
                                        : '✧ Ønske'
                        }

                    </span>

                    <button
                        class="heart"
                        data-heart="${escapeHtml(p.id)}"
                        aria-label="${fav ? 'Fjern fra' : 'Legg til'} favoritter"
                        aria-pressed="${fav}"
                    >
                        ${fav ? '♥' : '♡'}
                    </button>

                </div>

                <div class="product-body">

                    <div class="category">
                        ${escapeHtml(p.category)}
                    </div>

                    <h3>${escapeHtml(p.name)}</h3>

                    <p class="description">
                        ${escapeHtml(p.description)}
                    </p>

                    <div class="price">
                        ${p.category === 'Pokémon TCG'
                            ? 'Se priser på TCGjakt'
                            : money(p.price)
                        }
                    </div>

                    ${data && count > 0
                        ? `<p class="description">
                            Reservasjoner: ${count}
                            ${limit === null
                                ? '(ubegrenset)'
                                : ' / ' + limit}
                           </p>`
                        : ''
                    }

                    <div class="actions">

                        <a
                            class="shop"
                            href="${escapeHtml(p.url)}"
                            target="_blank"
                            rel="noopener noreferrer"
                        >
                            ${p.category === 'Pokémon TCG'
                                ? 'Finn på TCGjakt ↗'
                                : 'Se i butikk ↗'
                            }
                        </a>

                        <button
                            class="reserve"
                            data-reserve="${escapeHtml(p.id)}"
                            ${!ready || busy ||
                                (!own && (reserved || purchased || blocked))
                                ? 'disabled'
                                : ''
                            }
                        >

                            ${busy
                                ? 'Vent …'
                                : own
                                    ? 'Opphev min reservasjon'
                                    : purchased
                                        ? '✓ Allerede kjøpt'
                                        : blocked
                                            ? 'Alternativ allerede valgt'
                                            : reserved
                                                ? '✓ Reservert'
                                                : !ready
                                                    ? 'Reservasjon utilgjengelig'
                                                    : 'Reserver gave'
                            }

                        </button>

                    </div>

                </div>

            </article>
        `;
    }).join('');
}


// =========================================
// FILTRERING OG SORTERING
// =========================================

$('filters').addEventListener('click', e => {

    const b = e.target.closest('button');

    if (!b) {
        return;
    }

    if (b.dataset.cat !== undefined) {
        state.category = b.dataset.cat;

    } else if (b.dataset.fav) {
        state.favoritesOnly = !state.favoritesOnly;
    }

    render();
});

$('sort').addEventListener('change', e => {
    state.sort = e.target.value;
    render();
});


// =========================================
// FAVORITTER OG RESERVASJONSKNAPPER
// =========================================

let selected = null;

$('productGrid').addEventListener('click', e => {

    const heart = e.target.closest('[data-heart]');

    if (heart) {

        const id = heart.dataset.heart;
        const s = new Set(favorites());

        if (s.has(id)) {
            s.delete(id);
        } else {
            s.add(id);
        }

        setFavorites([...s]);
        render();

        return;
    }

    const reserve = e.target.closest('[data-reserve]');

    if (reserve) {

        selected = products.find(
            p => p.id === reserve.dataset.reserve
        );

        if (!selected) {
            return;
        }

        if (!state.ready) {
            toast('Reservasjoner er foreløpig utilgjengelige.');
            return;
        }

        if (state.own[selected.id]) {

            if (confirm('Vil du oppheve din reservasjon?')) {
                cancelReservation(selected.id);
            }

            return;
        }

        $('dialogProduct').textContent = selected.name;
        $('reserveError').textContent = '';
        $('reserveDialog').showModal();
    }
});


// =========================================
// DEL ØNSKELISTEN
// =========================================

async function share() {

    try {

        if (navigator.share) {

            await navigator.share({
                title: 'Min ønskeliste',
                url: location.href
            });

            return;
        }

        await navigator.clipboard.writeText(location.href);

        toast('Lenken er kopiert!');

    } catch {

        toast('Kopier nettadressen fra adressefeltet.');
    }
}

$('shareBtn').addEventListener('click', share);
$('shareHero').addEventListener('click', share);


// =========================================
// FIREBASE-REFERANSER
// =========================================

function productRef(id) {

    return state.sdk.doc(
        state.db,
        'wishlists',
        wishlistId,
        'products',
        id
    );
}

function ownRef(id) {

    return state.sdk.doc(
        productRef(id),
        'reservations',
        state.user.uid
    );
}


// =========================================
// GRUPPERESERVASJONER
// =========================================

function groupMembers(p) {

    return p.reservationGroup

        ? products.filter(other =>
            other.id !== p.id &&
            other.reservationGroup === p.reservationGroup
        )

        : [];
}

function groupBlocked(p) {

    return groupMembers(p).some(other => {

        const data = state.reservations[other.id];

        return (data?.count ?? 0) > 0 ||
            (data?.purchased ?? (other.purchased === true));
    });
}


// =========================================
// BEKREFT RESERVASJON
// =========================================

$('confirmReserve').addEventListener('click', async () => {

    if (!selected || !state.ready) {
        return;
    }

    const p = selected;
    const btn = $('confirmReserve');

    const name =
        $('reserverName').value.trim() || 'Anonym';

    if (state.busy.has(p.id)) {
        return;
    }

    state.busy.add(p.id);

    btn.disabled = true;
    btn.textContent = 'Reserverer …';

    $('reserveError').textContent = '';

    try {

        await state.sdk.runTransaction(
            state.db,
            async tx => {

                const ref = productRef(p.id);
                const reservation = ownRef(p.id);

                const snap = await tx.get(ref);
                const own = await tx.get(reservation);

                const siblings = await Promise.all(
                    groupMembers(p).map(other =>
                        tx.get(productRef(other.id))
                    )
                );

                if (!snap.exists()) {
                    throw Error(
                        'Produktet er ikke synkronisert.'
                    );
                }

                const data = snap.data();

                if (own.exists()) {
                    throw Error(
                        'Du har allerede reservert denne gaven.'
                    );
                }

                if (data.purchased) {
                    throw Error(
                        'Gaven er allerede kjøpt.'
                    );
                }

                if (
                    data.maxReservations !== null &&
                    data.count >= data.maxReservations
                ) {
                    throw Error(
                        'Gaven er allerede fullreservert.'
                    );
                }

                if (
                    siblings.some(s =>
                        !s.exists() ||
                        s.data().count > 0 ||
                        s.data().purchased
                    )
                ) {
                    throw Error(
                        'Et alternativ er allerede valgt eller utilgjengelig.'
                    );
                }

                tx.set(reservation, {
                    reservedBy: name,
                    ownerUid: state.user.uid,
                    createdAt: state.sdk.serverTimestamp()
                });

                tx.update(ref, {
                    count: data.count + 1
                });
            }
        );

        $('reserveDialog').close();
        $('reserverName').value = '';

        toast('Gaven er reservert! Takk ♡');

    } catch (err) {

        console.error(err);

        $('reserveError').textContent =
            err.message || 'Kunne ikke reservere.';

    } finally {

        state.busy.delete(p.id);

        btn.disabled = false;
        btn.textContent = 'Bekreft reservasjon';

        render();
    }
});


// =========================================
// OPPHEV EGEN RESERVASJON
// =========================================

async function cancelReservation(id) {

    if (!state.ready || state.busy.has(id)) {
        return;
    }

    state.busy.add(id);

    render();

    try {

        await state.sdk.runTransaction(
            state.db,
            async tx => {

                const ref = productRef(id);
                const reservation = ownRef(id);

                const snap = await tx.get(ref);
                const own = await tx.get(reservation);

                if (
                    !snap.exists() ||
                    !own.exists() ||
                    snap.data().count < 1
                ) {
                    throw Error(
                        'Reservasjonen finnes ikke.'
                    );
                }

                tx.delete(reservation);

                tx.update(ref, {
                    count: snap.data().count - 1
                });
            }
        );

        toast('Reservasjonen er opphevet.');

    } catch (err) {

        console.error(err);

        toast('Kunne ikke oppheve reservasjonen.');

    } finally {

        state.busy.delete(id);

        render();
    }
}


// =========================================
// FIREBASE-OPPSETT
// =========================================

async function initFirebase() {

    if (!configured) {
        return;
    }

    try {

        const [
            { initializeApp },
            authSdk,
            sdk
        ] = await Promise.all([

            import(
                'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js'
            ),

            import(
                'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js'
            ),

            import(
                'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js'
            )
        ]);

        const app = initializeApp(firebaseConfig);

        state.auth = authSdk.getAuth(app);
        state.db = sdk.getFirestore(app);
        state.sdk = sdk;


        // Behold eksisterende anonym bruker

        await state.auth.authStateReady();

        state.user =
            state.auth.currentUser ||
            (
                await authSdk.signInAnonymously(state.auth)
            ).user;


        // Hent offentlig produktstatus

        sdk.onSnapshot(

            sdk.collection(
                state.db,
                'wishlists',
                wishlistId,
                'products'
            ),

            snapshot => {

                state.reservations = Object.fromEntries(
                    snapshot.docs.map(d => [
                        d.id,
                        d.data()
                    ])
                );

                state.ready = true;

                render();
            },

            err => {

                console.error(err);

                state.ready = false;

                render();

                toast('Kunne ikke hente reservasjoner.');
            }
        );


        // Hent kun brukerens egne reservasjoner

        for (const p of products) {

            sdk.onSnapshot(

                ownRef(p.id),

                snapshot => {

                    state.own[p.id] = snapshot.exists();

                    state.ownLoaded.add(p.id);

                    render();
                },

                err => {

                    console.error(err);

                    state.ownLoaded.delete(p.id);

                    render();
                }
            );
        }

    } catch (err) {

        console.error(err);

        toast(
            'Reservasjoner er utilgjengelige. Sjekk Firebase-oppsettet.'
        );
    }
}


// =========================================
// START NETTSIDEN
// =========================================

render();
initFirebase();
