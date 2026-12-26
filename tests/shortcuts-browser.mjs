import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
    playwright: { type: 'string' }, browser: { type: 'string' }, artifacts: { type: 'string' }
} });
const require = createRequire(import.meta.url);
const { chromium } = require(values.playwright || 'playwright');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = (count = 8) => Array.from({ length: count }, (_, index) => ({
    name: `网站 ${index + 1}`, url: `https://shortcut-${index + 1}.example/`
}));
let server;
let browser;
let origin;

before(async () => {
    server = createServer(async (request, response) => {
        const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
        const path = resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`);
        if (!path.startsWith(root + sep)) {
            response.writeHead(403).end();
            return;
        }
        try {
            const content = await readFile(path);
            const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
                '.png': 'image/png', '.webp': 'image/webp' }[extname(path)] || 'application/octet-stream';
            response.writeHead(200, { 'Content-Type': `${mime}; charset=utf-8` });
            response.end(content);
        } catch {
            response.writeHead(404).end();
        }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ headless: true, executablePath: values.browser });
    if (values.artifacts) await mkdir(values.artifacts, { recursive: true });
});

after(async () => {
    await browser?.close();
    await new Promise(resolve => server ? server.close(resolve) : resolve());
});

async function openPage(t, items = fixture(), options = {}) {
    const context = await browser.newContext({ viewport: { width: 1100, height: 820 }, ...options });
    await context.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
    await context.addInitScript(items => {
        if (location.protocol !== 'http:') return;
        if (!sessionStorage.getItem('shortcut-test-seeded')) {
            localStorage.setItem('shortcuts', JSON.stringify(items));
            localStorage.setItem('backgroundSettings', JSON.stringify({ mode: 'solid', solidColor: '#263c48' }));
            sessionStorage.setItem('shortcut-test-seeded', 'true');
        }
        window.shortcutTestWrites = 0;
        window.backgroundTestWrites = 0;
        window.backgroundRuntimeWrites = 0;
        window.languageTestWrites = 0;
        document.addEventListener('pointerdown', event => { window.shortcutTestPointer = event.pointerId; }, true);
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key, value) {
            if (this === localStorage && key === 'shortcuts') window.shortcutTestWrites++;
            if (this === localStorage && key === 'backgroundSettings') {
                window.backgroundTestWrites++;
                if (window.backgroundTestFailSave) throw new DOMException('模拟配置存储已满', 'QuotaExceededError');
            }
            if (this === localStorage && key === 'backgroundRuntimeCache') window.backgroundRuntimeWrites++;
            if (this === localStorage && key === 'interfaceLanguage') {
                window.languageTestWrites++;
                if (window.languageTestFailSave) throw new DOMException('模拟语言设置保存失败', 'QuotaExceededError');
            }
            if (this === localStorage && key === 'shortcutAppearance' && window.appearanceTestFailSave) {
                throw new DOMException('模拟外观设置保存失败', 'QuotaExceededError');
            }
            if (this === localStorage && key === 'shortcuts' && window.shortcutTestFailSave) {
                throw new DOMException('模拟存储已满', 'QuotaExceededError');
            }
            return setItem.call(this, key, value);
        };
    }, items);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let popups = 0;
    context.on('page', popup => { popups++; popup.close().catch(() => {}); });
    t.after(async () => {
        await context.close();
        assert.deepEqual(errors, [], '页面不应出现 JavaScript 异常');
    });
    await page.goto(origin);
    await page.waitForFunction(count => document.querySelectorAll('#shortcuts > .shortcut').length === count, items.length);
    await page.evaluate(() => {
        window.shortcutTestWrites = 0;
        window.shortcutTestNodes = [...document.querySelectorAll('#shortcuts > .shortcut')];
    });
    return { page, context, popups: () => popups };
}

const cards = page => page.locator('.shortcuts-container:not(:has(#shortcutFolderPanel:not([hidden]))) #shortcuts > .shortcut, #shortcutFolderPanel:not([hidden]) #folderShortcuts > .shortcut');
const names = page => cards(page).locator('.shortcut-name').allTextContents();
const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem('shortcuts')));
const writes = page => page.evaluate(() => window.shortcutTestWrites);
const idle = page => page.waitForFunction(() => !document.querySelector('.shortcut-drag-preview, .shortcuts.is-sorting'));

async function openAddShortcut(page, touch = false) {
    if (touch) {
        await page.locator('#addShortcutBtn').tap();
        await page.locator('#addShortcutMenuItem').tap();
    } else {
        await page.locator('#addShortcutBtn').click();
        await page.locator('#addShortcutMenuItem').click();
    }
}

async function captureScreenshot(page, name) {
    if (!values.artifacts) return;
    await page.screenshot({ path: resolve(values.artifacts, name), animations: 'disabled' });
}

async function pointAt(page, index, fraction = 0.5) {
    const rect = await cards(page).nth(index).boundingBox();
    return { x: rect.x + rect.width * fraction, y: rect.y + rect.height / 2 };
}

async function startDrag(page, index = 0) {
    const point = await pointAt(page, index);
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await page.mouse.move(point.x + 10, point.y);
    await page.waitForSelector('.shortcut-drag-preview');
    return point;
}

async function openCardMenu(page, index = 0) {
    const card = cards(page).nth(index);
    await card.scrollIntoViewIfNeeded();
    // 等滚动结束，避免右键菜单立即关闭。
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await card.click({ button: 'right' });
    await page.locator('#shortcutContextMenu').waitFor({ state: 'visible' });
}

test('搜索禁止排序，筛选后的编辑和删除只影响正确的 ID', async t => {
    const items = ['A', 'B 匹配', 'C', 'D 匹配'].map((name, index) => ({ name, url: `https://item-${index}.example/` }));
    const { page } = await openPage(t, items);
    const initial = await saved(page);
    assert.equal(new Set(initial.map(item => item.id)).size, 4);
    await page.locator('#shortcutSearchBtn').click();
    await page.locator('#shortcutSearchInput').fill('匹配');
    assert.deepEqual(await names(page), ['B 匹配', 'D 匹配']);
    const from = await pointAt(page, 1);
    const to = await pointAt(page, 0);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    assert.equal(await page.locator('.shortcut-drag-preview').count(), 0);
    assert.deepEqual(await saved(page), initial);
    assert.equal(await writes(page), 0);
    assert.equal(await page.locator('#shortcutSortHelpTitle').textContent(), '清除搜索后可排序');
    assert.equal(await page.locator('#shortcutSortHelp').isVisible(), false);

    await openCardMenu(page, 1);
    await page.locator('#shortcutContextEdit').click();
    assert.equal(await page.locator('#shortcutName').inputValue(), 'D 匹配');
    await page.locator('#shortcutName').fill('D 匹配 已编辑');
    await page.locator('#submitBtn').click();
    await page.locator('#addShortcutModal').waitFor({ state: 'hidden' });
    assert.equal((await saved(page))[3].id, initial[3].id);
    assert.equal((await saved(page))[3].name, 'D 匹配 已编辑');
    assert.equal(await page.locator('#shortcutSearchInput').inputValue(), '匹配');
    assert.equal(await page.locator('#shortcutContextMenu').isVisible(), false);

    await openCardMenu(page, 0);
    await page.locator('#shortcutContextDelete').click();
    assert.deepEqual((await saved(page)).map(item => item.id), [initial[0].id, initial[2].id, initial[3].id]);
    assert.equal(await writes(page), 2);
    assert.equal(await page.locator('#shortcutContextMenu').isVisible(), false);
    assert.equal(await page.locator('#shortcutActionStatus').textContent(), '已删除快捷方式「B 匹配」');
    assert.equal(await page.evaluate(() => document.activeElement.closest('.shortcut')?.dataset.shortcutId), initial[3].id);
    await page.locator('#clearShortcutSearchBtn').click();
    assert.deepEqual(await names(page), ['A', 'C', 'D 匹配 已编辑']);
});

test('鼠标阈值、实时预览、单次保存、节点复用和撤销', async t => {
    const { page, popups } = await openPage(t);
    const initial = await saved(page);
    const initialLayout = await page.locator('.shortcuts-container').boundingBox();
    const from = await pointAt(page, 0);
    const to = await pointAt(page, 2, 0.85);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 3, from.y);
    assert.equal(await page.locator('.shortcut-drag-preview').count(), 0);
    await page.mouse.move(from.x + 10, from.y);
    await page.waitForSelector('.shortcut-drag-preview');
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await page.waitForFunction(() => document.querySelectorAll('#shortcuts .shortcut-name')[2].textContent === '网站 1');
    assert.equal(await page.locator('.shortcut-sort-source').count(), 1);
    assert.deepEqual(await saved(page), initial);
    assert.equal(await writes(page), 0);
    await page.waitForFunction(() => [...document.querySelectorAll('#shortcuts > .shortcut')]
        .every(item => item.getAnimations().length === 0));
    await captureScreenshot(page, 'drag-preview.png');
    const preview = await names(page);
    await page.mouse.up();
    await idle(page);
    assert.deepEqual((await saved(page)).map(item => item.name), preview);
    assert.equal(await writes(page), 1);
    assert.equal(popups(), 0);
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('#shortcuts > .shortcut')]
        .every(item => window.shortcutTestNodes.includes(item))), true);
    assert.equal(await page.locator('#undoShortcutSortBtn').isVisible(), true);
    assert.deepEqual(await page.locator('.shortcuts-container').boundingBox(), initialLayout);
    await captureScreenshot(page, 'undo-toast.png');
    await page.locator('#undoShortcutSortBtn').click();
    assert.deepEqual(await saved(page), initial);
    assert.equal(await writes(page), 2);
    assert.equal(await page.evaluate(() => document.activeElement.closest('.shortcut')?.dataset.shortcutId), initial[0].id);
    await captureScreenshot(page, 'shortcuts-desktop.png');
});

test('跨行和末行空白可以放到末尾，刷新保持顺序', async t => {
    const { page, popups } = await openPage(t);
    const initial = await saved(page);
    const last = await pointAt(page, 7);
    const grid = await page.locator('#shortcuts').boundingBox();
    await startDrag(page);
    await page.mouse.move(grid.x + grid.width - 8, last.y, { steps: 12 });
    await page.waitForFunction(() => document.querySelector('#shortcuts > .shortcut:last-child .shortcut-name').textContent === '网站 1');
    await page.mouse.up();
    await idle(page);
    const expected = [...initial.slice(1), initial[0]];
    assert.deepEqual(await saved(page), expected);
    assert.equal(popups(), 0);
    await page.reload();
    await page.waitForSelector('#shortcuts > .shortcut');
    assert.deepEqual(await saved(page), expected);
    assert.deepEqual(await names(page), expected.map(item => item.name));
    assert.equal(await writes(page), 0, '已有 ID 在重新加载时不应再次迁移');
});

test('区域外松手和原位放下不写入数据，也不打开网站', async t => {
    const { page, popups } = await openPage(t);
    const initial = await saved(page);
    const to = await pointAt(page, 0, 0.2);
    await startDrag(page, 7);
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await page.waitForFunction(() => document.querySelector('#shortcuts .shortcut-name').textContent === '网站 8');
    await page.mouse.move(10, 10, { steps: 8 });
    await page.mouse.up();
    await idle(page);
    assert.deepEqual(await saved(page), initial);
    assert.deepEqual(await names(page), initial.map(item => item.name));

    const grid = await page.locator('#shortcuts').boundingBox();
    await startDrag(page);
    await page.mouse.move(grid.x + grid.width + 30, grid.y + 50, { steps: 10 });
    await page.mouse.up();
    await idle(page);
    assert.deepEqual(await names(page), initial.map(item => item.name));
    await startDrag(page);
    await page.mouse.up();
    await idle(page);
    assert.equal(await writes(page), 0);
    assert.equal(popups(), 0);
    assert.equal(await page.locator('#shortcutSortUndo').isVisible(), false);
});

test('空格和方向键不会启动排序，链接保留原生打开行为', async t => {
    const { page, context, popups } = await openPage(t);
    const initial = await saved(page);
    await cards(page).first().locator('.shortcut-link').focus();
    for (const key of ['Space', 'ArrowRight', 'ArrowDown', 'Home', 'End']) {
        await page.keyboard.press(key);
    }
    assert.equal(await page.locator('#shortcuts.is-sorting, .shortcut-drag-preview').count(), 0);
    assert.deepEqual(await saved(page), initial);
    assert.deepEqual(await names(page), initial.map(item => item.name));
    assert.equal(await writes(page), 0);
    assert.equal(popups(), 0);
    const opened = context.waitForEvent('page', { timeout: 4000 });
    await page.keyboard.press('Enter');
    await opened;
    assert.equal(popups(), 1);
});

test('长列表边缘自动滚动到底部，并保存实际预览顺序', async t => {
    const { page } = await openPage(t, fixture(60), { viewport: { width: 1100, height: 700 } });
    const grid = await page.locator('#shortcuts').boundingBox();
    await startDrag(page);
    await page.mouse.move(grid.x + grid.width - 8, grid.y + grid.height - 3, { steps: 12 });
    await page.waitForFunction(() => {
        const grid = document.querySelector('#shortcuts');
        return grid.scrollTop > 80 && grid.scrollHeight - grid.clientHeight - grid.scrollTop < 2;
    }, null, { timeout: 8000 });
    await page.waitForFunction(() => document.querySelector('#shortcuts > .shortcut:last-child .shortcut-name').textContent === '网站 1');
    const preview = await names(page);
    assert.equal(await writes(page), 0);
    await page.mouse.up();
    await idle(page);
    assert.deepEqual((await saved(page)).map(item => item.name), preview);
    assert.equal(await writes(page), 1);
});

test('减少动画模式不缩放浮层，点击仍能正常打开网站', async t => {
    const { page, context, popups } = await openPage(t, fixture(), { reducedMotion: 'reduce' });
    await startDrag(page);
    assert.equal(await page.locator('.shortcut-drag-preview').evaluate(item => new DOMMatrix(getComputedStyle(item).transform).a), 1);
    await page.mouse.up();
    await idle(page);
    const opened = context.waitForEvent('page', { timeout: 4000 });
    await cards(page).first().locator('.shortcut-link').click();
    await opened;
    assert.equal(popups(), 1);
});

test('触屏长按拖动可提交，长按前滑动仍能滚动列表', async t => {
    const { page, context, popups } = await openPage(t, fixture(24), {
        viewport: { width: 480, height: 820 }, isMobile: true, hasTouch: true
    });
    const cdp = await context.newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
        type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1, radiusX: 3, radiusY: 3, force: 1 }]
    });
    const from = await pointAt(page, 0);
    const to = await pointAt(page, 2, 0.85);
    await touch('touchStart', from.x, from.y);
    await page.waitForTimeout(300);
    await touch('touchMove', from.x + 12, from.y);
    await page.waitForSelector('.shortcut-drag-preview', { timeout: 2000 });
    for (let step = 1; step <= 8; step++) {
        await touch('touchMove', from.x + (to.x - from.x) * step / 8, to.y);
    }
    await touch('touchEnd');
    await idle(page);
    assert.equal((await saved(page))[2].name, '网站 1');
    assert.equal(await writes(page), 1);
    assert.equal(popups(), 0);
    await captureScreenshot(page, 'shortcuts-touch.png');

    const grid = await page.locator('#shortcuts').boundingBox();
    const x = grid.x + grid.width / 2;
    const y = grid.y + Math.min(grid.height - 30, 200);
    await touch('touchStart', x, y);
    for (let step = 1; step <= 8; step++) await touch('touchMove', x, y - step * 16);
    await touch('touchEnd');
    await page.waitForFunction(() => document.querySelector('#shortcuts').scrollTop > 20);
    assert.equal(await page.locator('.shortcut-drag-preview').count(), 0);
    assert.equal(await writes(page), 1);
});

test('触屏轻点卡片仍会打开网站', async t => {
    const { page, popups } = await openPage(t, fixture(4), {
        viewport: { width: 480, height: 820 }, isMobile: true, hasTouch: true
    });
    await cards(page).first().locator('.shortcut-link').tap();
    await page.waitForTimeout(200);
    assert.equal(popups(), 1);
    assert.equal(await page.locator('#shortcutContextMenu').isVisible(), false);
});

test('触屏长按打开右键菜单，长按后移动才进入拖动', async t => {
    const { page, context, popups } = await openPage(t, fixture(4), {
        viewport: { width: 480, height: 820 }, isMobile: true, hasTouch: true
    });
    const cdp = await context.newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
        type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1, radiusX: 3, radiusY: 3, force: 1 }]
    });
    const from = await pointAt(page, 0);
    await touch('touchStart', from.x, from.y);
    const menu = page.locator('#shortcutContextMenu');
    await menu.waitFor({ state: 'visible' });
    assert.equal(await page.locator('.shortcut-drag-preview').count(), 0);
    await touch('touchEnd');
    await page.waitForTimeout(150);
    assert.equal(popups(), 0);
    assert.equal(await writes(page), 0);

    await page.locator('#shortcutContextEdit').tap();
    assert.equal(await page.locator('#addShortcutModal.active').count(), 1);
    await page.locator('#cancelShortcutBtn').tap();
    await page.locator('#addShortcutModal').waitFor({ state: 'hidden' });

    await touch('touchStart', from.x, from.y);
    await page.waitForTimeout(300);
    await touch('touchMove', from.x + 12, from.y);
    await page.waitForSelector('.shortcut-drag-preview');
    assert.equal(await menu.isVisible(), false);
    await touch('touchEnd');
    await idle(page);
});

test('卡片改为右键菜单操作，不再保留两侧按钮', async t => {
    const { page } = await openPage(t);
    const initial = await saved(page);
    assert.equal(await cards(page).first().locator('button').count(), 0, '卡片内不应再有按钮');

    await openCardMenu(page, 0);
    const menu = page.locator('#shortcutContextMenu');
    assert.deepEqual(await menu.locator('[role="menuitem"]:visible').allTextContents(), ['编辑', '移动到…', '删除']);
    assert.equal(await page.locator('#shortcuts.is-sorting').count(), 0);
    assert.equal(await page.locator('.shortcut-drag-preview').count(), 0);
    const bounds = await menu.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 1100);
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 820);

    await page.locator('#shortcutContextEdit').click();
    assert.equal(await page.locator('#addShortcutModal.active').count(), 1);
    assert.equal(await page.locator('#shortcutName').inputValue(), initial[0].name);
    await page.locator('#closeModal').click();
    await page.locator('#addShortcutModal').waitFor({ state: 'hidden' });
    assert.deepEqual(await saved(page), initial);
    assert.deepEqual(await names(page), initial.map(item => item.name));
    assert.equal(await writes(page), 0);
});

test('右键空白处不打开自定义菜单，开始拖动时关闭菜单', async t => {
    const { page } = await openPage(t);
    const area = await page.locator('.shortcuts-container').boundingBox();
    await page.mouse.click(area.x + 8, area.y + 8, { button: 'right' });
    assert.equal(await page.locator('#shortcutContextMenu').isVisible(), false);

    await openCardMenu(page, 0);
    // 列数会随区域宽度变化，拖动起点应落在未被菜单遮挡的卡片上。
    const dragIndex = await page.locator('#shortcuts > .shortcut').evaluateAll(items => items.findIndex(card => {
        const bounds = card.getBoundingClientRect();
        const x = bounds.left + bounds.width / 2;
        const y = bounds.top + bounds.height / 2;
        return [x, x + 10].every(position => document.elementFromPoint(position, y)?.closest('.shortcut') === card);
    }));
    assert.notEqual(dragIndex, -1, '应有未被菜单遮挡的卡片可以拖动');
    await startDrag(page, dragIndex);
    await page.locator('#shortcutContextMenu').waitFor({ state: 'hidden' });
    await page.mouse.up();
    await idle(page);
});

test('键盘打开右键菜单，方向键和 Esc 焦点行为正确', async t => {
    const { page } = await openPage(t, fixture(2));
    const menu = page.locator('#shortcutContextMenu');
    const link = cards(page).first().locator('.shortcut-link');
    await link.focus();
    assert.equal(await link.getAttribute('aria-haspopup'), 'menu');
    await page.keyboard.press('Shift+F10');
    await menu.waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), '编辑');

    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), '移动到…');
    await page.keyboard.press('ArrowUp');
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), '编辑');
    await page.keyboard.press('Escape');
    assert.equal(await menu.isVisible(), false);
    assert.equal(await page.evaluate(() => document.activeElement.classList.contains('shortcut-link')), true);

    await page.keyboard.press('Shift+F10');
    await menu.waitFor({ state: 'visible' });
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#addShortcutModal.active').count(), 1);
    assert.equal(await page.locator('#shortcutName').inputValue(), (await saved(page))[0].name);
    await page.locator('#cancelShortcutBtn').click();
    await page.locator('#addShortcutModal').waitFor({ state: 'hidden' });

    await link.focus();
    await page.keyboard.press('Shift+F10');
    await menu.waitFor({ state: 'visible' });
    await page.keyboard.press('Tab');
    assert.equal(await menu.isVisible(), false);
});

test('菜单在视口边缘仍完整可见，点击外部、滚动和窗口变化会关闭', async t => {
    const { page } = await openPage(t, fixture(12), { viewport: { width: 360, height: 480 } });
    const menu = page.locator('#shortcutContextMenu');
    await openCardMenu(page, 11);
    const bounds = await menu.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 360);
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 480);

    await page.mouse.click(5, 5);
    await menu.waitFor({ state: 'hidden' });

    await openCardMenu(page, 0);
    await page.locator('#shortcuts').evaluate(element => { element.scrollTop = 80; });
    await menu.waitFor({ state: 'hidden' });

    await openCardMenu(page, 0);
    await page.setViewportSize({ width: 340, height: 460 });
    await menu.waitFor({ state: 'hidden' });
});

test('右键可删除并恢复焦点，删除结果会被读屏播报', async t => {
    const { page } = await openPage(t, fixture(3));
    const initial = await saved(page);
    await openCardMenu(page, 1);
    await page.locator('#shortcutContextDelete').click();
    assert.deepEqual((await saved(page)).map(item => item.id), [initial[0].id, initial[2].id]);
    assert.equal(await writes(page), 1);
    assert.equal(await page.locator('#shortcutActionStatus').textContent(), '已删除快捷方式「网站 2」');
    assert.equal(await page.evaluate(() => document.activeElement.closest('.shortcut')?.dataset.shortcutId), initial[2].id);
});

test('英文界面右键菜单完整翻译', async t => {
    const { page } = await openPage(t, englishFixture());
    await saveEnglish(page);
    await openCardMenu(page, 0);
    const menu = page.locator('#shortcutContextMenu');
    assert.deepEqual(await menu.locator('[role="menuitem"]:visible').allTextContents(), ['Edit', 'Move to…', 'Delete']);
    assert.equal(await menu.getAttribute('aria-label'), 'Shortcut actions');
    await page.keyboard.press('Escape');
    assert.equal(await menu.isVisible(), false);
});

test('调整窗口、取消指针和外部数据更新会安全结束拖动', async t => {
    const { page } = await openPage(t);
    const initial = await saved(page);
    await startDrag(page);
    await page.setViewportSize({ width: 950, height: 760 });
    await idle(page);
    await page.mouse.up();
    assert.deepEqual(await saved(page), initial);
    await startDrag(page);
    await page.evaluate(() => document.dispatchEvent(new PointerEvent('pointercancel', { pointerId: window.shortcutTestPointer })));
    await page.mouse.up();
    await idle(page);
    assert.equal(await writes(page), 0);
    await startDrag(page);
    await page.evaluate(() => {
        const items = JSON.parse(localStorage.getItem('shortcuts'));
        items.push({ id: 'external-item', name: '外部新增', url: 'https://external.example/' });
        const newValue = JSON.stringify(items);
        localStorage.setItem('shortcuts', newValue);
        window.dispatchEvent(new StorageEvent('storage', { key: 'shortcuts', newValue, storageArea: localStorage }));
    });
    await page.mouse.up();
    await idle(page);
    assert.deepEqual(await names(page), [...initial.map(item => item.name), '外部新增']);
    assert.equal((await saved(page)).length, initial.length + 1);
    assert.equal(await writes(page), 1, '拖动取消后不得覆盖外部新增的数据');
});

test('保存失败时恢复预览顺序，修复存储后可以继续排序', async t => {
    const { page } = await openPage(t);
    const initial = await saved(page);
    const to = await pointAt(page, 2, 0.85);
    await page.evaluate(() => { window.shortcutTestFailSave = true; });
    await startDrag(page);
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await idle(page);
    assert.deepEqual(await saved(page), initial);
    assert.deepEqual(await names(page), initial.map(item => item.name));
    assert.equal(await page.locator('#shortcutSortUndo').isVisible(), false);
    await page.evaluate(() => { window.shortcutTestFailSave = false; });
    await startDrag(page);
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await idle(page);
    assert.equal((await saved(page))[2].name, '网站 1');
});

test('导入旧格式补齐 ID，导出仍兼容原来的 name/url 格式', async t => {
    const { page } = await openPage(t, fixture(2));
    const initial = await saved(page);
    await page.evaluate(() => {
        window.prompt = () => JSON.stringify([
            { name: '重复网站', url: 'https://shortcut-1.example/' },
            { name: '新网站', url: 'https://new-shortcut.example/' }
        ]);
        Object.defineProperty(navigator, 'clipboard', {
            value: { writeText: async text => { window.shortcutTestExport = JSON.parse(text); } }
        });
    });
    await page.locator('#importShortcutMetaBtn').click();
    const imported = await saved(page);
    assert.equal(imported.length, 3);
    assert.deepEqual(imported.slice(0, 2), initial);
    assert.equal(new Set(imported.map(item => item.id)).size, 3);
    await page.locator('#copyShortcutMetaBtn').click();
    const exported = await page.evaluate(() => window.shortcutTestExport);
    assert.equal(exported.version, 1);
    assert.deepEqual(exported.shortcuts, imported.map(({ name, url }) => ({ name, url })));
});

test('帮助气泡支持悬停、聚焦、点击和关闭，显示时不改变卡片布局', async t => {
    const { page } = await openPage(t);
    const trigger = page.locator('#dragHintBtn');
    const popup = page.locator('#shortcutSortHelp');
    const layout = await page.locator('.shortcuts-container').boundingBox();
    assert.equal(await popup.isVisible(), false);
    assert.equal(await page.locator('#shortcutSortFeedback').isVisible(), false);

    await trigger.hover();
    await popup.waitFor({ state: 'visible' });
    assert.match(await popup.textContent(), /鼠标左键/);
    assert.doesNotMatch(await popup.textContent(), /空格|方向键|Enter|Esc/);
    assert.deepEqual(await page.locator('.shortcuts-container').boundingBox(), layout);
    await popup.hover();
    assert.equal(await popup.isVisible(), true);
    await captureScreenshot(page, 'sort-help-desktop.png');
    await page.mouse.move(10, 10);
    await popup.waitFor({ state: 'hidden' });

    await trigger.focus();
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
    await page.keyboard.press('Escape');
    assert.equal(await popup.isVisible(), false);
    await page.keyboard.press('Enter');
    assert.equal(await popup.isVisible(), true);
    await page.keyboard.press('Tab');
    assert.equal(await popup.isVisible(), false);

    await trigger.click();
    assert.equal(await popup.isVisible(), true);
    await trigger.click();
    assert.equal(await popup.isVisible(), false);
    await trigger.click();
    await startDrag(page);
    assert.equal(await popup.isVisible(), false);
    assert.equal(await page.locator('#shortcutSortFeedback').isVisible(), true);
    assert.equal(await page.locator('#shortcutSortFeedback').textContent(), '松手放置');
    assert.deepEqual(await page.locator('.shortcuts-container').boundingBox(), layout);
    await page.mouse.move(10, 10);
    await page.mouse.up();
    await idle(page);
    assert.equal(await page.locator('#shortcutSortFeedback').isVisible(), false);
});

test('触屏帮助可点击开关，窄屏搜索说明不会溢出页面', async t => {
    const { page } = await openPage(t, fixture(4), {
        viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true
    });
    const trigger = page.locator('#dragHintBtn');
    const popup = page.locator('#shortcutSortHelp');
    await trigger.tap();
    assert.equal(await popup.isVisible(), true);
    assert.match(await page.locator('#shortcutSortHelpPointer').textContent(), /鼠标左键/);
    assert.doesNotMatch(await popup.textContent(), /空格|方向键|Enter|Esc/);
    const bounds = await popup.boundingBox();
    assert.ok(bounds.x >= 11 && bounds.x + bounds.width <= 349);
    await trigger.tap();
    assert.equal(await popup.isVisible(), false);

    await page.locator('#shortcutSearchBtn').tap();
    await page.locator('#shortcutSearchInput').fill('网站 1');
    await trigger.tap();
    assert.equal(await page.locator('#shortcutSortHelpTitle').textContent(), '清除搜索后可排序');
    const filteredBounds = await popup.boundingBox();
    assert.ok(filteredBounds.x >= 11 && filteredBounds.x + filteredBounds.width <= 349);
    await captureScreenshot(page, 'sort-help-touch.png');
    await page.locator('#clearShortcutSearchBtn').tap();
    assert.equal(await popup.isVisible(), false);
    assert.equal(await cards(page).count(), 4);
});

test('悬浮撤销自动消失，悬停阅读时暂停计时', async t => {
    const { page } = await openPage(t);
    await page.clock.install();
    const layout = await page.locator('.shortcuts-container').boundingBox();
    const to = await pointAt(page, 2, 0.85);
    await startDrag(page);
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await idle(page);
    const toast = page.locator('#shortcutSortUndo');
    assert.equal(await toast.isVisible(), true);
    await toast.hover();
    await page.clock.fastForward(6000);
    assert.equal(await toast.isVisible(), true);
    await page.mouse.move(10, 10);
    await page.clock.fastForward(5100);
    assert.equal(await toast.isVisible(), false);
    assert.deepEqual(await page.locator('.shortcuts-container').boundingBox(), layout);
});

const suggestionApiPattern = /https:\/\/(api\.bing\.com|suggestqueries\.google\.com|www\.baidu\.com|suggestion\.baidu\.com|duckduckgo\.com)\//;

async function mockEngineSuggestions(page) {
    await page.route(suggestionApiPattern, route => {
        const url = new URL(route.request().url());
        const engine = url.hostname === 'api.bing.com' ? 'Bing'
            : url.hostname === 'suggestqueries.google.com' ? 'Google'
            : url.hostname === 'duckduckgo.com' ? 'DuckDuckGo' : '百度';
        const query = url.searchParams.get('query') || url.searchParams.get('q') || url.searchParams.get('wd');
        const phrase = `${engine} ${query}`;
        const data = engine === '百度' ? { g: [{ q: phrase }] }
            : engine === 'DuckDuckGo' ? [{ phrase }] : [query, [phrase]];
        return route.fulfill({
            contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
            body: JSON.stringify(data)
        });
    });
}

async function chooseEngine(page, name) {
    await page.locator('#searchEngineBtn').click();
    await page.getByRole('option', { name, exact: true }).click();
}

async function waitForSuggestion(page, text) {
    await page.waitForFunction(expected => document.querySelector('.search-suggestion-item-text')?.textContent === expected, text);
}

test('引擎菜单贴合按钮展开，四项选择明确且不改变页面布局', async t => {
    const { page } = await openPage(t);
    const trigger = page.locator('#searchEngineBtn');
    const menu = page.locator('#searchEngineDropdown');
    const initialLayout = await page.locator('.shortcuts-container').boundingBox();
    await trigger.hover();
    assert.equal(await menu.isVisible(), false);
    await trigger.click();
    assert.equal(await menu.isVisible(), true);
    assert.deepEqual(await menu.locator('.engine-name').allTextContents(), ['Google', 'Bing', '百度', 'DuckDuckGo']);
    assert.equal(await menu.locator('[aria-selected="true"]').getAttribute('data-engine'), 'Bing');
    await page.waitForFunction(() => document.querySelector('#searchEngineDropdown').getAnimations().length === 0);
    const geometry = await page.evaluate(() => {
        const button = document.querySelector('#searchEngineBtn').getBoundingClientRect();
        const popup = document.querySelector('#searchEngineDropdown').getBoundingClientRect();
        return { horizontalOffset: popup.left - button.left, gap: popup.top - button.bottom, width: popup.width };
    });
    assert.ok(Math.abs(geometry.horizontalOffset) < 1);
    assert.ok(geometry.gap >= 7 && geometry.gap <= 9);
    assert.ok(geometry.width >= 180 && geometry.width <= 200);
    assert.deepEqual(await page.locator('.shortcuts-container').boundingBox(), initialLayout);
    assert.equal(await page.evaluate(() => document.body.style.overflow), '');
    await captureScreenshot(page, 'search-engine-dropdown.png');
    await page.mouse.click(10, 10);
    assert.equal(await menu.isVisible(), false);
    await trigger.click();
    await trigger.click();
    assert.equal(await menu.isVisible(), false);
});

test('切换各引擎保留输入和光标，搜索地址正确且刷新后记住选择', async t => {
    const { page } = await openPage(t);
    const input = page.locator('#searchInput');
    const draft = '  浏览器主页 测试  ';
    const engines = [
        ['Google', 'https://www.google.com/search?q='],
        ['百度', 'https://www.baidu.com/s?wd='],
        ['Bing', 'https://cn.bing.com/search?q='],
        ['DuckDuckGo', 'https://duckduckgo.com/?q=']
    ];
    await page.evaluate(() => {
        window.engineTestSearches = [];
        window.open = url => { window.engineTestSearches.push(url); return null; };
    });
    const originalInput = await input.boundingBox();
    const engineWidths = new Map();
    for (const [index, [engine, prefix]] of engines.entries()) {
        await input.fill(draft);
        await input.evaluate(element => element.setSelectionRange(2, 6, 'backward'));
        await chooseEngine(page, engine);
        assert.equal(await input.inputValue(), draft);
        assert.deepEqual(await input.evaluate(element => [element.selectionStart, element.selectionEnd, element.selectionDirection]), [2, 6, 'backward']);
        assert.equal(await page.evaluate(() => document.activeElement.id), 'searchInput');
        assert.equal(await page.locator('#currentEngine').textContent(), engine);
        assert.equal(await page.evaluate(() => localStorage.getItem('defaultSearchEngine')), engine);
        assert.equal(await page.locator('#searchEngineDropdown').isVisible(), false);
        const inputRect = await input.boundingBox();
        engineWidths.set(engine, (await page.locator('#searchEngineBtn').boundingBox()).width);
        assert.equal(inputRect.x + inputRect.width, originalInput.x + originalInput.width);
        assert.equal(await page.locator('#currentEngine').evaluate(element => element.scrollWidth <= element.clientWidth), true);
        assert.equal(await page.evaluate(() => window.engineTestSearches.length), index);
        assert.equal(await page.locator('.notification').filter({ hasText: '已切换到' }).count(), 0);
        if (index === 0) await input.press('Enter');
        else await page.locator('#searchButton').click();
        assert.equal(await page.evaluate(() => window.engineTestSearches.at(-1)), prefix + encodeURIComponent(draft.trim()));
    }
    assert.ok(engineWidths.get('DuckDuckGo') > engineWidths.get('Google'));
    assert.ok(engineWidths.get('Google') > engineWidths.get('Bing'));
    assert.ok(engineWidths.get('Google') > engineWidths.get('百度'));
    await page.reload();
    assert.equal(await page.locator('#currentEngine').textContent(), 'DuckDuckGo');
    await page.locator('#searchEngineBtn').click();
    assert.equal(await page.locator('#searchEngineDropdown [aria-selected="true"]').getAttribute('data-engine'), 'DuckDuckGo');
});

test('引擎菜单与历史及联想互斥，选择后刷新对应引擎的联想', async t => {
    const { page } = await openPage(t);
    await mockEngineSuggestions(page);
    await page.evaluate(() => localStorage.setItem('searchHistory', JSON.stringify(['历史搜索'])));
    await page.reload();
    await page.locator('#searchInput').click();
    assert.equal(await page.locator('#searchHistoryDropdown').isVisible(), true);
    await page.locator('#searchEngineBtn').click();
    assert.equal(await page.locator('#searchHistoryDropdown').isVisible(), false);
    await page.getByRole('option', { name: 'Bing', exact: true }).click();
    assert.equal(await page.locator('#searchHistoryDropdown').isVisible(), true);
    await page.locator('#searchInput').fill('测试搜索');
    await waitForSuggestion(page, 'Bing 测试搜索');
    for (const engine of ['Google', '百度', 'DuckDuckGo']) {
        await page.locator('#searchEngineBtn').click();
        assert.equal(await page.locator('#searchSuggestionsDropdown').isVisible(), false);
        assert.equal(await page.locator('#searchHistoryDropdown').isVisible(), false);
        await page.getByRole('option', { name: engine, exact: true }).click();
        await waitForSuggestion(page, `${engine} 测试搜索`);
        assert.equal(await page.locator('#searchInput').inputValue(), '测试搜索');
        assert.equal(await page.locator('#searchEngineDropdown').isVisible(), false);
    }
});

test('快速切换引擎时取消旧请求，迟到的同词同引擎结果不会覆盖新结果', async t => {
    const { page } = await openPage(t);
    await page.evaluate(() => {
        const originalFetch = window.fetch.bind(window);
        window.engineTestRequests = [];
        window.fetch = (url, options) => {
            const address = new URL(url);
            const engine = address.hostname === 'api.bing.com' ? 'Bing'
                : address.hostname === 'suggestqueries.google.com' ? 'Google' : null;
            if (!engine) return originalFetch(url, options);
            const query = address.searchParams.get('query') || address.searchParams.get('q');
            return new Promise(resolve => {
                const entry = { engine, signal: options.signal, consumed: false };
                // 模拟解析延迟，验证过期响应拦截。
                entry.release = phrase => resolve({ ok: true, json: async () => {
                    entry.consumed = true;
                    return [query, [phrase]];
                } });
                window.engineTestRequests.push(entry);
            });
        };
    });
    await page.locator('#searchInput').fill('相同关键词');
    await page.waitForFunction(() => window.engineTestRequests.length === 1);
    await chooseEngine(page, 'Google');
    await page.waitForFunction(() => window.engineTestRequests.length === 2);
    await chooseEngine(page, 'Bing');
    await page.waitForFunction(() => window.engineTestRequests.length === 3);
    assert.deepEqual(await page.evaluate(() => window.engineTestRequests.map(item => item.signal.aborted)), [true, true, false]);
    await page.evaluate(() => window.engineTestRequests[2].release('最新必应联想'));
    await waitForSuggestion(page, '最新必应联想');
    await page.evaluate(() => {
        window.engineTestRequests[0].release('过期必应联想');
        window.engineTestRequests[1].release('过期 Google 联想');
    });
    await page.waitForFunction(() => window.engineTestRequests.every(item => item.consumed));
    assert.deepEqual(await page.locator('.search-suggestion-item-text').allTextContents(), ['最新必应联想']);
    await page.locator('#searchInput').fill('下一个关键词');
    await page.waitForFunction(() => window.engineTestRequests.length === 4);
    await page.locator('#searchEngineBtn').click();
    await page.evaluate(() => window.engineTestRequests[3].release('菜单打开后的过期联想'));
    await page.waitForFunction(() => window.engineTestRequests[3].consumed);
    assert.equal(await page.locator('#searchEngineDropdown').isVisible(), true);
    assert.equal(await page.locator('#searchSuggestionsDropdown').isVisible(), false);
});

test('百度备用联想按 JSONP 数据解析，兼容扩展的内容安全策略', async t => {
    const { page } = await openPage(t);
    await page.route('https://www.baidu.com/sugrec?*', route => route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' }, body: '' }));
    await page.route('https://suggestion.baidu.com/su?*', route => route.fulfill({
        contentType: 'application/javascript', headers: { 'access-control-allow-origin': '*' },
        body: 'baiduSuggestionCallback({"s":["百度备用联想"]});'
    }));
    await page.locator('#searchInput').fill('百度测试');
    await chooseEngine(page, '百度');
    await waitForSuggestion(page, '百度备用联想');
});

test('无效的旧引擎设置回退到 Bing，重新选择可正常保存', async t => {
    const { page } = await openPage(t);
    await page.evaluate(() => localStorage.setItem('defaultSearchEngine', 'unknown-engine'));
    await page.reload();
    assert.equal(await page.locator('#currentEngine').textContent(), 'Bing');
    await chooseEngine(page, 'Google');
    assert.equal(await page.evaluate(() => localStorage.getItem('defaultSearchEngine')), 'Google');
});

test('窄屏触屏菜单完整可点，切换长名称时自适应宽度且保持搜索区域右侧位置', async t => {
    const { page } = await openPage(t, fixture(4), {
        viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true
    });
    await page.locator('#searchInput').fill('继续搜索');
    const trigger = page.locator('#searchEngineBtn');
    const original = await trigger.boundingBox();
    const originalInput = await page.locator('#searchInput').boundingBox();
    await trigger.tap();
    const menu = page.locator('#searchEngineDropdown');
    const bounds = await menu.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 360);
    assert.ok(bounds.y + bounds.height <= 780);
    assert.equal(await menu.locator('.engine-option').count(), 4);
    await page.getByRole('option', { name: 'DuckDuckGo', exact: true }).tap();
    assert.equal(await page.locator('#searchInput').inputValue(), '继续搜索');
    assert.equal(await menu.isVisible(), false);
    const currentInput = await page.locator('#searchInput').boundingBox();
    assert.ok((await trigger.boundingBox()).width > original.width);
    assert.ok(currentInput.x > originalInput.x);
    assert.equal(currentInput.x + currentInput.width, originalInput.x + originalInput.width);
    assert.equal(await page.locator('#currentEngine').evaluate(element => element.scrollWidth <= element.clientWidth), true);
    await trigger.tap();
    await captureScreenshot(page, 'search-engine-mobile.png');
    await page.touchscreen.tap(345, 500);
    assert.equal(await menu.isVisible(), false);
});

test('添加和编辑共用表单，提交后保留身份并恢复操作焦点', async t => {
    const { page } = await openPage(t, fixture(2));
    const modal = page.locator('#addShortcutModal');
    await openAddShortcut(page);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'shortcutName');
    assert.equal(await page.locator('#submitBtn').textContent(), '添加');
    assert.equal(await page.locator('#shortcutName').inputValue(), '');
    await captureScreenshot(page, 'shortcut-dialog-add.png');
    await page.locator('#shortcutName').fill('示例网站');
    await page.locator('#shortcutUrl').fill('https://new-shortcut.example/path');
    await page.locator('#submitBtn').click();
    await modal.waitFor({ state: 'hidden' });
    const added = (await saved(page)).at(-1);
    assert.equal(added.name, '示例网站');
    assert.ok(added.id);
    assert.equal(await writes(page), 1);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'addShortcutBtn');

    await openCardMenu(page, 2);
    await page.locator('#shortcutContextEdit').click();
    assert.equal(await page.locator('#modalTitle').textContent(), '编辑快捷方式');
    assert.equal(await page.locator('#submitBtn').textContent(), '保存');
    assert.equal(await page.locator('#shortcutUrl').inputValue(), added.url);
    await captureScreenshot(page, 'shortcut-dialog-edit.png');
    await page.locator('#shortcutName').fill('示例网站 已编辑');
    await page.locator('#submitBtn').click();
    await modal.waitFor({ state: 'hidden' });
    const edited = (await saved(page)).at(-1);
    assert.equal(edited.id, added.id);
    assert.equal(edited.name, '示例网站 已编辑');
    assert.equal(await writes(page), 2);
    assert.equal(await page.evaluate(() => document.activeElement.closest('.shortcut')?.dataset.shortcutId), added.id);
});

test('取消、关闭和点击遮罩不保存草稿，编辑取消后不会残留编辑状态', async t => {
    const { page } = await openPage(t, fixture(2));
    const initial = await saved(page);
    const modal = page.locator('#addShortcutModal');
    for (const dismiss of ['cancelShortcutBtn', 'closeModal', 'backdrop']) {
        await openAddShortcut(page);
        assert.equal(await page.locator('#shortcutName').inputValue(), '');
        assert.equal(await page.locator('#shortcutUrl').inputValue(), '');
        await page.locator('#shortcutName').fill('不保存的草稿');
        await page.locator('#shortcutUrl').fill('https://draft.example/');
        if (dismiss === 'backdrop') await modal.locator('.modal-backdrop').click({ position: { x: 8, y: 8 } });
        else await page.locator(`#${dismiss}`).click();
        await modal.waitFor({ state: 'hidden' });
        assert.deepEqual(await saved(page), initial);
        assert.equal(await writes(page), 0);
    }
    await openCardMenu(page, 0);
    await page.locator('#shortcutContextEdit').click();
    await page.locator('#shortcutName').fill('不保存的编辑');
    await page.locator('#cancelShortcutBtn').click();
    await modal.waitFor({ state: 'hidden' });
    assert.deepEqual(await saved(page), initial);
    await openAddShortcut(page);
    assert.equal(await page.locator('#modalTitle').textContent(), '添加快捷方式');
    assert.equal(await page.locator('#submitBtn').textContent(), '添加');
    await page.locator('#shortcutName').fill('独立新增');
    await page.locator('#shortcutUrl').fill('https://separate.example/');
    await page.locator('#submitBtn').click();
    await modal.waitFor({ state: 'hidden' });
    assert.deepEqual((await saved(page)).slice(0, 2), initial);
    assert.equal((await saved(page)).length, 3);
});

test('窄屏和低高度表单仍能填写提交，必填及重复网址校验有效', async t => {
    const { page } = await openPage(t, fixture(2), {
        viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce'
    });
    const modal = page.locator('#addShortcutModal');
    await openAddShortcut(page, true);
    const bounds = await modal.locator('.modal-content').boundingBox();
    assert.ok(bounds.x >= 15 && bounds.x + bounds.width <= 345);
    await captureScreenshot(page, 'shortcut-dialog-mobile.png');
    await page.locator('#shortcutName').fill('窄屏新增');
    await page.locator('#submitBtn').tap();
    assert.equal(await page.locator('#shortcutUrl').evaluate(input => input.validity.valueMissing), true);
    assert.equal(await writes(page), 0);
    await page.locator('#shortcutUrl').fill('https://shortcut-1.example/');
    await page.locator('#submitBtn').tap();
    assert.equal(await writes(page), 0);
    assert.equal(await modal.getAttribute('aria-hidden'), 'false');
    await page.locator('#shortcutUrl').fill('https://mobile-shortcut.example/');
    await page.setViewportSize({ width: 360, height: 280 });
    const compactBounds = await modal.locator('.modal-content').boundingBox();
    assert.ok(compactBounds.y >= 15 && compactBounds.y + compactBounds.height <= 265);
    await page.locator('#submitBtn').tap();
    await modal.waitFor({ state: 'hidden' });
    assert.equal((await saved(page)).at(-1).name, '窄屏新增');
    assert.equal(await writes(page), 1);
});

const storedBackground = page => page.evaluate(() => localStorage.getItem('backgroundSettings'));
const backgroundWrites = page => page.evaluate(() => window.backgroundTestWrites);
const backgroundFrame = page => page.evaluate(() => {
    const layer = document.querySelector('.background-layer.is-active');
    return { image: layer.style.backgroundImage, color: layer.style.backgroundColor,
        filter: layer.style.filter, overlay: document.querySelector('#backgroundOverlay').style.backgroundColor,
        glass: document.body.style.getPropertyValue('--ui-glass-blur') };
});
const openSettings = async page => {
    await page.locator('#wallpaperSettingsBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.querySelector('#bgSettingsPanel').getAnimations().length === 0);
};
const waitForSettingsSave = page => page.waitForFunction(() => !document.querySelector('#bgApplyBtn').disabled);

async function wallpaperFixture(page) {
    const data = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 160;
        canvas.height = 90;
        const context = canvas.getContext('2d');
        const gradient = context.createLinearGradient(0, 0, 160, 90);
        gradient.addColorStop(0, '#416a75');
        gradient.addColorStop(1, '#bc8069');
        context.fillStyle = gradient;
        context.fillRect(0, 0, 160, 90);
        return canvas.toDataURL('image/png').split(',')[1];
    });
    return { name: '示例壁纸.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') };
}

test('设置实时预览保留合法零值，取消恢复原画面和原配置', async t => {
    const { page } = await openPage(t);
    const originalSettings = await storedBackground(page);
    const originalFrame = await backgroundFrame(page);
    await openSettings(page);
    assert.equal(await page.locator('#bgApplyBtn').isDisabled(), true);
    await page.locator('#bgOverlayOpacityValue').fill('0');
    await page.locator('#bgUiGlassBlurValue').fill('12');
    await page.locator('#bgSolidColorHex').fill('#112233');
    await waitForSettingsSave(page);
    assert.equal((await backgroundFrame(page)).color, 'rgb(17, 34, 51)');
    assert.equal((await backgroundFrame(page)).overlay, 'rgba(0, 0, 0, 0)');
    assert.equal((await backgroundFrame(page)).glass, '12px');
    assert.equal(await storedBackground(page), originalSettings);
    assert.equal(await backgroundWrites(page), 0);
    await page.mouse.click(10, 500);
    assert.equal(await page.locator('#bgSettingsPanel.active').count(), 1);
    await captureScreenshot(page, 'settings-solid.png');
    await page.locator('#bgCancelBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    assert.deepEqual(await backgroundFrame(page), originalFrame);
    assert.equal(await storedBackground(page), originalSettings);
    assert.equal(await backgroundWrites(page), 0);
});

test('模式控制相关选项，轮播自定义和渐变预设可保存，默认值先预览', async t => {
    const { page } = await openPage(t);
    await openSettings(page);
    assert.equal(await page.locator('#bgSolidColorRow').isVisible(), true);
    assert.equal(await page.locator('#bgRotationSection').isVisible(), false);
    await page.locator('#bgModeSelect').selectOption('local');
    await waitForSettingsSave(page);
    assert.equal(await page.locator('#bgRotationSection').isVisible(), true);
    assert.equal(await page.locator('#bgRotateIntervalRow').isVisible(), false);
    await page.locator('#bgRotationSection .bg-switch').click();
    await page.locator('#bgRotatePreset').selectOption('custom');
    await page.locator('#bgRotateInterval').fill('90');
    assert.equal(await page.locator('#bgRotateCustomRow').isVisible(), true);
    await page.locator('#bgAdvancedSettings summary').click();
    await page.locator('#bgBrightnessValue').fill('104');
    await page.locator('#bgModeSelect').selectOption('gradient');
    assert.equal(await page.locator('#bgRotationSection').isVisible(), false);
    assert.equal(await page.locator('#bgAdvancedSettings').isVisible(), false);
    await page.getByRole('button', { name: '松林', exact: true }).click();
    await waitForSettingsSave(page);
    await page.locator('#bgSettingsForm').evaluate(form => { form.scrollTop = 0; });
    await captureScreenshot(page, 'settings-gradient.png');
    const preview = await backgroundFrame(page);
    await page.locator('#bgApplyBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    assert.deepEqual(await backgroundFrame(page), preview, '保存不应再随机更换壁纸');
    const savedSettings = JSON.parse(await storedBackground(page));
    assert.equal(savedSettings.mode, 'gradient');
    assert.equal(savedSettings.rotateIntervalSec, 90);
    assert.equal(savedSettings.filters.brightness, 104);
    assert.match(savedSettings.gradientPreset, /#134e5e/);
    await page.reload();
    await openSettings(page);
    assert.equal(await page.locator('#bgApplyBtn').isDisabled(), true);
    assert.equal(await page.getByRole('button', { name: '松林', exact: true }).getAttribute('aria-pressed'), 'true');
    const beforeReset = await storedBackground(page);
    await page.locator('#bgResetBtn').click();
    await waitForSettingsSave(page);
    assert.equal(await page.locator('#bgModeSelect').inputValue(), 'mixed');
    assert.equal(await storedBackground(page), beforeReset);
    await page.locator('#bgSettingsClose').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    assert.equal(await storedBackground(page), beforeReset);
});

test('图片滤镜不换图，固定头尾在滚动时可操作，保存失败可重试', async t => {
    const { page } = await openPage(t);
    await page.evaluate(() => localStorage.setItem('backgroundSettings', JSON.stringify({ mode: 'local', autoRotate: false })));
    await page.reload();
    await page.waitForFunction(() => window.backgroundRuntimeWrites > 0);
    let imageRequests = 0;
    page.on('request', request => { if (request.resourceType() === 'image') imageRequests++; });
    await openSettings(page);
    const originalImage = (await backgroundFrame(page)).image;
    const requestCount = imageRequests;
    const footer = await page.locator('.bg-settings-footer').boundingBox();
    const header = await page.locator('.bg-settings-header').boundingBox();
    await page.locator('#bgBlurValue').fill('4');
    await page.locator('#bgAdvancedSettings summary').click();
    await page.locator('#bgBrightnessValue').fill('110');
    await page.locator('#bgSaturateValue').fill('88');
    await waitForSettingsSave(page);
    assert.equal((await backgroundFrame(page)).image, originalImage);
    assert.match((await backgroundFrame(page)).filter, /blur\(4px\).*brightness\(110%\).*saturate\(88%\)/);
    assert.equal(imageRequests, requestCount);
    await captureScreenshot(page, 'settings-image.png');
    await page.locator('#bgSettingsForm').evaluate(form => { form.scrollTop = form.scrollHeight; });
    assert.deepEqual(await page.locator('.bg-settings-footer').boundingBox(), footer);
    assert.deepEqual(await page.locator('.bg-settings-header').boundingBox(), header);
    const originalSettings = await storedBackground(page);
    await page.evaluate(() => { window.backgroundTestFailSave = true; });
    await page.locator('#bgApplyBtn').click();
    await page.locator('#bgSettingsMessage').waitFor({ state: 'visible' });
    assert.match(await page.locator('#bgSettingsMessage').textContent(), /保存失败/);
    assert.equal(await storedBackground(page), originalSettings);
    assert.equal(await page.locator('#bgSettingsPanel.active').count(), 1);
    await page.evaluate(() => { window.backgroundTestFailSave = false; });
    await page.locator('#bgApplyBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    assert.equal(JSON.parse(await storedBackground(page)).filters.brightness, 110);
});

test('数字和滑块互相同步，非法输入不保存，窄屏操作栏始终可见', async t => {
    const { page } = await openPage(t, fixture(2), { viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true });
    await openSettings(page);
    await page.locator('#bgUiGlassBlurValue').fill('99');
    assert.equal(await page.locator('#bgApplyBtn').isDisabled(), true);
    await page.locator('#bgUiGlassBlur').evaluate(input => {
        input.value = '8';
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await waitForSettingsSave(page);
    assert.equal(await page.locator('#bgUiGlassBlurValue').inputValue(), '8');
    await page.locator('#bgSolidColorHex').fill('abc');
    await waitForSettingsSave(page);
    assert.equal(await page.locator('#bgSolidColor').inputValue(), '#aabbcc');
    const footer = await page.locator('.bg-settings-footer').boundingBox();
    await page.locator('#bgSettingsForm').evaluate(form => { form.scrollTop = form.scrollHeight; });
    const after = await page.locator('.bg-settings-footer').boundingBox();
    assert.deepEqual(after, footer);
    assert.ok(after.y >= 0 && after.y + after.height <= 640);
    await captureScreenshot(page, 'settings-mobile.png');
    await page.locator('#bgApplyBtn').tap();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    const savedSettings = JSON.parse(await storedBackground(page));
    assert.equal(savedSettings.uiGlassBlur, 8);
    assert.equal(savedSettings.solidColor, '#aabbcc');
});

test('图库缩略图上传和删除即时保存，取消设置不撤销图库操作并释放缩略图资源', async t => {
    const { page } = await openPage(t);
    const file = await wallpaperFixture(page);
    await page.evaluate(() => {
        window.backgroundRevokedUrls = [];
        const revoke = URL.revokeObjectURL.bind(URL);
        URL.revokeObjectURL = url => { window.backgroundRevokedUrls.push(url); revoke(url); };
    });
    await openSettings(page);
    const originalSettings = await storedBackground(page);
    await page.locator('#bgUploadInput').setInputFiles(file);
    await page.waitForFunction(() => document.querySelector('#bgUploadedList img')?.naturalWidth > 0);
    const thumbnailUrl = await page.locator('#bgUploadedList img').getAttribute('src');
    assert.match(thumbnailUrl, /^blob:/);
    assert.equal(await page.locator('#bgLibraryCount').textContent(), '1 / 30');
    assert.equal(await backgroundWrites(page), 0);
    assert.equal(await page.locator('#bgApplyBtn').isDisabled(), true);
    await page.locator('#bgSettingsForm').evaluate(form => { form.scrollTop = form.scrollHeight; });
    await captureScreenshot(page, 'settings-library.png');
    await page.locator('#bgCancelBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(url => window.backgroundRevokedUrls.includes(url), thumbnailUrl), true);
    await openSettings(page);
    await page.waitForFunction(() => document.querySelector('#bgUploadedList img')?.naturalWidth > 0);
    assert.equal(await page.locator('#bgLibraryCount').textContent(), '1 / 30');
    await page.locator('.bg-image-card').hover();
    await page.locator('.bg-image-delete').click();
    await page.waitForFunction(() => document.querySelector('#bgLibraryCount').textContent === '0 / 30');
    await page.locator('#bgCancelBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    await openSettings(page);
    await page.locator('#bgUploadInput').setInputFiles({ name: '错误文件.txt', mimeType: 'text/plain', buffer: Buffer.from('invalid') });
    await page.locator('.notification').filter({ hasText: '仅支持图片文件' }).waitFor({ state: 'visible' });
    assert.equal(await page.locator('#bgLibraryCount').textContent(), '0 / 30');
    assert.equal(await storedBackground(page), originalSettings);
});

test('取消预览能恢复原来的本地图片，提交新背景后才释放旧图片引用', async t => {
    const { page } = await openPage(t);
    const file = await wallpaperFixture(page);
    await page.route('**/assets/images/undifine.webp', route => route.abort());
    await page.evaluate(() => {
        window.backgroundRevokedUrls = [];
        const revoke = URL.revokeObjectURL.bind(URL);
        URL.revokeObjectURL = url => { window.backgroundRevokedUrls.push(url); revoke(url); };
    });
    await openSettings(page);
    await page.locator('#bgUploadInput').setInputFiles(file);
    await page.waitForFunction(() => document.querySelector('#bgLibraryCount').textContent === '1 / 30');
    await page.locator('#bgModeSelect').selectOption('local');
    await waitForSettingsSave(page);
    await page.waitForFunction(() => document.querySelector('.background-layer.is-active').style.backgroundImage.includes('blob:'));
    await page.locator('#bgApplyBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    const original = await backgroundFrame(page);
    const originalUrl = original.image.match(/url\(["']?(blob:[^"')]+)/)[1];
    await openSettings(page);
    await page.locator('#bgModeSelect').selectOption('solid');
    await page.locator('#bgSolidColorHex').fill('#334455');
    await waitForSettingsSave(page);
    assert.equal(await page.evaluate(url => window.backgroundRevokedUrls.includes(url), originalUrl), false);
    await page.locator('#bgCancelBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    assert.deepEqual(await backgroundFrame(page), original);
    assert.equal(await page.evaluate(url => window.backgroundRevokedUrls.includes(url), originalUrl), false);
    await openSettings(page);
    await page.locator('#bgModeSelect').selectOption('gradient');
    await waitForSettingsSave(page);
    await page.locator('#bgApplyBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(url => window.backgroundRevokedUrls.includes(url), originalUrl), true);
});

test('取消和切换模式会丢弃迟到的壁纸加载，保存只采用最后的预览', async t => {
    const { page } = await openPage(t);
    const file = await wallpaperFixture(page);
    let imageSequence = 0;
    let acceptRequest;
    const blockers = [];
    await page.route('https://www.bing.com/HPImageArchive.aspx?*', route => route.fulfill({
        contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ images: [{ url: `https://www.bing.com/settings-preview-${++imageSequence}.png` }] })
    }));
    await page.route(/https:\/\/www\.bing\.com\/settings-preview-\d+\.png/, async route => {
        let release;
        let complete;
        const gate = new Promise(resolve => { release = resolve; });
        const finished = new Promise(resolve => { complete = resolve; });
        const blocker = { release, finished };
        blockers.push(blocker);
        acceptRequest(blocker);
        await gate;
        try { await route.fulfill({ contentType: 'image/png', body: file.buffer }); } catch { /* 请求可能已取消。 */ }
        complete();
    });
    const requestedImage = () => new Promise(resolve => { acceptRequest = resolve; });
    try {
        const original = await backgroundFrame(page);
        const originalSettings = await storedBackground(page);
        await openSettings(page);
        const firstRequest = requestedImage();
        await page.locator('#bgModeSelect').selectOption('online');
        const first = await firstRequest;
        assert.equal(await page.locator('#bgApplyBtn').isDisabled(), true);
        await page.locator('#bgCancelBtn').click();
        await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
        first.release();
        await first.finished;
        assert.deepEqual(await backgroundFrame(page), original);
        assert.equal(await storedBackground(page), originalSettings);
        await openSettings(page);
        const secondRequest = requestedImage();
        await page.locator('#bgModeSelect').selectOption('online');
        const second = await secondRequest;
        await page.locator('#bgModeSelect').selectOption('gradient');
        await page.getByRole('button', { name: '夜空', exact: true }).click();
        await waitForSettingsSave(page);
        const finalPreview = await backgroundFrame(page);
        await page.locator('#bgApplyBtn').click();
        await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
        second.release();
        await second.finished;
        assert.deepEqual(await backgroundFrame(page), finalPreview);
        assert.equal(JSON.parse(await storedBackground(page)).mode, 'gradient');
    } finally {
        blockers.forEach(blocker => blocker.release());
    }
});

test('预览暂停自动轮播，取消后恢复，纯色模式不会开启图片轮播', async t => {
    const { page } = await openPage(t);
    await page.clock.install();
    await page.evaluate(() => localStorage.setItem('backgroundSettings', JSON.stringify({ mode: 'local', autoRotate: true, rotateIntervalSec: 10 })));
    await page.reload();
    await page.waitForFunction(() => window.backgroundRuntimeWrites > 0);
    await openSettings(page);
    const initialWrites = await page.evaluate(() => window.backgroundRuntimeWrites);
    await page.clock.fastForward(30000);
    assert.equal(await page.evaluate(() => window.backgroundRuntimeWrites), initialWrites);
    await page.locator('#bgCancelBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    await page.clock.fastForward(11000);
    await page.waitForFunction(previous => window.backgroundRuntimeWrites > previous, initialWrites);
    await openSettings(page);
    await page.locator('#bgModeSelect').selectOption('solid');
    await waitForSettingsSave(page);
    await page.locator('#bgApplyBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    const savedWrites = await page.evaluate(() => window.backgroundRuntimeWrites);
    await page.clock.fastForward(30000);
    assert.equal(await page.evaluate(() => window.backgroundRuntimeWrites), savedWrites);
});

const englishFixture = (count = 4) => fixture(count).map((item, index) => ({ ...item, name: `Website ${index + 1}` }));
const pageLanguage = page => page.locator('html').getAttribute('lang');
const storedLanguage = page => page.evaluate(() => localStorage.getItem('interfaceLanguage'));

async function saveEnglish(page) {
    await openSettings(page);
    await page.locator('#interfaceLanguage').selectOption('en');
    await waitForSettingsSave(page);
    await page.locator('#bgApplyBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
}

test('英文浏览器首次仍用中文，语言预览保留输入及背景草稿，取消和关闭均回滚', async t => {
    const { page } = await openPage(t, fixture(4), { locale: 'en-US' });
    assert.equal(await pageLanguage(page), 'zh-CN');
    assert.equal(await page.title(), '让我们开始吧');
    await page.locator('#searchInput').fill('保留我的 search draft');
    await page.locator('#searchInput').evaluate(input => input.setSelectionRange(2, 6, 'backward'));
    const originalFrame = await backgroundFrame(page);
    const originalSettings = await storedBackground(page);
    const initialShortcuts = await saved(page);
    for (const close of ['#bgCancelBtn', '#bgSettingsClose']) {
        await openSettings(page);
        await page.locator('#bgOverlayOpacityValue').fill('0');
        await waitForSettingsSave(page);
        const preview = await backgroundFrame(page);
        await page.locator('#interfaceLanguage').selectOption('en');
        assert.equal(await pageLanguage(page), 'en');
        assert.equal(await page.title(), "Let's get started");
        assert.equal(await page.locator('#bgSettingsTitle').textContent(), 'Settings');
        assert.deepEqual(await page.locator('#interfaceLanguage option').allTextContents(), ['简体中文', 'English']);
        assert.equal(await page.locator('#searchInput').inputValue(), '保留我的 search draft');
        assert.deepEqual(await page.locator('#searchInput').evaluate(input => [input.selectionStart, input.selectionEnd]), [2, 6]);
        assert.deepEqual(await backgroundFrame(page), preview);
        assert.equal(await page.locator('#bgOverlayOpacityValue').inputValue(), '0');
        assert.equal(await storedLanguage(page), null);
        assert.equal(await page.evaluate(() => window.languageTestWrites), 0);
        assert.equal(await storedBackground(page), originalSettings);
        assert.equal(await page.evaluate(() => [...document.querySelectorAll('#shortcuts > .shortcut')]
            .every(node => window.shortcutTestNodes.includes(node))), true);
        await page.locator(close).click();
        await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
        assert.equal(await pageLanguage(page), 'zh-CN');
        assert.deepEqual(await backgroundFrame(page), originalFrame);
        assert.deepEqual(await saved(page), initialShortcuts);
    }
    await openSettings(page);
    await page.locator('#interfaceLanguage').selectOption('en');
    assert.equal(await page.locator('#bgApplyBtn').isEnabled(), true);
    await page.locator('#interfaceLanguage').selectOption('zh-CN');
    assert.equal(await page.locator('#bgApplyBtn').isDisabled(), true);
});

test('英文保存后首屏和刷新保持一致，已有百度选择兼容，恢复默认先预览中文', async t => {
    const { page } = await openPage(t, englishFixture());
    await chooseEngine(page, '百度');
    await saveEnglish(page);
    assert.equal(await storedLanguage(page), 'en');
    assert.equal(await page.locator('#currentEngine').textContent(), 'Baidu');
    assert.equal(await page.locator('#searchEngineBtn').getAttribute('data-engine'), '百度');
    assert.equal(await page.evaluate(() => localStorage.getItem('defaultSearchEngine')), '百度');
    await page.addInitScript(() => {
        new PerformanceObserver(list => {
            if (list.getEntries().some(entry => entry.name === 'first-contentful-paint')) {
                window.languageAtFirstPaint = document.documentElement.lang;
            }
        }).observe({ type: 'paint', buffered: true });
    });
    await page.route('**/js/i18n/en.js', async route => {
        await new Promise(resolve => setTimeout(resolve, 180));
        await route.continue();
    });
    await page.reload();
    await page.waitForFunction(() => window.languageAtFirstPaint);
    assert.equal(await page.evaluate(() => window.languageAtFirstPaint), 'en');
    assert.equal(await page.title(), "Let's get started");
    assert.equal(await page.locator('#currentEngine').textContent(), 'Baidu');
    const original = await storedBackground(page);
    await openSettings(page);
    assert.equal(await page.locator('#interfaceLanguage').inputValue(), 'en');
    await page.locator('#bgResetBtn').click();
    await waitForSettingsSave(page);
    assert.equal(await pageLanguage(page), 'zh-CN');
    assert.equal(await storedLanguage(page), 'en');
    assert.equal(await storedBackground(page), original);
    await page.locator('#bgCancelBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    assert.equal(await pageLanguage(page), 'en');
    await openSettings(page);
    await page.locator('#bgResetBtn').click();
    await waitForSettingsSave(page);
    await page.locator('#bgApplyBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    assert.equal(await storedLanguage(page), 'zh-CN');
    assert.equal(await pageLanguage(page), 'zh-CN');
    assert.equal(await page.locator('#currentEngine').textContent(), '百度');
});

test('语言与背景保存失败不留下部分配置，保留预览以供重试或取消', async t => {
    const { page } = await openPage(t, englishFixture());
    const original = await storedBackground(page);
    await openSettings(page);
    await page.locator('#interfaceLanguage').selectOption('en');
    await page.locator('#bgSolidColorHex').fill('#123456');
    await waitForSettingsSave(page);
    await page.evaluate(() => { window.backgroundTestFailSave = true; });
    await page.locator('#bgApplyBtn').click();
    await page.locator('#bgSettingsMessage').waitFor({ state: 'visible' });
    assert.match(await page.locator('#bgSettingsMessage').textContent(), /Could not save/);
    assert.equal(await storedLanguage(page), null);
    assert.equal(await storedBackground(page), original);
    assert.equal(await pageLanguage(page), 'en');
    assert.equal(await page.locator('#bgSolidColorHex').inputValue(), '#123456');
    await page.evaluate(() => { window.backgroundTestFailSave = false; });
    await page.locator('#bgApplyBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    assert.equal(await storedLanguage(page), 'en');
    const committed = await storedBackground(page);
    assert.equal(JSON.parse(committed).solidColor, '#123456');

    await openSettings(page);
    await page.locator('#interfaceLanguage').selectOption('zh-CN');
    await page.locator('#bgOverlayOpacityValue').fill('12');
    await waitForSettingsSave(page);
    await page.evaluate(() => { window.languageTestFailSave = true; });
    await page.locator('#bgApplyBtn').click();
    await page.locator('#bgSettingsMessage').waitFor({ state: 'visible' });
    assert.match(await page.locator('#bgSettingsMessage').textContent(), /保存失败/);
    assert.equal(await storedLanguage(page), 'en');
    assert.equal(await storedBackground(page), committed);
    await page.locator('#bgCancelBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    assert.equal(await pageLanguage(page), 'en');
    assert.equal((await backgroundFrame(page)).color, 'rgb(18, 52, 86)');
});

test('英文弹窗校验、编辑和拖动撤销正常，语言切换不重置正在编辑的内容', async t => {
    const { page } = await openPage(t, englishFixture());
    await saveEnglish(page);
    await openAddShortcut(page);
    assert.equal(await page.locator('#modalTitle').textContent(), 'Add shortcut');
    await page.locator('#submitBtn').click();
    assert.equal(await page.locator('#shortcutName').evaluate(input => input.validationMessage), 'Enter a website name.');
    await page.locator('#shortcutName').fill('New website');
    await page.locator('#shortcutUrl').fill('https://shortcut-1.example/');
    await page.locator('#submitBtn').click();
    await page.locator('.notification').filter({ hasText: 'already uses this URL' }).waitFor({ state: 'visible' });
    await page.locator('#shortcutUrl').fill('https://new-site.example/');
    await page.locator('#submitBtn').click();
    await page.locator('#addShortcutModal').waitFor({ state: 'hidden' });
    await openCardMenu(page, 0);
    await page.locator('#shortcutContextEdit').click();
    await page.locator('#shortcutName').fill('保留编辑内容');
    await page.evaluate(async () => { (await import('/js/i18n/index.js')).setLanguage('zh-CN'); });
    assert.equal(await page.locator('#modalTitle').textContent(), '编辑快捷方式');
    assert.equal(await page.locator('#shortcutName').inputValue(), '保留编辑内容');
    await page.evaluate(async () => { (await import('/js/i18n/index.js')).setLanguage('en'); });
    assert.equal(await page.locator('#modalTitle').textContent(), 'Edit shortcut');
    assert.equal(await page.locator('#submitBtn').textContent(), 'Save');
    await page.waitForFunction(() => !document.querySelector('.notification'));
    await captureScreenshot(page, 'english-shortcut-dialog.png');
    await page.locator('#shortcutName').fill('Edited website');
    await page.locator('#submitBtn').click();
    await page.locator('#addShortcutModal').waitFor({ state: 'hidden' });
    const beforeDrag = await saved(page);
    const target = await pointAt(page, 2, 0.85);
    await startDrag(page);
    await page.mouse.move(target.x, target.y, { steps: 12 });
    await page.waitForFunction(() => document.querySelectorAll('#shortcuts .shortcut-name')[2].textContent === 'Edited website');
    await page.mouse.up();
    await idle(page);
    assert.equal(await page.locator('#shortcutSortUndo span').textContent(), 'Order updated');
    assert.match(await page.locator('#shortcutSortStatus').textContent(), /Order saved/);
    await page.locator('#undoShortcutSortBtn').click();
    assert.deepEqual(await saved(page), beforeDrag);
    assert.equal(await page.locator('#shortcutSortStatus').textContent(), 'Reordering undone. Original order restored.');
});

test('英文百度使用原搜索与联想接口，历史、空状态和静态属性完整翻译', async t => {
    const { page } = await openPage(t, englishFixture());
    await saveEnglish(page);
    await page.route('https://www.baidu.com/sugrec?*', route => route.fulfill({
        contentType: 'application/json', body: JSON.stringify({ s: ['Baidu suggestion'], g: [{ q: 'Baidu suggestion' }] })
    }));
    await page.locator('#searchEngineBtn').click();
    await page.getByRole('option', { name: 'Baidu', exact: true }).click();
    await page.locator('#searchInput').fill('English query');
    await page.locator('.search-suggestion-item-text').filter({ hasText: 'Baidu suggestion' }).waitFor({ state: 'visible' });
    await page.evaluate(() => { window.open = url => { window.languageSearchUrl = url; return null; }; });
    await page.locator('#searchButton').click();
    assert.equal(await page.evaluate(() => window.languageSearchUrl), 'https://www.baidu.com/s?wd=English%20query');
    await page.locator('#searchInput').fill('');
    await page.locator('#searchInput').focus();
    assert.equal(await page.locator('.search-history-item-text').textContent(), 'English query');
    assert.equal(await page.locator('.search-history-item-delete').getAttribute('aria-label'), 'Remove search: English query');
    await page.locator('#clearHistoryBtn').click();
    assert.equal(await page.locator('.search-history-empty').textContent(), 'No search history');
    await page.locator('#shortcutSearchBtn').click();
    await page.locator('#shortcutSearchInput').fill('nothing matches');
    assert.equal(await page.locator('.shortcuts-empty').textContent(), 'No matching shortcuts');
    assert.equal(await page.locator('#shortcutSortHelpTitle').textContent(), 'Clear search to reorder');
    const untranslated = await page.evaluate(() => {
        const issues = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
            const parent = walker.currentNode.parentElement;
            if (parent.closest('script, style, option[lang="zh-CN"]')) continue;
            if (/\p{Script=Han}/u.test(walker.currentNode.textContent)) issues.push(walker.currentNode.textContent.trim());
        }
        document.querySelectorAll('[title], [placeholder], [aria-label]').forEach(element => {
            for (const attribute of ['title', 'placeholder', 'aria-label']) {
                const value = element.getAttribute(attribute) || '';
                if (/\p{Script=Han}/u.test(value)) issues.push(attribute + ': ' + value);
            }
        });
        return issues;
    });
    assert.deepEqual(untranslated, []);
});

test('英文导入导出提示支持数量变化，用户提供的名称和元数据原样保留', async t => {
    const { page } = await openPage(t, englishFixture(1));
    await saveEnglish(page);
    await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: async text => { window.languageExport = JSON.parse(text); } }
        });
        window.prompt = message => {
            window.languagePrompt = message;
            return window.languageImport;
        };
        window.languageImport = JSON.stringify([{ name: '用户输入的名称', url: 'https://new.example/' }]);
    });
    await page.locator('#copyShortcutMetaBtn').click();
    await page.locator('.notification').filter({ hasText: 'Copied data for 1 shortcut.' }).waitFor({ state: 'visible' });
    await page.locator('#importShortcutMetaBtn').click();
    assert.equal(await page.evaluate(() => window.languagePrompt), 'Paste shortcut data (JSON):');
    await page.locator('.notification').filter({ hasText: 'Imported 1 new shortcut.' }).waitFor({ state: 'visible' });
    assert.equal((await saved(page)).at(-1).name, '用户输入的名称');
    await page.locator('#copyShortcutMetaBtn').click();
    await page.locator('.notification').filter({ hasText: 'Copied data for 2 shortcuts.' }).waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => window.languageExport.shortcuts.at(-1).name), '用户输入的名称');
    await page.evaluate(() => { window.languageImport = '{invalid'; });
    await page.locator('#importShortcutMetaBtn').click();
    await page.locator('.notification').filter({ hasText: 'not valid JSON' }).waitFor({ state: 'visible' });
});

test('图库、校验及已出现的提示随语言更新，缩略图和文件名保持原样', async t => {
    const { page } = await openPage(t, englishFixture());
    await openSettings(page);
    await page.locator('#interfaceLanguage').selectOption('en');
    await page.locator('.bg-upload-empty').waitFor({ state: 'attached' });
    assert.equal(await page.locator('.bg-upload-empty').textContent(), 'No local images yet. Add a wallpaper you like.');
    await page.locator('#bgUploadInput').setInputFiles({ name: 'bad.txt', mimeType: 'text/plain', buffer: Buffer.from('bad') });
    const notification = page.locator('.notification').filter({ hasText: 'Only image files are supported.' });
    await notification.waitFor({ state: 'visible' });
    await page.locator('#interfaceLanguage').selectOption('zh-CN');
    await page.locator('.notification').filter({ hasText: '仅支持图片文件' }).waitFor({ state: 'visible' });
    const file = await wallpaperFixture(page);
    await page.locator('#bgUploadInput').setInputFiles(file);
    await page.waitForFunction(() => document.querySelector('#bgUploadedList img')?.naturalWidth > 0);
    const image = page.locator('#bgUploadedList img');
    const originalUrl = await image.getAttribute('src');
    await image.evaluate(element => { window.languageThumbnail = element; });
    await page.locator('#interfaceLanguage').selectOption('en');
    assert.equal(await image.getAttribute('src'), originalUrl);
    assert.equal(await image.evaluate(element => element === window.languageThumbnail), true);
    assert.equal(await page.locator('.bg-image-name').textContent(), '示例壁纸.webp');
    assert.equal(await page.locator('.bg-image-delete').getAttribute('aria-label'), 'Delete 示例壁纸.webp');
    assert.match(await page.locator('#bgUploadHint').textContent(), /Up to 8 MB per image/);
    await page.locator('#bgSettingsForm').evaluate(form => { form.scrollTop = form.scrollHeight; });
    await page.waitForFunction(() => !document.querySelector('.notification'));
    await captureScreenshot(page, 'english-library.png');
    await page.locator('#bgSolidColorHex').fill('oops');
    assert.equal(await page.locator('#bgSolidColorHex').evaluate(input => input.validationMessage), 'Enter a valid hexadecimal color.');
    await page.locator('#interfaceLanguage').selectOption('zh-CN');
    assert.equal(await page.locator('#bgSolidColorHex').inputValue(), 'oops');
    assert.equal(await page.locator('#bgSolidColorHex').evaluate(input => input.validationMessage), '请输入有效的十六进制颜色');
    assert.equal(await page.locator('#bgApplyBtn').isDisabled(), true);
    await page.locator('#bgCancelBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    assert.equal(await storedLanguage(page), null);
});

test('英文设置、长引擎名称和弹窗在桌面与窄屏均可完整操作', async t => {
    const { page } = await openPage(t, englishFixture());
    await saveEnglish(page);
    await page.waitForFunction(() => !document.querySelector('.notification'));
    await openSettings(page);
    await page.locator('#bgModeSelect').selectOption('gradient');
    await page.getByRole('button', { name: 'Pine forest', exact: true }).click();
    await waitForSettingsSave(page);
    await page.locator('#bgSettingsForm').evaluate(form => { form.scrollTop = 0; });
    await captureScreenshot(page, 'english-settings.png');
    await page.locator('#bgCancelBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    await page.setViewportSize({ width: 360, height: 640 });
    await page.locator('#searchEngineBtn').click();
    await page.getByRole('option', { name: 'DuckDuckGo', exact: true }).click();
    assert.equal(await page.locator('#currentEngine').evaluate(element => element.scrollWidth <= element.clientWidth), true);
    await openAddShortcut(page);
    const modal = await page.locator('#addShortcutModal .modal-content').boundingBox();
    assert.ok(modal.x >= 0 && modal.x + modal.width <= 360);
    await page.locator('#cancelShortcutBtn').click();
    await page.locator('#addShortcutModal').waitFor({ state: 'hidden' });
    await openSettings(page);
    await page.locator('#bgModeSelect').selectOption('gradient');
    await page.getByRole('button', { name: 'Pine forest', exact: true }).click();
    await waitForSettingsSave(page);
    await page.locator('#bgSettingsForm').evaluate(form => { form.scrollTop = 0; });
    await captureScreenshot(page, 'english-settings-mobile.png');
    for (const width of [360, 320]) {
        await page.setViewportSize({ width, height: 560 });
        const footer = await page.locator('.bg-settings-footer').boundingBox();
        await page.locator('#bgSettingsForm').evaluate(form => { form.scrollTop = form.scrollHeight; });
        assert.deepEqual(await page.locator('.bg-settings-footer').boundingBox(), footer);
        for (const selector of ['#bgResetBtn', '#bgCancelBtn', '#bgApplyBtn']) {
            const box = await page.locator(selector).boundingBox();
            assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= 560);
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        assert.equal(await page.locator('#bgSettingsForm').evaluate(form => form.scrollWidth <= form.clientWidth), true);
    }
    await page.locator('#bgCancelBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    await openCardMenu(page, 0);
    await page.locator('#shortcutContextEdit').click();
    await page.locator('#shortcutName').fill('A'.repeat(60));
    await page.locator('#submitBtn').click();
    await page.locator('#addShortcutModal').waitFor({ state: 'hidden' });
    await openAddShortcut(page);
    await page.locator('#shortcutName').fill('Duplicate');
    await page.locator('#shortcutUrl').fill('https://shortcut-1.example/');
    await page.locator('#submitBtn').click();
    const notification = page.locator('.notification').filter({ hasText: 'already uses this URL' });
    await notification.waitFor({ state: 'visible' });
    assert.equal(await notification.evaluate(element => element.scrollWidth <= element.clientWidth), true);
});

const folderFixture = (count = 4) => ({
    id: 'folder-dev', type: 'folder', name: '开发',
    children: fixture(count).map((item, index) => ({ ...item, id: `dev-${index + 1}`, name: `开发网站 ${index + 1}`,
        url: `https://dev-shortcut-${index + 1}.example/` }))
});

async function openFolder(page, id = 'folder-dev', count = 4) {
    await page.locator(`#shortcuts > [data-shortcut-id="${id}"] .shortcut-link`).click();
    await page.waitForFunction(expected => document.querySelectorAll('#folderShortcuts > .shortcut').length === expected
        && !document.querySelector('#shortcutFolderPanel').hidden, count, { timeout: 4000 });
    // 等展开动画结束，确保点击坐标准确。
    await page.waitForFunction(() => document.querySelector('#shortcutFolderPanel').dataset.state === 'open');
}

test('切换引擎后空历史不会遮挡窄屏快捷方式工具栏', async t => {
    const { page } = await openPage(t, fixture(2), { viewport: { width: 360, height: 640 } });
    await page.locator('#searchEngineBtn').click();
    await page.getByRole('option', { name: 'DuckDuckGo', exact: true }).click();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'searchInput');
    assert.equal(await page.locator('#searchHistoryDropdown').isVisible(), false);
    await openAddShortcut(page);
    await page.locator('#addShortcutModal').waitFor({ state: 'visible' });
});

test('搜索框：历史面板整栏对齐，键盘可访问清除与删除，离开组件后收起', async t => {
    const { page } = await openPage(t);
    await page.evaluate(() => localStorage.setItem('searchHistory', JSON.stringify(['搜索一', '搜索二', '搜索三'])));
    await page.reload();
    const input = page.locator('#searchInput');
    const panel = page.locator('#searchHistoryDropdown');
    const initialBox = await page.locator('.search-box').boundingBox();
    await input.focus();
    await panel.waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.querySelector('#searchHistoryDropdown').getAnimations().length === 0);
    const panelBox = await panel.boundingBox();
    assert.equal(panelBox.x, initialBox.x);
    assert.equal(panelBox.width, initialBox.width);
    assert.deepEqual(await page.locator('.search-box').boundingBox(), initialBox);

    await input.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'searchButton');
    // 超过旧失焦延迟后，仍能继续进入历史操作。
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 400)));
    assert.equal(await panel.isVisible(), true);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'clearHistoryBtn');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'search-history-item-delete');
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 400)));
    assert.equal(await panel.isVisible(), true);
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('searchHistory'))), ['搜索二', '搜索三']);
    await page.waitForFunction(() => document.activeElement.id === 'searchInput');

    await input.press('Tab');
    await page.keyboard.press('Escape');
    assert.equal(await panel.isVisible(), false);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'searchInput');
    await page.locator('#searchEngineBtn').focus();
    await input.focus();
    await panel.waitFor({ state: 'visible' });
    await page.locator('#shortcutSearchBtn').focus();
    await panel.waitFor({ state: 'hidden' });
    await input.focus();
    await panel.waitFor({ state: 'visible' });
    await input.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('searchHistory'))), []);
    assert.equal(await panel.isVisible(), false);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'searchInput');
    await page.locator('#shortcutSearchBtn').click();
    assert.equal(await page.locator('#shortcutSearchInput').isVisible(), true);
});

test('搜索框：设置中的历史开关支持键盘操作、即时保存和重新开启', async t => {
    const { page } = await openPage(t);
    await page.evaluate(() => {
        localStorage.setItem('searchHistoryEnabled', 'false');
        localStorage.setItem('searchHistory', JSON.stringify(['已有记录']));
    });
    await page.reload();
    await page.locator('#searchInput').focus();
    assert.equal(await page.locator('#searchHistoryDropdown').isVisible(), false);
    await openSettings(page);
    const historySwitch = page.getByRole('switch', { name: '搜索历史记录', exact: true });
    assert.equal(await historySwitch.isChecked(), false);
    await historySwitch.focus();
    await historySwitch.press('Space');
    assert.equal(await page.evaluate(() => localStorage.getItem('searchHistoryEnabled')), 'true');
    await page.locator('#bgCancelBtn').click();
    await page.reload();
    await page.locator('#searchInput').focus();
    await page.locator('#searchHistoryDropdown').waitFor({ state: 'visible' });
    await page.evaluate(() => { window.open = () => null; });
    await page.locator('#searchInput').fill('记录新搜索');
    await page.locator('#searchInput').press('Enter');
    const history = await page.evaluate(() => JSON.parse(localStorage.getItem('searchHistory')));
    assert.deepEqual(history, ['记录新搜索', '已有记录']);

    await openSettings(page);
    await historySwitch.focus();
    await historySwitch.press('Space');
    await page.locator('#bgCancelBtn').click();
    await page.locator('#searchInput').fill('不记录的搜索');
    await page.locator('#searchInput').press('Enter');
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('searchHistory'))), history);
    await page.reload();
    assert.equal(await page.evaluate(() => localStorage.getItem('searchHistoryEnabled')), 'false');
    await openSettings(page);
    await historySwitch.focus();
    await historySwitch.press('Space');
    await page.locator('#bgCancelBtn').click();
    assert.equal(await page.evaluate(() => localStorage.getItem('searchHistoryEnabled')), 'true');
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('searchHistory'))), history);
});

test('文件夹：旧数据为目录和子网站补齐全局唯一 ID，刷新后身份保持不变', { timeout: 15000 }, async t => {
    const { id, children, ...folder } = folderFixture();
    const items = [{ ...folder, children: children.map(({ id, ...item }) => item) }, ...fixture(2)];
    const { page } = await openPage(t, items);
    const initial = await saved(page);
    const ids = initial.flatMap(item => [item.id, ...(item.children || []).map(child => child.id)]);
    assert.equal(ids.every(id => typeof id === 'string' && id.length > 0), true);
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(await cards(page).first().getAttribute('data-shortcut-id'), initial[0].id);
    await page.reload();
    await page.waitForSelector('#shortcuts > .shortcut');
    assert.deepEqual(await saved(page), initial);
    assert.equal(await writes(page), 0, '重新加载不应反复迁移目录');
});

test('文件夹：就地展开保留首页节点与滚动，关闭和 Esc 恢复卡片焦点', { timeout: 15000 }, async t => {
    const items = fixture(42);
    items.splice(32, 0, folderFixture());
    const { page, popups } = await openPage(t, items);
    await page.locator('#shortcuts > [data-shortcut-id="folder-dev"]').scrollIntoViewIfNeeded();
    const scroll = await page.locator('#shortcuts').evaluate(element => element.scrollTop);
    assert.ok(scroll > 0);
    for (const close of ['button', 'escape']) {
        await openFolder(page);
        assert.equal(await page.locator('#shortcutFolderTitle').textContent(), '开发');
        assert.deepEqual(await names(page), folderFixture().children.map(item => item.name));
        assert.equal(await page.locator('#shortcuts > .shortcut').count(), items.length);
        assert.equal(await page.locator('#shortcuts').evaluate(element => element.scrollTop), scroll);
        assert.equal(await page.evaluate(() => [...document.querySelectorAll('#shortcuts > .shortcut')]
            .every(item => window.shortcutTestNodes.includes(item))), true);
        if (close === 'button') await page.locator('#shortcutBackBtn').click();
        else await page.keyboard.press('Escape');
        await page.locator('#shortcutFolderPanel').waitFor({ state: 'hidden' });
        assert.equal(await page.locator('#shortcutFolderPanel').isVisible(), false);
        assert.equal(await page.evaluate(() => document.activeElement.closest('.shortcut')?.dataset.shortcutId), 'folder-dev');
    }
    assert.equal(popups(), 0);
    assert.equal(await writes(page), 0);
    await openFolder(page);
    await captureScreenshot(page, 'folder-open.png');
    await page.mouse.click(5, 5);
    await page.locator('#shortcutFolderPanel').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#shortcutFolderPanel').isVisible(), false);
});

test('文件夹：外壳从图标展开，内容不变形，滚动后重开和切换均保持位置连续', { timeout: 15000 }, async t => {
    const items = fixture(42);
    items.splice(32, 0, folderFixture());
    items.splice(4, 0, { id: 'folder-read', type: 'folder', name: '阅读', children: [] });
    const { page } = await openPage(t, items);
    for (const [id, close] of [['folder-dev', true], ['folder-dev', false], ['folder-read', true]]) {
        await page.locator(`#shortcuts > [data-shortcut-id="${id}"]`).scrollIntoViewIfNeeded();
        const scroll = await page.locator('#shortcuts').evaluate(element => element.scrollTop);
        const bounds = await page.evaluate(id => {
            const card = document.querySelector(`#shortcuts > [data-shortcut-id="${id}"]`);
            const source = card.querySelector('.shortcut-icon').getBoundingClientRect().toJSON();
            const panel = document.querySelector('#shortcutFolderPanel');
            const surface = panel.querySelector('.shortcut-folder-surface');
            const previous = panel.hidden ? null : surface.getBoundingClientRect().toJSON();
            // 同帧打开并暂停动画，检查各阶段边界。
            card.querySelector('.shortcut-link').click();
            const animation = surface.getAnimations()[0];
            if (!animation) return { source };
            animation.pause();
            animation.currentTime = 0;
            const start = surface.getBoundingClientRect().toJSON();
            const icon = panel.querySelector('.shortcut-icon');
            const contentStart = icon?.getBoundingClientRect().toJSON();
            animation.currentTime = animation.effect.getTiming().duration / 2;
            const middle = surface.getBoundingClientRect().toJSON();
            panel.getAnimations({ subtree: true }).forEach(animation => animation.finish());
            return { source, previous, start, middle, end: surface.getBoundingClientRect().toJSON(),
                contentStart, contentEnd: icon?.getBoundingClientRect().toJSON() };
        }, id);
        assert.ok(bounds.start, '打开文件夹应产生展开动画');
        for (const key of ['x', 'y', 'width', 'height']) {
            assert.ok(Math.abs(bounds.start[key] - (bounds.previous || bounds.source)[key]) < 1,
                `初始 ${key} 应对齐图标或切换前的外壳`);
            if (bounds.contentStart) assert.ok(Math.abs(bounds.contentStart[key] - bounds.contentEnd[key]) < 1,
                `内容的 ${key} 不应随外壳缩放变化`);
        }
        for (const key of ['width', 'height']) {
            assert.ok(bounds.middle[key] >= Math.min(bounds.start[key], bounds.end[key]) - 1
                && bounds.middle[key] <= Math.max(bounds.start[key], bounds.end[key]) + 1);
        }
        assert.ok(bounds.end.x >= 0 && bounds.end.x + bounds.end.width <= 1100);
        assert.ok(bounds.end.y >= 0 && bounds.end.y + bounds.end.height <= 820);
        assert.equal(await page.locator('#shortcuts').evaluate(element => element.scrollTop), scroll);
        if (close) {
            await page.locator('#shortcutBackBtn').click();
            await page.locator('#shortcutFolderPanel').waitFor({ state: 'hidden' });
        }
    }
    assert.equal(await writes(page), 0);
});

test('文件夹：窄屏展开使用最终高度，动画中调整视口会恢复完整面板', { timeout: 15000 }, async t => {
    const { page } = await openPage(t, [folderFixture(42), ...fixture(2)], {
        viewport: { width: 360, height: 640 }, hasTouch: true
    });
    const result = await page.evaluate(() => {
        const card = document.querySelector('#shortcuts > [data-type=folder]');
        const source = card.querySelector('.shortcut-icon').getBoundingClientRect().toJSON();
        card.querySelector('.shortcut-link').click();
        const panel = document.querySelector('#shortcutFolderPanel');
        const surface = panel.querySelector('.shortcut-folder-surface');
        const animation = surface.getAnimations()[0];
        if (!animation) return { source };
        animation.pause();
        animation.currentTime = 0;
        const start = surface.getBoundingClientRect().toJSON();
        animation.currentTime = animation.effect.getTiming().duration;
        const end = surface.getBoundingClientRect().toJSON();
        animation.currentTime = 80;
        return { source, start, end };
    });
    assert.ok(result.start, '窄屏也应从文件夹位置展开');
    for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(result.start[key] - result.source[key]) < 1);
    assert.ok(result.end.x >= 0 && result.end.x + result.end.width <= 360);
    assert.ok(result.end.y + result.end.height <= 640);
    await page.setViewportSize({ width: 390, height: 480 });
    await page.waitForFunction(() => document.querySelector('#shortcutFolderPanel').getAnimations({ subtree: true }).length === 0);
    const bounds = await page.locator('#shortcutFolderPanel').boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 480);
    assert.equal(await page.locator('#shortcutBackBtn').isVisible(), true);
    await captureScreenshot(page, 'folder-animation-resize.png');
});

test('文件夹：减少动画时直接展开，打开过程中启用该设置会结束动画', { timeout: 15000 }, async t => {
    const { page } = await openPage(t, [folderFixture(), ...fixture(2)], { reducedMotion: 'reduce' });
    await openFolder(page);
    assert.equal(await page.locator('#shortcutFolderPanel').evaluate(panel => panel.getAnimations({ subtree: true }).length), 0);
    await page.locator('#shortcutBackBtn').click();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const animated = await page.evaluate(() => {
        document.querySelector('#shortcuts > [data-type=folder] .shortcut-link').click();
        const animation = document.querySelector('.shortcut-folder-surface').getAnimations()[0];
        if (!animation) return false;
        animation.pause();
        animation.currentTime = 0;
        return true;
    });
    assert.equal(animated, true);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => document.querySelector('#shortcutFolderPanel').getAnimations({ subtree: true }).length === 0);
    assert.equal(await page.locator('#shortcutFolderPanel').isVisible(), true);
    assert.equal(await cards(page).count(), 4);
    await page.locator('#shortcutBackBtn').click();
    assert.equal(await page.evaluate(() => document.activeElement.closest('.shortcut')?.dataset.shortcutId), 'folder-dev');
});

test('文件夹：子网站编辑、删除和新增只修改对应目录，刷新保持内容', { timeout: 15000 }, async t => {
    const { page } = await openPage(t, [folderFixture(), ...fixture(2)]);
    const expected = await saved(page);
    await openFolder(page);
    await openCardMenu(page, 1);
    await page.locator('#shortcutContextEdit').click();
    assert.equal(await page.locator('#shortcutDestination').inputValue(), 'folder-dev');
    await page.locator('#shortcutName').fill('开发网站 2 已编辑');
    await page.locator('#submitBtn').click();
    await page.locator('#addShortcutModal').waitFor({ state: 'hidden' });
    expected[0].children[1].name = '开发网站 2 已编辑';
    assert.deepEqual(await saved(page), expected);
    assert.equal(await page.evaluate(() => document.activeElement.closest('.shortcut')?.dataset.shortcutId), 'dev-2');
    await openCardMenu(page, 0);
    await page.locator('#shortcutContextDelete').click();
    expected[0].children.shift();
    assert.deepEqual(await saved(page), expected);
    await page.locator('#folderAddShortcutBtn').click();
    assert.equal(await page.locator('#shortcutDestination').inputValue(), 'folder-dev');
    await page.locator('#shortcutName').fill('新网站');
    await page.locator('#shortcutUrl').fill('https://new-folder-site.example/');
    await page.locator('#submitBtn').click();
    await page.locator('#addShortcutModal').waitFor({ state: 'hidden' });
    const next = await saved(page);
    assert.deepEqual(next.slice(1), expected.slice(1));
    assert.equal(next[0].children.at(-1).name, '新网站');
    assert.ok(next[0].children.at(-1).id);
    await page.reload();
    await page.waitForSelector('#shortcuts > .shortcut');
    await openFolder(page);
    assert.deepEqual(await saved(page), next);
});

test('文件夹：关闭沿原图标收回，结束后解除背景限制并恢复焦点', { timeout: 15000 }, async t => {
    const { page } = await openPage(t, [folderFixture(), ...fixture(2)]);
    await openFolder(page);
    const result = await page.evaluate(() => {
        const panel = document.querySelector('#shortcutFolderPanel');
        const surface = panel.querySelector('.shortcut-folder-surface');
        const source = document.querySelector('#shortcuts > [data-type=folder] .shortcut-icon').getBoundingClientRect().toJSON();
        const before = surface.getBoundingClientRect().toJSON();
        document.querySelector('#shortcutBackBtn').click();
        const closing = panel.dataset.state;
        const animation = surface.getAnimations()[0];
        if (!animation) return { closing };
        animation.pause();
        animation.currentTime = 0;
        const start = surface.getBoundingClientRect().toJSON();
        const timing = animation.effect.getTiming();
        animation.currentTime = timing.delay + timing.duration;
        const end = surface.getBoundingClientRect().toJSON();
        const visibleDuringClose = !panel.hidden;
        panel.getAnimations({ subtree: true }).forEach(animation => animation.finish());
        return { closing, before, source, start, end, visibleDuringClose };
    });
    assert.equal(result.closing, 'closing');
    assert.equal(result.visibleDuringClose, true);
    for (const key of ['x', 'y', 'width', 'height']) {
        assert.ok(Math.abs(result.start[key] - result.before[key]) < 1);
        assert.ok(Math.abs(result.end[key] - result.source[key]) < 1);
    }
    await page.locator('#shortcutFolderPanel').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#shortcuts').evaluate(grid => grid.classList.contains('is-folder-background')), false);
    assert.equal(await page.locator('#shortcuts > .shortcut:not([data-type])').first().evaluate(card => card.inert), false);
    assert.equal(await page.evaluate(() => document.activeElement.closest('.shortcut')?.dataset.shortcutId), 'folder-dev');
});

test('文件夹：连续切换及关闭途中重开从当前画面接续，旧回调不会关闭新目录', { timeout: 15000 }, async t => {
    const { page } = await openPage(t, [folderFixture(),
        { id: 'folder-read', type: 'folder', name: '阅读', children: [] },
        { ...folderFixture(8), id: 'folder-work', name: '工作' }]);
    await openFolder(page);
    const steps = await page.evaluate(() => {
        const panel = document.querySelector('#shortcutFolderPanel');
        const surface = panel.querySelector('.shortcut-folder-surface');
        const rect = () => surface.getBoundingClientRect().toJSON();
        const results = [];
        for (const id of ['folder-read', 'folder-work', 'folder-dev']) {
            const before = rect();
            document.querySelector(`#shortcuts > [data-shortcut-id="${id}"] .shortcut-link`).click();
            const animation = surface.getAnimations()[0];
            if (!animation) return [];
            animation.pause();
            animation.currentTime = 0;
            results.push({ before, after: rect() });
            animation.currentTime = 80;
        }
        document.querySelector('#shortcutBackBtn').click();
        const closingAnimation = surface.getAnimations()[0];
        closingAnimation.pause();
        closingAnimation.currentTime = 90;
        const before = rect();
        document.querySelector('#shortcuts > [data-shortcut-id="folder-read"] .shortcut-link').click();
        const reopened = surface.getAnimations()[0];
        reopened.pause();
        reopened.currentTime = 0;
        results.push({ before, after: rect() });
        panel.getAnimations({ subtree: true }).forEach(animation => animation.finish());
        return results;
    });
    assert.equal(steps.length, 4);
    for (const { before, after } of steps) for (const key of ['x', 'y', 'width', 'height']) {
        assert.ok(Math.abs(before[key] - after[key]) < 1, `中断后 ${key} 应从当前画面接续`);
    }
    await page.waitForFunction(() => document.querySelector('#shortcutFolderPanel').dataset.state === 'open');
    assert.equal(await page.locator('#shortcutFolderTitle').textContent(), '阅读');
    assert.equal(await page.locator('#shortcuts > [data-shortcut-id="folder-read"] .shortcut-link').getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('#shortcuts > [data-shortcut-id="folder-dev"] .shortcut-link').getAttribute('aria-expanded'), 'false');
    await page.waitForTimeout(250);
    assert.equal(await page.locator('#shortcutFolderPanel').isVisible(), true);
    assert.equal(await writes(page), 0);
});

test('文件夹：背景滚动和网站点击被隔离，鼠标不跳焦点，键盘打开后聚焦内容', { timeout: 15000 }, async t => {
    const items = fixture(42);
    items.splice(15, 0, folderFixture());
    const { page, context, popups } = await openPage(t, items);
    const link = page.locator('#shortcuts > [data-type=folder] .shortcut-link');
    await openFolder(page);
    assert.equal(await page.locator('#shortcuts > [data-type=folder]').evaluate(card => card.classList.contains('is-current-folder')), true);
    assert.equal(await page.locator('#shortcuts > .shortcut:not([data-type])').first().evaluate(card => card.inert), true);
    assert.equal(await page.evaluate(() => document.querySelector('#shortcutFolderPanel').contains(document.activeElement)), false);
    const scroll = await page.locator('#shortcuts').evaluate(grid => grid.scrollTop);
    const iconBounds = await link.locator('.shortcut-icon').boundingBox();
    await page.mouse.move(iconBounds.x + iconBounds.width / 2, iconBounds.y + iconBounds.height / 2);
    await page.mouse.wheel(0, 300);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.locator('#shortcuts').evaluate(grid => grid.scrollTop), scroll);
    const rootCard = page.locator('#shortcuts > .shortcut:not([data-type])').nth(14);
    await rootCard.locator('.shortcut-link').evaluate(element => element.click());
    await page.locator('#shortcutFolderPanel').waitFor({ state: 'hidden' });
    assert.equal(popups(), 0, '收起背景点击不应同时打开网站');
    await link.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('#shortcutFolderPanel').dataset.state === 'open');
    assert.equal(await page.evaluate(() => document.activeElement.closest('.shortcut')?.dataset.shortcutId), 'dev-1');
    await page.keyboard.press('Escape');
    await page.locator('#shortcutFolderPanel').waitFor({ state: 'hidden' });
    const opened = context.waitForEvent('page', { timeout: 4000 });
    await rootCard.locator('.shortcut-link').click();
    await opened;
    assert.equal(popups(), 1);
});

test('文件夹：首行就近向下展开，底部空间不足时向上避让，始终保留工具栏', { timeout: 15000 }, async t => {
    const items = [folderFixture(), ...fixture(28), { ...folderFixture(), id: 'folder-bottom', name: '底部' }];
    const { page } = await openPage(t, items, { viewport: { width: 1100, height: 640 } });
    for (const [id, placement] of [['folder-dev', 'below'], ['folder-bottom', 'above']]) {
        await openFolder(page, id);
        const result = await page.evaluate(id => {
            const panel = document.querySelector('#shortcutFolderPanel');
            const anchor = document.querySelector(`#shortcuts > [data-shortcut-id="${id}"]`).getBoundingClientRect().toJSON();
            return { panel: panel.getBoundingClientRect().toJSON(), anchor, placement: panel.dataset.placement,
                headerBottom: document.querySelector('.shortcuts-header').getBoundingClientRect().bottom };
        }, id);
        assert.equal(result.placement, placement);
        assert.ok(result.panel.y >= result.headerBottom + 7);
        assert.ok(result.panel.y + result.panel.height <= 640);
        if (placement === 'below') assert.ok(result.panel.y >= result.anchor.bottom + 9);
        else assert.ok(result.panel.bottom <= result.anchor.top - 9);
        await captureScreenshot(page, `folder-anchor-${placement}.png`);
        await page.locator('#shortcutBackBtn').click();
        await page.locator('#shortcutFolderPanel').waitFor({ state: 'hidden' });
    }
});

test('文件夹：内部排序和撤销不改变首页顺序', { timeout: 15000 }, async t => {
    const { page, popups } = await openPage(t, [fixture(1)[0], folderFixture(8), fixture(2)[1]]);
    const initial = await saved(page);
    await openFolder(page, 'folder-dev', 8);
    const target = await pointAt(page, 2, 0.85);
    await startDrag(page);
    await page.mouse.move(target.x, target.y, { steps: 12 });
    await page.waitForFunction(() => document.querySelectorAll('#folderShortcuts .shortcut-name')[2].textContent === '开发网站 1');
    await page.mouse.up();
    await idle(page);
    const expected = structuredClone(initial);
    const [moved] = expected[1].children.splice(0, 1);
    expected[1].children.splice(2, 0, moved);
    assert.deepEqual(await saved(page), expected);
    assert.equal(await writes(page), 1);
    await page.locator('#undoShortcutSortBtn').click();
    assert.deepEqual(await saved(page), initial);
    assert.equal(await writes(page), 2);
    assert.equal(popups(), 0);
});

test('文件夹：全局搜索标明来源，清除后恢复展开层及两套滚动位置', { timeout: 15000 }, async t => {
    const dev = folderFixture(42);
    dev.children[0].name = '共享开发';
    const { page } = await openPage(t, [dev,
        { id: 'work', type: 'folder', name: '工作', children: [{ id: 'work-site', name: '共享工作', url: 'https://work.example/' }] },
        { id: 'root', name: '共享首页', url: 'https://root.example/' }]);
    await openFolder(page, 'folder-dev', 42);
    await page.locator('#folderShortcuts').evaluate(element => { element.scrollTop = element.scrollHeight; });
    const scroll = await page.locator('#folderShortcuts').evaluate(element => element.scrollTop);
    assert.ok(scroll > 0);
    await page.locator('#shortcutSearchBtn').click();
    await page.locator('#shortcutSearchInput').fill('共享');
    assert.equal(await page.locator('#shortcutFolderPanel').isVisible(), false);
    assert.deepEqual(new Set(await cards(page).evaluateAll(elements => elements.map(element => element.dataset.shortcutId))), new Set(['dev-1', 'work-site', 'root']));
    assert.match((await names(page))[0], /开发/);
    await page.locator('#clearShortcutSearchBtn').click();
    assert.equal(await page.locator('#shortcutFolderPanel').isVisible(), true);
    assert.equal(await page.locator('#folderShortcuts').evaluate(element => element.scrollTop), scroll);
    assert.equal(await cards(page).count(), 42);
    assert.equal(await writes(page), 0);
});

test('文件夹：新增菜单支持键盘，新建表单取消和保存失败均保持原列表', { timeout: 15000 }, async t => {
    const { page } = await openPage(t, fixture(2));
    const initial = await saved(page);
    await page.locator('#addShortcutBtn').click();
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'createFolderBtn');
    await page.keyboard.press('Enter');
    await page.locator('#folderName').fill('不保存');
    await page.keyboard.press('Escape');
    assert.deepEqual(await saved(page), initial);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'addShortcutBtn');
    await page.locator('#addShortcutBtn').click();
    await page.locator('#createFolderBtn').click();
    await page.locator('#folderName').fill('   ');
    await page.locator('#folderForm button[type=submit]').click();
    assert.equal(await page.locator('#folderModal').isVisible(), true);
    await page.locator('#folderName').fill('阅读');
    await page.evaluate(() => { window.shortcutTestFailSave = true; });
    await page.locator('#folderForm button[type=submit]').click();
    assert.deepEqual(await saved(page), initial);
    assert.equal(await page.locator('#folderName').inputValue(), '阅读');
    await page.evaluate(() => { window.shortcutTestFailSave = false; });
    await page.locator('#folderForm button[type=submit]').click();
    await page.locator('#folderModal').waitFor({ state: 'hidden' });
    const next = await saved(page);
    assert.deepEqual(next.slice(0, 2), initial);
    assert.equal(next[2].name, '阅读');
    assert.deepEqual(next[2].children, []);
    await page.locator(`#shortcuts > [data-shortcut-id="${next[2].id}"] .shortcut-link`).click();
    assert.match(await page.locator('#folderShortcuts .shortcuts-empty').textContent(), /移动到/);
});

test('文件夹：菜单跳过隐藏动作，重命名与解散保留网站且可撤销', { timeout: 15000 }, async t => {
    const { page } = await openPage(t, [fixture(1)[0], folderFixture(), fixture(2)[1]]);
    const initial = await saved(page);
    await openCardMenu(page, 1);
    assert.deepEqual(await page.locator('#shortcutContextMenu [role=menuitem]:visible').allTextContents(), ['重命名文件夹', '解散并保留网站']);
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'shortcutContextDissolve');
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'shortcutContextRename');
    await page.keyboard.press('Enter');
    await page.locator('#folderName').fill('工程');
    await page.locator('#folderForm button[type=submit]').click();
    await page.locator('#folderModal').waitFor({ state: 'hidden' });
    const renamed = structuredClone(initial);
    renamed[1].name = '工程';
    assert.deepEqual(await saved(page), renamed);
    await openCardMenu(page, 1);
    await page.locator('#shortcutContextDissolve').click();
    assert.deepEqual(await saved(page), [renamed[0], ...renamed[1].children, renamed[2]]);
    await page.locator('#undoShortcutSortBtn').click();
    assert.deepEqual(await saved(page), renamed);
    await captureScreenshot(page, 'folder-preview.png');
});

test('文件夹：重命名和解散保存失败不影响当前列表', { timeout: 15000 }, async t => {
    const { page } = await openPage(t, [folderFixture(), ...fixture(2)]);
    const initial = await saved(page);
    await page.evaluate(() => { window.shortcutTestFailSave = true; });
    await openCardMenu(page);
    await page.locator('#shortcutContextRename').click();
    await page.locator('#folderName').fill('不应保存');
    await page.locator('#folderForm button[type=submit]').click();
    assert.deepEqual(await saved(page), initial);
    await page.keyboard.press('Escape');
    await openCardMenu(page);
    await page.locator('#shortcutContextDissolve').click();
    assert.deepEqual(await saved(page), initial);
    await openFolder(page);
    assert.equal(await page.locator('#shortcutFolderTitle').textContent(), '开发');
});

test('文件夹：网站右键移动到已有目录，保持原 ID 并支持撤销', { timeout: 15000 }, async t => {
    const { page } = await openPage(t, [folderFixture(), ...fixture(2)]);
    const initial = await saved(page);
    assert.equal(await page.locator('.shortcut-folder-count').textContent(), '4');
    await openCardMenu(page, 1);
    await page.locator('#shortcutContextMove').click();
    assert.equal(await page.locator('#moveShortcutName').textContent(), initial[1].name);
    await page.locator('#moveShortcutDestination').selectOption('folder-dev');
    await captureScreenshot(page, 'folder-move.png');
    await page.locator('#moveShortcutForm button[type=submit]').click();
    await page.locator('#moveShortcutModal').waitFor({ state: 'hidden' });
    const expected = [structuredClone(initial[0]), initial[2]];
    expected[0].children.push(initial[1]);
    assert.deepEqual(await saved(page), expected);
    assert.equal(await page.locator('.shortcut-folder-count').textContent(), '5');
    assert.match(await page.locator('#shortcuts [data-type=folder] .shortcut-link').getAttribute('aria-label'), /5/);
    assert.match(await page.locator('#shortcutUndoMessage').textContent(), /开发/);
    await page.locator('#undoShortcutSortBtn').click();
    assert.deepEqual(await saved(page), initial);
    assert.equal(await page.locator('.shortcut-folder-count').textContent(), '4');
    assert.equal(await writes(page), 2);
});

test('文件夹：跨目录移动和移回首页不改变其他网站', { timeout: 15000 }, async t => {
    const { page } = await openPage(t, [folderFixture(), { id: 'read', name: '阅读', type: 'folder', children: [] }, ...fixture(2)]);
    const initial = await saved(page);
    await openFolder(page);
    await openCardMenu(page, 1);
    await page.locator('#shortcutContextMove').click();
    await page.locator('#moveShortcutDestination').selectOption('read');
    await page.locator('#moveShortcutForm button[type=submit]').click();
    await page.locator('#moveShortcutModal').waitFor({ state: 'hidden' });
    assert.equal(await cards(page).count(), 3);
    await page.locator('#shortcutBackBtn').click();
    await openFolder(page, 'read', 1);
    await openCardMenu(page);
    await page.locator('#shortcutContextMove').click();
    await page.locator('#moveShortcutDestination').selectOption('');
    await page.locator('#moveShortcutForm button[type=submit]').click();
    await page.locator('#moveShortcutModal').waitFor({ state: 'hidden' });
    const next = await saved(page);
    assert.deepEqual(next.at(-1), initial[0].children[1]);
    assert.deepEqual(next.slice(2, 4), initial.slice(2));
    assert.deepEqual(next[1].children, []);
});

test('文件夹：新建并移入一次保存，失败可重试且不会遗留空目录', { timeout: 15000 }, async t => {
    const { page } = await openPage(t, fixture(2));
    const initial = await saved(page);
    await openCardMenu(page);
    await page.locator('#shortcutContextMove').click();
    await page.locator('#moveShortcutDestination').selectOption('__new_folder__');
    await page.locator('#moveShortcutFolderName').fill('阅读');
    await page.evaluate(() => { window.shortcutTestFailSave = true; });
    await page.locator('#moveShortcutForm button[type=submit]').click();
    assert.deepEqual(await saved(page), initial);
    assert.equal(await page.locator('#moveShortcutModal').isVisible(), true);
    await page.evaluate(() => { window.shortcutTestFailSave = false; window.shortcutTestWrites = 0; });
    await page.locator('#moveShortcutForm button[type=submit]').click();
    await page.locator('#moveShortcutModal').waitFor({ state: 'hidden' });
    const next = await saved(page);
    assert.deepEqual(next[0], initial[1]);
    assert.equal(next[1].name, '阅读');
    assert.deepEqual(next[1].children, [initial[0]]);
    assert.equal(await writes(page), 1);
    await page.locator('#undoShortcutSortBtn').click();
    assert.deepEqual(await saved(page), initial);
});

test('文件夹：表单选择所属位置，编辑并移动可一起撤销', { timeout: 15000 }, async t => {
    const { page } = await openPage(t, [folderFixture(), ...fixture(2)]);
    const initial = await saved(page);
    await openCardMenu(page, 1);
    await page.locator('#shortcutContextEdit').click();
    await page.locator('#shortcutName').fill('已编辑并归类');
    await page.locator('#shortcutDestination').selectOption('folder-dev');
    await page.locator('#submitBtn').click();
    await page.locator('#addShortcutModal').waitFor({ state: 'hidden' });
    const next = await saved(page);
    assert.equal(next[0].children.at(-1).id, initial[1].id);
    assert.equal(next[0].children.at(-1).name, '已编辑并归类');
    await page.locator('#undoShortcutSortBtn').click();
    assert.deepEqual(await saved(page), initial);
    await openAddShortcut(page);
    await page.locator('#shortcutName').fill('新增到开发');
    await page.locator('#shortcutUrl').fill('https://destination.example/');
    await page.locator('#shortcutDestination').selectOption('folder-dev');
    await page.locator('#submitBtn').click();
    await page.locator('#addShortcutModal').waitFor({ state: 'hidden' });
    assert.equal((await saved(page))[0].children.at(-1).name, '新增到开发');
});

test('文件夹：搜索结果移动只影响目标网站，搜索内容保持不变', { timeout: 15000 }, async t => {
    const { page } = await openPage(t, [folderFixture(), ...fixture(2)]);
    const initial = await saved(page);
    await page.locator('#shortcutSearchBtn').click();
    await page.locator('#shortcutSearchInput').fill('开发网站 2');
    await openCardMenu(page);
    await page.locator('#shortcutContextMove').click();
    await page.locator('#moveShortcutDestination').selectOption('');
    await page.locator('#moveShortcutForm button[type=submit]').click();
    await page.locator('#moveShortcutModal').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#shortcutSearchInput').inputValue(), '开发网站 2');
    assert.equal(await cards(page).count(), 1);
    assert.deepEqual((await saved(page)).at(-1), initial[0].children[1]);
    assert.equal(await page.locator('.shortcut-drag-preview').count(), 0);
});

test('文件夹：目标消失或撤销前外部更新时，不覆盖最新数据', { timeout: 15000 }, async t => {
    const { page } = await openPage(t, [folderFixture(), ...fixture(2)]);
    const initial = await saved(page);
    await openCardMenu(page, 1);
    await page.locator('#shortcutContextMove').click();
    await page.locator('#moveShortcutDestination').selectOption('folder-dev');
    await page.evaluate(() => localStorage.setItem('shortcuts', JSON.stringify(JSON.parse(localStorage.getItem('shortcuts')).filter(item => item.type !== 'folder'))));
    const external = await saved(page);
    await page.locator('#moveShortcutForm button[type=submit]').click();
    assert.deepEqual(await saved(page), external);
    assert.equal(await page.locator('#moveShortcutModal').isVisible(), true);
    await page.keyboard.press('Escape');
    await page.evaluate(initial => {
        localStorage.setItem('shortcuts', JSON.stringify(initial));
        window.dispatchEvent(new StorageEvent('storage', { key: 'shortcuts' }));
    }, initial);
    await openCardMenu(page, 1);
    await page.locator('#shortcutContextMove').click();
    await page.locator('#moveShortcutDestination').selectOption('folder-dev');
    await page.locator('#moveShortcutForm button[type=submit]').click();
    await page.locator('#moveShortcutModal').waitFor({ state: 'hidden' });
    await page.evaluate(() => {
        const items = JSON.parse(localStorage.getItem('shortcuts'));
        items[0].name = '外部更新';
        localStorage.setItem('shortcuts', JSON.stringify(items));
    });
    const latest = await saved(page);
    await page.locator('#undoShortcutSortBtn').click();
    assert.deepEqual(await saved(page), latest);
    assert.equal(await page.locator('#shortcutSortUndo').isVisible(), false);
});

test('文件夹：中心停留移入只保存一次，快速经过不归类且可撤销', { timeout: 15000 }, async t => {
    const { page, popups } = await openPage(t, [fixture(1)[0], folderFixture(), fixture(2)[1]]);
    const initial = await saved(page);
    const target = await pointAt(page, 1);
    await startDrag(page);
    await page.mouse.move(target.x, target.y);
    await page.mouse.up();
    await idle(page);
    assert.deepEqual(await saved(page), initial);
    await startDrag(page);
    await page.mouse.move(target.x, target.y);
    await page.waitForSelector('.is-folder-drop-target');
    assert.match(await page.locator('.is-folder-drop-target').getAttribute('data-drop-label'), /开发/);
    await page.mouse.up();
    await idle(page);
    const next = await saved(page);
    assert.deepEqual(next[0].children.at(-1), initial[0]);
    assert.equal(await writes(page), 1);
    assert.equal(popups(), 0);
    await page.locator('#undoShortcutSortBtn').click();
    assert.deepEqual(await saved(page), initial);
});

test('文件夹：卡片边缘继续排序，拖入保存失败恢复列表且清除高亮', { timeout: 15000 }, async t => {
    const { page } = await openPage(t, [fixture(1)[0], folderFixture(), fixture(2)[1]]);
    const initial = await saved(page);
    const edge = await pointAt(page, 1, 0.9);
    await startDrag(page);
    await page.mouse.move(edge.x, edge.y);
    await page.mouse.up();
    await idle(page);
    assert.deepEqual((await saved(page)).map(item => item.id), [initial[1].id, initial[0].id, initial[2].id]);
    await page.locator('#undoShortcutSortBtn').click();
    await page.evaluate(() => { window.shortcutTestFailSave = true; });
    const center = await pointAt(page, 1);
    await startDrag(page);
    await page.mouse.move(center.x, center.y);
    await page.waitForSelector('.is-folder-drop-target');
    await page.mouse.up();
    await idle(page);
    assert.deepEqual(await saved(page), initial);
    assert.equal(await page.locator('.is-folder-drop-target, .is-folder-drop-pending').count(), 0);
});

test('文件夹：Esc 先关闭菜单与表单，再关闭展开层', { timeout: 15000 }, async t => {
    const { page } = await openPage(t, [folderFixture(), ...fixture(2)]);
    await openFolder(page);
    await openCardMenu(page, 1);
    assert.deepEqual(await page.locator('#shortcutContextMenu [role=menuitem]:visible').allTextContents(), ['编辑', '移动到…', '删除']);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#shortcutFolderPanel').isVisible(), true);
    assert.equal(await page.evaluate(() => document.activeElement.closest('.shortcut')?.dataset.shortcutId), 'dev-2');
    await openCardMenu(page, 1);
    await page.locator('#shortcutContextMove').click();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#shortcutFolderPanel').isVisible(), true);
    await page.keyboard.press('Escape');
    await page.locator('#shortcutFolderPanel').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#shortcutFolderPanel').isVisible(), false);
});

test('文件夹：窄屏展开、添加和移动表单均可操作，英文动态文案保持一致', { timeout: 15000 }, async t => {
    const { page } = await openPage(t, [folderFixture(), ...fixture(2)], {
        viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce'
    });
    await page.evaluate(() => localStorage.setItem('interfaceLanguage', 'en'));
    await page.reload();
    await page.waitForSelector('#shortcuts > .shortcut');
    await openFolder(page);
    const bounds = await page.locator('#shortcutFolderPanel').boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 360);
    assert.ok(bounds.y + bounds.height <= 640);
    assert.equal(await page.locator('#shortcutFolderCount').textContent(), '4 websites');
    await captureScreenshot(page, 'folder-mobile.png');
    await page.locator('#folderAddShortcutBtn').tap();
    assert.equal(await page.locator('#shortcutDestination').inputValue(), 'folder-dev');
    assert.equal(await page.locator('#shortcutDestination option[value=""]').textContent(), 'Home');
    await page.locator('#cancelShortcutBtn').tap();
    await openCardMenu(page);
    assert.deepEqual(await page.locator('#shortcutContextMenu [role=menuitem]:visible').allTextContents(), ['Edit', 'Move to…', 'Delete']);
    await page.locator('#shortcutContextMove').tap();
    assert.equal(await page.locator('#moveShortcutDestination option').last().textContent(), 'Create folder and move…');
});

test('文件夹：导出仍包含全部目录内网站', { timeout: 15000 }, async t => {
    const items = [folderFixture(), ...fixture(2)];
    const { page } = await openPage(t, items);
    await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
            writeText: async text => { window.folderTestExport = JSON.parse(text); }
        } });
    });
    await page.locator('#copyShortcutMetaBtn').click();
    await page.waitForFunction(() => window.folderTestExport);
    const exported = await page.evaluate(() => window.folderTestExport);
    const urls = entries => entries.flatMap(item => item.children ? urls(item.children) : [item.url]);
    assert.deepEqual(urls(exported.shortcuts).sort(), urls(items).sort());
    assert.equal(await writes(page), 0);
});

test('文件夹：窄屏长列表及低高度视口内，标题和操作入口始终可见', { timeout: 15000 }, async t => {
    const { page } = await openPage(t, [folderFixture(42), ...fixture(2)], {
        viewport: { width: 360, height: 640 }, hasTouch: true, reducedMotion: 'reduce'
    });
    await openFolder(page, 'folder-dev', 42);
    for (const height of [640, 480]) {
        await page.setViewportSize({ width: 360, height });
        await page.waitForFunction(height => document.querySelector('#shortcutFolderPanel').getBoundingClientRect().bottom <= height, height);
        const bounds = await page.locator('#shortcutFolderPanel').boundingBox();
        assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 360);
        assert.ok(bounds.y + bounds.height <= height, '整个展开层应留在视口内');
        await page.locator('#folderShortcuts').evaluate(element => { element.scrollTop = element.scrollHeight; });
        assert.ok(await page.locator('#folderShortcuts').evaluate(element => element.scrollTop) > 0);
        assert.equal(await page.locator('#folderAddShortcutBtn').isVisible(), true);
        assert.equal(await page.locator('#shortcutBackBtn').isVisible(), true);
    }
    await captureScreenshot(page, 'folder-mobile-long.png');
});

const storedAppearance = page => page.evaluate(() => localStorage.getItem('shortcutAppearance'));
const setCanvasWidth = (page, percentage) => page.locator('#shortcutCanvasWidthValue').fill(String(percentage));
const setCanvasMaxHeight = (page, percentage) => page.locator('#shortcutCanvasMaxHeightValue').fill(String(percentage));
const expectedCanvasWidth = (viewportWidth, percentage) => viewportWidth <= 600 ? viewportWidth - 40
    : Math.min(viewportWidth - 40, Math.max(360, (viewportWidth - 40) * percentage / 100));
const assertCanvasWidth = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.05,
    `快捷方式区域实际宽度 ${actual} 应接近期望宽度 ${expected}`);
const canvasHeightLayout = async (page, percentage) => {
    const handle = await page.waitForFunction(percentage => {
        const main = document.querySelector('.container');
        const surface = document.querySelector('.shortcuts-container');
        const grid = document.querySelector('#shortcuts');
        const area = surface.getBoundingClientRect();
        const mainBounds = main.getBoundingClientRect();
        const bottom = Math.min(innerHeight, mainBounds.bottom) - parseFloat(getComputedStyle(main).paddingBottom);
        const available = Math.max(0, bottom - area.top);
        const header = surface.querySelector('.shortcuts-header').getBoundingClientRect();
        const gridBounds = grid.getBoundingClientRect();
        const layout = { height: area.height, top: area.top, bottom: area.bottom, bottomBoundary: bottom,
            limit: Math.min(available, Math.max(210, available * percentage / 100)),
            gridHeight: grid.clientHeight, gridScrollHeight: grid.scrollHeight, scrollTop: grid.scrollTop,
            headerVisible: header.top >= area.top && header.bottom <= area.bottom,
            sameNodes: window.shortcutTestNodes?.every(node => grid.contains(node)) ?? null };
        const contentNeedsLimit = layout.gridScrollHeight > layout.gridHeight
            && layout.gridScrollHeight + layout.height - layout.gridHeight > layout.limit + 0.05;
        if (layout.height > layout.limit + 0.05 || layout.bottom > layout.bottomBoundary + 0.05 || !layout.headerVisible
            || gridBounds.top < area.top - 0.05 || gridBounds.bottom > area.bottom + 0.05
            || (contentNeedsLimit && Math.abs(layout.height - layout.limit) >= 0.05)) return false;
        return layout;
    }, percentage);
    try {
        return await handle.jsonValue();
    } finally {
        await handle.dispose();
    }
};
const assertCanvasHeight = layout => {
    assert.ok(layout.height <= layout.limit + 0.05, `区域高度 ${layout.height} 不应超过上限 ${layout.limit}`);
    assert.ok(layout.bottom <= layout.bottomBoundary + 0.05, '区域底部应保留主容器设定的留白');
    assert.equal(layout.headerVisible, true, '标题和工具栏应始终留在区域内');
};
const assertFullCanvasHeight = layout => {
    assertCanvasHeight(layout);
    assert.ok(Math.abs(layout.height - layout.limit) < 0.05,
        `大量内容的区域高度 ${layout.height} 应接近上限 ${layout.limit}`);
};
const appearanceLayout = page => page.evaluate(() => {
    const grid = document.querySelector('#shortcuts');
    const folder = grid.querySelector('[data-type=folder]');
    const website = grid.querySelector('.shortcut:not([data-type])');
    return {
        folderSize: folder.querySelector('.shortcut-icon').getBoundingClientRect().width,
        websiteSize: website.querySelector('.shortcut-icon').getBoundingClientRect().width,
        folderNameTop: folder.querySelector('.shortcut-name').getBoundingClientRect().top,
        websiteNameTop: website.querySelector('.shortcut-name').getBoundingClientRect().top,
        width: grid.parentElement.getBoundingClientRect().width,
        columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
        sameNodes: window.shortcutTestNodes?.every(node => grid.contains(node)) ?? null
    };
});

test('外观高度：滑块键盘与数字输入即时同步，宽度和快捷方式数据保持不变', async t => {
    const { page } = await openPage(t, fixture(80), { viewport: { width: 1280, height: 820 } });
    const initial = await saved(page);
    await openSettings(page);
    const slider = page.locator('#shortcutCanvasMaxHeight');
    assert.equal(await slider.inputValue(), '95');
    assert.equal(await page.locator('#shortcutCanvasMaxHeightValue').inputValue(), '95');
    await slider.focus();
    await page.keyboard.press('ArrowLeft');
    assert.equal(await slider.inputValue(), '94');
    assert.equal(await page.locator('#shortcutCanvasMaxHeightValue').inputValue(), '94');
    assertFullCanvasHeight(await canvasHeightLayout(page, 94));
    await waitForSettingsSave(page);
    for (const [key, percentage] of [['Home', 30], ['End', 100]]) {
        await page.keyboard.press(key);
        assert.equal(await slider.inputValue(), String(percentage));
        assert.equal(await page.locator('#shortcutCanvasMaxHeightValue').inputValue(), String(percentage));
        assertFullCanvasHeight(await canvasHeightLayout(page, percentage));
    }
    await setCanvasMaxHeight(page, 73);
    assert.equal(await slider.inputValue(), '73');
    const layout = await canvasHeightLayout(page, 73);
    assertFullCanvasHeight(layout);
    assert.equal(layout.sameNodes, true);
    assert.equal(await page.locator('#shortcutCanvasWidthValue').inputValue(), '55');
    assertCanvasWidth((await page.locator('.shortcuts-container').boundingBox()).width, 682);
    assert.equal(await storedAppearance(page), null);
    assert.deepEqual(await saved(page), initial);
    assert.equal(await writes(page), 0);
    await captureScreenshot(page, 'shortcut-height-slider.png');
});

test('外观高度：非法数字保持最后有效预览，滑块可修正输入并保存', async t => {
    const { page } = await openPage(t, fixture(80), { viewport: { width: 1280, height: 820 } });
    await openSettings(page);
    await setCanvasMaxHeight(page, 73);
    await waitForSettingsSave(page);
    for (const invalid of ['', '29', '101', '63.5']) {
        await setCanvasMaxHeight(page, invalid);
        assert.equal(await page.locator('#shortcutCanvasMaxHeightValue').evaluate(input => input.checkValidity()), false);
        assert.equal(await page.locator('#bgApplyBtn').isDisabled(), true);
        assert.equal(await page.locator('#shortcutCanvasMaxHeight').inputValue(), '73');
        assertFullCanvasHeight(await canvasHeightLayout(page, 73));
        assert.equal(await storedAppearance(page), null);
    }
    await page.locator('#shortcutCanvasMaxHeight').focus();
    await page.keyboard.press('ArrowLeft');
    assert.equal(await page.locator('#shortcutCanvasMaxHeightValue').inputValue(), '72');
    assert.equal(await page.locator('#shortcutCanvasMaxHeightValue').evaluate(input => input.checkValidity()), true);
    await waitForSettingsSave(page);
    await page.locator('#bgApplyBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    assert.deepEqual(JSON.parse(await storedAppearance(page)), { folderSize: 'prominent', canvasWidth: 55, canvasMaxHeight: 72 });
    assertFullCanvasHeight(await canvasHeightLayout(page, 72));
});

test('外观高度：少量内容自然收缩，大量内容在区域内滚动并保留底部留白', async t => {
    const { page: shortPage } = await openPage(t, fixture(1), { viewport: { width: 1280, height: 820 } });
    const short = await canvasHeightLayout(shortPage, 95);
    assertCanvasHeight(short);
    assert.ok(short.height < short.limit - 80, '少量内容不应被最大高度撑开');
    assert.equal(short.gridScrollHeight, short.gridHeight);
    await openSettings(shortPage);
    await setCanvasMaxHeight(shortPage, 30);
    const compact = await canvasHeightLayout(shortPage, 30);
    assertCanvasHeight(compact);
    assert.ok(Math.abs(compact.height - short.height) < 0.05, '内容未达到上限时区域保持自然高度');
    await captureScreenshot(shortPage, 'shortcut-height-short-content.png');

    const { page } = await openPage(t, fixture(100), { viewport: { width: 1280, height: 820 } });
    const initial = await saved(page);
    await openSettings(page);
    await setCanvasMaxHeight(page, 30);
    await waitForSettingsSave(page);
    await page.locator('#bgApplyBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    let layout = await canvasHeightLayout(page, 30);
    assertFullCanvasHeight(layout);
    assert.ok(layout.gridScrollHeight > layout.gridHeight);
    await page.locator('#shortcuts').evaluate(grid => { grid.scrollTop = grid.scrollHeight; });
    layout = await canvasHeightLayout(page, 30);
    assert.ok(layout.scrollTop > 0);
    assert.ok(layout.gridScrollHeight - layout.gridHeight - layout.scrollTop < 2);
    assert.equal(layout.sameNodes, true);
    assert.deepEqual(await saved(page), initial);
    assert.equal(await writes(page), 0);
    await captureScreenshot(page, 'shortcut-height-scroll.png');
});

test('外观高度：100%时充分利用窗口底部，仅保留必要边距', { timeout: 30000 }, async t => {
    const { page } = await openPage(t, fixture(160), {
        viewport: { width: 1280, height: 820 }, reducedMotion: 'reduce'
    });
    for (const widthPercentage of [95, 100]) {
        await openSettings(page);
        await setCanvasWidth(page, widthPercentage);
        await setCanvasMaxHeight(page, 100);
        await waitForSettingsSave(page);
        await page.locator('#bgApplyBtn').click();
        await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
        for (const viewport of [{ width: 1920, height: 1080 }, { width: 1280, height: 820 },
            { width: 360, height: 480 }, { width: 360, height: 260 }]) {
            await page.setViewportSize(viewport);
            // 在布局完成的同一帧读取几何快照，避免窗口过渡改变后续断言的坐标。
            const snapshotHandle = await page.waitForFunction(() => {
                const main = document.querySelector('.container');
                const surface = document.querySelector('.shortcuts-container');
                const area = surface.getBoundingClientRect();
                const bottom = Math.min(innerHeight, main.getBoundingClientRect().bottom) - parseFloat(getComputedStyle(main).paddingBottom);
                const expected = Math.max(0, bottom - area.top);
                const limit = parseFloat(surface.style.getPropertyValue('--shortcut-canvas-height-limit'));
                const grid = surface.querySelector('#shortcuts');
                const gridBounds = grid.getBoundingClientRect();
                if (Math.abs(limit - expected) >= 0.05 || Math.abs(area.height - expected) >= 0.05
                    || gridBounds.top < area.top - 0.05 || gridBounds.bottom > area.bottom + 0.05) return false;
                const issues = [];
                surface.querySelectorAll('.shortcuts-header button').forEach(button => {
                    const bounds = button.getBoundingClientRect();
                    if (bounds.width === 0 || bounds.height === 0) return;
                    if (bounds.left < area.left - 0.05 || bounds.right > area.right + 0.05
                        || bounds.top < area.top - 0.05 || bounds.bottom > area.bottom + 0.05
                        || bounds.top < 0 || bounds.bottom > innerHeight) issues.push(`${button.id} 超出区域或视口`);
                });
                return { bottomGap: innerHeight - area.bottom, issues,
                    scrollable: grid.scrollHeight > grid.clientHeight && grid.clientHeight > 0 };
            });
            const snapshot = await snapshotHandle.jsonValue();
            await snapshotHandle.dispose();
            assert.ok(Math.abs(snapshot.bottomGap - 20) < 0.05,
                `${viewport.width}×${viewport.height}、宽度${widthPercentage}%、最大高度100%时底部只应留20px，实际为${snapshot.bottomGap}px`);
            assert.deepEqual(snapshot.issues, []);
            assert.equal(snapshot.scrollable, true);
            await page.locator('#shortcuts').evaluate(grid => { grid.scrollTop = grid.scrollHeight; });
            assert.ok(await page.locator('#shortcuts').evaluate(grid => grid.scrollTop) > 0);
            if (widthPercentage === 100 && viewport.width === 1920) await captureScreenshot(page, 'shortcut-height-bottom-full-desktop.png');
            if (widthPercentage === 100 && viewport.width === 360 && viewport.height === 260) {
                await captureScreenshot(page, 'shortcut-height-bottom-full-mobile.png');
            }
        }
        await page.setViewportSize({ width: 1280, height: 820 });
    }
});

test('外观高度：调整窗口和低高度视口时，上限、内部滚动及工具栏保持可用', { timeout: 30000 }, async t => {
    const { page } = await openPage(t, fixture(100), {
        viewport: { width: 1280, height: 820 }, reducedMotion: 'reduce'
    });
    for (const percentage of [30, 67, 100]) {
        await openSettings(page);
        await setCanvasMaxHeight(page, percentage);
        await waitForSettingsSave(page);
        await page.locator('#bgApplyBtn').click();
        await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
        for (const viewport of [{ width: 1920, height: 1080 }, { width: 1280, height: 820 },
            { width: 1280, height: 480 }, { width: 360, height: 640 }, { width: 360, height: 480 },
            { width: 360, height: 260 }]) {
            await page.setViewportSize(viewport);
            let layout = await canvasHeightLayout(page, percentage);
            assertFullCanvasHeight(layout);
            assert.ok(layout.gridHeight > 0 && layout.gridScrollHeight > layout.gridHeight);
            const boundaryIssues = await page.locator('.shortcuts-container').evaluate(surface => {
                const issues = [];
                const area = surface.getBoundingClientRect();
                const grid = surface.querySelector('#shortcuts').getBoundingClientRect();
                const epsilon = 0.05;
                if (grid.top < area.top - epsilon || grid.bottom > area.bottom + epsilon) {
                    issues.push(`网格边界 ${grid.top}–${grid.bottom} 超出区域 ${area.top}–${area.bottom}`);
                }
                surface.querySelectorAll('.shortcuts-header button').forEach(button => {
                    const bounds = button.getBoundingClientRect();
                    if (bounds.width === 0 || bounds.height === 0) return;
                    if (bounds.left < area.left - epsilon || bounds.right > area.right + epsilon
                        || bounds.top < area.top - epsilon || bounds.bottom > area.bottom + epsilon
                        || bounds.left < 0 || bounds.right > innerWidth || bounds.top < 0 || bounds.bottom > innerHeight) {
                        issues.push(`${button.id} 超出区域或视口`);
                    }
                });
                return issues;
            });
            assert.deepEqual(boundaryIssues, [], `${viewport.width}×${viewport.height}、${percentage}% 时内容不应越界`);
            await page.locator('#shortcuts').evaluate(grid => { grid.scrollTop = grid.scrollHeight; });
            layout = await canvasHeightLayout(page, percentage);
            assert.ok(layout.scrollTop > 0);
            assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true);
            assert.equal(await page.locator('#shortcutCanvasMaxHeightValue').inputValue(), String(percentage));
            assert.equal(await page.locator('#addShortcutBtn').isVisible(), true);
            if (viewport.width === 360 && viewport.height === 480 && percentage === 100) {
                await captureScreenshot(page, 'shortcut-height-mobile-low.png');
            }
            if (viewport.width === 360 && viewport.height === 260 && percentage === 100) {
                await captureScreenshot(page, 'shortcut-height-mobile-very-low.png');
            }
        }
        await page.setViewportSize({ width: 1280, height: 820 });
    }
    assert.equal((await canvasHeightLayout(page, 100)).sameNodes, true);
});

test('外观高度：旧宽度记录补默认高度但不提前写入，跨页面更新保留草稿并更新取消基线', async t => {
    const { page, context } = await openPage(t, fixture(100), { viewport: { width: 1280, height: 820 } });
    const previous = JSON.stringify({ folderSize: 'standard', canvasWidth: 80 });
    await page.evaluate(raw => localStorage.setItem('shortcutAppearance', raw), previous);
    await page.reload();
    await page.waitForSelector('#shortcuts > .shortcut');
    assertFullCanvasHeight(await canvasHeightLayout(page, 95));
    assert.equal(await storedAppearance(page), previous);
    await openSettings(page);
    assert.equal(await page.locator('#shortcutCanvasMaxHeight').inputValue(), '95');
    assert.equal(await page.locator('#shortcutCanvasMaxHeightValue').inputValue(), '95');
    await page.locator('#bgCancelBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    assert.equal(await storedAppearance(page), previous);

    // 跨页面偏好测试显式保留第二个页面，不使用夹具的弹出页自动关闭逻辑。
    context.removeAllListeners('page');
    const other = await context.newPage();
    await other.goto(origin);
    await other.evaluate(() => localStorage.setItem('shortcutAppearance', JSON.stringify({
        folderSize: 'standard', canvasWidth: 80, canvasMaxHeight: 40
    })));
    await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--shortcut-canvas-max-height') === '40%');
    assertFullCanvasHeight(await canvasHeightLayout(page, 40));
    await openSettings(page);
    await setCanvasMaxHeight(page, 67);
    await page.evaluate(() => {
        window.heightTestExternalUpdate = new Promise(resolve => {
            const listener = event => {
                if (event.key !== 'shortcutAppearance' || JSON.parse(event.newValue)?.canvasMaxHeight !== 90) return;
                window.removeEventListener('storage', listener);
                resolve();
            };
            window.addEventListener('storage', listener);
        });
    });
    await other.evaluate(() => localStorage.setItem('shortcutAppearance', JSON.stringify({
        folderSize: 'standard', canvasWidth: 80, canvasMaxHeight: 90
    })));
    await page.evaluate(() => window.heightTestExternalUpdate);
    assert.equal(await page.locator('#shortcutCanvasMaxHeightValue').inputValue(), '67');
    assertFullCanvasHeight(await canvasHeightLayout(page, 67));
    await page.locator('#bgCancelBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    assertFullCanvasHeight(await canvasHeightLayout(page, 90));
    await other.close();
});

test('外观：滑块键盘输入即时预览，百分比数字与轨道同步且不提前保存', async t => {
    const { page } = await openPage(t, [folderFixture(), ...fixture(8)], { viewport: { width: 1280, height: 820 } });
    const initial = await saved(page);
    await openSettings(page);
    const slider = page.locator('#shortcutCanvasWidth');
    assert.equal(await slider.inputValue(), '55');
    assert.equal(await page.locator('#shortcutCanvasWidthValue').inputValue(), '55');
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await slider.inputValue(), '56');
    assert.equal(await page.locator('#shortcutCanvasWidthValue').inputValue(), '56');
    assertCanvasWidth((await appearanceLayout(page)).width, 694.4);
    await waitForSettingsSave(page);
    for (const [key, value, width] of [['Home', 40, 496], ['End', 100, 1240]]) {
        await page.keyboard.press(key);
        assert.equal(await slider.inputValue(), String(value));
        assert.equal(await page.locator('#shortcutCanvasWidthValue').inputValue(), String(value));
        assertCanvasWidth((await appearanceLayout(page)).width, width);
    }
    await setCanvasWidth(page, 73);
    assert.equal(await slider.inputValue(), '73');
    assertCanvasWidth((await appearanceLayout(page)).width, 905.2);
    assert.equal((await appearanceLayout(page)).sameNodes, true);
    assert.equal(await storedAppearance(page), null);
    assert.deepEqual(await saved(page), initial);
    assert.equal(await writes(page), 0);
    await captureScreenshot(page, 'shortcut-width-slider.png');
});

test('外观：百分比留空、越界和非整数时保留最后有效预览，修正后可保存', async t => {
    const { page } = await openPage(t, [folderFixture(), ...fixture(2)], { viewport: { width: 1280, height: 820 } });
    await openSettings(page);
    await setCanvasWidth(page, 73);
    await waitForSettingsSave(page);
    for (const invalid of ['', '39', '101', '63.5']) {
        await setCanvasWidth(page, invalid);
        assert.equal(await page.locator('#shortcutCanvasWidthValue').evaluate(input => input.checkValidity()), false);
        assert.equal(await page.locator('#bgApplyBtn').isDisabled(), true);
        assert.equal(await page.locator('#shortcutCanvasWidth').inputValue(), '73');
        assertCanvasWidth((await appearanceLayout(page)).width, 905.2);
        assert.equal(await storedAppearance(page), null);
    }
    await setCanvasWidth(page, 72);
    assert.equal(await page.locator('#shortcutCanvasWidthValue').evaluate(input => input.checkValidity()), true);
    await waitForSettingsSave(page);
    await page.locator('#bgApplyBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    assert.deepEqual(JSON.parse(await storedAppearance(page)), { folderSize: 'prominent', canvasWidth: 72, canvasMaxHeight: 95 });
    assertCanvasWidth((await appearanceLayout(page)).width, 892.8);
});

test('外观：比例宽度随桌面窗口变化，窄屏与紧凑区域搜索保持可用', { timeout: 30000 }, async t => {
    const { page } = await openPage(t, [folderFixture(), ...fixture(8)], {
        viewport: { width: 1440, height: 820 }, reducedMotion: 'reduce'
    });
    for (const percentage of [40, 73, 100]) {
        await openSettings(page);
        await setCanvasWidth(page, percentage);
        await waitForSettingsSave(page);
        await page.locator('#bgApplyBtn').click();
        await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
        for (const width of [1920, 1440, 601, 600, 360]) {
            await page.setViewportSize({ width, height: 820 });
            const expected = expectedCanvasWidth(width, percentage);
            await page.waitForFunction(expected => Math.abs(document.querySelector('.shortcuts-container').getBoundingClientRect().width - expected) < 0.05, expected);
            const area = await page.locator('.shortcuts-container').boundingBox();
            assertCanvasWidth(area.width, expected);
            assert.ok(area.x >= 20 - 0.05 && area.x + area.width <= width - 20 + 0.05);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
            assert.equal(await page.locator('#shortcutCanvasWidthValue').inputValue(), String(percentage));
            await page.locator('#shortcutSearchBtn').click();
            await page.waitForFunction(() => document.querySelector('#shortcutSearchInput').getBoundingClientRect().width > 40);
            const problems = await page.locator('.shortcuts-header').evaluate(header => {
                const area = header.parentElement.getBoundingClientRect();
                return [...header.querySelectorAll('button, input')].filter(element => {
                    const bounds = element.getBoundingClientRect();
                    return bounds.width > 0 && (bounds.left < area.left || bounds.right > area.right);
                }).map(element => element.id);
            });
            assert.deepEqual(problems, [], `${width}px 窗口、${percentage}% 区域内搜索入口不应溢出`);
            await page.keyboard.press('Escape');
            if (percentage === 40 && width === 601) await captureScreenshot(page, 'shortcut-width-compact.png');
            if (percentage === 100 && width === 1920) await captureScreenshot(page, 'shortcut-width-full-desktop.png');
        }
        await page.setViewportSize({ width: 1440, height: 820 });
    }
    assert.equal((await appearanceLayout(page)).sameNodes, true);
});

test('外观：旧三档宽度映射为百分比，查看或取消不改写记录，保存后使用新格式', async t => {
    const { page } = await openPage(t, [folderFixture(), ...fixture(2)], { viewport: { width: 1280, height: 820 } });
    for (const [legacy, percentage] of [['standard', 65], ['wide', 80], ['extra-wide', 95]]) {
        const previous = JSON.stringify({ folderSize: 'standard', canvasWidth: legacy });
        await page.evaluate(raw => localStorage.setItem('shortcutAppearance', raw), previous);
        await page.reload();
        await page.waitForSelector('#shortcuts [data-type=folder]');
        assertCanvasWidth((await appearanceLayout(page)).width, expectedCanvasWidth(1280, percentage));
        assert.equal(await storedAppearance(page), previous);
        await openSettings(page);
        assert.equal(await page.locator('#shortcutCanvasWidth').inputValue(), String(percentage));
        assert.equal(await page.locator('#shortcutCanvasWidthValue').inputValue(), String(percentage));
        await page.locator('#bgCancelBtn').click();
        await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
        assert.equal(await storedAppearance(page), previous);
        await openSettings(page);
        await page.locator('#shortcutFolderSize').selectOption('prominent');
        await waitForSettingsSave(page);
        await page.locator('#bgApplyBtn').click();
        await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
        assert.deepEqual(JSON.parse(await storedAppearance(page)), { folderSize: 'prominent', canvasWidth: percentage, canvasMaxHeight: 95 });
    }
});

test('外观：醒目文件夹仍占一格，数量独立显示且网站名称保持对齐', async t => {
    const items = [folderFixture(), fixture(1)[0], ...Array.from({ length: 5 }, (_, index) => ({
        id: `category-${index}`, type: 'folder', name: ['阅读', '设计', '工具', '影音', '收藏'][index], children: []
    })), ...fixture(12).slice(1)];
    const { page } = await openPage(t, items, { viewport: { width: 1280, height: 820 } });
    const initial = await saved(page);
    const layout = await appearanceLayout(page);
    assert.equal(layout.folderSize, 72);
    assert.equal(layout.websiteSize, 60);
    assertCanvasWidth(layout.width, 682);
    assert.equal(layout.columns, 5);
    assert.equal(layout.folderNameTop, layout.websiteNameTop, '同一行的网站与文件夹名称应保持对齐');
    assert.equal(await page.locator('#shortcuts [data-type=folder]').first().locator('.shortcut-name').textContent(), '开发');
    assert.deepEqual(await page.locator('.shortcut-folder-count').allTextContents(), ['4', '0', '0', '0', '0', '0']);
    await captureScreenshot(page, 'folder-appearance-desktop.png');
    await openSettings(page);
    for (const [value, width, columns] of [[80, 992, 8], [95, 1178, 9], [65, 806, 6]]) {
        await setCanvasWidth(page, value);
        const current = await appearanceLayout(page);
        assertCanvasWidth(current.width, width);
        assert.equal(current.columns, columns);
        assert.equal(current.sameNodes, true);
        assert.equal(await page.locator('#shortcutCanvasWidth').inputValue(), String(value));
    }
    await page.locator('#shortcutFolderSize').selectOption('standard');
    assert.equal((await appearanceLayout(page)).folderSize, 60);
    assert.equal((await appearanceLayout(page)).columns, 6);
    assert.equal(await storedAppearance(page), null);
    assert.deepEqual(await saved(page), initial);
    assert.equal(await writes(page), 0);
    await captureScreenshot(page, 'shortcut-appearance-settings.png');
});

test('外观：保存三项偏好后刷新恢复，取消、关闭和 Esc 撤回草稿', async t => {
    const { page } = await openPage(t, [folderFixture(), ...fixture(48)], { viewport: { width: 1280, height: 820 } });
    await openSettings(page);
    await page.locator('#shortcutFolderSize').selectOption('standard');
    await setCanvasWidth(page, 80);
    await setCanvasMaxHeight(page, 67);
    await waitForSettingsSave(page);
    await page.locator('#bgApplyBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    const committed = await storedAppearance(page);
    assert.deepEqual(JSON.parse(committed), { folderSize: 'standard', canvasWidth: 80, canvasMaxHeight: 67 });
    await page.reload();
    await page.waitForSelector('#shortcuts [data-type=folder]');
    assert.equal((await appearanceLayout(page)).folderSize, 60);
    assertCanvasWidth((await appearanceLayout(page)).width, 992);
    let height = await canvasHeightLayout(page, 67);
    assertFullCanvasHeight(height);
    for (const close of ['#bgCancelBtn', '#bgSettingsClose', 'Escape']) {
        await openSettings(page);
        assert.equal(await page.locator('#shortcutFolderSize').inputValue(), 'standard');
        assert.equal(await page.locator('#shortcutCanvasMaxHeight').inputValue(), '67');
        assert.equal(await page.locator('#shortcutCanvasMaxHeightValue').inputValue(), '67');
        await page.locator('#shortcutFolderSize').selectOption('prominent');
        await setCanvasWidth(page, 95);
        await setCanvasMaxHeight(page, 30);
        assertCanvasWidth((await appearanceLayout(page)).width, 1178);
        height = await canvasHeightLayout(page, 30);
        assertFullCanvasHeight(height);
        if (close === 'Escape') await page.keyboard.press('Escape');
        else await page.locator(close).click();
        await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
        assert.equal((await appearanceLayout(page)).folderSize, 60);
        assertCanvasWidth((await appearanceLayout(page)).width, 992);
        height = await canvasHeightLayout(page, 67);
        assertFullCanvasHeight(height);
        assert.equal(await storedAppearance(page), committed);
    }
});

test('外观：语言、外观或背景保存失败回滚存储，保留草稿供重试', async t => {
    const { page } = await openPage(t, [folderFixture(), ...fixture(2)], { viewport: { width: 1280, height: 820 } });
    for (const failedFlag of ['languageTestFailSave', 'appearanceTestFailSave', 'backgroundTestFailSave']) {
        const baseline = { folderSize: 'standard', canvasWidth: 80 };
        await page.evaluate(settings => {
            localStorage.removeItem('interfaceLanguage');
            localStorage.setItem('shortcutAppearance', JSON.stringify(settings));
        }, baseline);
        await page.reload();
        await page.waitForSelector('#shortcuts [data-type=folder]');
        const oldBackground = await storedBackground(page);
        await openSettings(page);
        await page.locator('#interfaceLanguage').selectOption('en');
        await page.locator('#shortcutFolderSize').selectOption('prominent');
        await setCanvasWidth(page, 95);
        await setCanvasMaxHeight(page, 67);
        await page.locator('#bgOverlayOpacityValue').fill('12');
        await waitForSettingsSave(page);
        await page.evaluate(flag => { window[flag] = true; }, failedFlag);
        await page.locator('#bgApplyBtn').click();
        await page.locator('#bgSettingsMessage').waitFor({ state: 'visible' });
        assert.match(await page.locator('#bgSettingsMessage').textContent(), /Could not save/);
        assert.equal(await storedLanguage(page), null);
        assert.deepEqual(JSON.parse(await storedAppearance(page)), baseline);
        assert.equal(await storedBackground(page), oldBackground);
        assert.equal((await appearanceLayout(page)).folderSize, 72);
        assertCanvasWidth((await appearanceLayout(page)).width, 1178);
        await page.evaluate(flag => { window[flag] = false; }, failedFlag);
        await waitForSettingsSave(page);
        await page.locator('#bgApplyBtn').click();
        await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
        assert.equal(await storedLanguage(page), 'en');
        assert.deepEqual(JSON.parse(await storedAppearance(page)), { folderSize: 'prominent', canvasWidth: 95, canvasMaxHeight: 67 });
    }
});

test('外观：恢复默认可取消，切换英文保留外观数值和卡片节点', async t => {
    const { page } = await openPage(t, [folderFixture(), ...fixture(48)], { viewport: { width: 1280, height: 820 } });
    await page.evaluate(() => localStorage.setItem('shortcutAppearance', JSON.stringify({ folderSize: 'standard', canvasWidth: 80, canvasMaxHeight: 40 })));
    await page.reload();
    await page.waitForSelector('#shortcuts [data-type=folder]');
    await page.evaluate(() => { window.shortcutTestNodes = [...document.querySelectorAll('#shortcuts > .shortcut')]; });
    await openSettings(page);
    await page.locator('#interfaceLanguage').selectOption('en');
    assert.match(await page.locator('label[for=shortcutFolderSize]').textContent(), /Folder size/);
    assert.equal(await page.locator('#shortcutFolderSize').inputValue(), 'standard');
    assert.equal(await page.locator('#shortcutCanvasWidth').inputValue(), '80');
    assert.equal(await page.locator('#shortcutCanvasWidthValue').inputValue(), '80');
    assert.equal(await page.locator('#shortcutCanvasMaxHeight').inputValue(), '40');
    assert.equal(await page.locator('#shortcutCanvasMaxHeightValue').inputValue(), '40');
    assert.match(await page.locator('#shortcuts [data-type=folder] .shortcut-link').getAttribute('aria-label'), /4 websites/);
    assert.equal((await appearanceLayout(page)).sameNodes, true);
    await captureScreenshot(page, 'shortcut-appearance-english.png');
    await page.locator('#bgResetBtn').click();
    assert.equal(await page.locator('#shortcutFolderSize').inputValue(), 'prominent');
    assert.equal(await page.locator('#shortcutCanvasWidth').inputValue(), '55');
    assert.equal(await page.locator('#shortcutCanvasWidthValue').inputValue(), '55');
    assert.equal(await page.locator('#shortcutCanvasMaxHeight').inputValue(), '95');
    assert.equal(await page.locator('#shortcutCanvasMaxHeightValue').inputValue(), '95');
    assert.equal((await appearanceLayout(page)).folderSize, 72);
    assertCanvasWidth((await appearanceLayout(page)).width, 682);
    assertCanvasHeight(await canvasHeightLayout(page, 95));
    await page.locator('#bgCancelBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    assert.equal((await appearanceLayout(page)).folderSize, 60);
    assertCanvasWidth((await appearanceLayout(page)).width, 992);
    const height = await canvasHeightLayout(page, 40);
    assertFullCanvasHeight(height);
});

test('外观：外部更新及时应用，设置打开时保留草稿并更新取消基线', async t => {
    const { page } = await openPage(t, [folderFixture(), ...fixture(48)], { viewport: { width: 1280, height: 820 } });
    const external = async settings => page.evaluate(settings => {
        localStorage.setItem('shortcutAppearance', JSON.stringify(settings));
        window.dispatchEvent(new StorageEvent('storage', { key: 'shortcutAppearance', storageArea: localStorage }));
    }, settings);
    await external({ folderSize: 'standard', canvasWidth: 80, canvasMaxHeight: 40 });
    assert.equal((await appearanceLayout(page)).folderSize, 60);
    assertCanvasWidth((await appearanceLayout(page)).width, 992);
    let height = await canvasHeightLayout(page, 40);
    assertFullCanvasHeight(height);
    await openSettings(page);
    await page.locator('#shortcutFolderSize').selectOption('prominent');
    await setCanvasMaxHeight(page, 65);
    await external({ folderSize: 'standard', canvasWidth: 95, canvasMaxHeight: 90 });
    assert.equal((await appearanceLayout(page)).folderSize, 72);
    assertCanvasWidth((await appearanceLayout(page)).width, 992);
    assert.equal(await page.locator('#shortcutCanvasMaxHeightValue').inputValue(), '65');
    height = await canvasHeightLayout(page, 65);
    assertFullCanvasHeight(height);
    await page.locator('#bgCancelBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    assert.equal((await appearanceLayout(page)).folderSize, 60);
    assertCanvasWidth((await appearanceLayout(page)).width, 1178);
    height = await canvasHeightLayout(page, 90);
    assertFullCanvasHeight(height);
});

test('外观：打开文件夹后调整宽度和尺寸保持定位、目录与滚动', async t => {
    const { page } = await openPage(t, [folderFixture(42), ...fixture(12)], { viewport: { width: 1280, height: 820 } });
    await openFolder(page, 'folder-dev', 42);
    await page.locator('#folderShortcuts').evaluate(grid => { grid.scrollTop = 80; });
    const scroll = await page.locator('#folderShortcuts').evaluate(grid => grid.scrollTop);
    await openSettings(page);
    await setCanvasWidth(page, 95);
    await setCanvasMaxHeight(page, 30);
    await page.locator('#shortcutFolderSize').selectOption('standard');
    assert.equal(await page.locator('#shortcutFolderPanel').isVisible(), true);
    assert.equal(await page.locator('#shortcutFolderPanel').getAttribute('data-state'), 'open');
    assert.equal(await page.locator('#folderShortcuts').evaluate(grid => grid.scrollTop), scroll);
    const bounds = await page.locator('#shortcutFolderPanel').boundingBox();
    const area = await page.locator('.shortcuts-container').boundingBox();
    assert.ok(bounds.x >= area.x && bounds.x + bounds.width <= area.x + area.width);
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 820);
    await captureScreenshot(page, 'shortcut-height-folder-preview.png');
    await page.locator('#bgCancelBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#shortcutFolderPanel').isVisible(), true);
    assert.equal(await page.locator('#folderShortcuts').evaluate(grid => grid.scrollTop), scroll);
    await page.keyboard.press('Escape');
    await page.locator('#shortcutFolderPanel').waitFor({ state: 'hidden' });
});

test('外观：窄屏两档文件夹保持单格，宽画布受窗口约束且数量角标可见', async t => {
    const { page } = await openPage(t, [folderFixture(100), { id: 'empty', type: 'folder', name: '空文件夹', children: [] }, ...fixture(8)], {
        viewport: { width: 360, height: 640 }, hasTouch: true, reducedMotion: 'reduce'
    });
    assert.deepEqual(await page.locator('.shortcut-folder-count').allTextContents(), ['99+', '0']);
    assert.match(await page.locator('#shortcuts [data-type=folder]').first().locator('.shortcut-link').getAttribute('aria-label'), /100/);
    assert.match(await page.locator('#shortcuts [data-type=folder]').first().locator('.shortcut-link').getAttribute('title'), /100/);
    const originalColumns = (await appearanceLayout(page)).columns;
    await openSettings(page);
    await setCanvasWidth(page, 95);
    for (const [value, size] of [['standard', 60], ['prominent', 72]]) {
        await page.locator('#shortcutFolderSize').selectOption(value);
        const layout = await appearanceLayout(page);
        assert.equal(layout.folderSize, size);
        assert.equal(layout.websiteSize, 50);
        assert.equal(layout.columns, originalColumns);
        const area = await page.locator('.shortcuts-container').boundingBox();
        assert.ok(area.x >= 0 && area.x + area.width <= 360);
        assert.equal(await page.locator('#bgSettingsForm').evaluate(form => form.scrollWidth <= form.clientWidth), true);
    }
    await page.locator('#bgApplyBtn').click();
    await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
    await captureScreenshot(page, 'folder-appearance-mobile.png');
    await openFolder(page, 'folder-dev', 100);
    const bounds = await page.locator('#shortcutFolderPanel').boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 360);
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 640);
});

test('外观细节：两档尺寸的数量与预览互不遮挡，悬停和展开保持连续轮廓', { timeout: 30000 }, async t => {
    const counts = [0, 1, 4, 6, 100];
    const items = counts.flatMap((count, index) => {
        const folder = folderFixture(count);
        return [{ ...folder, id: `detail-folder-${count}`, name: `分类 ${count}`,
            children: folder.children.map((child, childIndex) => ({ ...child, id: `detail-${count}-${childIndex}` })) },
        { name: `网站 ${index + 1}`, url: `https://detail-site-${index + 1}.example/` }];
    });
    // 六列布局让每对文件夹与网站位于同一行，逐一验证名称基线。
    const { page } = await openPage(t, items, { viewport: { width: 1440, height: 820 } });
    assert.equal((await appearanceLayout(page)).columns, 6);
    for (const size of ['standard', 'prominent']) {
        await openSettings(page);
        await page.locator('#shortcutFolderSize').selectOption(size);
        await waitForSettingsSave(page);
        await page.locator('#bgApplyBtn').click();
        await page.locator('#bgSettingsPanel').waitFor({ state: 'hidden' });
        // 检查实际边界，防止卡片内容遮挡。
        const problems = await page.evaluate(() => {
            const issues = [];
            const epsilon = 0.05;
            const inside = (inner, outer) => inner.left >= outer.left - epsilon && inner.top >= outer.top - epsilon
                && inner.right <= outer.right + epsilon && inner.bottom <= outer.bottom + epsilon;
            document.querySelectorAll('#shortcuts > [data-type=folder]').forEach(card => {
                const icon = card.querySelector('.shortcut-folder-icon');
                const bounds = icon.getBoundingClientRect();
                const badge = card.querySelector('.shortcut-folder-count');
                const badgeBounds = badge.getBoundingClientRect();
                const label = card.dataset.shortcutId;
                if (!inside(badgeBounds, bounds)) issues.push(`${label} 的数量超出文件夹`);
                if (badge.scrollWidth > badge.clientWidth || badge.scrollHeight > badge.clientHeight) {
                    issues.push(`${label} 的数量文字被裁切`);
                }
                card.querySelectorAll('.shortcut-folder-preview').forEach(cell => {
                    const image = cell.querySelector('img');
                    if (!image) return;
                    const imageBounds = image.getBoundingClientRect();
                    if (!inside(imageBounds, cell.getBoundingClientRect())) issues.push(`${label} 的预览图片被格子裁切`);
                    if (!inside(imageBounds, bounds)) issues.push(`${label} 的预览图片超出文件夹`);
                    if (imageBounds.top < badgeBounds.bottom + 1 - epsilon) issues.push(`${label} 的数量与预览间隔不足`);
                });
                const website = card.nextElementSibling;
                const folderName = card.querySelector('.shortcut-name').getBoundingClientRect();
                const websiteName = website.querySelector('.shortcut-name').getBoundingClientRect();
                if (Math.abs(folderName.top - websiteName.top) > epsilon) issues.push(`${label} 与同排网站名称未对齐`);
            });
            return issues;
        });
        assert.deepEqual(problems, [], size);
        assert.deepEqual(await page.locator('#shortcuts .shortcut-folder-count').allTextContents(), ['0', '1', '4', '6', '99+']);
        for (const count of counts) {
            const card = page.locator(`#shortcuts > [data-shortcut-id="detail-folder-${count}"]`);
            const icon = card.locator('.shortcut-folder-icon');
            await card.locator('.shortcut-link').hover();
            assert.equal(await icon.evaluate(element => getComputedStyle(element).backgroundColor), 'rgba(0, 0, 0, 0)', `${size} 悬停时应保留轮廓透明区域`);
            await openFolder(page, `detail-folder-${count}`, count);
            assert.equal(await icon.evaluate(element => getComputedStyle(element).backgroundColor), 'rgba(0, 0, 0, 0)', `${size} 展开时应保留轮廓透明区域`);
            await page.locator('#shortcutBackBtn').click();
            await page.locator('#shortcutFolderPanel').waitFor({ state: 'hidden' });
        }
    }
});
