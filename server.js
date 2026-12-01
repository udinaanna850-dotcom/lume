import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { categories, products } from './seed.js';

const root = dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.DB_PATH || resolve(root, 'data/lume.sqlite');
mkdirSync(dirname(dbPath), { recursive: true });
export const db = new DatabaseSync(dbPath);
db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS products (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL,
        price INTEGER NOT NULL CHECK(price > 0), image TEXT NOT NULL, badge TEXT NOT NULL,
        description TEXT NOT NULL, details TEXT NOT NULL, stock INTEGER NOT NULL CHECK(stock >= 0)
    );
    CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS cart (
        session_id TEXT REFERENCES sessions(id), product_id INTEGER REFERENCES products(id),
        quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 99), PRIMARY KEY(session_id, product_id)
    );
    CREATE TABLE IF NOT EXISTS favorites (
        session_id TEXT REFERENCES sessions(id), product_id INTEGER REFERENCES products(id),
        PRIMARY KEY(session_id, product_id)
    );
    CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY, session_id TEXT REFERENCES sessions(id), name TEXT NOT NULL,
        email TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL, delivery TEXT NOT NULL,
        total INTEGER NOT NULL, items TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL,
        message TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
`);
const insert = db.prepare('INSERT OR IGNORE INTO products VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
for (const p of products)
    insert.run(
        p.id,
        p.name,
        p.category,
        p.price,
        p.image,
        p.badge,
        p.description,
        p.details,
        p.stock
    );
const updatePhoto = db.prepare(
    "UPDATE products SET image = ? WHERE id = ? AND (image LIKE '/assets/%.jpg' OR image LIKE '/assets/product-%.png')"
);
for (const p of products) updatePhoto.run(p.image, p.id);

export const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
    );
    next();
});
app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    const origin = req.get('origin');
    if (origin && origin !== `${req.protocol}://${req.get('host')}`)
        return res.status(403).json({ error: 'Источник запроса не разрешён' });
    const cookie = req.headers.cookie
        ?.split(';')
        .map(value => value.trim())
        .find(value => value.startsWith('lume_session='))
        ?.slice(13);
    if (cookie && db.prepare('SELECT id FROM sessions WHERE id = ?').get(cookie)) {
        req.sessionId = cookie;
    } else {
        req.sessionId = randomUUID();
        db.prepare('INSERT INTO sessions(id) VALUES (?)').run(req.sessionId);
        res.cookie('lume_session', req.sessionId, {
            httpOnly: true,
            sameSite: 'strict',
            secure: req.secure,
            maxAge: 30 * 86400000
        });
    }
    next();
});

const getProduct = id =>
    Number.isSafeInteger(id) && id > 0
        ? db.prepare('SELECT * FROM products WHERE id = ?').get(id)
        : undefined;
const cartFor = session => {
    const items = db
        .prepare(
            'SELECT p.*, c.quantity FROM cart c JOIN products p ON p.id = c.product_id WHERE c.session_id = ? ORDER BY p.id'
        )
        .all(session);
    return {
        items,
        count: items.reduce((sum, p) => sum + p.quantity, 0),
        subtotal: items.reduce((sum, p) => sum + p.price * p.quantity, 0)
    };
};
const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

app.get('/api/categories', (req, res) => res.json(categories));
app.get('/api/products', (req, res) => {
    const clauses = [];
    const values = [];
    if (req.query.category) {
        clauses.push('category = ?');
        values.push(String(req.query.category));
    }
    if (req.query.favorites === '1') {
        clauses.push('id IN (SELECT product_id FROM favorites WHERE session_id = ?)');
        values.push(req.sessionId);
    }
    const order =
        { asc: 'price ASC, id ASC', desc: 'price DESC, id ASC', popular: 'id ASC' }[
            req.query.sort
        ] || 'id ASC';
    let items = db
        .prepare(
            `SELECT * FROM products ${clauses.length ? 'WHERE ' + clauses.join(' AND ') : ''} ORDER BY ${order}`
        )
        .all(...values);
    const normalize = value =>
        value
            .toLocaleLowerCase('ru')
            .replaceAll('ё', 'е')
            .replace(/[^а-яa-z0-9]+/gi, ' ')
            .trim();
    const words = normalize(text(req.query.q, 100)).split(/\s+/).filter(Boolean);
    if (words.length)
        items = items.filter(product => {
            const category = categories.find(item => item.id === product.category)?.name || '';
            const haystack = normalize(`${product.name} ${product.description} ${category}`);
            return words.every(word => haystack.includes(word));
        });
    const total = items.length;
    if (req.query.limit)
        items = items.slice(0, Math.max(1, Math.min(100, Number(req.query.limit) || 24)));
    res.json({ items, total });
});
app.get('/api/products/:id', (req, res) => {
    const product = getProduct(Number(req.params.id));
    if (!product) return res.status(404).json({ error: 'Подарок не найден' });
    res.json(product);
});
app.get('/api/state', (req, res) =>
    res.json({
        cart: cartFor(req.sessionId),
        favorites: db
            .prepare('SELECT product_id FROM favorites WHERE session_id = ?')
            .all(req.sessionId)
            .map(row => row.product_id)
    })
);
app.get('/api/cart', (req, res) => res.json(cartFor(req.sessionId)));
app.post('/api/cart', (req, res) => {
    const id = Number(req.body.productId);
    const quantity = req.body.quantity ?? 1;
    const product = getProduct(id);
    if (!product) return res.status(404).json({ error: 'Товар не найден' });
    const previous =
        db
            .prepare('SELECT quantity FROM cart WHERE session_id = ? AND product_id = ?')
            .get(req.sessionId, id)?.quantity || 0;
    if (
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        previous + quantity > Math.min(99, product.stock)
    )
        return res.status(400).json({ error: 'Недопустимое количество товара' });
    db.prepare(
        'INSERT INTO cart VALUES (?, ?, ?) ON CONFLICT(session_id, product_id) DO UPDATE SET quantity = quantity + excluded.quantity'
    ).run(req.sessionId, id, quantity);
    res.json(cartFor(req.sessionId));
});
app.patch('/api/cart/:id', (req, res) => {
    const id = Number(req.params.id);
    const quantity = req.body.quantity;
    const product = getProduct(id);
    if (
        !product ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > Math.min(99, product.stock)
    )
        return res.status(400).json({ error: 'Проверьте количество товара' });
    db.prepare('UPDATE cart SET quantity = ? WHERE session_id = ? AND product_id = ?').run(
        quantity,
        req.sessionId,
        id
    );
    res.json(cartFor(req.sessionId));
});
app.delete('/api/cart/:id', (req, res) => {
    db.prepare('DELETE FROM cart WHERE session_id = ? AND product_id = ?').run(
        req.sessionId,
        Number(req.params.id)
    );
    res.json(cartFor(req.sessionId));
});
app.put('/api/favorites/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!getProduct(id)) return res.status(404).json({ error: 'Товар не найден' });
    db.prepare('INSERT OR IGNORE INTO favorites VALUES (?, ?)').run(req.sessionId, id);
    res.json({ success: true });
});
app.delete('/api/favorites/:id', (req, res) => {
    db.prepare('DELETE FROM favorites WHERE session_id = ? AND product_id = ?').run(
        req.sessionId,
        Number(req.params.id)
    );
    res.json({ success: true });
});
app.post('/api/orders', (req, res) => {
    const name = text(req.body.name, 100);
    const email = text(req.body.email, 150);
    const phone = text(req.body.phone, 30);
    const address = text(req.body.address, 500);
    const delivery = req.body.delivery;
    if (
        name.length < 2 ||
        !validEmail(email) ||
        phone.replace(/\D/g, '').length < 10 ||
        address.length < 8 ||
        !['courier', 'pickup'].includes(delivery)
    )
        return res
            .status(400)
            .json({ error: 'Заполните имя, email, телефон и полный адрес доставки' });
    db.exec('BEGIN IMMEDIATE');
    try {
        const cart = cartFor(req.sessionId);
        if (!cart.items.length) throw new Error('Добавьте подарки в корзину');
        if (cart.items.some(item => item.quantity > item.stock))
            throw new Error('Некоторые товары закончились. Обновите корзину');
        const fee = cart.subtotal >= 5000 ? 0 : delivery === 'courier' ? 490 : 290;
        const id = randomUUID();
        db.prepare(
            'INSERT INTO orders(id,session_id,name,email,phone,address,delivery,total,items) VALUES (?,?,?,?,?,?,?,?,?)'
        ).run(
            id,
            req.sessionId,
            name,
            email,
            phone,
            address,
            delivery,
            cart.subtotal + fee,
            JSON.stringify(cart.items)
        );
        for (const item of cart.items)
            db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?').run(
                item.quantity,
                item.id
            );
        db.prepare('DELETE FROM cart WHERE session_id = ?').run(req.sessionId);
        db.exec('COMMIT');
        res.status(201).json({ id, total: cart.subtotal + fee, status: 'accepted' });
    } catch (error) {
        db.exec('ROLLBACK');
        res.status(400).json({ error: error.message });
    }
});
app.post('/api/messages', (req, res) => {
    const name = text(req.body.name, 100);
    const email = text(req.body.email, 150);
    const message = text(req.body.message, 3000);
    if (name.length < 2 || !validEmail(email) || message.length < 10)
        return res
            .status(400)
            .json({ error: 'Укажите имя, корректный email и сообщение от 10 символов' });
    const id = randomUUID();
    db.prepare('INSERT INTO messages(id,name,email,message) VALUES (?,?,?,?)').run(
        id,
        name,
        email,
        message
    );
    res.status(201).json({ id });
});
app.use('/api', (req, res) => res.status(404).json({ error: 'Раздел не найден' }));
app.use(express.static(resolve(root, 'public')));
app.use((req, res) => res.status(404).sendFile(resolve(root, 'public/404.html')));
app.use((error, req, res, next) => {
    res.status(error.status === 400 ? 400 : 500).json({
        error:
            error.status === 400
                ? 'Некорректный запрос'
                : 'Не удалось обработать запрос. Попробуйте ещё раз'
    });
});

if (process.env.NODE_ENV !== 'test') {
    const port = Number(process.env.PORT) || 3000;
    app.listen(port, '127.0.0.1', () => console.log(`LUMÉ: http://localhost:${port}`));
}
