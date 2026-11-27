import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { products } from '../seed.js';

test('every product has its own full resolution local image', () => {
    const hashes = new Set();
    for (const product of products) {
        assert.match(product.image, /\/assets\/product-\d+\.jpg$/);
        const data = readFileSync(new URL('../public' + product.image, import.meta.url));
        assert.equal(data.readUInt16BE(0), 0xffd8);
        let position = 2;
        let dimensions;
        while (position < data.length) {
            assert.equal(data[position++], 0xff);
            while (data[position] === 0xff) position++;
            const marker = data[position++];
            const length = data.readUInt16BE(position);
            if ([0xc0, 0xc1, 0xc2].includes(marker)) {
                dimensions = [data.readUInt16BE(position + 5), data.readUInt16BE(position + 3)];
                break;
            }
            position += length;
        }
        assert.ok(dimensions && dimensions.every(size => size >= 1024));
        hashes.add(createHash('sha256').update(data).digest('hex'));
    }
    assert.equal(hashes.size, 24);
});

