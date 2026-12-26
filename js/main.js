import { initBackgroundSystem } from './background/index.js';
import { createSettingsPanel } from './settings/panel.js';
import { applyShortcutAppearance, loadShortcutAppearance } from './settings/shortcut-appearance.js';
import { initializeLanguage, onLanguageChange, setText, setAttributeText, t, LocalizedError } from './i18n/index.js';
import { ensureShortcutIds, orderShortcuts, getDirectoryItems, replaceDirectoryItems, flattenShortcuts,
    findShortcutLocation, moveShortcut, updateShortcut, removeShortcut, dissolveShortcutFolder } from './shortcuts/data.js';
import { createShortcutDialogs, populateShortcutDestinations } from './shortcuts/dialogs.js';
import { createShortcutFolderPanel } from './shortcuts/folder-panel.js';
import { createShortcutLayout } from './shortcuts/layout.js';
import { createShortcutSorter } from './shortcuts/sortable.js';
import { createShortcutSortHelp } from './shortcuts/sort-help.js';
import { createShortcutContextMenu } from './shortcuts/context-menu.js';
import { createSearchEnginePicker } from './search/engine-picker.js';

const wallpaperSwitch = document.getElementById('wallpaperSwitch');
const wallpaperSettingsBtn = document.getElementById('wallpaperSettingsBtn');
const bgSettingsPanel = document.getElementById('bgSettingsPanel');
const searchInput = document.getElementById('searchInput');
const searchBox = searchInput.closest('.search-box');
const searchButton = document.getElementById('searchButton');
const shortcuts = document.getElementById('shortcuts');
const addShortcutBtn = document.getElementById('addShortcutBtn');
const shortcutSurface = shortcuts.parentElement;
const folderShortcuts = document.getElementById('folderShortcuts');
const shortcutFolderPanel = document.getElementById('shortcutFolderPanel');
const folderAddShortcutBtn = document.getElementById('folderAddShortcutBtn');
const shortcutDestination = document.getElementById('shortcutDestination');
const dragHintBtn = document.getElementById('dragHintBtn');
const copyShortcutMetaBtn = document.getElementById('copyShortcutMetaBtn');
const importShortcutMetaBtn = document.getElementById('importShortcutMetaBtn');
const shortcutSearchBtn = document.getElementById('shortcutSearchBtn');
const shortcutSearchWrapper = document.getElementById('shortcutSearchWrapper');
const shortcutSearchInput = document.getElementById('shortcutSearchInput');
const shortcutSortFeedback = document.getElementById('shortcutSortFeedback');
const shortcutBackBtn = document.getElementById('shortcutBackBtn');
const shortcutSortDescription = document.getElementById('shortcutSortDescription');
const shortcutSortHelp = document.getElementById('shortcutSortHelp');
const shortcutSortHelpTitle = document.getElementById('shortcutSortHelpTitle');
const shortcutSortHelpPointer = document.getElementById('shortcutSortHelpPointer');
const shortcutSortStatus = document.getElementById('shortcutSortStatus');
const shortcutActionStatus = document.getElementById('shortcutActionStatus');
const shortcutContextMenuElement = document.getElementById('shortcutContextMenu');
const clearShortcutSearchBtn = document.getElementById('clearShortcutSearchBtn');
const shortcutSortUndo = document.getElementById('shortcutSortUndo');
const shortcutUndoMessage = document.getElementById('shortcutUndoMessage');
const undoShortcutSortBtn = document.getElementById('undoShortcutSortBtn');
const addShortcutModal = document.getElementById('addShortcutModal');
const closeModal = document.getElementById('closeModal');
const cancelShortcutBtn = document.getElementById('cancelShortcutBtn');
const shortcutForm = document.getElementById('shortcutForm');
const shortcutName = document.getElementById('shortcutName');
const shortcutUrl = document.getElementById('shortcutUrl');
const modalTitle = document.getElementById('modalTitle');
const submitBtn = document.getElementById('submitBtn');

const searchEnginePickerElement = document.getElementById('searchEnginePicker');
const searchEngineBtn = document.getElementById('searchEngineBtn');
const currentEngine = document.getElementById('currentEngine');
const currentEngineIcon = document.getElementById('currentEngineIcon');
const searchEngineDropdown = document.getElementById('searchEngineDropdown');
const engineOptions = Array.from(searchEngineDropdown.querySelectorAll('.engine-option'));
let searchEnginePicker = null;

const searchHistorySwitch = document.getElementById('searchHistorySwitch');
const searchHistoryDropdown = document.getElementById('searchHistoryDropdown');
const searchHistoryList = document.getElementById('searchHistoryList');
const clearHistoryBtn = document.getElementById('clearHistoryBtn');
const searchSuggestionsDropdown = document.getElementById('searchSuggestionsDropdown');
const searchSuggestionsList = document.getElementById('searchSuggestionsList');

let currentSearchEngineUrl = 'https://cn.bing.com/search?q=';

const MAX_SEARCH_HISTORY = 6;
let searchHistoryEnabled = localStorage.getItem('searchHistoryEnabled') !== 'false';
let searchHistory = JSON.parse(localStorage.getItem('searchHistory')) || [];
let hideSearchHistoryTimeout = null;
let searchDropdownMode = 'hidden';
let searchSuggestionDebounceTimer = null;
let searchSuggestionRequestController = null;
let searchSuggestionRequestVersion = 0;
let activeSuggestionIndex = -1;
let searchSuggestions = [];

const SEARCH_SUGGESTION_DEBOUNCE = 180;
const MAX_SEARCH_SUGGESTIONS = 8;
const SHORTCUT_META_VERSION = 1;
const FAVICON_CACHE_KEY = 'shortcutFaviconCacheV2';
const FAVICON_CACHE_SUCCESS_TTL = 7 * 24 * 60 * 60 * 1000;
const FAVICON_CACHE_FAILURE_TTL = 24 * 60 * 60 * 1000;
let faviconCacheState = null;

const SHORTCUT_SEARCH_AUTO_COLLAPSE_MS = 5000;
let allShortcuts = [];
let shortcutSearchCollapseTimer = null;
let shortcutSorter = null;
let folderShortcutSorter = null;
let shortcutDialogs = null;
let shortcutSortHelpController = null;
let shortcutContextMenu = null;
let shortcutSortState = { active: false };
let shortcutUndoState = null;
let shortcutUndoTimer = null;
let currentFolderId = null;
let shortcutSearchScrollTop = null;
let shortcutModalReturnTarget = null;
const folderPanelView = createShortcutFolderPanel({
    panel: shortcutFolderPanel,
    homeGrid: shortcuts,
    onClosed: id => {
        if (currentFolderId === id) currentFolderId = null;
        updateFolderHeader();
        updateShortcutSortControls();
    }
});

const SEARCH_SUGGESTION_APIS = {
    Bing: (query) => [
        `https://api.bing.com/osjson.aspx?query=${encodeURIComponent(query)}`,
        `https://api.bing.com/osjson.aspx?query=${encodeURIComponent(query)}&language=zh-cn`
    ],
    Google: (query) => [
        `https://suggestqueries.google.com/complete/search?client=firefox&q=${encodeURIComponent(query)}`,
        `https://suggestqueries.google.com/complete/search?client=chrome&q=${encodeURIComponent(query)}`
    ],
    百度: (query) => [
        `https://www.baidu.com/sugrec?prod=pc&wd=${encodeURIComponent(query)}`,
        `https://suggestion.baidu.com/su?wd=${encodeURIComponent(query)}&cb=baiduSuggestionCallback`
    ],
    DuckDuckGo: (query) => [
        `https://duckduckgo.com/ac/?q=${encodeURIComponent(query)}&type=list`
    ]
};
const DEFAULT_SEARCH_ENGINE = 'Bing';
const SEARCH_ENGINE_LABEL_KEYS = {
    Google: 'search.google', Bing: 'search.bing', 百度: 'search.baidu', DuckDuckGo: 'search.duckduckgo'
};
const SEARCH_ENGINE_STORAGE_KEY = 'defaultSearchEngine';

let editingShortcutId = null;
let backgroundController = null;
let settingsPanel = null;
let shortcutLayout = null;

const defaultShortcuts = [
    { name: 'GitHub', url: 'https://github.com' },
    { name: 'Bilibili', url: 'https://www.bilibili.com' },
];

// 提前恢复外观和语言，避免首屏跳动。
applyShortcutAppearance(loadShortcutAppearance());
initializeLanguage();
onLanguageChange(() => {
    shortcutContextMenu?.close();
    if (allShortcuts.length) {
        updateFolderHeader();
        folderPanelView.refresh();
    }
    [shortcutName, shortcutUrl].forEach(control => {
        if (control.validity.customError) updateShortcutValidity(control);
    });
});

document.addEventListener('DOMContentLoaded', function() {
    initSearchEngine();
    loadShortcuts();
    const onSortStateChange = state => {
        shortcutSortState = state;
        if (state.active) {
            shortcutDialogs?.closeMenu();
            shortcutSortHelpController?.close();
            shortcutContextMenu?.close();
            clearTimeout(shortcutSearchCollapseTimer);
            shortcutSearchCollapseTimer = null;
        } else if (shortcutSearchWrapper.classList.contains('active') && !shortcutSearchInput.value.trim()) {
            startShortcutSearchCollapseTimer();
        }
        updateShortcutSortControls();
    };
    shortcutSorter = createShortcutSorter({
        container: shortcuts,
        isEnabled: () => shortcutFolderPanel.hidden && !shortcutSearchInput.value.trim(),
        onCommit: (ids, previousIds, movedId) => commitShortcutOrder(ids, previousIds, movedId, null),
        onDropFolder: (id, folderId) => commitFolderMove(id, folderId),
        onStateChange: onSortStateChange,
        announce: (key, values) => setText(shortcutSortStatus, key, values)
    });
    folderShortcutSorter = createShortcutSorter({
        container: folderShortcuts,
        isEnabled: () => !shortcutFolderPanel.hidden && !shortcutFolderPanel.inert,
        onCommit: (ids, previousIds, movedId) => commitShortcutOrder(ids, previousIds, movedId, currentFolderId),
        onStateChange: onSortStateChange,
        announce: (key, values) => setText(shortcutSortStatus, key, values)
    });
    shortcutContextMenu = createShortcutContextMenu({
        container: shortcutSurface,
        menu: shortcutContextMenuElement,
        isSorting: () => shortcutSortState.active,
        cancelSort: cancelShortcutSort,
        onEdit: (id) => editShortcut(id),
        onDelete: (id) => deleteShortcut(id),
        onMove: (id, trigger) => shortcutDialogs.openMove(id, trigger),
        onRenameFolder: (id, trigger) => shortcutDialogs.openFolder(id, trigger),
        onDissolveFolder: (id) => dissolveFolder(id)
    });
    initSearchHistory();
    setupEventListeners();
    shortcutLayout = createShortcutLayout({
        surface: shortcutSurface,
        onResize: () => {
            cancelShortcutSort();
            folderPanelView.refresh();
        }
    });
    initBackgroundEngine();
});

function initSearchEngine() {
    const savedEngineName = localStorage.getItem(SEARCH_ENGINE_STORAGE_KEY) || DEFAULT_SEARCH_ENGINE;
    const selectedOption = engineOptions.find(option => option.dataset.engine === savedEngineName)
        || engineOptions.find(option => option.dataset.engine === DEFAULT_SEARCH_ENGINE);
    selectSearchEngine(selectedOption, { persist: false });
}

async function setRandomWallpaper() {
    if (!backgroundController) {
        return;
    }
    showNotification('wallpaper.loading');
    try {
        await backgroundController.nextBackground({ silent: true });
    } catch (error) {
        console.error('切换背景失败:', error);
        showNotification('wallpaper.unavailable');
    }
}

function setupEventListeners() {
    wallpaperSwitch.addEventListener('click', setRandomWallpaper);
    
    searchButton.addEventListener('click', performSearch);
    searchInput.addEventListener('input', handleSearchInputChange);
    searchInput.addEventListener('keydown', handleSearchInputKeydown);
    
    searchHistorySwitch.addEventListener('change', toggleSearchHistory);
    
    searchInput.addEventListener('focus', () => {
        searchEnginePicker?.close();
        updateSearchDropdownMode();
    });
    // 焦点离开整个搜索组件后再收起，保留面板内的键盘操作。
    searchBox.addEventListener('focusin', clearHideSearchDropdownTimeout);
    searchBox.addEventListener('focusout', function() {
        clearHideSearchDropdownTimeout();
        hideSearchHistoryTimeout = setTimeout(hideSearchDropdown, 300);
    });
    searchBox.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || searchDropdownMode === 'hidden') return;
        event.preventDefault();
        searchInput.focus();
        hideAllSearchDropdowns();
    });

    [searchHistoryDropdown, searchSuggestionsDropdown].forEach(dropdown => {
        dropdown.addEventListener('mouseenter', clearHideSearchDropdownTimeout);
        dropdown.addEventListener('mouseleave', () => {
            clearHideSearchDropdownTimeout();
            hideSearchHistoryTimeout = setTimeout(hideSearchDropdown, 300);
        });
    });
    
    searchHistoryDropdown.addEventListener('mousedown', function(e) {
        if (e.target.closest('.search-history-item') || e.target.closest('.search-history-item-delete')) {
            e.preventDefault();
        }
    });

    searchSuggestionsDropdown.addEventListener('mousedown', function(e) {
        if (e.target.closest('.search-suggestion-item')) {
            e.preventDefault();
        }
    });
    
    searchHistoryDropdown.addEventListener('click', function(e) {
        if (e.target.closest('.search-history-item')) {
            setTimeout(() => searchInput.focus(), 0);
        } else if (e.target.closest('.search-history-item-delete')) {
            setTimeout(() => searchInput.focus(), 0);
        }
    });

    searchSuggestionsDropdown.addEventListener('click', function(e) {
        const suggestionItem = e.target.closest('.search-suggestion-item');
        if (!suggestionItem) {
            return;
        }

        const term = suggestionItem.dataset.term;
        if (!term) {
            return;
        }

        searchInput.value = term;
        performSearch();
        setTimeout(() => searchInput.focus(), 0);
    });
    
    clearHistoryBtn.addEventListener('click', clearSearchHistory);
    
    searchEnginePicker = createSearchEnginePicker({
        container: searchEnginePickerElement,
        trigger: searchEngineBtn,
        menu: searchEngineDropdown,
        input: searchInput,
        onOpen: () => {
            cancelSearchSuggestionRequest();
            clearHideSearchDropdownTimeout();
            clearSuggestions();
            hideAllSearchDropdowns();
        },
        onSelect: selectSearchEngine
    });
    
    shortcutDialogs = createShortcutDialogs({
        getItems: getSavedShortcuts,
        onAdd: () => openShortcutModal(),
        onSaveFolder: saveFolder,
        onMove: commitFolderMove,
        restoreFocus: restoreShortcutFocus
    });
    folderAddShortcutBtn.addEventListener('click', () => openShortcutModal());
    document.getElementById('renameCurrentFolderBtn').addEventListener('click', event => shortcutDialogs.openFolder(currentFolderId, event.currentTarget));
    shortcutBackBtn.addEventListener('click', () => leaveFolder());
    shortcuts.addEventListener('click', event => {
        const card = event.target.closest('.shortcut[data-type=folder]');
        if (!card || event.target.closest('button')) return;
        event.preventDefault();
        enterFolder(card.dataset.shortcutId, event.detail === 0);
    });
    document.addEventListener('click', event => {
        if (shortcutFolderPanel.hidden || shortcutFolderPanel.contains(event.target)
            || event.target.closest('.modal, .shortcut-context-menu, .shortcut-sort-undo, .shortcuts-header, .bg-settings-panel, .wallpaper-settings-btn')
            || event.target.closest('.shortcut[data-type=folder]')) return;
        // 关闭文件夹时拦截本次点击。
        event.preventDefault();
        event.stopImmediatePropagation();
        leaveFolder(false);
    }, true);
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || shortcutContextMenu?.isOpen()
            || document.querySelector('.modal.active') || bgSettingsPanel.getAttribute('aria-hidden') === 'false'
            || searchEnginePickerElement.contains(event.target) || event.target === searchInput) return;
        if (!shortcutSortHelp.hidden) {
            event.preventDefault();
            shortcutSortHelpController?.close();
            return;
        }
        if (shortcutSearchWrapper.classList.contains('active')) {
            event.preventDefault();
            clearShortcutSearch();
            renderVisibleShortcuts();
            shortcutSearchBtn.focus();
        } else if (currentFolderId) {
            event.preventDefault();
            leaveFolder();
        }
    });
    shortcutSortHelpController = createShortcutSortHelp({
        trigger: dragHintBtn,
        popup: shortcutSortHelp,
        isSorting: () => shortcutSortState.active
    });
    clearShortcutSearchBtn.addEventListener('click', () => {
        clearShortcutSearch();
        renderVisibleShortcuts();
        shortcutSearchBtn.focus();
    });
    undoShortcutSortBtn.addEventListener('click', undoShortcutOrder);
    shortcutSortUndo.addEventListener('mouseenter', () => clearTimeout(shortcutUndoTimer));
    shortcutSortUndo.addEventListener('focusin', () => clearTimeout(shortcutUndoTimer));
    shortcutSortUndo.addEventListener('mouseleave', scheduleShortcutUndoExpiry);
    shortcutSortUndo.addEventListener('focusout', scheduleShortcutUndoExpiry);
    window.addEventListener('storage', (event) => {
        if (event.key !== 'shortcuts' && event.key !== null) return;
        cancelShortcutSort();
        dismissShortcutUndo();
        allShortcuts = getSavedShortcuts();
        renderVisibleShortcuts();
    });
    copyShortcutMetaBtn.addEventListener('click', copyShortcutsMetadata);
    importShortcutMetaBtn.addEventListener('click', importShortcutsMetadata);

    shortcutSearchBtn.addEventListener('click', toggleShortcutSearch);
    shortcutSearchInput.addEventListener('input', handleShortcutSearchInput);
    shortcutSearchInput.addEventListener('focus', () => {
        if (shortcutSearchCollapseTimer) {
            clearTimeout(shortcutSearchCollapseTimer);
            shortcutSearchCollapseTimer = null;
        }
    });
    shortcutSearchInput.addEventListener('blur', () => {
        if (!shortcutSearchInput.value.trim()) {
            startShortcutSearchCollapseTimer();
        }
    });
    
    closeModal.addEventListener('click', closeShortcutModal);
    cancelShortcutBtn.addEventListener('click', closeShortcutModal);
    addShortcutModal.querySelector('.modal-backdrop').addEventListener('click', closeShortcutModal);
    addShortcutModal.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            event.preventDefault();
            closeShortcutModal();
            return;
        }
        if (event.key !== 'Tab') return;
        // 将焦点限制在模态表单内。
        if (event.shiftKey && document.activeElement === closeModal) {
            event.preventDefault();
            submitBtn.focus();
        } else if (!event.shiftKey && document.activeElement === submitBtn) {
            event.preventDefault();
            closeModal.focus();
        }
    });
    
    shortcutForm.addEventListener('invalid', event => updateShortcutValidity(event.target), true);
    shortcutForm.addEventListener('input', event => updateShortcutValidity(event.target));
    shortcutForm.addEventListener('submit', (e) => {
        e.preventDefault();
        if (editingShortcutId) {
            saveEditedShortcut();
        } else {
            addShortcut();
        }
    });
}

function initBackgroundEngine() {
    backgroundController = initBackgroundSystem({
        onStatus: showNotification,
        onPreviewChange: () => settingsPanel?.refreshState()
    });
    settingsPanel = createSettingsPanel({
        controller: backgroundController,
        panel: bgSettingsPanel,
        trigger: wallpaperSettingsBtn,
        onStatus: showNotification,
        onShortcutAppearanceChange: () => {
            cancelShortcutSort();
            shortcutLayout?.refresh();
            folderPanelView.refresh();
        }
    });
    backgroundController.init().catch(error => {
        console.error('初始化背景系统失败:', error);
    });
}

function showNotification(key, values) {
    const notification = document.createElement('div');
    notification.className = 'notification';
    setText(notification, key, values);
    
    document.body.appendChild(notification);
    
    setTimeout(() => notification.classList.add('show'), 10);
    
    setTimeout(() => {
        notification.classList.remove('show');
        setTimeout(() => document.body.removeChild(notification), 300);
    }, 3000);
}

function getSavedShortcuts() {
    const raw = localStorage.getItem('shortcuts');
    let items = defaultShortcuts;
    try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) items = parsed;
    } catch {
        // 损坏数据回退默认列表。
    }
    const normalized = ensureShortcutIds(items);
    if (raw !== JSON.stringify(normalized)) {
        persistShortcuts(normalized);
    }
    return normalized;
}

function normalizeShortcutUrl(url) {
    const trimmed = String(url || '').trim();
    if (!trimmed) {
        return '';
    }

    const formatted = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return formatted;
}

// 编辑时排除当前快捷方式。
function findDuplicateByUrl(shortcutsList, url, excludeId = null) {
    const normalized = normalizeShortcutUrl(url);
    if (!normalized) return null;

    try {
        const targetUrl = new URL(normalized);
        const targetKey = `${targetUrl.hostname}${targetUrl.pathname.replace(/\/+$/, '')}`;

        return flattenShortcuts(shortcutsList).find((item) => {
            if (item.id === excludeId) return false;
            try {
                const itemUrl = new URL(normalizeShortcutUrl(item.url));
                const itemKey = `${itemUrl.hostname}${itemUrl.pathname.replace(/\/+$/, '')}`;
                return itemKey === targetKey;
            } catch {
                return false;
            }
        });
    } catch {
        return null;
    }
}

function normalizeShortcutItem(item) {
    if (!item || typeof item !== 'object') {
        return null;
    }

    const name = String(item.name || '').trim();
    const normalizedUrl = normalizeShortcutUrl(item.url);

    if (!name || !normalizedUrl) {
        return null;
    }

    try {
        const parsed = new URL(normalizedUrl);
        if (!/^https?:$/.test(parsed.protocol)) {
            return null;
        }
        return {
            name: name.slice(0, 60),
            url: parsed.toString()
        };
    } catch (error) {
        return null;
    }
}

function buildShortcutsMetadata() {
    return {
        version: SHORTCUT_META_VERSION,
        exportedAt: new Date().toISOString(),
        shortcuts: flattenShortcuts(getSavedShortcuts()).map((item) => ({
            name: item.name,
            url: item.url
        }))
    };
}

function parseShortcutsMetadata(text) {
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch (error) {
        throw new LocalizedError('metadata.invalidJson');
    }

    const rawShortcuts = Array.isArray(parsed) ? parsed : parsed && parsed.shortcuts;
    if (!Array.isArray(rawShortcuts)) {
        throw new LocalizedError('metadata.invalidFormat');
    }

    const normalized = rawShortcuts
        .map(normalizeShortcutItem)
        .filter(Boolean);

    if (normalized.length === 0) {
        throw new LocalizedError('metadata.empty');
    }

    return normalized;
}

async function copyShortcutsMetadata() {
    const metadata = buildShortcutsMetadata();
    const text = JSON.stringify(metadata, null, 2);

    try {
        await navigator.clipboard.writeText(text);
        showNotification('metadata.copied', { count: metadata.shortcuts.length });
    } catch (error) {
        window.prompt(t('metadata.manualCopy'), text);
        showNotification('metadata.clipboardUnavailable');
    }
}

function importShortcutsMetadata() {
    const input = window.prompt(t('metadata.paste'));
    if (!input || !input.trim()) {
        return;
    }

    let importedShortcuts;
    try {
        importedShortcuts = parseShortcutsMetadata(input.trim());
    } catch (error) {
        showNotification(error.key || 'metadata.invalid', error.values);
        return;
    }

    const current = getSavedShortcuts();
    const merged = [...current];
    let skipped = 0;

    importedShortcuts.forEach((item) => {
        if (findDuplicateByUrl(current, item.url)) {
            skipped++;
            return;
        }
        if (findDuplicateByUrl(merged, item.url)) {
            skipped++;
            return;
        }
        merged.push(item);
    });

    if (!saveAndRenderShortcuts(merged)) return;
    const added = merged.length - current.length;
    showNotification(added > 0 ? 'metadata.added' : 'metadata.skipped', { count: added || skipped });
}

function performSearch() {
    const searchTerm = searchInput.value.trim();
    if (searchTerm) {
        if (searchHistoryEnabled) {
            addSearchHistory(searchTerm);
        }
        
        const searchUrl = currentSearchEngineUrl + encodeURIComponent(searchTerm);
        window.open(searchUrl, '_blank');
        searchInput.value = '';
        clearSuggestions();
        updateSearchDropdownMode();
    }
}

function clearHideSearchDropdownTimeout() {
    if (hideSearchHistoryTimeout) {
        clearTimeout(hideSearchHistoryTimeout);
        hideSearchHistoryTimeout = null;
    }
}

function clearSuggestions() {
    activeSuggestionIndex = -1;
    searchSuggestions = [];
    searchSuggestionsList.innerHTML = '';
}

function cancelSearchSuggestionRequest() {
    clearTimeout(searchSuggestionDebounceTimer);
    searchSuggestionDebounceTimer = null;
    searchSuggestionRequestController?.abort();
    searchSuggestionRequestController = null;
    searchSuggestionRequestVersion++;
}

function hideAllSearchDropdowns() {
    searchHistoryDropdown.classList.remove('active');
    searchSuggestionsDropdown.classList.remove('active');
    searchDropdownMode = 'hidden';
}

function switchSearchDropdownMode(mode) {
    if (searchEnginePicker?.isOpen()) {
        hideAllSearchDropdowns();
        return;
    }
    searchDropdownMode = mode;

    if (mode === 'history') {
        searchSuggestionsDropdown.classList.remove('active');
        searchHistoryDropdown.classList.add('active');
        return;
    }

    if (mode === 'suggestions') {
        searchHistoryDropdown.classList.remove('active');
        searchSuggestionsDropdown.classList.add('active');
        return;
    }

    hideAllSearchDropdowns();
}

function hideSearchDropdown() {
    clearHideSearchDropdownTimeout();

    if (!searchBox.contains(document.activeElement)) {
        hideAllSearchDropdowns();
    }
}

function handleSearchInputChange() {
    updateSearchDropdownMode();
}

function handleSearchInputKeydown(e) {
    if (searchDropdownMode !== 'suggestions' || !searchSuggestionsDropdown.classList.contains('active')) {
        if (e.key === 'Enter') {
            performSearch();
        } else if (e.key === 'Escape') {
            hideAllSearchDropdowns();
        }
        return;
    }

    if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (searchSuggestions.length === 0) {
            return;
        }
        activeSuggestionIndex = (activeSuggestionIndex + 1) % searchSuggestions.length;
        renderSearchSuggestions();
        return;
    }

    if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (searchSuggestions.length === 0) {
            return;
        }
        activeSuggestionIndex = activeSuggestionIndex <= 0 ? searchSuggestions.length - 1 : activeSuggestionIndex - 1;
        renderSearchSuggestions();
        return;
    }

    if (e.key === 'Enter') {
        e.preventDefault();
        if (activeSuggestionIndex >= 0 && searchSuggestions[activeSuggestionIndex]) {
            searchInput.value = searchSuggestions[activeSuggestionIndex];
        }
        performSearch();
        return;
    }

    if (e.key === 'Escape') {
        e.preventDefault();
        hideAllSearchDropdowns();
    }
}

function getCurrentEngineName() {
    return searchEngineBtn.dataset.engine || DEFAULT_SEARCH_ENGINE;
}

function parseSuggestionData(engineName, rawData) {
    if (engineName === 'DuckDuckGo' && Array.isArray(rawData)) {
        return rawData.map(item => item && item.phrase).filter(Boolean);
    }

    if ((engineName === 'Bing' || engineName === 'Google') && Array.isArray(rawData) && Array.isArray(rawData[1])) {
        return rawData[1].filter(Boolean);
    }

    if (engineName === '百度') {
        let parsed = rawData;
        if (typeof rawData === 'string') {
            const responseText = rawData.trim();
            const match = responseText.match(/^baiduSuggestionCallback\(([\s\S]*)\);?$/);
            try {
                // JSONP 仅提取数据，不执行代码。
                parsed = JSON.parse(match ? match[1] : responseText);
            } catch {
                return [];
            }
        }
        if (Array.isArray(parsed?.g)) return parsed.g.map(item => item?.q).filter(Boolean);
        if (Array.isArray(parsed?.s)) return parsed.s.filter(Boolean);
    }

    return [];
}

async function fetchSuggestions(query, engineName, signal) {
    const requestBuilder = SEARCH_SUGGESTION_APIS[engineName];

    if (!requestBuilder) {
        return [];
    }

    const candidateUrls = requestBuilder(query);
    for (const url of candidateUrls) {
        try {
            signal.throwIfAborted();
            const response = await fetch(url, {
                method: 'GET',
                signal
            });

            if (!response.ok) {
                continue;
            }

            const rawData = engineName === '百度' ? await response.text() : await response.json();
            const parsed = parseSuggestionData(engineName, rawData).slice(0, MAX_SEARCH_SUGGESTIONS);
            if (parsed.length > 0) {
                return parsed;
            }
        } catch (error) {
            if (error.name === 'AbortError') {
                throw error;
            }
        }
    }

    signal.throwIfAborted();
    const historyFallback = searchHistory
        .filter(item => item.toLowerCase().includes(query.toLowerCase()))
        .slice(0, MAX_SEARCH_SUGGESTIONS);

    return historyFallback;
}

function renderSearchSuggestions() {
    searchSuggestionsList.innerHTML = '';

    if (searchSuggestions.length === 0) {
        const emptyElement = document.createElement('div');
        emptyElement.className = 'search-suggestions-empty';
        setText(emptyElement, 'search.noSuggestions');
        searchSuggestionsList.appendChild(emptyElement);
        return;
    }

    searchSuggestions.forEach((term, index) => {
        const suggestionItem = document.createElement('div');
        suggestionItem.className = 'search-suggestion-item';
        if (index === activeSuggestionIndex) {
            suggestionItem.classList.add('active');
        }
        suggestionItem.dataset.term = term;

        const iconElement = document.createElement('div');
        iconElement.className = 'search-suggestion-item-icon';
        iconElement.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="11" cy="11" r="8"></circle>
                <path d="m21 21-4.35-4.35"></path>
            </svg>
        `;

        const textElement = document.createElement('div');
        textElement.className = 'search-suggestion-item-text';
        textElement.textContent = term;

        suggestionItem.appendChild(iconElement);
        suggestionItem.appendChild(textElement);

        searchSuggestionsList.appendChild(suggestionItem);
    });

    const activeItem = searchSuggestionsList.querySelector('.search-suggestion-item.active');
    if (activeItem) {
        activeItem.scrollIntoView({ block: 'nearest' });
    }
}

function fetchAndRenderSuggestions(query) {
    cancelSearchSuggestionRequest();
    const version = searchSuggestionRequestVersion;
    const engineName = getCurrentEngineName();
    const controller = new AbortController();
    searchSuggestionRequestController = controller;
    const isCurrentRequest = () => !controller.signal.aborted && version === searchSuggestionRequestVersion
        && engineName === getCurrentEngineName() && document.activeElement === searchInput
        && searchInput.value.trim() === query && !searchEnginePicker?.isOpen();

    searchSuggestionDebounceTimer = setTimeout(async () => {
        if (!isCurrentRequest()) return;
        searchSuggestionDebounceTimer = null;
        try {
            const suggestions = await fetchSuggestions(query, engineName, controller.signal);
            if (!isCurrentRequest()) return;

            searchSuggestions = suggestions;
            activeSuggestionIndex = -1;
            renderSearchSuggestions();
            switchSearchDropdownMode('suggestions');
        } catch (error) {
            if (error.name === 'AbortError' || !isCurrentRequest()) {
                return;
            }
            console.error('获取联想词失败:', error);
            clearSuggestions();
            renderSearchSuggestions();
            switchSearchDropdownMode('suggestions');
        } finally {
            if (searchSuggestionRequestController === controller) searchSuggestionRequestController = null;
        }
    }, SEARCH_SUGGESTION_DEBOUNCE);
}

function updateSearchDropdownMode() {
    clearHideSearchDropdownTimeout();

    if (document.activeElement !== searchInput) {
        cancelSearchSuggestionRequest();
        hideAllSearchDropdowns();
        return;
    }

    const currentQuery = searchInput.value.trim();
    if (!currentQuery) {
        cancelSearchSuggestionRequest();
        clearSuggestions();
        showSearchHistory();
        return;
    }

    fetchAndRenderSuggestions(currentQuery);
}

// 沿用旧存储键，兼容已有偏好。
function selectSearchEngine(element, { persist = true } = {}) {
    cancelSearchSuggestionRequest();
    const engineName = element.dataset.engine;
    currentSearchEngineUrl = element.dataset.url;
    setText(currentEngine, SEARCH_ENGINE_LABEL_KEYS[engineName]);
    currentEngineIcon.replaceChildren(element.querySelector('.engine-icon svg').cloneNode(true));
    searchEngineBtn.dataset.engine = engineName;
    setAttributeText(searchEngineBtn, 'aria-label', 'search.selectedEngine', () => ({ name: t(SEARCH_ENGINE_LABEL_KEYS[engineName]) }));
    setAttributeText(searchEngineBtn, 'title', SEARCH_ENGINE_LABEL_KEYS[engineName]);
    engineOptions.forEach(option => {
        option.setAttribute('aria-selected', String(option === element));
        option.tabIndex = option === element ? 0 : -1;
    });
    if (persist) {
        try {
            localStorage.setItem(SEARCH_ENGINE_STORAGE_KEY, engineName);
        } catch {
            showNotification('search.engineSaveFailed');
        }
    }
}

function loadShortcuts() {
    allShortcuts = getSavedShortcuts();
    renderVisibleShortcuts();
}

function cancelShortcutSort() {
    shortcutSorter?.cancel();
    folderShortcutSorter?.cancel();
}

function getVisibleShortcutContainer() {
    return shortcutFolderPanel.hidden ? shortcuts : folderShortcuts;
}

function findVisibleShortcut(id) {
    const container = getVisibleShortcutContainer();
    return [...container.children].find(item => item.dataset.shortcutId === id)?.querySelector('.shortcut-link');
}

function restoreShortcutFocus(target) {
    const id = target?.closest('.shortcut')?.dataset.shortcutId;
    const current = id && findVisibleShortcut(id);
    const fallback = shortcutFolderPanel.hidden ? addShortcutBtn : folderAddShortcutBtn;
    (current || (target?.isConnected && target.getClientRects().length ? target : fallback)).focus({ preventScroll: true });
}

function updateFolderHeader() {
    const folder = allShortcuts.find(item => item.id === currentFolderId && item.type === 'folder');
    const visible = Boolean(folder) && !shortcutSearchInput.value.trim();
    if (!visible) folderPanelView.hide();
    if (folder) {
        document.getElementById('shortcutFolderTitle').textContent = folder.name;
        setText(document.getElementById('shortcutFolderCount'), 'folders.count', { count: folder.children.length });
    }
    shortcuts.querySelectorAll('[data-type=folder] .shortcut-link').forEach(link => {
        link.setAttribute('aria-expanded', String(visible && link.parentElement.dataset.shortcutId === currentFolderId));
    });
    return visible;
}

function enterFolder(id, focus = false) {
    const folder = allShortcuts.find(item => item.id === id && item.type === 'folder');
    if (!folder) return;
    const changed = currentFolderId !== id;
    // 先保存画面，稳定目录切换动画。
    const previous = folderPanelView.capture();
    currentFolderId = id;
    cancelShortcutSort();
    shortcutDialogs?.closeMenu();
    if (changed) folderShortcuts.scrollTop = 0;
    renderVisibleShortcuts({ animate: true, focus, previous });
}

function leaveFolder(restoreFocus = true) {
    if (!currentFolderId) return;
    folderShortcutSorter?.cancel();
    shortcutContextMenu?.close();
    folderPanelView.close({ restoreFocus });
}

function saveFolder(id, name) {
    const list = getSavedShortcuts();
    if (id && !list.some(item => item.id === id && item.type === 'folder')) {
        showNotification('folders.targetRemoved');
        return false;
    }
    const next = id ? list.map(item => item.id === id ? { ...item, name } : item)
        : [...list, { name, type: 'folder', children: [] }];
    return saveAndRenderShortcuts(next);
}

function dissolveFolder(id) {
    const list = getSavedShortcuts();
    const folder = list.find(item => item.id === id && item.type === 'folder');
    const next = dissolveShortcutFolder(list, id);
    if (!next) return false;
    return saveFolderAction(list, next, id, 'folders.dissolved', { name: folder.name });
}

function commitFolderMove(id, folderId, newFolderName = null) {
    const before = getSavedShortcuts();
    const location = findShortcutLocation(before, id);
    if (!location) {
        showNotification('folders.targetRemoved');
        return false;
    }
    if (!newFolderName && location.folderId === folderId) return true;
    const destinationId = newFolderName ? crypto.randomUUID() : folderId;
    const items = newFolderName ? [...before, { id: destinationId, type: 'folder', name: newFolderName, children: [] }] : before;
    const next = moveShortcut(items, id, destinationId);
    if (!next) {
        showNotification('folders.targetRemoved');
        return false;
    }
    const folder = items.find(item => item.id === destinationId);
    return saveFolderAction(before, next, id, 'folders.moved', { name: location.item.name, folder: folder?.name || t('folders.home') });
}

function saveFolderAction(before, after, movedId, messageKey, values) {
    const previousFolderId = currentFolderId;
    if (!saveAndRenderShortcuts(after)) return false;
    shortcutUndoState = { kind: 'folder', before, after: allShortcuts, movedId, previousFolderId };
    setText(shortcutUndoMessage, messageKey, values);
    setText(shortcutActionStatus, messageKey, values);
    scheduleShortcutUndoExpiry();
    updateShortcutSortControls();
    return true;
}

// 复用卡片，保留焦点和滚动位置。
function renderShortcuts(shortcutsList, container = shortcuts, sorter = shortcutSorter) {
    shortcutContextMenu?.close();
    sorter?.cancel();
    const existing = new Map(Array.from(container.children).map(item => [item.dataset.shortcutId, item]));
    const nodes = shortcutsList.map(shortcut => {
        const item = existing.get(shortcut.id);
        if (item && item.querySelector('.shortcut-link')?.getAttribute('href') === (shortcut.type === 'folder' ? '#' : shortcut.url)
            && item.querySelector('.shortcut-name').textContent === getShortcutLabel(shortcut)
            && (shortcut.type !== 'folder' || (item.dataset.preview === getFolderPreviewSignature(shortcut)
                && item.dataset.count === String(shortcut.children.length)))) return item;
        return createShortcutElement(shortcut);
    });

    if (!nodes.length) {
        const empty = document.createElement('div');
        empty.className = 'shortcuts-empty';
        setText(empty, container === folderShortcuts ? 'folders.empty' : shortcutSearchInput.value.trim() ? 'shortcuts.noMatch' : 'shortcuts.empty');
        nodes.push(empty);
    }

    const retained = new Set(nodes);
    Array.from(container.children).forEach(item => { if (!retained.has(item)) item.remove(); });
    nodes.forEach((item, index) => {
        if (container.children[index] !== item) container.insertBefore(item, container.children[index] || null);
    });
    sorter?.refresh();
    updateShortcutSortControls();
}

function getShortcutLabel(shortcut) {
    return shortcut.folderName ? `${shortcut.name} · ${shortcut.folderName}` : shortcut.name;
}

function getFolderPreviewSignature(folder) {
    return JSON.stringify(folder.children.slice(0, 4).map(item => [item.id, item.name, item.url]));
}

function createShortcutElement(shortcut) {
    const div = document.createElement('div');
    div.className = `shortcut${shortcut.type === 'folder' ? ' shortcut-folder' : ''}`;
    div.dataset.shortcutId = shortcut.id;
    div.dataset.name = shortcut.name;
    if (shortcut.type === 'folder') div.dataset.type = 'folder';
    div.setAttribute('role', 'listitem');
    const link = document.createElement('a');
    link.className = 'shortcut-link';
    link.href = shortcut.type === 'folder' ? '#' : shortcut.url;
    if (shortcut.type !== 'folder') {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
    }
    link.draggable = false;
    link.setAttribute('aria-describedby', 'shortcutSortDescription shortcutMenuDescription');
    link.setAttribute('aria-haspopup', shortcut.type === 'folder' ? 'dialog' : 'menu');
    if (shortcut.type === 'folder') link.setAttribute('aria-controls', 'shortcutFolderPanel');
    if (shortcut.type === 'folder') {
        setAttributeText(link, 'title', 'folders.openWithCount', { name: shortcut.name, count: shortcut.children.length });
        setAttributeText(link, 'aria-label', 'folders.openWithCount', { name: shortcut.name, count: shortcut.children.length });
    }
    else link.title = `${shortcut.name}\n${shortcut.url}`;
    
    const icon = document.createElement('div');
    icon.className = 'shortcut-icon';
    const iconSlot = document.createElement('div');
    iconSlot.className = 'shortcut-icon-slot';
    
    if (shortcut.type === 'folder') {
        div.dataset.preview = getFolderPreviewSignature(shortcut);
        div.dataset.count = String(shortcut.children.length);
        icon.classList.add('shortcut-folder-icon');
        const shape = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        shape.classList.add('shortcut-folder-shape');
        shape.setAttribute('viewBox', '0 0 72 72');
        shape.setAttribute('aria-hidden', 'true');
        shape.setAttribute('focusable', 'false');
        const outline = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        outline.setAttribute('d', 'M10 1H25Q28 1 30 4L32 6Q34 8 37 8H61Q71 8 71 18V62Q71 71 62 71H10Q1 71 1 62V10Q1 1 10 1Z');
        outline.setAttribute('vector-effect', 'non-scaling-stroke');
        shape.appendChild(outline);
        icon.appendChild(shape);
        for (let index = 0; index < 4; index++) {
            const preview = document.createElement('span');
            preview.className = 'shortcut-folder-preview';
            preview.setAttribute('aria-hidden', 'true');
            const child = shortcut.children[index];
            if (child) {
                let domain = '';
                try { domain = new URL(child.url).hostname; } catch { /* 网址无效时使用名称。 */ }
                setFallbackIcon(preview, domain, child.name);
                if (domain) loadFavicon(preview, domain, child.name);
            }
            icon.appendChild(preview);
        }
        const count = document.createElement('span');
        count.className = 'shortcut-folder-count';
        count.textContent = shortcut.children.length > 99 ? '99+' : String(shortcut.children.length);
        count.setAttribute('aria-hidden', 'true');
        icon.appendChild(count);
    } else {
        let domain = '';
        try {
            domain = new URL(shortcut.url).hostname.toLowerCase();
        } catch {
            // 网址无效时仍显示名称图标。
        }
        setFallbackIcon(icon, domain, shortcut.name);
        if (domain) loadFavicon(icon, domain, shortcut.name);
    }
    
    const name = document.createElement('div');
    name.className = 'shortcut-name';
    name.textContent = getShortcutLabel(shortcut);
    
    iconSlot.appendChild(icon);
    link.append(iconSlot, name);
    div.appendChild(link);

    return div;
}

function readFaviconCache() {
    if (faviconCacheState) {
        return faviconCacheState;
    }

    try {
        const raw = localStorage.getItem(FAVICON_CACHE_KEY);
        faviconCacheState = raw ? JSON.parse(raw) : {};
    } catch (error) {
        faviconCacheState = {};
    }

    return faviconCacheState;
}

function writeFaviconCache(cache) {
    faviconCacheState = cache;
    localStorage.setItem(FAVICON_CACHE_KEY, JSON.stringify(cache));
}

function getCachedFavicon(domain) {
    const cache = readFaviconCache();
    const item = cache[domain];
    if (!item) {
        return { hit: false, url: null };
    }

    if (!item.expiresAt || item.expiresAt < Date.now()) {
        delete cache[domain];
        writeFaviconCache(cache);
        return { hit: false, url: null };
    }

    return { hit: true, url: item.url || null };
}

function setCachedFavicon(domain, url, ttlMs) {
    const cache = readFaviconCache();
    cache[domain] = {
        url: url || null,
        expiresAt: Date.now() + ttlMs
    };
    writeFaviconCache(cache);
}

function renderIconImage(iconElement, src) {
    const img = document.createElement('img');
    img.alt = '';
    img.draggable = false;
    img.src = src;
    iconElement.innerHTML = '';
    iconElement.appendChild(img);
}

function getFallbackColor(seedText) {
    let hash = 0;
    const text = seedText || 'default';
    for (let i = 0; i < text.length; i++) {
        hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
    }
    const hue = hash % 360;
    return `hsl(${hue} 62% 45%)`;
}

function buildFallbackIconDataUrl(domain, name) {
    const source = (name || domain || '?').trim();
    const firstChar = source.charAt(0).toUpperCase();
    const color = getFallbackColor(domain || source);
    const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <rect x="0" y="0" width="64" height="64" rx="14" fill="${color}"/>
  <text x="32" y="42" text-anchor="middle" fill="#ffffff" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="700">${firstChar || '?'}</text>
</svg>`;
    return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function setFallbackIcon(iconElement, domain, name) {
    renderIconImage(iconElement, buildFallbackIconDataUrl(domain, name));
}

function buildFaviconSources(domain) {
    const cleanDomain = domain.toLowerCase().trim();
    const hostCandidates = [cleanDomain];
    if (!cleanDomain.startsWith('www.')) {
        hostCandidates.push(`www.${cleanDomain}`);
    }

    const pathCandidates = [
        '/favicon.ico',
        '/favicon.png',
        '/apple-touch-icon.png',
        '/apple-touch-icon-precomposed.png'
    ];

    const result = [];
    hostCandidates.forEach((host) => {
        pathCandidates.forEach((path) => {
            result.push(`https://${host}${path}`);
        });
    });

    return result;
}

function testFaviconSource(src, timeoutMs = 2500) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        let finished = false;
        const done = (cb) => {
            if (finished) {
                return;
            }
            finished = true;
            clearTimeout(timerId);
            cb();
        };

        const timerId = setTimeout(() => {
            done(() => reject(new Error('图标加载超时')));
        }, timeoutMs);

        img.onload = () => {
            done(() => {
                if (img.naturalWidth > 1 && img.naturalHeight > 1) {
                    resolve(src);
                    return;
                }
                reject(new Error('图标尺寸无效'));
            });
        };
        img.onerror = () => done(() => reject(new Error('图标加载失败')));
        img.src = src;
    });
}

async function loadFavicon(iconElement, domain, name) {
    const cached = getCachedFavicon(domain);
    if (cached.hit) {
        if (cached.url) {
            renderIconImage(iconElement, cached.url);
        }
        return;
    }

    const sources = buildFaviconSources(domain);
    for (const src of sources) {
        try {
            const loadedSrc = await testFaviconSource(src);
            renderIconImage(iconElement, loadedSrc);
            setCachedFavicon(domain, loadedSrc, FAVICON_CACHE_SUCCESS_TTL);
            return;
        } catch (error) {
        }
    }

    setCachedFavicon(domain, null, FAVICON_CACHE_FAILURE_TTL);
}

function updateShortcutValidity(control) {
    if (control !== shortcutName && control !== shortcutUrl) return;
    control.setCustomValidity('');
    if (control.validity.valueMissing) {
        control.setCustomValidity(t(control === shortcutName ? 'validation.nameRequired' : 'validation.urlRequired'));
    } else if (control.validity.typeMismatch) {
        control.setCustomValidity(t('validation.urlInvalid'));
    }
}

function openShortcutModal(shortcut = null) {
    shortcutContextMenu?.close();
    cancelShortcutSort();
    shortcutDialogs?.closeMenu();
    shortcutModalReturnTarget = shortcut ? findVisibleShortcut(shortcut.id)
        : shortcutFolderPanel.hidden ? addShortcutBtn : folderAddShortcutBtn;
    searchEnginePicker?.close();
    shortcutSortHelpController?.close();
    cancelSearchSuggestionRequest();
    hideAllSearchDropdowns();
    shortcutForm.reset();
    shortcutName.setCustomValidity('');
    shortcutUrl.setCustomValidity('');
    editingShortcutId = shortcut?.id || null;
    const destinationId = shortcut ? findShortcutLocation(allShortcuts, shortcut.id)?.folderId
        : shortcutFolderPanel.hidden ? null : currentFolderId;
    populateShortcutDestinations(shortcutDestination, allShortcuts, destinationId);
    setText(modalTitle, shortcut ? 'shortcuts.edit' : 'shortcuts.add');
    setText(submitBtn, shortcut ? 'common.save' : 'common.add');
    if (shortcut) {
        shortcutName.value = shortcut.name;
        shortcutUrl.value = shortcut.url;
    }
    addShortcutModal.inert = false;
    addShortcutModal.setAttribute('aria-hidden', 'false');
    addShortcutModal.classList.add('active');
    addShortcutModal.querySelector('.modal-content').scrollTop = 0;
    shortcutName.focus({ preventScroll: true });
}

function closeShortcutModal() {
    addShortcutModal.classList.remove('active');
    restoreShortcutFocus(shortcutModalReturnTarget);
    addShortcutModal.inert = true;
    addShortcutModal.setAttribute('aria-hidden', 'true');
    shortcutForm.reset();
    shortcutName.setCustomValidity('');
    shortcutUrl.setCustomValidity('');
    editingShortcutId = null;
    setText(modalTitle, 'shortcuts.add');
    setText(submitBtn, 'common.add');
}

function addShortcut() {
    const name = shortcutName.value.trim();
    const url = shortcutUrl.value.trim();

    if (name && url) {
        const formattedUrl = url.startsWith('http') ? url : 'https://' + url;

        const shortcutsList = getSavedShortcuts();

        const duplicate = findDuplicateByUrl(shortcutsList, formattedUrl);
        if (duplicate) {
            showNotification('shortcuts.duplicate', { name: duplicate.name });
            return;
        }

        const folderId = shortcutDestination.value || null;
        const directory = getDirectoryItems(shortcutsList, folderId);
        if (!directory) {
            showNotification('folders.targetRemoved');
            return;
        }
        const next = replaceDirectoryItems(shortcutsList, folderId, [...directory, { name, url: formattedUrl }]);
        if (!saveAndRenderShortcuts(next)) return;

        closeShortcutModal();
    }
}

function editShortcut(id) {
    const shortcut = flattenShortcuts(getSavedShortcuts()).find(item => item.id === id);
    if (shortcut) openShortcutModal(shortcut);
}

function saveEditedShortcut() {
    const name = shortcutName.value.trim();
    const url = shortcutUrl.value.trim();

    if (name && url) {
        const formattedUrl = url.startsWith('http') ? url : 'https://' + url;

        const shortcutsList = getSavedShortcuts();

        const duplicate = findDuplicateByUrl(shortcutsList, formattedUrl, editingShortcutId);
        if (duplicate) {
            showNotification('shortcuts.duplicate', { name: duplicate.name });
            return;
        }

        const location = findShortcutLocation(shortcutsList, editingShortcutId);
        const folderId = shortcutDestination.value || null;
        const next = updateShortcut(shortcutsList, editingShortcutId, { name, url: formattedUrl }, folderId);
        if (!next) {
            showNotification('folders.targetRemoved');
            return;
        }
        const moved = location.folderId !== folderId;
        const values = { name, folder: shortcutsList.find(item => item.id === folderId)?.name || t('folders.home') };
        if (!(moved ? saveFolderAction(shortcutsList, next, editingShortcutId, 'folders.moved', values)
            : saveAndRenderShortcuts(next))) return;

        closeShortcutModal();
    }
}

function deleteShortcut(id) {
    const container = getVisibleShortcutContainer();
    const nodes = Array.from(container.children).filter(item => item.matches('.shortcut'));
    const index = nodes.findIndex(item => item.dataset.shortcutId === id);
    const removed = index >= 0 ? nodes[index] : null;
    const name = removed?.querySelector('.shortcut-name')?.textContent || '';

    const list = getSavedShortcuts();
    const next = removeShortcut(list, id);
    if (!next || !saveAndRenderShortcuts(next)) {
        removed?.querySelector('.shortcut-link')?.focus({ preventScroll: true });
        return false;
    }

    if (name) setText(shortcutActionStatus, 'shortcuts.deleted', { name });
    const remaining = Array.from(container.children).filter(item => item.matches('.shortcut'));
    const focusTarget = remaining[Math.min(index, remaining.length - 1)]?.querySelector('.shortcut-link')
        || (container === folderShortcuts ? folderAddShortcutBtn : addShortcutBtn);
    focusTarget.focus({ preventScroll: true });
    return true;
}

function persistShortcuts(items) {
    try {
        localStorage.setItem('shortcuts', JSON.stringify(items));
        return true;
    } catch {
        showNotification('shortcuts.saveFailed');
        return false;
    }
}

// 保留搜索条件，排序单独提交。
function saveAndRenderShortcuts(shortcutsList) {
    cancelShortcutSort();
    const normalized = ensureShortcutIds(shortcutsList);
    if (!persistShortcuts(normalized)) return false;
    allShortcuts = normalized;
    dismissShortcutUndo();
    renderVisibleShortcuts();
    return true;
}

function updateShortcutSortControls() {
    const searching = Boolean(shortcutSearchInput.value.trim());
    const enabled = !searching && allShortcuts.length > 1;
    shortcuts.classList.toggle('is-sort-disabled', !enabled);
    folderShortcuts.classList.toggle('is-sort-disabled', (getDirectoryItems(allShortcuts, currentFolderId) || []).length < 2);

    setText(shortcutSortHelpTitle, searching ? 'sort.searchTitle' : 'sort.title');
    const hint = searching ? 'sort.searchHint' : !enabled ? 'sort.moreHint' : 'sort.pointerHint';
    setText(shortcutSortHelpPointer, hint);
    setText(shortcutSortDescription, hint);
    shortcutSortFeedback.hidden = !shortcutSortState.active;
    setText(shortcutSortFeedback, shortcutSortState.folderName ? 'folders.drop' : shortcutSortState.inside ? 'sort.drop' : 'sort.cancel',
        { name: shortcutSortState.folderName });
    const showUndo = Boolean(shortcutUndoState) && !shortcutSortState.active;
    shortcutSortUndo.hidden = !showUndo;
    clearShortcutSearchBtn.hidden = !searching;
}

function dismissShortcutUndo() {
    clearTimeout(shortcutUndoTimer);
    shortcutUndoTimer = null;
    shortcutUndoState = null;
    updateShortcutSortControls();
}

function scheduleShortcutUndoExpiry() {
    clearTimeout(shortcutUndoTimer);
    // 焦点转移后计时，避免撤销入口提前消失。
    queueMicrotask(() => {
        if (!shortcutUndoState || shortcutSortUndo.contains(document.activeElement) || shortcutSortUndo.matches(':hover')) return;
        shortcutUndoTimer = setTimeout(dismissShortcutUndo, 5000);
    });
}

function commitShortcutOrder(ids, previousIds, movedId, folderId) {
    const current = getSavedShortcuts();
    const directory = getDirectoryItems(current, folderId);
    const ordered = directory && orderShortcuts(directory, ids);
    if (!ordered || directory.some((item, index) => item.id !== previousIds[index])) {
        showNotification('sort.externalUpdate');
        queueMicrotask(() => {
            allShortcuts = getSavedShortcuts();
            dismissShortcutUndo();
            renderVisibleShortcuts();
        });
        return false;
    }
    const next = replaceDirectoryItems(current, folderId, ordered);
    if (!persistShortcuts(next)) return false;
    allShortcuts = next;
    shortcutUndoState = { previousIds, ids, movedId, folderId };
    setText(shortcutUndoMessage, 'sort.changed');
    scheduleShortcutUndoExpiry();
    updateShortcutSortControls();
    return true;
}

function undoShortcutOrder() {
    if (!shortcutUndoState) return;
    if (shortcutUndoState.kind === 'folder') {
        const { before, after, previousFolderId, movedId } = shortcutUndoState;
        const current = getSavedShortcuts();
        if (JSON.stringify(current) !== JSON.stringify(after)) {
            dismissShortcutUndo();
            showNotification('folders.undoUnavailable');
            return;
        }
        if (!persistShortcuts(before)) return;
        allShortcuts = before;
        currentFolderId = previousFolderId;
        dismissShortcutUndo();
        renderVisibleShortcuts();
        findVisibleShortcut(movedId)?.focus({ preventScroll: true });
        setText(shortcutActionStatus, 'folders.undone');
        return;
    }
    const { previousIds, ids, movedId, folderId } = shortcutUndoState;
    const current = getSavedShortcuts();
    const directory = getDirectoryItems(current, folderId);
    const ordered = directory && orderShortcuts(directory, previousIds);
    if (!ordered || directory.some((item, index) => item.id !== ids[index])) {
        dismissShortcutUndo();
        showNotification('sort.undoUnavailable');
        return;
    }
    const next = replaceDirectoryItems(current, folderId, ordered);
    if (!persistShortcuts(next)) return;
    allShortcuts = next;
    dismissShortcutUndo();
    renderVisibleShortcuts();
    findVisibleShortcut(movedId)?.focus({ preventScroll: true });
    setText(shortcutSortStatus, 'sort.undone');
}

function clearShortcutSearch() {
    if (shortcutSearchCollapseTimer) {
        clearTimeout(shortcutSearchCollapseTimer);
        shortcutSearchCollapseTimer = null;
    }
    shortcutSearchInput.value = '';
    shortcutSearchWrapper.classList.remove('active');
    updateShortcutSortControls();
}

function startShortcutSearchCollapseTimer() {
    if (shortcutSearchCollapseTimer) {
        clearTimeout(shortcutSearchCollapseTimer);
    }
    shortcutSearchCollapseTimer = setTimeout(() => {
        if (!shortcutSearchInput.value.trim() && !shortcutSortState.active) {
            clearShortcutSearch();
            renderVisibleShortcuts();
        }
    }, SHORTCUT_SEARCH_AUTO_COLLAPSE_MS);
}

function toggleShortcutSearch() {
    if (shortcutSearchWrapper.classList.contains('active')) {
        clearShortcutSearch();
        renderVisibleShortcuts();
    } else {
        shortcutSearchWrapper.classList.add('active');
        shortcutSearchInput.focus();
        startShortcutSearchCollapseTimer();
    }
}

function handleShortcutSearchInput() {
    if (shortcutSearchCollapseTimer) {
        clearTimeout(shortcutSearchCollapseTimer);
        shortcutSearchCollapseTimer = null;
    }

    renderVisibleShortcuts();
    if (!shortcutSearchInput.value.trim()) {
        startShortcutSearchCollapseTimer();
    }
}

function renderVisibleShortcuts(folderOptions) {
    const term = shortcutSearchInput.value.trim().toLowerCase();
    if (term && shortcutSearchScrollTop === null) shortcutSearchScrollTop = shortcuts.scrollTop;
    if (currentFolderId && !getDirectoryItems(allShortcuts, currentFolderId)) currentFolderId = null;
    const source = term ? allShortcuts.flatMap(item => item.type === 'folder'
        ? item.children.map(child => ({ ...child, folderName: item.name })) : [item]) : allShortcuts;
    const filtered = source.filter(item => {
        return item.name.toLowerCase().includes(term) || (item.url || '').toLowerCase().includes(term);
    });
    renderShortcuts(filtered);
    const folderVisible = updateFolderHeader();
    if (folderVisible) {
        renderShortcuts(getDirectoryItems(allShortcuts, currentFolderId), folderShortcuts, folderShortcutSorter);
    }
    if (!term && shortcutSearchScrollTop !== null) {
        shortcuts.scrollTop = shortcutSearchScrollTop;
        shortcutSearchScrollTop = null;
    }
    if (folderVisible) folderPanelView.show(currentFolderId, folderOptions);
    updateShortcutSortControls();
}

function initSearchHistory() {
    searchHistoryEnabled = localStorage.getItem('searchHistoryEnabled') !== 'false';
    searchHistorySwitch.checked = searchHistoryEnabled;
    
    initSearchHistoryEvents();
    
    renderSearchHistory();
}

function toggleSearchHistory() {
    searchHistoryEnabled = searchHistorySwitch.checked;
    localStorage.setItem('searchHistoryEnabled', searchHistoryEnabled);
    
    updateSearchDropdownMode();
    
    showNotification(searchHistoryEnabled ? 'search.historyEnabled' : 'search.historyDisabled');
}

function showSearchHistory() {
    // 无历史记录时保持浮层关闭。
    if (!searchHistoryEnabled || searchInput.value.trim() !== '' || searchHistory.length === 0) {
        hideAllSearchDropdowns();
        return;
    }
    
    clearHideSearchDropdownTimeout();
    
    if (document.activeElement === searchInput) {
        switchSearchDropdownMode('history');
    }
}

function addSearchHistory(searchTerm) {
    const existingIndex = searchHistory.findIndex(item => item === searchTerm);
    
    if (existingIndex !== -1) {
        searchHistory.splice(existingIndex, 1);
    }
    
    searchHistory.unshift(searchTerm);
    
    if (searchHistory.length > MAX_SEARCH_HISTORY) {
        searchHistory = searchHistory.slice(0, MAX_SEARCH_HISTORY);
    }
    
    localStorage.setItem('searchHistory', JSON.stringify(searchHistory));
    
    renderSearchHistory();
}

function clearSearchHistory() {
    searchHistory = [];
    localStorage.setItem('searchHistory', JSON.stringify(searchHistory));
    renderSearchHistory();
    searchInput.focus();
    hideAllSearchDropdowns();
    showNotification('search.historyCleared');
}

function renderSearchHistory() {
    searchHistoryList.innerHTML = '';
    
    if (searchHistory.length === 0) {
        const emptyElement = document.createElement('div');
        emptyElement.className = 'search-history-empty';
        setText(emptyElement, 'search.noHistory');
        searchHistoryList.appendChild(emptyElement);
        return;
    }
    
    searchHistory.forEach((term, index) => {
        const historyItem = document.createElement('div');
        historyItem.className = 'search-history-item';
        historyItem.dataset.term = term;
        historyItem.dataset.index = index;
        
        const iconElement = document.createElement('div');
        iconElement.className = 'search-history-item-icon';
        iconElement.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="11" cy="11" r="8"></circle>
                <path d="m21 21-4.35-4.35"></path>
            </svg>
        `;
        
        const textElement = document.createElement('div');
        textElement.className = 'search-history-item-text';
        textElement.textContent = term;
        
        const deleteButton = document.createElement('button');
        deleteButton.className = 'search-history-item-delete';
        setAttributeText(deleteButton, 'aria-label', 'search.deleteHistory', { name: term });
        deleteButton.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
        `;
        
        historyItem.addEventListener('mouseenter', function() {
            if (hideSearchHistoryTimeout) {
                clearTimeout(hideSearchHistoryTimeout);
                hideSearchHistoryTimeout = null;
            }
        });
        
        historyItem.appendChild(iconElement);
        historyItem.appendChild(textElement);
        historyItem.appendChild(deleteButton);
        
        searchHistoryList.appendChild(historyItem);
    });
}

function initSearchHistoryEvents() {
    searchHistoryList.addEventListener('click', function(e) {
        const historyItem = e.target.closest('.search-history-item');
        if (!historyItem) return;
        
        const term = historyItem.dataset.term;
        const index = parseInt(historyItem.dataset.index);
        
        if (e.target.closest('.search-history-item-text')) {
            e.preventDefault();
            
            if (hideSearchHistoryTimeout) {
                clearTimeout(hideSearchHistoryTimeout);
                hideSearchHistoryTimeout = null;
            }
            
            searchInput.value = term;
            performSearch();
            
            setTimeout(() => {
                renderSearchHistory();
                updateSearchDropdownMode();
            }, 100);
        } else if (e.target.closest('.search-history-item-delete')) {
            e.stopPropagation();
            searchHistory.splice(index, 1);
            localStorage.setItem('searchHistory', JSON.stringify(searchHistory));
            renderSearchHistory();
            setTimeout(() => searchInput.focus(), 0);
        }
    });
}
