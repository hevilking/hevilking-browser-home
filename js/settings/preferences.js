import { DEFAULT_LANGUAGE, LANGUAGE_STORAGE_KEY, normalizeLanguage } from '../i18n/messages.js';
import { saveBackgroundSettings } from '../background/storage.js';
import { SHORTCUT_APPEARANCE_STORAGE_KEY, normalizeShortcutAppearance } from './shortcut-appearance.js';

// 任一设置写入失败时回滚偏好。
export function saveSettingsPreferences(background, language, storage = globalThis.localStorage, appearance) {
    const previous = storage.getItem(LANGUAGE_STORAGE_KEY);
    const next = normalizeLanguage(language);
    const changed = previous === null ? next !== DEFAULT_LANGUAGE : previous !== next;
    const changes = changed ? [{ key: LANGUAGE_STORAGE_KEY, previous, next }] : [];
    if (appearance !== undefined) {
        const previousAppearance = storage.getItem(SHORTCUT_APPEARANCE_STORAGE_KEY);
        const nextAppearance = JSON.stringify(normalizeShortcutAppearance(appearance));
        if (previousAppearance !== nextAppearance) {
            changes.push({ key: SHORTCUT_APPEARANCE_STORAGE_KEY, previous: previousAppearance, next: nextAppearance });
        }
    }
    const written = [];
    try {
        for (const change of changes) {
            storage.setItem(change.key, change.next);
            written.push(change);
        }
        return saveBackgroundSettings(background, storage);
    } catch (error) {
        for (const change of written.reverse()) {
            if (change.previous === null) storage.removeItem(change.key);
            else storage.setItem(change.key, change.previous);
        }
        throw error;
    }
}
