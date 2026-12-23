// 右键菜单：负责定位、键盘导航、关闭时机与触屏长按；编辑/删除动作由调用方处理。
const VIEWPORT_MARGIN = 8;
const KEYBOARD_ANCHOR_GAP = 6;
const TOUCH_LONG_PRESS_MS = 520;
const TOUCH_MOVE_TOLERANCE = 8;
const DISMISS_CLICK_SUPPRESS_MS = 400;

export function createShortcutContextMenu({
    container,
    menu,
    isSorting,
    onEdit,
    onDelete,
    onRenameFolder = () => {},
    onDissolveFolder = () => {},
    cancelSort = () => {}
}) {
    const items = Array.from(menu.querySelectorAll('[role="menuitem"]'));
    const editItem = menu.querySelector('#shortcutContextEdit');
    const renameItem = menu.querySelector('#shortcutContextRename');
    const dissolveItem = menu.querySelector('#shortcutContextDissolve');
    const deleteItem = menu.querySelector('#shortcutContextDelete');
    let state = null;
    let touchPress = null;
    let touchTimer = 0;
    let suppressClickUntil = 0;
    let dismissClickUntil = 0;
    let touchOpenedMenu = false;

    const isOpen = () => !menu.hidden;

    function clamp(value, min, max) {
        return Math.max(min, Math.min(value, max));
    }

    function measure() {
        return { width: menu.offsetWidth, height: menu.offsetHeight };
    }

    function positionAtPoint(x, y) {
        const { width, height } = measure();
        const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN);
        const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - height - VIEWPORT_MARGIN);
        menu.style.left = `${clamp(x, VIEWPORT_MARGIN, maxLeft)}px`;
        menu.style.top = `${clamp(y, VIEWPORT_MARGIN, maxTop)}px`;
    }

    function positionAtTrigger(trigger) {
        const rect = trigger.getBoundingClientRect();
        const { width, height } = measure();
        const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN);
        const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - height - VIEWPORT_MARGIN);
        let top = rect.bottom + KEYBOARD_ANCHOR_GAP;
        if (top + height > window.innerHeight - VIEWPORT_MARGIN) {
            top = rect.top - height - KEYBOARD_ANCHOR_GAP;
        }
        menu.style.left = `${clamp(rect.left, VIEWPORT_MARGIN, maxLeft)}px`;
        menu.style.top = `${clamp(top, VIEWPORT_MARGIN, maxTop)}px`;
    }

    function focusItem(item) {
        items.forEach(node => { node.tabIndex = node === item ? 0 : -1; });
        item?.focus({ preventScroll: true });
    }

    function clearTouchPress() {
        clearTimeout(touchTimer);
        touchTimer = 0;
        touchPress = null;
    }

    function open({ card, trigger = null, point = null }) {
        const id = card?.dataset.shortcutId;
        const link = trigger || card?.querySelector('.shortcut-link') || card;
        if (!id || !link) return;

        close();
        state = {
            id,
            name: card.querySelector('.shortcut-name')?.textContent || '',
            trigger: link, isFolder: card.dataset.type === 'folder'
        };
        const isFolder = card?.dataset.type === 'folder';
        if (editItem) editItem.hidden = isFolder;
        if (deleteItem) deleteItem.hidden = isFolder;
        if (renameItem) renameItem.hidden = !isFolder;
        if (dissolveItem) dissolveItem.hidden = !isFolder;
        menu.hidden = false;
        menu.style.visibility = 'hidden';
        menu.style.left = '0px';
        menu.style.top = '0px';
        if (point) positionAtPoint(point.x, point.y);
        else positionAtTrigger(link);
        menu.style.visibility = '';
        focusItem(items.find(item => !item.hidden) || editItem);
    }

    function close({ restoreFocus = false } = {}) {
        clearTouchPress();
        suppressClickUntil = 0;
        touchOpenedMenu = false;
        if (!isOpen()) return;

        const previous = state;
        menu.hidden = true;
        state = null;
        items.forEach(node => { node.tabIndex = -1; });
        if (restoreFocus) previous?.trigger?.focus({ preventScroll: true });
    }

    function getCard(target) {
        const card = target?.closest?.('.shortcut');
        return card && container.contains(card) ? card : null;
    }

    // 仅在卡片上接管原生右键菜单，列表空白处仍保留浏览器行为。
    container.addEventListener('contextmenu', event => {
        const card = getCard(event.target);
        if (!card) return;
        event.preventDefault();
        if (isSorting()) return;

        clearTouchPress();
        if (event.pointerType === 'touch') {
            if (isOpen()) return;
            cancelSort();
        }
        open({ card, point: { x: event.clientX, y: event.clientY } });
        if (event.pointerType === 'touch') {
            // 触屏打开后手指可能还按着：先无限期吞掉 click，等抬起后再留一个短窗口。
            touchOpenedMenu = true;
            suppressClickUntil = Number.POSITIVE_INFINITY;
        }
    });

    container.addEventListener('keydown', event => {
        const isMenuKey = event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10');
        if (!isMenuKey) return;
        const link = event.target?.closest?.('.shortcut-link');
        if (!link || !container.contains(link)) return;
        event.preventDefault();
        if (isSorting()) return;
        open({ card: link.closest('.shortcut'), trigger: link });
    });

    menu.addEventListener('click', event => {
        const item = event.target.closest?.('[role="menuitem"]');
        if (!item || !menu.contains(item) || !state) return;
        const action = item === deleteItem ? onDelete
            : item === renameItem ? onRenameFolder
                : item === dissolveItem ? onDissolveFolder : onEdit;
        const { id, isFolder } = state;
        close();
        if (item === editItem && isFolder) return;
        if ((item === renameItem || item === dissolveItem) && !isFolder) return;
        action?.(id);
    });

    menu.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            event.preventDefault();
            close({ restoreFocus: true });
            return;
        }
        if (event.key === 'Tab') {
            // 关闭后把焦点还给卡片，让浏览器按默认顺序继续移动焦点。
            close({ restoreFocus: true });
            return;
        }

        const visibleItems = items.filter(item => !item.hidden);
        const current = visibleItems.indexOf(document.activeElement);
        let next = -1;
        if (event.key === 'ArrowDown') next = (current + 1) % visibleItems.length;
        else if (event.key === 'ArrowUp') next = (current - 1 + visibleItems.length) % visibleItems.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = visibleItems.length - 1;
        else return;

        event.preventDefault();
        focusItem(visibleItems[next]);
    });

    // 触屏没有右键：长按打开同一菜单；移动超过阈值即视为滚动或拖动。
    container.addEventListener('pointerdown', event => {
        if (event.pointerType !== 'touch' || event.button !== 0 || !event.isPrimary) return;
        const card = getCard(event.target);
        if (!card || isSorting()) return;

        clearTouchPress();
        touchPress = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, card };
        touchTimer = setTimeout(() => {
            const press = touchPress;
            touchPress = null;
            touchTimer = 0;
            if (!press || isSorting()) return;
            cancelSort();
            open({ card: press.card, point: { x: press.x, y: press.y } });
            // 触屏打开后手指可能还按着：先无限期吞掉 click，等抬起后再留一个短窗口。
            touchOpenedMenu = true;
            suppressClickUntil = Number.POSITIVE_INFINITY;
        }, TOUCH_LONG_PRESS_MS);
    });

    document.addEventListener('pointermove', event => {
        if (!touchPress || event.pointerId !== touchPress.pointerId) return;
        if (Math.hypot(event.clientX - touchPress.x, event.clientY - touchPress.y) <= TOUCH_MOVE_TOLERANCE) return;
        clearTouchPress();
    }, true);

    const stopTouchPress = () => {
        if (touchPress) clearTouchPress();
        if (touchOpenedMenu && isOpen()) {
            // 手指抬起时浏览器可能补发一次 click，等抬起后再观察一个短窗口。
            suppressClickUntil = performance.now() + DISMISS_CLICK_SUPPRESS_MS;
        }
        touchOpenedMenu = false;
    };
    document.addEventListener('pointerup', stopTouchPress);
    document.addEventListener('pointercancel', stopTouchPress);

    document.addEventListener('pointerdown', event => {
        if (!isOpen() || menu.contains(event.target)) return;
        // 用一次点击关闭菜单时吞掉这次 click，避免误触下层卡片或按钮。
        close();
        dismissClickUntil = performance.now() + DISMISS_CLICK_SUPPRESS_MS;
    }, true);

    document.addEventListener('click', event => {
        if (menu.contains(event.target)) {
            suppressClickUntil = 0;
            dismissClickUntil = 0;
            touchOpenedMenu = false;
            return;
        }
        let suppress = false;
        if (performance.now() <= suppressClickUntil) {
            suppressClickUntil = 0;
            suppress = true;
        }
        if (performance.now() <= dismissClickUntil) {
            dismissClickUntil = 0;
            suppress = true;
        }
        if (!suppress) return;
        event.preventDefault();
        event.stopImmediatePropagation();
    }, true);

    // 不在 focusin 时关闭：触屏抬起手指可能把焦点移回卡片，菜单应保持打开等待选择。
    // 鼠标点击外部由 pointerdown 关闭，键盘 Tab/Esc 单独处理。

    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !isOpen()) return;
        event.preventDefault();
        close({ restoreFocus: true });
    });

    window.addEventListener('resize', () => close());
    window.addEventListener('blur', () => close());
    container.addEventListener('scroll', () => close(), { passive: true });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) close();
    });

    return { close, isOpen };
}

