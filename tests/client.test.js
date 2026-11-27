import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { products, categories } from '../seed.js';

const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');

function fixture(page) {
    const nodes = new Map();
    const events = {};
    const requests = [];
    const favorites = new Set();
    const cart = new Map();
    let search = '';
    const node = () => ({
        value: '', innerHTML: '', textContent: '', hidden: false, disabled: false, fields: {},
        classList: { add() {}, remove() {}, toggle() { return true; } },
        setAttribute() {}, removeAttribute() {}, scrollIntoView() {},
        addEventListener(type, fn) { this[type] = fn; },
        querySelector(selector) { if (!this.children) this.children = new Map(); if (!this.children.has(selector)) this.children.set(selector, node()); return this.children.get(selector); },
        reset() { this.wasReset = true; }
    });
    const selectors = ['.toast', '.menu-toggle', '.navigation', '#cart-count', '#favorite-count'];
    if (['catalog', 'favorites'].includes(page)) selectors.push('#products', '#results-status', '#listing-empty');
    if (page === 'catalog') selectors.push('#search', '#sort', '#catalog-form', '#category-filters');
    if (page === 'cart') selectors.push('#cart-page');
    if (page === 'contacts') selectors.push('#contact-form');
    if (page === 'checkout') selectors.push('#checkout-form', '#delivery-method', '#order-summary', '#order-success', '.checkout-layout');
    for (const selector of selectors) nodes.set(selector, node());
    const cartData = () => {
        const items = [...cart].map(([id, quantity]) => ({ ...products.find(p => p.id === id), quantity }));
        return { items, count: items.reduce((sum, p) => sum + p.quantity, 0), subtotal: items.reduce((sum, p) => sum + p.quantity * p.price, 0) };
    };
    const context = vm.createContext({
        document: {
            body: { dataset: { page } }, querySelector: selector => nodes.get(selector) || null,
            querySelectorAll: () => [], addEventListener: (type, fn) => { events[type] = fn; }
        },
        location: { get search() { return search; } },
        history: { pushState(a, b, url) { search = new URL(url, 'http://localhost').search; }, replaceState(a, b, url) { search = new URL(url, 'http://localhost').search; } },
        window: { addEventListener() {} },
        Intl, URLSearchParams, AbortController,
        FormData: class { constructor(form) { this.form = form; } [Symbol.iterator]() { return Object.entries(this.form.fields)[Symbol.iterator](); } },
        setTimeout: (fn, ms) => ms < 1000 ? setTimeout(fn, ms) : 0,
        clearTimeout,
        fetch: async (url, options = {}) => {
            requests.push({ url, ...options });
            const route = new URL(url, 'http://localhost');
            const body = options.body ? JSON.parse(options.body) : {};
            let data;
            if (route.pathname === '/api/state') data = { cart: cartData(), favorites: [...favorites] };
            if (route.pathname === '/api/categories') data = categories;
            if (route.pathname === '/api/products') {
                let items = products.filter(p => !route.searchParams.get('favorites') || favorites.has(p.id));
                if (route.searchParams.get('q')) items = items.filter(p => p.name.includes(route.searchParams.get('q')));
                data = { items, total: items.length };
            }
            if (route.pathname === '/api/cart') { cart.set(body.productId, (cart.get(body.productId) || 0) + body.quantity); data = cartData(); }
            if (route.pathname.startsWith('/api/cart/')) {
                const id = Number(route.pathname.split('/').at(-1));
                if (options.method === 'DELETE') cart.delete(id);
                else cart.set(id, body.quantity);
                data = cartData();
            }
            if (route.pathname.startsWith('/api/favorites/')) {
                const id = Number(route.pathname.split('/').at(-1));
                if (options.method === 'DELETE') favorites.delete(id); else favorites.add(id);
                data = { success: true };
            }
            if (route.pathname === '/api/orders') { data = { id: 'order-123', total: cartData().subtotal + 490 }; cart.clear(); }
            if (route.pathname === '/api/messages') data = { id: 'message-123' };
            if (!data) throw new Error('Unexpected request ' + url);
            return { ok: true, json: async () => data };
        }
    });
    vm.runInContext(source, context);
    const ready = () => vm.runInContext('init()', context);
    const click = async dataset => {
        const button = { dataset, disabled: false };
        events.click({ target: { closest: selector => selector === 'button' ? button : null } });
        await vm.runInContext('requestQueue', context);
    };
    return { nodes, requests, cart, favorites, ready, click, context };
}

test('client uses Fetch for catalog, cart and favorites without page reload', async () => {
    const app = fixture('catalog');
    await app.ready();
    assert.match(app.nodes.get('#products').innerHTML, /Уютный вечер/);
    await app.click({ add: '1' });
    assert.equal(app.cart.get(1), 1);
    assert.equal(app.nodes.get('#cart-count').textContent, 1);
    await app.click({ favorite: '2' });
    assert.ok(app.favorites.has(2));
    await app.click({ favorite: '2' });
    assert.equal(app.favorites.size, 0);
    app.nodes.get('#search').value = 'Мишка';
    app.nodes.get('#sort').value = 'asc';
    app.nodes.get('#catalog-form').submit({ preventDefault() {} });
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(app.requests.some(req => req.url.includes('q=') && req.url.includes('sort=asc')));
    assert.match(app.nodes.get('#products').innerHTML, /Мишка Люме/);
    assert.ok(!app.nodes.get('#products').innerHTML.includes('Уютный вечер'));
});

test('cart quantity and deletion are asynchronous server requests', async () => {
    const app = fixture('cart');
    app.cart.set(1, 1);
    await app.ready();
    assert.match(app.nodes.get('#cart-page').innerHTML, /Оформить заказ/);
    await app.click({ quantity: '1', value: '2' });
    assert.equal(app.cart.get(1), 2);
    await app.click({ remove: '1' });
    assert.equal(app.cart.size, 0);
    assert.match(app.nodes.get('#cart-page').innerHTML, /Здесь пока тихо/);
});

test('checkout sends customer fields and shows the saved order', async () => {
    const app = fixture('checkout');
    app.cart.set(1, 1);
    await app.ready();
    const form = app.nodes.get('#checkout-form');
    form.fields = { name: 'Анна', email: 'test@example.com', phone: '+79990000000', address: 'Примерный адрес, 10', delivery: 'courier' };
    await form.submit({ preventDefault() {}, currentTarget: form });
    assert.equal(app.nodes.get('.checkout-layout').hidden, true);
    assert.match(app.nodes.get('#order-success').innerHTML, /order-123/);
    assert.equal(JSON.parse(app.requests.find(req => req.url === '/api/orders').body).name, 'Анна');
});

test('contact form posts with Fetch and reports success', async () => {
    const app = fixture('contacts');
    await app.ready();
    const form = app.nodes.get('#contact-form');
    form.fields = { name: 'Анна', email: 'test@example.com', message: 'Помогите выбрать подарок' };
    await form.submit({ preventDefault() {}, currentTarget: form });
    assert.equal(form.wasReset, true);
    assert.match(form.querySelector('.form-status').textContent, /сообщение получено/);
    assert.ok(app.requests.some(req => req.url === '/api/messages' && req.method === 'POST'));
});

test('product controls show quantity, stock limit and return to add after removal', async () => {
    const app = fixture('catalog');
    await app.ready();
    const render = () => vm.runInContext('cartControl({ id: 1, stock: 2 })', app.context);
    assert.match(render(), /data-add="1"/);
    await app.click({ add: '1' });
    assert.match(render(), /aria-live="polite">1</);
    assert.match(render(), /data-value="0"/);
    await app.click({ quantity: '1', value: '2' });
    assert.match(render(), /data-value="3"[^>]*disabled/);
    await app.click({ quantity: '1', value: '0' });
    assert.match(render(), /data-add="1"/);
    assert.match(app.nodes.get('#products').innerHTML, /class="product-name">Уютный вечер<\/span>/);
});

test('typing search replaces history and keeps final query', async () => {
    const app = fixture('catalog');
    await app.ready();
    app.nodes.get('#search').value = 'Ми';
    app.nodes.get('#search').input();
    app.nodes.get('#search').value = 'Мишка';
    app.nodes.get('#search').input();
    await new Promise(resolve => setTimeout(resolve, 220));
    assert.match(app.nodes.get('#products').innerHTML, /Мишка Люме/);
    assert.ok(!app.nodes.get('#products').innerHTML.includes('Уютный вечер'));
});
