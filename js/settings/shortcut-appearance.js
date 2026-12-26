export const SHORTCUT_APPEARANCE_STORAGE_KEY = 'shortcutAppearance';
export const DEFAULT_SHORTCUT_APPEARANCE = Object.freeze({ folderSize: 'prominent', canvasWidth: 55, canvasMaxHeight: 95 });

const LEGACY_CANVAS_WIDTHS = Object.freeze({ standard: 65, wide: 80, 'extra-wide': 95 });

function normalizePercentage(value, minimum, defaultValue) {
    const percentage = typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN;
    return Number.isFinite(percentage) ? Math.max(minimum, Math.min(100, Math.round(percentage))) : defaultValue;
}

function normalizeCanvasWidth(value) {
    // 旧档位仅在读取时转换，保存前保留原记录。
    if (typeof value === 'string' && Object.hasOwn(LEGACY_CANVAS_WIDTHS, value)) return LEGACY_CANVAS_WIDTHS[value];
    return normalizePercentage(value, 40, DEFAULT_SHORTCUT_APPEARANCE.canvasWidth);
}

export function normalizeShortcutAppearance(settings) {
    const source = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {};
    return {
        folderSize: ['standard', 'prominent'].includes(source.folderSize) ? source.folderSize : DEFAULT_SHORTCUT_APPEARANCE.folderSize,
        canvasWidth: normalizeCanvasWidth(source.canvasWidth),
        canvasMaxHeight: normalizePercentage(source.canvasMaxHeight, 30, DEFAULT_SHORTCUT_APPEARANCE.canvasMaxHeight)
    };
}

export function loadShortcutAppearance(storage) {
    try {
        const raw = (storage ?? globalThis.localStorage).getItem(SHORTCUT_APPEARANCE_STORAGE_KEY);
        return normalizeShortcutAppearance(raw ? JSON.parse(raw) : null);
    } catch {
        return normalizeShortcutAppearance();
    }
}

export function sameShortcutAppearance(first, second) {
    const left = normalizeShortcutAppearance(first);
    const right = normalizeShortcutAppearance(second);
    return left.folderSize === right.folderSize && left.canvasWidth === right.canvasWidth
        && left.canvasMaxHeight === right.canvasMaxHeight;
}

export function applyShortcutAppearance(settings, root = document.documentElement) {
    const normalized = normalizeShortcutAppearance(settings);
    root.dataset.folderSize = normalized.folderSize;
    delete root.dataset.shortcutCanvasWidth;
    root.style.setProperty('--shortcut-canvas-width', `${normalized.canvasWidth}%`);
    root.style.setProperty('--shortcut-canvas-max-height', `${normalized.canvasMaxHeight}%`);
    return normalized;
}
