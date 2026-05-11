/**
 * HANDSFREE Comm Hub — 中枢路由层。
 * 接收手势/语音结果 → 查通讯录 → 预览意图 → 等待确认 → 组装指令 → 发出。
 */

const Hub = (() => {

    const DIR_NAMES = { 1: '↑ 汇报', 2: '↓ 委派', 3: '← 存档', 4: '→ Agent' };
    const DIR_KEYS = { 1: 'up', 2: 'down', 3: 'left', 4: 'right' };

    let pendingIntent = null;        // 当前等待确认的意图
    let autoCancelTimer = null;
    const AUTO_CANCEL_MS = 8000;     // 8秒无确认自动取消

    // 回调（由 app.js 注册）
    let onSendCommand = null;        // 发送指令到 PC: (cmd, params) => void
    let onPreviewIntent = null;      // 显示意图预览: (intent) => void
    let onClearPreview = null;       // 清除预览: () => void
    let onLogEvent = null;           // 记录事件: (key, label) => void

    // ---- 初始化 ----

    function init() {
        Contacts.init();
    }

    // ---- 回调注册 ----

    function setCallbacks(callbacks) {
        onSendCommand = callbacks.onSendCommand || null;
        onPreviewIntent = callbacks.onPreviewIntent || null;
        onClearPreview = callbacks.onClearPreview || null;
        onLogEvent = callbacks.onLogEvent || null;
    }

    // ---- 手势路由 ----

    function routeGesture(direction, fingerCount) {
        if (pendingIntent) {
            // 已有待确认意图，新的方向手势会覆盖旧意图
            cancelIntent();
        }

        const dirKey = DIR_KEYS[direction];
        if (!dirKey) return;  // 无方向，忽略（握拳由 confirmIntent 处理）

        const target = Contacts.getTarget(dirKey, fingerCount);

        if (!target) {
            const total = Contacts.getCount(dirKey);
            if (total === 0) {
                showToastIfAvailable(`「${DIR_NAMES[direction]}」方向无联系人，请先在通讯录中添加`, 'info');
            } else {
                showToastIfAvailable(`「${DIR_NAMES[direction]}」方向仅有 ${total} 人，手指数量 ${fingerCount} 超出范围`, 'info');
            }
            return;
        }

        // 获取待发内容
        const contentEl = document.getElementById('pending-content');
        const content = contentEl ? contentEl.value.trim() : '';

        // 创建待确认意图
        pendingIntent = {
            direction: direction,
            directionName: DIR_NAMES[direction],
            dirKey: dirKey,
            fingerCount: fingerCount,
            target: target,
            content: content || '(无内容)',
            timestamp: Date.now(),
        };

        // 显示预览
        if (onPreviewIntent) onPreviewIntent(pendingIntent);

        // 自动取消计时
        clearTimeout(autoCancelTimer);
        autoCancelTimer = setTimeout(() => {
            if (pendingIntent) {
                showToastIfAvailable('确认超时，已取消', 'info');
                cancelIntent();
            }
        }, AUTO_CANCEL_MS);
    }

    // ---- 确认意图 ----

    function confirmIntent() {
        if (!pendingIntent) return;

        const intent = pendingIntent;
        clearPending();

        // 组装指令
        const label = `${intent.directionName} → ${intent.target.name} (${intent.target.channel})`;
        if (onLogEvent) onLogEvent(`${intent.direction}_${intent.fingerCount}`, label);

        // 组装要发送的内容
        const text = `【${intent.directionName} → ${intent.target.name}(${intent.target.channel})】\n${intent.content}`;

        if (onSendCommand) {
            onSendCommand('TYPE_TEXT', { text: text });
        }

        if (onClearPreview) onClearPreview();

        FeedbackEngine.showToast(
            `已发送: ${intent.directionName} → ${intent.target.name}`,
            'success'
        );
        FeedbackEngine.playSound('success');
    }

    // ---- 取消意图 ----

    function cancelIntent() {
        clearPending();
        if (onClearPreview) onClearPreview();
    }

    function clearPending() {
        pendingIntent = null;
        clearTimeout(autoCancelTimer);
        autoCancelTimer = null;
    }

    // ---- 语音路由 ----

    function routeVoice(cmd, params) {
        // 语音指令直接发送，不需要确认（语音本身已有确认流程）
        if (onLogEvent) onLogEvent(`voice_${cmd}`, `语音: ${cmd}`);
        if (onSendCommand) onSendCommand(cmd, params);
    }

    // ---- 辅助 ----

    function showToastIfAvailable(msg, type) {
        if (typeof FeedbackEngine !== 'undefined' && FeedbackEngine.showToast) {
            FeedbackEngine.showToast(msg, type);
        }
    }

    function getPendingIntent() {
        return pendingIntent;
    }

    function hasPending() {
        return !!pendingIntent;
    }

    return {
        init,
        setCallbacks,
        routeGesture,
        routeVoice,
        confirmIntent,
        cancelIntent,
        getPendingIntent,
        hasPending,
    };
})();
