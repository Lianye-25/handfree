/**
 * HANDSFREE 通讯录管理模块。
 * 管理四向通讯录（↑上级 / ↓下属 / ←Agent / →Agent），存储于 localStorage。
 */

const Contacts = (() => {

    const STORAGE_KEY = 'handsfree_contacts';

    // 方向 → 中文标签
    const DIR_LABELS = {
        up: '上级',
        down: '下属',
        left: 'Agent(执行)',
        right: 'Agent(处理)',
    };

    // { up: [], down: [], left: [], right: [] }
    let contactList = { up: [], down: [], left: [], right: [] };

    let onChangeCallback = null;  // 数据变化时通知 UI 刷新

    // ---- 初始化 ----

    function init() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                const data = JSON.parse(raw);
                contactList = { up: [], down: [], left: [], right: [], ...data };
            }
        } catch (e) {
            contactList = { up: [], down: [], left: [], right: [] };
        }
    }

    function save() {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(contactList));
        if (onChangeCallback) onChangeCallback(contactList);
    }

    function setChangeCallback(fn) {
        onChangeCallback = fn;
    }

    // ---- 查询 ----

    function getContacts(direction) {
        return contactList[direction] || [];
    }

    function getTarget(direction, fingerCount) {
        const list = contactList[direction] || [];
        if (fingerCount < 1 || fingerCount > list.length) return null;
        return list[fingerCount - 1];  // 1-indexed
    }

    function getCount(direction) {
        return (contactList[direction] || []).length;
    }

    function getAllCounts() {
        return {
            up: contactList.up.length,
            down: contactList.down.length,
            left: contactList.left.length,
            right: contactList.right.length,
        };
    }

    // ---- 增删改 ----

    function addContact(direction, info) {
        const item = {
            id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
            name: info.name || '',
            channel: info.channel || '',
            address: info.address || '',
        };
        contactList[direction].push(item);
        save();
        return item;
    }

    function updateContact(direction, id, info) {
        const list = contactList[direction];
        const idx = list.findIndex(c => c.id === id);
        if (idx === -1) return false;
        if (info.name !== undefined) list[idx].name = info.name;
        if (info.channel !== undefined) list[idx].channel = info.channel;
        if (info.address !== undefined) list[idx].address = info.address;
        save();
        return true;
    }

    function removeContact(direction, id) {
        const list = contactList[direction];
        const idx = list.findIndex(c => c.id === id);
        if (idx === -1) return false;
        list.splice(idx, 1);
        save();
        return true;
    }

    function moveContact(direction, id, newIndex) {
        const list = contactList[direction];
        const idx = list.findIndex(c => c.id === id);
        if (idx === -1 || newIndex < 0 || newIndex >= list.length) return false;
        const [item] = list.splice(idx, 1);
        list.splice(newIndex, 0, item);
        save();
        return true;
    }

    // ---- 导出 ----

    function exportData() {
        return JSON.stringify(contactList, null, 2);
    }

    function importData(json) {
        try {
            const data = JSON.parse(json);
            contactList = { up: [], down: [], left: [], right: [], ...data };
            save();
            return true;
        } catch (e) {
            return false;
        }
    }

    return {
        init, save,
        getContacts, getTarget, getCount, getAllCounts,
        addContact, updateContact, removeContact, moveContact,
        setChangeCallback,
        exportData, importData,
        DIR_LABELS,
    };
})();
