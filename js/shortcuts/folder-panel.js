const OPEN_DURATION = 220;
const CLOSE_DURATION = 180;
const EASING = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(value, maximum));

export function createShortcutFolderPanel({ panel, homeGrid, onClosed }) {
    const container = homeGrid.parentElement;
    const surface = panel.querySelector('.shortcut-folder-surface');
    const content = panel.querySelector('.shortcut-folder-content');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let folderId = null;
    let animations = [];
    let completion = null;
    let generation = 0;

    const getCard = id => [...homeGrid.children].find(card => card.dataset.shortcutId === id);

    function syncBackground() {
        const opened = !panel.hidden;
        homeGrid.classList.toggle('is-folder-background', opened);
        [...homeGrid.children].forEach(card => {
            card.classList.toggle('is-current-folder', opened && card.dataset.shortcutId === folderId);
            if (card.dataset.type !== 'folder') card.inert = opened;
        });
    }

    function cancelMotion() {
        generation++;
        completion = null;
        animations.forEach(animation => animation.cancel());
        animations = [];
    }

    function finishMotion() {
        const finish = completion;
        cancelMotion();
        finish?.();
    }

    function runMotion(list, finish) {
        animations = list;
        completion = finish;
        const current = generation;
        Promise.all(list.map(animation => animation.finished)).then(() => {
            if (current === generation) finishMotion();
        }, () => {});
    }

    function layout() {
        const card = getCard(folderId);
        if (!card || panel.hidden) return;
        const anchor = card.getBoundingClientRect();
        const containerRect = container.getBoundingClientRect();
        const header = container.querySelector('.shortcuts-header').getBoundingClientRect();
        const leftBoundary = Math.max(16, containerRect.left + 12);
        const rightBoundary = Math.min(window.innerWidth - 16, containerRect.right - 12);
        const topBoundary = Math.max(16, header.bottom + 8);
        const bottomBoundary = window.innerHeight - 16;
        const count = content.querySelectorAll('.shortcut').length;
        const columns = clamp(count, 1, 4);
        const preferredWidth = Math.max(280, 44 + columns * 88 + (columns - 1) * 12);
        const width = window.innerWidth <= 600 ? rightBoundary - leftBoundary
            : Math.min(preferredWidth, rightBoundary - leftBoundary);
        panel.style.width = `${width}px`;
        const below = Math.max(0, bottomBoundary - anchor.bottom - 10);
        const above = Math.max(0, anchor.top - 10 - topBoundary);
        const availableHeight = Math.max(96, bottomBoundary - topBoundary);
        panel.style.maxHeight = `${Math.min(availableHeight, Math.max(96, below, above))}px`;
        const desiredHeight = panel.offsetHeight;
        const placeBelow = below >= desiredHeight || below >= above;
        panel.style.maxHeight = `${Math.min(availableHeight, Math.max(96, placeBelow ? below : above))}px`;
        const height = panel.offsetHeight;
        const left = clamp(anchor.left + anchor.width / 2 - width / 2, leftBoundary, rightBoundary - width);
        const top = clamp(placeBelow ? anchor.bottom + 10 : anchor.top - height - 10,
            topBoundary, bottomBoundary - height);
        panel.style.left = `${left - containerRect.left - container.clientLeft}px`;
        panel.style.top = `${top - containerRect.top - container.clientTop}px`;
        panel.style.setProperty('--folder-anchor-x', `${clamp(anchor.left + anchor.width / 2 - left, 20, width - 20)}px`);
        panel.dataset.placement = placeBelow ? 'below' : 'above';
    }

    function mapRectangle(from, to) {
        return `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`;
    }

    function focusContent() {
        (content.querySelector('.shortcut-link') || content.querySelector('.add-shortcut-btn'))?.focus({ preventScroll: true });
    }

    function capture() {
        return panel.hidden ? null : { rectangle: surface.getBoundingClientRect(), opacity: getComputedStyle(surface).opacity };
    }

    function show(id, { animate = false, focus = false, previous = null } = {}) {
        const card = getCard(id);
        if (!card) return;
        if (animate && folderId === id && !panel.hidden && panel.dataset.state !== 'closing') return;
        const wasVisible = !panel.hidden;
        const start = previous?.rectangle || (wasVisible ? surface.getBoundingClientRect()
            : card.querySelector('.shortcut-icon').getBoundingClientRect());
        const opacity = previous?.opacity || (wasVisible ? getComputedStyle(surface).opacity : '0.35');
        cancelMotion();
        folderId = id;
        panel.hidden = false;
        panel.dataset.folderId = id;
        syncBackground();
        layout();
        const finish = () => {
            panel.dataset.state = 'open';
            panel.inert = false;
            if (focus) focusContent();
        };
        if (!animate || reducedMotion.matches || !start.width || !start.height) {
            finish();
            return;
        }
        panel.dataset.state = wasVisible ? 'switching' : 'opening';
        panel.inert = true;
        const target = surface.getBoundingClientRect();
        // 只缩放外壳，内容保持最终尺寸。
        runMotion([
            surface.animate([{ transform: mapRectangle(start, target), opacity }, { transform: 'none', opacity: 1 }],
                { duration: OPEN_DURATION, easing: EASING }),
            content.animate([{ opacity: 0 }, { opacity: 1 }],
                { duration: 150, delay: 70, fill: 'backwards', easing: 'ease-out' })
        ], finish);
    }

    function hide() {
        cancelMotion();
        folderId = null;
        panel.hidden = true;
        panel.inert = true;
        panel.dataset.state = 'closed';
        delete panel.dataset.folderId;
        syncBackground();
    }

    function close({ restoreFocus = true } = {}) {
        if (panel.hidden || panel.dataset.state === 'closing') return;
        const id = folderId;
        const card = getCard(id);
        const start = surface.getBoundingClientRect();
        const opacity = getComputedStyle(surface).opacity;
        const contentOpacity = getComputedStyle(content).opacity;
        const target = card?.querySelector('.shortcut-icon').getBoundingClientRect();
        cancelMotion();
        const finish = () => {
            hide();
            onClosed(id);
            if (restoreFocus) card?.querySelector('.shortcut-link').focus({ preventScroll: true });
        };
        if (reducedMotion.matches || !target?.width || !target.height) {
            finish();
            return;
        }
        panel.dataset.state = 'closing';
        panel.inert = true;
        const base = surface.getBoundingClientRect();
        runMotion([
            content.animate([{ opacity: contentOpacity }, { opacity: 0 }],
                { duration: 60, fill: 'forwards', easing: 'ease-out' }),
            surface.animate([{ transform: mapRectangle(start, base), opacity },
                { transform: mapRectangle(target, base), opacity: 0 }],
                { duration: CLOSE_DURATION - 40, delay: 40, fill: 'both', easing: EASING })
        ], finish);
    }

    function refresh() {
        finishMotion();
        if (!panel.hidden) {
            syncBackground();
            layout();
        }
    }

    window.addEventListener('resize', refresh);
    reducedMotion.addEventListener('change', () => {
        if (reducedMotion.matches) finishMotion();
    });
    homeGrid.addEventListener('wheel', event => {
        if (!panel.hidden) event.preventDefault();
    }, { passive: false });
    homeGrid.addEventListener('scroll', () => {
        if (!panel.hidden) refresh();
    });

    return { show, hide, close, refresh, capture };
}
