export function ensureShortcutIds(items, createId = () => crypto.randomUUID()) {
    const usedIds = new Set();

    // 全树共用标识集合，保证跨目录标识唯一。
    const normalizeItems = list => list.filter(item => item && typeof item.name === 'string'
        && (item.type === 'folder' ? Array.isArray(item.children) : typeof item.url === 'string'))
        .map(item => {
            let id = typeof item.id === 'string' ? item.id.trim() : '';
            while (!id || usedIds.has(id)) {
                id = createId();
            }
            usedIds.add(id);
            if (item.type === 'folder') {
                return { ...item, id, type: 'folder', children: normalizeItems(item.children) };
            }
            return { ...item, id };
        });

    return normalizeItems(items);
}

// 拒绝过期或重复顺序，避免覆盖增删结果。
export function orderShortcuts(items, ids) {
    if (items.length !== ids.length || new Set(ids).size !== ids.length) {
        return null;
    }

    const byId = new Map(items.map(item => [item.id, item]));
    if (byId.size !== items.length || ids.some(id => !byId.has(id))) {
        return null;
    }
    return ids.map(id => byId.get(id));
}

export function getDirectoryItems(items, folderId = null) {
    return folderId ? items.find(item => item.id === folderId && item.type === 'folder')?.children : items;
}

export function replaceDirectoryItems(items, folderId, children) {
    return folderId ? items.map(item => item.id === folderId ? { ...item, children } : item) : children;
}

export function flattenShortcuts(items) {
    return items.flatMap(item => item.type === 'folder' ? flattenShortcuts(item.children) : [item]);
}

export function findShortcutLocation(items, id) {
    const rootItem = items.find(item => item.id === id && item.type !== 'folder');
    if (rootItem) return { item: rootItem, folderId: null };
    for (const folder of items.filter(item => item.type === 'folder')) {
        const item = folder.children.find(child => child.id === id && child.type !== 'folder');
        if (item) return { item, folderId: folder.id };
    }
    return null;
}

export function removeShortcut(items, id) {
    const location = findShortcutLocation(items, id);
    if (!location) return null;
    return replaceDirectoryItems(items, location.folderId,
        getDirectoryItems(items, location.folderId).filter(item => item.id !== id));
}

export function moveShortcut(items, id, folderId = null) {
    const location = findShortcutLocation(items, id);
    if (!location || location.folderId === folderId || !getDirectoryItems(items, folderId)) return null;
    const next = removeShortcut(items, id);
    return replaceDirectoryItems(next, folderId, [...getDirectoryItems(next, folderId), location.item]);
}

export function updateShortcut(items, id, changes, folderId = null) {
    const location = findShortcutLocation(items, id);
    if (!location || !getDirectoryItems(items, folderId)) return null;
    const next = location.folderId === folderId ? items : moveShortcut(items, id, folderId);
    return replaceDirectoryItems(next, folderId,
        getDirectoryItems(next, folderId).map(item => item.id === id ? { ...item, ...changes, id } : item));
}

export function dissolveShortcutFolder(items, id) {
    const folder = items.find(item => item.id === id && item.type === 'folder');
    return folder ? items.flatMap(item => item.id === id ? item.children : [item]) : null;
}
