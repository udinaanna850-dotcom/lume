(() => {
    const scene = document.querySelector('.lume-scene');
    if (!scene) return;
    const toggle = scene.querySelector('.scene-motion');
    toggle.addEventListener('click', () => {
        const paused = scene.classList.toggle('is-paused');
        toggle.setAttribute('aria-pressed', String(paused));
        toggle.innerHTML = paused
            ? 'Продолжить анимацию <span aria-hidden="true">▷</span>'
            : 'Остановить анимацию <span aria-hidden="true">Ⅱ</span>';
    });
    new IntersectionObserver(
        entries => {
            scene.classList.toggle('is-offscreen', !entries[0].isIntersecting);
        },
        { threshold: 0 }
    ).observe(scene);
    document.addEventListener('visibilitychange', () =>
        scene.classList.toggle('is-background', document.hidden)
    );
})();
