// 区域高度按搜索栏下方的可用空间计算，内容不足上限时保持自然高度。
export function createShortcutLayout({ surface, onResize }) {
    const container = surface.parentElement;
    const search = container.querySelector('.search-container');

    function refresh() {
        const bounds = container.getBoundingClientRect();
        const bottomPadding = parseFloat(getComputedStyle(container).paddingBottom) || 0;
        const bottom = Math.min(window.innerHeight, bounds.bottom) - bottomPadding;
        const available = Math.max(0, bottom - surface.getBoundingClientRect().top);
        const percentage = parseFloat(getComputedStyle(document.documentElement)
            .getPropertyValue('--shortcut-canvas-max-height')) || 95;
        // 至少保留工具栏和一行卡片的空间，并始终受实际可用高度约束。
        const limit = Math.min(available, Math.max(210, available * percentage / 100));
        surface.classList.toggle('is-height-compact', limit < 210);
        surface.style.setProperty('--shortcut-canvas-height-limit', `${limit}px`);
    }

    function resize() {
        refresh();
        onResize?.();
    }

    window.addEventListener('resize', resize);
    // 观察外部布局，避免区域高度变化触发自身反复测量。
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    if (search) observer.observe(search);
    refresh();
    return { refresh };
}
