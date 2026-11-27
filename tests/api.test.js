import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IncomingMessage, ServerResponse } from 'node:http';
import { PassThrough } from 'node:stream';

const directory = mkdtempSync(join(tmpdir(), 'lume-test-'));
process.env.NODE_ENV = 'test';
process.env.DB_PATH = join(directory, 'test.sqlite');
let server;
let db;
let base;
let cookie;
let application;

before(async () => {
    const module = await import('../server.js');
    db = module.db;
    application = module.app;
    if (process.env.TEST_IN_PROCESS === '1') return;
    server = module.app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    if (db) db.close();
    rmSync(directory, { recursive: true, force: true });
});

async function request(path, method = 'GET', body, useCookie = true) {
    const response = await transport(path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(useCookie && cookie ? { cookie } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (useCookie && response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : await response.text();
    return { response, data };
}

async function transport(path, options = {}) {
    if (process.env.TEST_IN_PROCESS !== '1') return fetch(base + path, options);
    return new Promise((resolve, reject) => {
        const socket = new PassThrough();
        const req = new IncomingMessage(socket);
        req.method = options.method || 'GET';
        req.url = path;
        req.headers = { host: 'localhost', ...Object.fromEntries(Object.entries(options.headers || {}).map(([key, value]) => [key.toLowerCase(), value])) };
        if (options.body) req.headers['content-length'] = Buffer.byteLength(options.body).toString();
        const res = new ServerResponse(req);
        const chunks = [];
        res.write = (chunk, encoding, callback) => {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === 'string' ? encoding : undefined));
            if (typeof encoding === 'function') encoding();
            if (callback) callback();
            return true;
        };
        res.end = (chunk, encoding, callback) => {
            if (chunk) res.write(chunk, encoding);
            res.emit('finish');
            if (typeof encoding === 'function') encoding();
            if (callback) callback();
            const headers = new Headers();
            for (const [key, value] of Object.entries(res.getHeaders())) headers.set(key, Array.isArray(value) ? value.join(', ') : String(value));
            resolve(new Response(Buffer.concat(chunks), { status: res.statusCode, headers }));
        };
        req.on('error', reject);
        application.handle(req, res);
        if (options.body) req.push(options.body);
        req.push(null);
    });
}

test('AJAX store workflow with SQLite persistence and session isolation', async () => {
    const state = await request('/api/state');
    assert.equal(state.data.cart.count, 0);
    assert.ok(cookie.startsWith('lume_session='));
    const listing = await request('/api/products');
    assert.equal(listing.data.total, 24);
    const categories = await request('/api/categories');
    assert.equal(categories.data.length, 8);
    const sweets = await request('/api/products?category=sweets');
    assert.ok(sweets.data.items.every(product => product.category === 'sweets'));
    const sorted = await request('/api/products?sort=asc');
    assert.ok(sorted.data.items.every((product, index, all) => !index || product.price >= all[index - 1].price));
    const search = await request('/api/products?q=' + encodeURIComponent('Ваниль'));
    assert.ok(search.data.items.some(product => product.id === 3));
    assert.equal((await request('/api/products?q=' + encodeURIComponent('люМЕ'))).data.items[0].id, 4);
    assert.equal((await request('/api/products/99999')).response.status, 404);
    const multiword = await request('/api/products?q=' + encodeURIComponent('сандал ваниль'));
    assert.ok(multiword.data.items.some(product => product.id === 3));
    const categorySearch = await request('/api/products?q=' + encodeURIComponent('аксессуары'));
    assert.ok(categorySearch.data.items.length > 0);
    assert.ok(categorySearch.data.items.every(product => product.category === 'accessories'));
    assert.equal((await request('/api/products/invalid')).response.status, 404);
    assert.equal((await request('/api/cart', 'POST', { productId: 1, quantity: -1 })).response.status, 400);
    assert.equal((await request('/api/cart', 'POST', { productId: 1, quantity: 1 })).data.subtotal, 3490);
    assert.equal((await request('/api/cart/1', 'PATCH', { quantity: 2 })).data.count, 2);
    assert.equal((await request('/api/state', 'GET', undefined, false)).data.cart.count, 0);
    await request('/api/favorites/3', 'PUT');
    await request('/api/favorites/3', 'PUT');
    assert.deepEqual((await request('/api/state')).data.favorites, [3]);
    assert.equal((await request('/api/products?favorites=1')).data.total, 1);
    await request('/api/favorites/3', 'DELETE');
    assert.deepEqual((await request('/api/state')).data.favorites, []);
    assert.equal((await request('/api/orders', 'POST', {})).response.status, 400);
    const order = await request('/api/orders', 'POST', { name: 'Анна Иванова', email: 'test@example.com', phone: '+79990000000', address: 'Москва, улица Примерная, дом 10', delivery: 'courier', total: 1 });
    assert.equal(order.response.status, 201);
    assert.equal(order.data.total, 6980);
    assert.equal((await request('/api/cart')).data.count, 0);
    assert.equal(db.prepare('SELECT total FROM orders WHERE id = ?').get(order.data.id).total, 6980);
    assert.equal(db.prepare('SELECT stock FROM products WHERE id = 1').get().stock, 18);
    await request('/api/cart', 'POST', { productId: 3 });
    const pickup = await request('/api/orders', 'POST', { name: 'Анна Иванова', email: 'test@example.com', phone: '+79990000000', address: 'Москва, пункт выдачи на Примерной, 10', delivery: 'pickup' });
    assert.equal(pickup.data.total, 1280);
    assert.equal((await request('/api/orders', 'POST', { name: 'Анна Иванова', email: 'test@example.com', phone: '+79990000000', address: 'Москва, пункт выдачи на Примерной, 10', delivery: 'pickup' })).response.status, 400);
    await request('/api/cart', 'POST', { productId: 2 });
    assert.equal((await request('/api/cart/2', 'DELETE')).data.count, 0);
    assert.equal((await request('/api/messages', 'POST', { name: 'А', email: 'bad', message: 'Hi' })).response.status, 400);
    const message = await request('/api/messages', 'POST', { name: 'Анна', email: 'test@example.com', message: 'Помогите выбрать подарок для близкого человека.' });
    assert.equal(message.response.status, 201);
    assert.ok(db.prepare('SELECT id FROM messages WHERE id = ?').get(message.data.id));
    assert.equal((await request('/api/products?q=' + encodeURIComponent("' OR 1=1 --"))).data.total, 0);
    const denied = await transport('/api/cart', { method: 'POST', headers: { origin: 'https://example.org', 'content-type': 'application/json' }, body: '{}' });
    assert.equal(denied.status, 403);
});

test('separate pages and local assets are served', async () => {
    for (const page of ['index', 'catalog', 'product', 'about', 'delivery', 'contacts', 'favorites', 'cart', 'checkout']) {
        const result = await request(`/${page}.html`);
        assert.equal(result.response.status, 200);
        assert.ok(!/учебн|демо|проект/i.test(result.data));
        assert.match(result.data, /<html lang="ru">/);
    }
    for (const asset of ['hero', 'mug', 'necklace', 'card', 'macarons', 'set', 'candle', 'gifts', 'chocolate', 'bear', 'decor']) {
        const response = await transport(`/assets/${asset}.jpg`);
        assert.equal(response.status, 200, asset);
    }
    assert.equal((await request('/missing')).response.status, 404);
});
