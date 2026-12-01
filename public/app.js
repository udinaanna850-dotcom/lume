const $ = selector => document.querySelector(selector);
const page = document.body.dataset.page;
const money = value => new Intl.NumberFormat('ru-RU').format(value) + ' ₽';
const escapeHTML = value =>
    String(value).replace(
        /[&<>"']/g,
        character =>
            ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]
    );
const heart =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 22l8.8-9.6a5.5 5.5 0 0 0 0-7.8Z"/></svg>';
const bag =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 3 3 14h12l3-10H4m4 14h.1M17 21h.1"/></svg>';
const kind = {
    sets: 'Подарочный набор',
    candles: 'Ароматическая свеча',
    sweets: 'Сладкий подарок',
    toys: 'Мягкая игрушка',
    tableware: 'Кружка',
    decor: 'Декор для дома',
    accessories: 'Украшение',
    cards: 'Открытка'
};
let state = { cart: { items: [], count: 0, subtotal: 0 }, favorites: [] };
let listingController;
let listingVersion = 0;
let toastTimer;
let searchTimer;
let requestQueue = Promise.resolve();

async function api(path, options = {}) {
    const response = await fetch('/api' + path, {
        credentials: 'same-origin',
        ...options,
        headers: { 'Content-Type': 'application/json', ...options.headers }
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось выполнить запрос');
    return data;
}

function notify(message) {
    clearTimeout(toastTimer);
    $('.toast').textContent = message;
    $('.toast').classList.add('visible');
    toastTimer = setTimeout(() => $('.toast').classList.remove('visible'), 3500);
}

function productPhoto(product) {
    return `<img class="product-image" src="${escapeHTML(product.image)}" alt="${escapeHTML(product.name)}" loading="lazy" decoding="async" width="1024" height="1024">`;
}

function cartControl(product) {
    const quantity = state.cart.items.find(item => item.id === product.id)?.quantity || 0;
    const limit = Math.min(99, product.stock);
    return `<div class="cart-control" data-cart-control="${product.id}" data-stock="${product.stock}">${quantity ? `<div class="quantity"><button data-quantity="${product.id}" data-value="${quantity - 1}" aria-label="Уменьшить количество">−</button><span aria-live="polite">${quantity}</span><button data-quantity="${product.id}" data-value="${quantity + 1}" aria-label="Увеличить количество" ${quantity >= limit ? 'disabled' : ''}>+</button></div>` : `<button class="add-button" data-add="${product.id}" ${limit < 1 ? 'disabled' : ''} aria-label="В корзину">${bag}<span>В корзину</span></button>`}</div>`;
}

function syncCartControls() {
    document.querySelectorAll('[data-cart-control]').forEach(control => {
        const product = {
            id: Number(control.dataset.cartControl),
            stock: Number(control.dataset.stock)
        };
        control.outerHTML = cartControl(product);
    });
}

async function refreshState() {
    state = await api('/state');
    $('#cart-count').textContent = state.cart.count;
    syncCartControls();
    $('#favorite-count').textContent = state.favorites.length;
    $('#favorite-count').hidden = !state.favorites.length;
    document.querySelectorAll('[data-favorite]').forEach(button => {
        const selected = state.favorites.includes(Number(button.dataset.favorite));
        button.classList.toggle('selected', selected);
        button.setAttribute('aria-pressed', selected);
        button.setAttribute(
            'aria-label',
            selected ? 'Убрать из избранного' : 'Добавить в избранное'
        );
    });
}

function card(product) {
    const selected = state.favorites.includes(product.id);
    return `<article class="product-card"><div class="product-photo"><a href="/product.html?id=${product.id}" aria-label="${escapeHTML(product.name)}">${productPhoto(product)}</a>${product.badge ? `<span class="badge">${escapeHTML(product.badge)}</span>` : ''}<button class="favorite-button ${selected ? 'selected' : ''}" data-favorite="${product.id}" aria-pressed="${selected}" aria-label="${selected ? 'Убрать из избранного' : 'Добавить в избранное'}">${heart}</button></div><div class="product-info"><a href="/product.html?id=${product.id}"><span class="product-kind">${kind[product.category]}</span><span class="product-name">${escapeHTML(product.name)}</span></a><div class="product-bottom"><span class="price">${money(product.price)}</span>${cartControl(product)}</div></div></article>`;
}

async function renderCategories() {
    const categories = await api('/categories');
    if ($('#categories'))
        $('#categories').innerHTML = categories
            .map(
                category =>
                    `<a class="category" href="/catalog.html?category=${category.id}"><img src="/assets/product-${{ sets: 1, candles: 3, sweets: 2, toys: 4, tableware: 5, decor: 7, accessories: 8, cards: 9 }[category.id]}.jpg" alt="" loading="lazy"><span>${category.name}</span></a>`
            )
            .join('');
    if ($('#category-filters')) {
        const selected = new URLSearchParams(location.search).get('category') || '';
        $('#category-filters').innerHTML = [{ id: '', name: 'Все подарки' }, ...categories]
            .map(
                category =>
                    `<a href="/catalog.html${category.id ? '?category=' + category.id : ''}" data-category="${category.id}" class="${selected === category.id ? 'active' : ''}" ${selected === category.id ? 'aria-current="true"' : ''}>${category.name}</a>`
            )
            .join('');
    }
}

async function loadProducts() {
    if (!$('#products')) return;
    if (listingController) listingController.abort();
    listingController = new AbortController();
    const version = ++listingVersion;
    const controller = listingController;
    $('#products').setAttribute('aria-busy', 'true');
    $('#results-status').textContent = 'Подбираем подарки…';
    const params =
        page === 'catalog' ? new URLSearchParams(location.search) : new URLSearchParams();
    if (page === 'home' || page === 'product') params.set('limit', '5');
    if (page === 'favorites') params.set('favorites', '1');
    try {
        const data = await api('/products?' + params, { signal: controller.signal });
        if (version !== listingVersion) return;
        $('#products').innerHTML = data.items.map(card).join('');
        revealElements();
        $('#listing-empty').hidden = data.items.length > 0;
        $('#results-status').textContent =
            page === 'home' || page === 'product' ? '' : `Найдено подарков: ${data.total}`;
    } catch (error) {
        if (error.name === 'AbortError' || version !== listingVersion) return;
        $('#results-status').textContent = error.message;
    } finally {
        if (version === listingVersion) $('#products').setAttribute('aria-busy', 'false');
    }
}

function updateCatalogParams(changes, replace = false) {
    const params = new URLSearchParams(location.search);
    for (const [key, value] of Object.entries(changes)) {
        if (value) params.set(key, value);
        else params.delete(key);
    }
    history[replace ? 'replaceState' : 'pushState'](
        {},
        '',
        '/catalog.html' + (params.size ? '?' + params : '')
    );
    syncCatalogControls();
    loadProducts();
}

function syncCatalogControls() {
    const params = new URLSearchParams(location.search);
    $('#search').value = params.get('q') || '';
    $('#sort').value = ['asc', 'desc'].includes(params.get('sort'))
        ? params.get('sort')
        : 'popular';
    document.querySelectorAll('[data-category]').forEach(link => {
        const active = link.dataset.category === (params.get('category') || '');
        link.classList.toggle('active', active);
        if (active) link.setAttribute('aria-current', 'true');
        else link.removeAttribute('aria-current');
    });
}

function deliveryFee(method = 'courier') {
    return state.cart.subtotal >= 5000 ? 0 : method === 'courier' ? 490 : 290;
}

function summary(checkout = false) {
    const fee = deliveryFee($('#delivery-method')?.value || 'courier');
    return `<h2>Ваш заказ</h2>${checkout ? state.cart.items.map(product => `<div class="summary-product"><div class="summary-line"><span>${escapeHTML(product.name)} × ${product.quantity}</span><span>${money(product.price * product.quantity)}</span></div></div>`).join('') : ''}<div class="summary-line"><span>Товары (${state.cart.count})</span><span>${money(state.cart.subtotal)}</span></div><div class="summary-line"><span>Подарочная упаковка</span><span>Включена</span></div><div class="summary-line"><span>${checkout ? 'Доставка' : 'Курьерская доставка'}</span><span>${fee ? money(fee) : 'Бесплатно'}</span></div><div class="summary-line total"><span>Итого</span><strong>${money(state.cart.subtotal + fee)}</strong></div>${checkout ? '' : '<a class="button" href="/checkout.html">Оформить заказ →</a><p>Способ доставки можно изменить при оформлении. Бесплатная доставка от 5 000 ₽.</p>'}`;
}

function renderCart() {
    if (!state.cart.items.length) {
        $('#cart-page').innerHTML =
            '<div class="empty"><h2>Здесь пока тихо</h2><p>Добавьте подарок, который расскажет о ваших чувствах.</p><a class="button" href="/catalog.html">Выбрать подарок →</a></div>';
        return;
    }
    $('#cart-page').innerHTML =
        `<div class="cart-layout"><div>${state.cart.items.map(product => `<article class="cart-row">${productPhoto(product)}<div><h3><a href="/product.html?id=${product.id}">${escapeHTML(product.name)}</a></h3><p>${money(product.price)}</p><div class="quantity"><button data-quantity="${product.id}" data-value="${product.quantity - 1}" aria-label="Уменьшить количество ${escapeHTML(product.name)}">−</button><span>${product.quantity}</span><button data-quantity="${product.id}" data-value="${product.quantity + 1}" aria-label="Увеличить количество ${escapeHTML(product.name)}" ${product.quantity >= Math.min(99, product.stock) ? 'disabled' : ''}>+</button></div><button class="cart-remove" data-remove="${product.id}" aria-label="Удалить ${escapeHTML(product.name)}">×</button></div><span class="price">${money(product.price * product.quantity)}</span></article>`).join('')}</div><aside class="order-summary">${summary()}</aside></div>`;
}

async function loadDetail() {
    const id = new URLSearchParams(location.search).get('id');
    try {
        const product = await api('/products/' + encodeURIComponent(id || ''));
        document.title = product.name + ' — LUMÉ';
        $('#crumb-name').textContent = product.name;
        $('#product-detail').innerHTML =
            `<article class="product-detail"><div class="detail-photo">${productPhoto(product)}</div><div class="detail-copy"><p class="eyebrow">${kind[product.category].toUpperCase()}</p><h1>${escapeHTML(product.name)}</h1><div class="detail-price">${money(product.price)}</div><p>${escapeHTML(product.description)}</p><div class="detail-actions">${cartControl(product)}<button class="favorite-button ${state.favorites.includes(product.id) ? 'selected' : ''}" data-favorite="${product.id}" aria-label="Добавить в избранное" aria-pressed="${state.favorites.includes(product.id)}">${heart}</button></div><p>✧ Подарочная упаковка включена</p><details open><summary>Детали подарка</summary><p>${escapeHTML(product.details)}</p></details><details><summary>Доставка и оплата</summary><p>Курьером — 490 ₽, в пункт выдачи — 290 ₽. При заказе от 5 000 ₽ доставка бесплатна. Оплата при получении. <a class="text-link" href="/delivery.html">Подробнее →</a></p></details></div></article>`;
    } catch (error) {
        $('#product-detail').innerHTML =
            `<div class="empty"><h2>Не удалось найти подарок</h2><p>${escapeHTML(error.message)}</p><a class="button" href="/catalog.html">Вернуться в каталог →</a></div>`;
    }
}

document.addEventListener('click', event => {
    const category = event.target.closest('[data-category]');
    if (category && page === 'catalog' && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        clearTimeout(searchTimer);
        updateCatalogParams({ q: $('#search').value.trim(), category: category.dataset.category });
        return;
    }
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    const action = button.dataset;
    if (!action.add && !action.favorite && !action.quantity && !action.remove) return;
    button.disabled = true;
    requestQueue = requestQueue.then(async () => {
        try {
            if (action.add) {
                await api('/cart', {
                    method: 'POST',
                    body: JSON.stringify({ productId: Number(action.add), quantity: 1 })
                });
                notify('Подарок добавлен в корзину');
            }
            if (action.favorite) {
                const selected = state.favorites.includes(Number(action.favorite));
                await api('/favorites/' + action.favorite, { method: selected ? 'DELETE' : 'PUT' });
                notify(selected ? 'Подарок убран из избранного' : 'Подарок сохранён в избранном');
            }
            if (action.quantity || action.remove) {
                const quantity = Number(action.value);
                const remove = Boolean(action.remove) || quantity === 0;
                await api('/cart/' + (action.quantity || action.remove), {
                    method: remove ? 'DELETE' : 'PATCH',
                    body: remove ? undefined : JSON.stringify({ quantity })
                });
            }
            await refreshState();
            if (page === 'cart') renderCart();
            if (page === 'favorites' && action.favorite) await loadProducts();
        } catch (error) {
            notify(error.message);
        } finally {
            button.disabled = false;
        }
    });
});

$('.menu-toggle').addEventListener('click', () => {
    const open = $('.navigation').classList.toggle('open');
    $('.menu-toggle').setAttribute('aria-expanded', open);
});

if (page === 'catalog') {
    syncCatalogControls();
    $('#catalog-form').addEventListener('submit', event => {
        event.preventDefault();
        clearTimeout(searchTimer);
        updateCatalogParams({ q: $('#search').value.trim(), sort: $('#sort').value });
    });
    $('#search').addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(
            () => updateCatalogParams({ q: $('#search').value.trim() }, true),
            180
        );
    });
    $('#sort').addEventListener('change', () => {
        clearTimeout(searchTimer);
        updateCatalogParams({ q: $('#search').value.trim(), sort: $('#sort').value });
    });
    window.addEventListener('popstate', () => {
        clearTimeout(searchTimer);
        syncCatalogControls();
        loadProducts();
    });
}

let revealObserver;
function revealElements() {
    if (page === 'home') return;
    if (
        typeof IntersectionObserver === 'undefined' ||
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    )
        return;
    if (!revealObserver)
        revealObserver = new IntersectionObserver(
            entries => {
                entries.forEach(entry => {
                    if (entry.isIntersecting) {
                        entry.target.classList.add('revealed');
                        revealObserver.unobserve(entry.target);
                    }
                });
            },
            { threshold: 0.08 }
        );
    document
        .querySelectorAll(
            '.product-card, .category, .story, .occasion, .info-card, .values article'
        )
        .forEach(element => {
            if (!element.classList.contains('reveal')) {
                element.classList.add('reveal');
                revealObserver.observe(element);
            }
        });
}
revealElements();

if ($('#contact-form'))
    $('#contact-form').addEventListener('submit', async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const button = form.querySelector('button[type="submit"]');
        button.disabled = true;
        try {
            await api('/messages', {
                method: 'POST',
                body: JSON.stringify(Object.fromEntries(new FormData(form)))
            });
            form.reset();
            form.querySelector('.form-status').textContent =
                'Спасибо! Ваше сообщение получено и сохранено. Вернёмся с ответом по указанной почте.';
        } catch (error) {
            form.querySelector('.form-status').textContent = error.message;
        } finally {
            button.disabled = false;
        }
    });

if ($('#checkout-form')) {
    $('#delivery-method').addEventListener('change', () => {
        $('#order-summary').innerHTML = summary(true);
    });
    $('#checkout-form').addEventListener('submit', async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const button = form.querySelector('button[type="submit"]');
        button.disabled = true;
        try {
            const order = await api('/orders', {
                method: 'POST',
                body: JSON.stringify(Object.fromEntries(new FormData(form)))
            });
            $('.checkout-layout').hidden = true;
            $('#order-success').hidden = false;
            $('#order-success').innerHTML =
                `<p class="eyebrow">СПАСИБО ЗА ВАШ ВЫБОР</p><h2>Ваш заказ принят ♡</h2><p>Номер заказа: ${escapeHTML(order.id)}</p><p>Сумма к оплате при получении: <strong>${money(order.total)}</strong></p><p>Сохраните номер заказа для дальнейшего обращения.</p><a class="button" href="/catalog.html">Продолжить выбирать подарки →</a>`;
            await refreshState();
            $('#order-success').scrollIntoView({ behavior: 'smooth' });
        } catch (error) {
            form.querySelector('.form-status').textContent = error.message;
        } finally {
            button.disabled = false;
        }
    });
}

async function init() {
    try {
        await refreshState();
        if ($('#categories') || $('#category-filters')) await renderCategories();
        if ($('#products')) await loadProducts();
        if (page === 'product') await loadDetail();
        if (page === 'cart') renderCart();
        if (page === 'checkout') {
            if (!state.cart.items.length) {
                $('.checkout-layout').hidden = true;
                $('#order-success').hidden = false;
                $('#order-success').innerHTML =
                    '<h2>Сначала выберем подарки</h2><p>Добавьте товары в корзину, чтобы оформить заказ.</p><a class="button" href="/catalog.html">Открыть каталог →</a>';
            } else $('#order-summary').innerHTML = summary(true);
        }
    } catch (error) {
        notify('Не удалось связаться с магазином. Обновите страницу.');
        if ($('#results-status')) $('#results-status').textContent = error.message;
    }
}

init();
