import { products } from './products.js';
import {
    firebaseConfig,
    wishlistId,
    adminUid
} from './firebase-config.js';

import {
    initializeApp
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';

import {
    getAuth,
    signInWithEmailAndPassword,
    signOut,
    onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';

import {
    getFirestore,
    collection,
    doc,
    getDocs,
    onSnapshot,
    runTransaction
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';


// =========================================
// FIREBASE
// =========================================

const app = initializeApp(firebaseConfig, 'wishlist-admin');
const auth = getAuth(app);
const db = getFirestore(app);

const $ = id => document.getElementById(id);

const productCollection = collection(
    db, 'wishlists', wishlistId, 'products'
);

const productRef = id => doc(
    productCollection, id
);

const reservationCollection = id => collection(
    productRef(id), 'reservations'
);

const state = {
    products: {},
    reservations: [],
    ready: false
};

let unsubscribe = null;
let sessionVersion = 0;


// =========================================
// HJELPEFUNKSJONER
// =========================================

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, c => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[c]));
}

function toast(message) {
    const el = $('toast');

    el.textContent = message;
    el.classList.add('show');

    clearTimeout(toast.timer);

    toast.timer = setTimeout(() => {
        el.classList.remove('show');
    }, 3200);
}

function isAdmin() {
    return auth.currentUser?.uid === adminUid;
}

function requireAdmin() {
    if (!isAdmin()) {
        throw new Error('Ingen administratortilgang.');
    }
}

function isPurchased(p) {
    return state.products[p.id]?.purchased
        ?? (p.purchased === true);
}

function reservationCount(p) {
    return state.products[p.id]?.count ?? 0;
}

function reservationLimit(p) {
    const data = state.products[p.id];

    return data
        ? data.maxReservations
        : p.maxReservations;
}

function groupBlocked(p) {
    if (!p.reservationGroup) {
        return false;
    }

    return products.some(other =>
        other.id !== p.id &&
        other.reservationGroup === p.reservationGroup &&
        (
            reservationCount(other) > 0 ||
            isPurchased(other)
        )
    );
}

function isAvailable(p) {
    const limit = reservationLimit(p);

    return Boolean(state.products[p.id]) &&
        !isPurchased(p) &&
        !groupBlocked(p) &&
        (limit === null || reservationCount(p) < limit);
}


// =========================================
// INNLOGGING
// =========================================

$('adminLoginForm').addEventListener('submit', async e => {
    e.preventDefault();

    $('loginError').textContent = '';
    $('loginBtn').disabled = true;
    $('loginBtn').textContent = 'Logger inn ...';

    try {
        const email = $('adminEmail').value.trim();
        const password = $('adminPassword').value;

        const credential = await signInWithEmailAndPassword(
            auth,
            email,
            password
        );

        if (credential.user.uid !== adminUid) {
            await signOut(auth);
            throw new Error('Du har ikke administratortilgang.');
        }

        $('adminPassword').value = '';

    } catch (error) {
        console.error(error);

        $('loginError').textContent =
            'Kunne ikke logge inn. Kontroller e-post, passord og tilgang.';

    } finally {
        $('loginBtn').disabled = false;
        $('loginBtn').textContent = 'Logg inn ↗';
    }
});

$('logoutBtn').addEventListener('click', async () => {
    await signOut(auth);
});

onAuthStateChanged(auth, user => {
    sessionVersion++;

    if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
    }

    state.products = {};
    state.reservations = [];
    state.ready = false;

    $('reservationList').innerHTML = '';
    $('adminProductList').innerHTML = '';
    $('syncStatus').textContent = '';

    const allowed = user?.uid === adminUid;

    $('loginSection').hidden = allowed;
    $('adminDashboard').hidden = !allowed;
    $('logoutBtn').hidden = !allowed;

    if (allowed) {
        loadDashboard();
    } else if (user) {
        signOut(auth);
    }
});


// =========================================
// SYNKRONISER PRODUKTER
// =========================================

$('syncProductsBtn').addEventListener('click', async () => {
    const btn = $('syncProductsBtn');

    btn.disabled = true;
    btn.textContent = 'Synkroniserer ...';

    $('syncStatus').textContent =
        'Synkroniserer produkter med Firebase ...';

    try {
        requireAdmin();

        for (const p of products) {
            await runTransaction(db, async transaction => {
                const ref = productRef(p.id);
                const snapshot = await transaction.get(ref);

                const existing = snapshot.exists()
                    ? snapshot.data()
                    : null;

                const count = existing?.count ?? 0;
                const limit = p.maxReservations ?? null;

                if (limit !== null && count > limit) {
                    throw new Error(
                        'Reservasjonsgrensen er for lav for ' + p.name
                    );
                }

                transaction.set(ref, {
                    maxReservations: limit,
                    reservationGroup: p.reservationGroup ?? null,
                    count: count,
                    purchased: existing?.purchased
                        ?? (p.purchased === true)
                }, { merge: true });
            });
        }

        $('syncStatus').textContent =
            `✓ ${products.length} produkter synkronisert!`;

        toast('Produktene er synkronisert!');

    } catch (error) {
        console.error(error);

        $('syncStatus').textContent =
            'Feil under synkronisering: ' + error.message;

    } finally {
        btn.disabled = false;
        btn.textContent = '↻ Synkroniser produkter';
    }
});


// =========================================
// HENT DATA FRA FIREBASE
// =========================================

function loadDashboard() {
    requireAdmin();

    const version = sessionVersion;
    let revision = 0;

    unsubscribe = onSnapshot(
        productCollection,

        async snapshot => {
            const currentRevision = ++revision;

            if (version !== sessionVersion || !isAdmin()) {
                return;
            }

            state.products = {};

            snapshot.forEach(item => {
                state.products[item.id] = item.data();
            });

            try {
                const results = await Promise.all(
                    Object.keys(state.products).map(async id => {
                        const reservations = await getDocs(
                            reservationCollection(id)
                        );

                        return reservations.docs.map(item => ({
                            ...item.data(),
                            id: item.id,
                            productId: id
                        }));
                    })
                );

                if (
                    version !== sessionVersion ||
                    currentRevision !== revision ||
                    !isAdmin()
                ) {
                    return;
                }

                state.reservations = results.flat();
                state.ready = true;

                renderDashboard();

            } catch (error) {
                console.error(error);

                if (version === sessionVersion && isAdmin()) {
                    state.ready = false;
                    toast('Kunne ikke hente reservasjoner.');
                }
            }
        },

        error => {
            console.error(error);
            state.ready = false;
            toast('Kunne ikke hente data fra Firebase.');
        }
    );
}


// =========================================
// STATISTIKK
// =========================================

function renderDashboard() {
    if (!isAdmin()) {
        return;
    }

    $('statProducts').textContent = products.length;

    $('statReservations').textContent =
        state.reservations.length;

    $('statPurchased').textContent =
        products.filter(isPurchased).length;

    $('statAvailable').textContent =
        products.filter(isAvailable).length;

    renderReservations();
    renderProducts();
}


// =========================================
// VIS RESERVASJONER
// =========================================

function renderReservations() {
    const list = $('reservationList');

    $('noReservations').hidden =
        state.reservations.length > 0;

    list.innerHTML = state.reservations.map(r => {
        const p = products.find(
            item => item.id === r.productId
        );

        return `
            <div class="reservation-card">

                <div class="admin-product-info">

                    <h3>
                        ${escapeHtml(p?.name ?? r.productId)}
                    </h3>

                    <p>
                        Reservert av:
                        <strong>
                            ${escapeHtml(r.reservedBy || 'Anonym')}
                        </strong>
                    </p>

                </div>

                <div class="admin-actions">

                    <button
                        class="btn-remove"
                        data-remove-product="${escapeHtml(r.productId)}"
                        data-remove-user="${escapeHtml(r.id)}"
                    >
                        Fjern reservasjon
                    </button>

                </div>

            </div>
        `;
    }).join('');
}


// =========================================
// VIS PRODUKTER
// =========================================

function renderProducts() {
    const search = $('productSearch').value.toLowerCase();
    const filter = $('productFilter').value;

    const filtered = products.filter(p => {
        const matchesSearch =
            p.name.toLowerCase().includes(search);

        if (!matchesSearch) return false;

        if (filter === 'available') {
            return isAvailable(p);
        }

        if (filter === 'reserved') {
            return reservationCount(p) > 0;
        }

        if (filter === 'purchased') {
            return isPurchased(p);
        }

        return true;
    });

    $('adminProductList').innerHTML = filtered.map(p => {
        const purchased = isPurchased(p);
        const count = reservationCount(p);
        const limit = reservationLimit(p);
        const synced = Boolean(state.products[p.id]);

        let status = 'Tilgjengelig';
        let statusClass = 'status-available';

        if (!synced) {
            status = 'Ikke synkronisert';
            statusClass = 'status-blocked';
        } else if (purchased) {
            status = '✓ Kjøpt';
            statusClass = 'status-purchased';
        } else if (groupBlocked(p)) {
            status = 'Alternativ valgt';
            statusClass = 'status-blocked';
        } else if (count > 0) {
            status = 'Reservert';
            statusClass = 'status-reserved';
        }

        return `
            <div class="admin-product">

                <img
                    class="admin-product-image"
                    src="${escapeHtml(p.image)}"
                    alt="${escapeHtml(p.name)}"
                >

                <div class="admin-product-info">

                    <h3>${escapeHtml(p.name)}</h3>

                    <p>${escapeHtml(p.category)}</p>

                    <p>
                        Reservasjoner:
                        ${count} / ${limit === null ? '∞' : limit}
                    </p>

                    <span class="admin-status ${statusClass}">
                        ${status}
                    </span>

                </div>

                <div class="admin-actions">

                    <button
                        class="btn-purchased"
                        data-purchased="${escapeHtml(p.id)}"
                        ${!synced ? 'disabled' : ''}
                    >
                        ${purchased
                            ? 'Angre kjøpt'
                            : '✓ Marker som kjøpt'}
                    </button>

                </div>

            </div>
        `;
    }).join('');
}

$('productSearch').addEventListener('input', renderProducts);
$('productFilter').addEventListener('change', renderProducts);


// =========================================
// FJERN RESERVASJON
// =========================================

$('reservationList').addEventListener('click', async e => {
    const btn = e.target.closest('[data-remove-product]');

    if (!btn || !isAdmin()) return;

    const productId = btn.dataset.removeProduct;
    const userId = btn.dataset.removeUser;

    if (!confirm('Vil du fjerne denne reservasjonen?')) {
        return;
    }

    btn.disabled = true;

    try {
        requireAdmin();

        await runTransaction(db, async transaction => {
            const pRef = productRef(productId);

            const rRef = doc(
                reservationCollection(productId),
                userId
            );

            const pSnap = await transaction.get(pRef);
            const rSnap = await transaction.get(rRef);

            if (!pSnap.exists() || !rSnap.exists()) {
                throw new Error('Reservasjonen finnes ikke.');
            }

            const count = pSnap.data().count;

            if (!Number.isInteger(count) || count < 1) {
                throw new Error('Ugyldig reservasjonsteller.');
            }

            transaction.delete(rRef);

            transaction.update(pRef, {
                count: count - 1
            });
        });

        toast('Reservasjonen er fjernet.');

    } catch (error) {
        console.error(error);
        toast(error.message);
    } finally {
        btn.disabled = false;
    }
});


// =========================================
// MARKER PRODUKT SOM KJØPT
// =========================================

$('adminProductList').addEventListener('click', async e => {
    const btn = e.target.closest('[data-purchased]');

    if (!btn || !isAdmin()) return;

    const p = products.find(
        item => item.id === btn.dataset.purchased
    );

    if (!p) return;

    const purchased = !isPurchased(p);

    if (!confirm(
        purchased
            ? `Markere ${p.name} som kjøpt?`
            : `Gjøre ${p.name} tilgjengelig igjen?`
    )) {
        return;
    }

    btn.disabled = true;

    try {
        requireAdmin();

        await runTransaction(db, async transaction => {
    const ref = productRef(p.id);
    const snapshot = await transaction.get(ref);

    if (!snapshot.exists()) {
        throw new Error('Produktet er ikke synkronisert.');
    }

    if (purchased && p.reservationGroup) {

        const alternatives = products.filter(other =>
            other.id !== p.id &&
            other.reservationGroup === p.reservationGroup
        );

        for (const other of alternatives) {

            const otherSnapshot = await transaction.get(
                productRef(other.id)
            );

            if (!otherSnapshot.exists()) {
                throw new Error(
                    'Et alternativ er ikke synkronisert.'
                );
            }

            const otherData = otherSnapshot.data();

            if (otherData.count > 0 || otherData.purchased) {
                throw new Error(
                    other.name + ' er allerede reservert eller kjøpt.'
                );
            }
        }
    }

    transaction.update(ref, {
        purchased: purchased
    });
});

        toast(
            purchased
                ? 'Produktet er markert som kjøpt!'
                : 'Kjøpt-status er fjernet.'
        );

    } catch (error) {
        console.error(error);
        toast(error.message);
    } finally {
        btn.disabled = false;
    }
});