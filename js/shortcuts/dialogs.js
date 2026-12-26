import { setText, t, onLanguageChange } from '../i18n/index.js';
import { findShortcutLocation } from './data.js';

const NEW_FOLDER = '__new_folder__';

export function populateShortcutDestinations(select, items, selectedId = null, allowCreate = false) {
    const home = document.createElement('option');
    home.value = '';
    setText(home, 'folders.home');
    const options = items.filter(item => item.type === 'folder').map(folder => {
        const option = document.createElement('option');
        option.value = folder.id;
        option.textContent = folder.name;
        return option;
    });
    if (allowCreate) {
        const create = document.createElement('option');
        create.value = NEW_FOLDER;
        setText(create, 'folders.createAndMove');
        options.push(create);
    }
    select.replaceChildren(home, ...options);
    select.value = selectedId || '';
}

export function createShortcutDialogs({ getItems, onAdd, onSaveFolder, onMove, restoreFocus }) {
    const addButton = document.getElementById('addShortcutBtn');
    const addMenu = document.getElementById('shortcutAddMenu');
    const folderModal = document.getElementById('folderModal');
    const folderForm = document.getElementById('folderForm');
    const folderName = document.getElementById('folderName');
    const moveModal = document.getElementById('moveShortcutModal');
    const moveForm = document.getElementById('moveShortcutForm');
    const destination = document.getElementById('moveShortcutDestination');
    const newFolderGroup = document.getElementById('moveShortcutNewFolder');
    const newFolderName = document.getElementById('moveShortcutFolderName');
    let folderId = null;
    let movingId = null;
    let returnTarget = null;

    function closeMenu(focus = false) {
        addMenu.hidden = true;
        addButton.setAttribute('aria-expanded', 'false');
        if (focus) addButton.focus({ preventScroll: true });
    }

    function showModal(modal, focus, trigger) {
        closeMenu();
        returnTarget = trigger || addButton;
        modal.inert = false;
        modal.setAttribute('aria-hidden', 'false');
        modal.classList.add('active');
        focus.focus({ preventScroll: true });
    }

    function closeModal(modal) {
        modal.classList.remove('active');
        restoreFocus(returnTarget);
        modal.inert = true;
        modal.setAttribute('aria-hidden', 'true');
        modal.querySelector('form').reset();
        folderName.setCustomValidity('');
        newFolderName.setCustomValidity('');
    }

    function openFolder(id = null, trigger = addButton) {
        const folder = id && getItems().find(item => item.id === id && item.type === 'folder');
        if (id && !folder) return;
        folderId = id;
        folderForm.reset();
        folderName.setCustomValidity('');
        folderName.value = folder?.name || '';
        setText(document.getElementById('folderModalTitle'), id ? 'folders.rename' : 'folders.create');
        showModal(folderModal, folderName, trigger);
    }

    function openMove(id, trigger) {
        const items = getItems();
        const location = findShortcutLocation(items, id);
        if (!location) return;
        movingId = id;
        moveForm.reset();
        document.getElementById('moveShortcutName').textContent = location.item.name;
        populateShortcutDestinations(destination, items, location.folderId, true);
        updateNewFolder();
        showModal(moveModal, destination, trigger);
    }

    function updateNewFolder() {
        const creating = destination.value === NEW_FOLDER;
        newFolderGroup.hidden = !creating;
        newFolderName.required = creating;
        newFolderName.disabled = !creating;
        newFolderName.setCustomValidity('');
    }

    function validName(input) {
        input.setCustomValidity(input.value.trim() ? '' : t('folders.nameRequired'));
        return input.reportValidity();
    }

    folderForm.addEventListener('submit', event => {
        event.preventDefault();
        if (validName(folderName) && onSaveFolder(folderId, folderName.value.trim())) closeModal(folderModal);
    });
    moveForm.addEventListener('submit', event => {
        event.preventDefault();
        const creating = destination.value === NEW_FOLDER;
        if (creating && !validName(newFolderName)) return;
        if (onMove(movingId, creating ? null : destination.value || null, creating ? newFolderName.value.trim() : null)) {
            closeModal(moveModal);
        }
    });
    destination.addEventListener('change', () => {
        updateNewFolder();
        if (!newFolderGroup.hidden) newFolderName.focus();
    });
    [folderName, newFolderName].forEach(input => input.addEventListener('input', () => input.setCustomValidity('')));
    onLanguageChange(() => {
        [folderName, newFolderName].forEach(input => {
            if (input.validity.customError) input.setCustomValidity(t('folders.nameRequired'));
        });
    });

    for (const [modal, closeSelector] of [[folderModal, '[data-close-folder-modal]'], [moveModal, '[data-close-move-modal]']]) {
        modal.querySelectorAll(closeSelector).forEach(button => button.addEventListener('click', () => closeModal(modal)));
        modal.querySelector('.modal-backdrop').addEventListener('click', () => closeModal(modal));
        modal.addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                event.preventDefault();
                closeModal(modal);
            } else if (event.key === 'Tab') {
                const controls = [...modal.querySelectorAll('button, input, select')].filter(element => !element.disabled && element.getClientRects().length);
                const first = controls[0];
                const last = controls.at(-1);
                if (event.shiftKey && document.activeElement === first) {
                    event.preventDefault();
                    last.focus();
                } else if (!event.shiftKey && document.activeElement === last) {
                    event.preventDefault();
                    first.focus();
                }
            }
        });
    }

    addButton.addEventListener('click', () => {
        if (!addMenu.hidden) return closeMenu();
        addMenu.hidden = false;
        addButton.setAttribute('aria-expanded', 'true');
        addMenu.querySelector('button').focus();
    });
    document.getElementById('addShortcutMenuItem').addEventListener('click', () => {
        closeMenu();
        onAdd();
    });
    document.getElementById('createFolderBtn').addEventListener('click', () => openFolder());
    addMenu.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            event.preventDefault();
            closeMenu(true);
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const buttons = [...addMenu.querySelectorAll('button')];
            const offset = event.key === 'ArrowDown' ? 1 : -1;
            buttons[(buttons.indexOf(document.activeElement) + offset + buttons.length) % buttons.length].focus();
        } else if (event.key === 'Tab') closeMenu();
    });
    document.addEventListener('pointerdown', event => {
        if (!addMenu.hidden && !event.target.closest('.shortcut-add-anchor')) closeMenu();
    });

    return { openFolder, openMove, closeMenu };
}
