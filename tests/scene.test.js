import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

test('scene supports pause and stops outside viewport and in background', () => {
    const classes = new Set();
    const events = {};
    const toggle = { addEventListener(type, fn) { events.click = fn; }, setAttribute(name,value) { this[name] = value; } };
    const scene = { querySelector: () => toggle, classList: { toggle(name,state) {
        const enabled = state === undefined ? !classes.has(name) : state;
        if (enabled) classes.add(name); else classes.delete(name);
        return enabled;
    } } };
    const document = { hidden:false, querySelector: () => scene, addEventListener(type,fn) { events[type] = fn; } };
    vm.runInNewContext(readFileSync(new URL('../public/scene.js',import.meta.url),'utf8'), {
        document, IntersectionObserver: class { constructor(fn) { events.visibility = fn; } observe() {} }
    });
    events.click(); assert.equal(toggle['aria-pressed'],'true'); assert.ok(classes.has('is-paused'));
    events.click(); assert.equal(toggle['aria-pressed'],'false'); assert.ok(!classes.has('is-paused'));
    events.visibility([{isIntersecting:false}]); assert.ok(classes.has('is-offscreen'));
    events.visibility([{isIntersecting:true}]); assert.ok(!classes.has('is-offscreen'));
    document.hidden = true; events.visibilitychange(); assert.ok(classes.has('is-background'));
});

test('homepage scene has small assets and no old carousel or wrap effect', () => {
    const html = readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
    assert.match(html, /id="home-title">LUMÉ<\/h1>/);
    assert.equal((html.match(/class="scene-card scene-card-/g)||[]).length,4);
    assert.ok(!/gift-reveal|orbit-wheel|gift-marquee/.test(html));
    const assets = ['hero-cutout.webp','thumb-2.webp','thumb-3.webp','thumb-4.webp','thumb-8.webp'];
    const bytes = assets.reduce((sum,name) => sum + readFileSync(new URL('../public/assets/'+name,import.meta.url)).length,0);
    assert.ok(bytes < 500000, `Scene images too large: ${bytes}`);
    const js = readFileSync(new URL('../public/scene.js',import.meta.url),'utf8');
    assert.ok(!/requestAnimationFrame|setInterval|pointermove/.test(js));
});
