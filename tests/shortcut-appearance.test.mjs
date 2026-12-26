import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SHORTCUT_APPEARANCE, SHORTCUT_APPEARANCE_STORAGE_KEY, normalizeShortcutAppearance,
    loadShortcutAppearance, sameShortcutAppearance, applyShortcutAppearance } from '../js/settings/shortcut-appearance.js';
import { saveSettingsPreferences } from '../js/settings/preferences.js';
import { LANGUAGE_STORAGE_KEY } from '../js/i18n/messages.js';

function memoryStorage(initial = {}, failedKey = null) {
    const entries = new Map(Object.entries(initial));
    return {
        getItem: key => entries.get(key) ?? null,
        setItem(key, value) {
            if (key === failedKey) throw new Error('模拟存储写入失败');
            entries.set(key, String(value));
        },
        removeItem: key => entries.delete(key)
    };
}

test('外观默认使用醒目文件夹和百分比宽高，分别修复无效选项并移除旧字段', () => {
    assert.deepEqual(DEFAULT_SHORTCUT_APPEARANCE, { folderSize: 'prominent', canvasWidth: 55, canvasMaxHeight: 95 });
    for (const input of [undefined, null, false, 'wide', []]) {
        assert.deepEqual(normalizeShortcutAppearance(input), DEFAULT_SHORTCUT_APPEARANCE);
    }
    const source = { folderSize: 'standard', canvasWidth: 'unknown', oldWidth: 2000 };
    assert.deepEqual(normalizeShortcutAppearance(source), { folderSize: 'standard', canvasWidth: 55, canvasMaxHeight: 95 });
    assert.equal(source.oldWidth, 2000);
    assert.deepEqual(normalizeShortcutAppearance({ folderSize: 'unknown', canvasWidth: 'extra-wide' }),
        { folderSize: 'prominent', canvasWidth: 95, canvasMaxHeight: 95 });
});

test('旧宽度档位迁移为百分比，读取与比较保留原偏好且不改写旧记录', () => {
    for (const [legacy, percentage] of [['standard', 65], ['wide', 80], ['extra-wide', 95]]) {
        const raw = JSON.stringify({ folderSize: 'standard', canvasWidth: legacy });
        const storage = memoryStorage({ [SHORTCUT_APPEARANCE_STORAGE_KEY]: raw });
        const expected = { folderSize: 'standard', canvasWidth: percentage, canvasMaxHeight: 95 };
        assert.deepEqual(loadShortcutAppearance(storage), expected);
        assert.equal(storage.getItem(SHORTCUT_APPEARANCE_STORAGE_KEY), raw);
        assert.equal(sameShortcutAppearance({ folderSize: 'standard', canvasWidth: legacy }, expected), true);
    }
});

test('百分比宽度接受数字字符串，舍入小数并限制范围，不接受异常类型', () => {
    for (const [value, expected] of [[40, 40], [100, 100], [72, 72], [' 72 ', 72],
        [72.4, 72], ['72.5', 73], [0, 40], [-120, 40], [1120, 100]]) {
        assert.equal(normalizeShortcutAppearance({ canvasWidth: value }).canvasWidth, expected, String(value));
    }
    for (const value of [undefined, null, false, true, '', ' ', '72%', 'unknown', [], [72], {}, NaN, Infinity, -Infinity, 'Infinity']) {
        assert.deepEqual(normalizeShortcutAppearance({ canvasWidth: value }), DEFAULT_SHORTCUT_APPEARANCE);
    }
});

test('最大高度接受数字字符串，舍入并限制在百分比范围，异常值保留默认高度', () => {
    for (const [value, expected] of [[30, 30], [100, 100], [64, 64], [' 64 ', 64],
        [64.4, 64], ['64.5', 65], [0, 30], [-120, 30], [1120, 100]]) {
        assert.equal(normalizeShortcutAppearance({ canvasMaxHeight: value }).canvasMaxHeight, expected, String(value));
    }
    for (const value of [undefined, null, false, true, '', ' ', '64%', 'auto', 'unknown', [], [64], {}, NaN, Infinity, -Infinity, 'Infinity']) {
        assert.deepEqual(normalizeShortcutAppearance({ canvasMaxHeight: value }), DEFAULT_SHORTCUT_APPEARANCE);
        assert.deepEqual(normalizeShortcutAppearance({ folderSize: 'standard', canvasWidth: 78, canvasMaxHeight: value }),
            { folderSize: 'standard', canvasWidth: 78, canvasMaxHeight: 95 });
    }
});

test('缺少最大高度的旧记录补默认，不改变已有宽度或写回存储', () => {
    const legacy = { folderSize: 'standard', canvasWidth: 78 };
    const expected = { ...legacy, canvasMaxHeight: 95 };
    const raw = JSON.stringify(legacy);
    const storage = memoryStorage({ [SHORTCUT_APPEARANCE_STORAGE_KEY]: raw });
    assert.deepEqual(loadShortcutAppearance(storage), expected);
    assert.equal(storage.getItem(SHORTCUT_APPEARANCE_STORAGE_KEY), raw);
    assert.equal(sameShortcutAppearance(legacy, expected), true);
    assert.equal(sameShortcutAppearance(legacy, { ...expected, canvasMaxHeight: 99 }), false);
});

test('损坏或无法读取的外观记录使用默认，合法百分比可从存储恢复', () => {
    for (const raw of [null, '', '{', '[]', 'null', '{"folderSize":"large","canvasWidth":"full"}']) {
        const storage = memoryStorage(raw === null ? {} : { [SHORTCUT_APPEARANCE_STORAGE_KEY]: raw });
        assert.deepEqual(loadShortcutAppearance(storage), DEFAULT_SHORTCUT_APPEARANCE);
        assert.equal(storage.getItem(SHORTCUT_APPEARANCE_STORAGE_KEY), raw);
    }
    assert.deepEqual(loadShortcutAppearance({ getItem() { throw new Error('模拟读取失败'); } }), DEFAULT_SHORTCUT_APPEARANCE);
    const settings = { folderSize: 'standard', canvasWidth: 78, canvasMaxHeight: 64 };
    assert.deepEqual(loadShortcutAppearance(memoryStorage({ [SHORTCUT_APPEARANCE_STORAGE_KEY]: JSON.stringify(settings) })), settings);
});

test('应用外观只更新布局属性，比较时忽略旧字段并保留其他页面属性', () => {
    const styles = new Map([['--ui-glass-blur', '5px']]);
    const root = { dataset: { theme: 'dark', folderSize: 'prominent', shortcutCanvasWidth: 'wide' },
        style: { setProperty: (name, value) => styles.set(name, value) } };
    const settings = applyShortcutAppearance({ folderSize: 'standard', canvasWidth: 'wide', canvasMaxHeight: '74.6' }, root);
    assert.deepEqual(settings, { folderSize: 'standard', canvasWidth: 80, canvasMaxHeight: 75 });
    assert.deepEqual(root.dataset, { theme: 'dark', folderSize: 'standard' });
    assert.equal(styles.get('--shortcut-canvas-width'), '80%');
    assert.equal(styles.get('--shortcut-canvas-max-height'), '75%');
    assert.equal(styles.get('--ui-glass-blur'), '5px');
    assert.equal(sameShortcutAppearance(undefined, DEFAULT_SHORTCUT_APPEARANCE), true);
    assert.equal(sameShortcutAppearance({ ...settings, legacy: true }, settings), true);
    assert.equal(sameShortcutAppearance(settings, { ...settings, canvasWidth: '80' }), true);
    assert.equal(sameShortcutAppearance(settings, { ...settings, canvasMaxHeight: '75' }), true);
    assert.equal(sameShortcutAppearance(settings, { ...settings, canvasWidth: 81 }), false);
    assert.equal(sameShortcutAppearance(settings, { ...settings, canvasMaxHeight: 74 }), false);
});

test('保存外观、语言与背景时写入百分比，旧接口保持已有外观记录', () => {
    const storage = memoryStorage();
    const background = saveSettingsPreferences({ mode: 'solid', solidColor: '#abc' }, 'en', storage,
        { folderSize: 'standard', canvasWidth: 'extra-wide', canvasMaxHeight: '62.5', legacy: true });
    assert.equal(storage.getItem(LANGUAGE_STORAGE_KEY), 'en');
    assert.deepEqual(JSON.parse(storage.getItem(SHORTCUT_APPEARANCE_STORAGE_KEY)),
        { folderSize: 'standard', canvasWidth: 95, canvasMaxHeight: 63 });
    assert.equal(background.solidColor, '#aabbcc');
    assert.deepEqual(JSON.parse(storage.getItem('backgroundSettings')), background);
    const savedAppearance = storage.getItem(SHORTCUT_APPEARANCE_STORAGE_KEY);
    saveSettingsPreferences({ mode: 'gradient' }, 'zh-CN', storage);
    assert.equal(storage.getItem(SHORTCUT_APPEARANCE_STORAGE_KEY), savedAppearance);
});

test('保存旧外观记录时补齐默认最大高度，保留文件夹和宽度偏好', () => {
    for (const canvasWidth of ['wide', 78]) {
        const legacy = { folderSize: 'standard', canvasWidth };
        const storage = memoryStorage({ [SHORTCUT_APPEARANCE_STORAGE_KEY]: JSON.stringify(legacy) });
        const settings = loadShortcutAppearance(storage);
        saveSettingsPreferences({ mode: 'solid' }, 'zh-CN', storage, settings);
        assert.deepEqual(JSON.parse(storage.getItem(SHORTCUT_APPEARANCE_STORAGE_KEY)),
            { folderSize: 'standard', canvasWidth: canvasWidth === 'wide' ? 80 : 78, canvasMaxHeight: 95 });
    }
});

test('任一设置写入失败都保留已保存记录，首次保存失败不留下临时偏好', () => {
    for (const failedKey of [LANGUAGE_STORAGE_KEY, SHORTCUT_APPEARANCE_STORAGE_KEY, 'backgroundSettings']) {
        for (const oldAppearance of [null, '{"folderSize":"standard","canvasWidth":"wide"}',
            '{"folderSize":"standard","canvasWidth":78,"canvasMaxHeight":47}']) {
            const oldBackground = '{"mode":"solid","solidColor":"#123456"}';
            const existing = oldAppearance !== null;
            const oldLanguage = existing ? 'zh-CN' : null;
            const storage = memoryStorage({ backgroundSettings: oldBackground,
                ...(existing ? { [SHORTCUT_APPEARANCE_STORAGE_KEY]: oldAppearance, [LANGUAGE_STORAGE_KEY]: oldLanguage } : {}) }, failedKey);
            assert.throws(() => saveSettingsPreferences({ mode: 'gradient' }, 'en', storage,
                { folderSize: 'prominent', canvasWidth: 91, canvasMaxHeight: 73 }));
            assert.equal(storage.getItem('backgroundSettings'), oldBackground, failedKey);
            assert.equal(storage.getItem(LANGUAGE_STORAGE_KEY), oldLanguage, failedKey);
            assert.equal(storage.getItem(SHORTCUT_APPEARANCE_STORAGE_KEY), oldAppearance, failedKey);
        }
    }
});

test('外观值未变化时无需重新写入，仍可保存背景', () => {
    const appearance = { folderSize: 'standard', canvasWidth: 78, canvasMaxHeight: 64 };
    const storage = memoryStorage({ [SHORTCUT_APPEARANCE_STORAGE_KEY]: JSON.stringify(appearance) }, SHORTCUT_APPEARANCE_STORAGE_KEY);
    saveSettingsPreferences({ mode: 'solid' }, 'zh-CN', storage, appearance);
    assert.equal(JSON.parse(storage.getItem('backgroundSettings')).mode, 'solid');
    assert.deepEqual(loadShortcutAppearance(storage), appearance);
});
