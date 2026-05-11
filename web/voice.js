/**
 * HANDSFREE 语音识别引擎 v2。
 * 基于 Web Speech API，模式匹配 + 参数提取 + 输入确认。
 */

const VoiceEngine = (() => {

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    let recognition = null;
    let isListening = false;
    let onVoiceCommand = null;   // ({ cmd, params, transcript, confidence }) => void
    let onConfirmState = null;   // ({ pending, text }) => void  确认状态变化回调
    let pendingCommand = null;   // 等待确认的指令
    let confirmTimeoutId = null;
    const CONFIRM_TIMEOUT_MS = 10000;

    // ---- 模式匹配表（按顺序匹配，命中即停） ----
    const VOICE_PATTERNS = [
        // 动态文本输入（需确认）
        { regex: /^输入(.+)/,  handler: (m) => ({ cmd: 'TYPE_TEXT',  params: { text: m[1].trim() }, confirmable: true }) },
        { regex: /^键入(.+)/,  handler: (m) => ({ cmd: 'TYPE_TEXT',  params: { text: m[1].trim() }, confirmable: true }) },
        { regex: /^打字(.+)/,  handler: (m) => ({ cmd: 'TYPE_TEXT',  params: { text: m[1].trim() }, confirmable: true }) },
        // 打开应用
        { regex: /^打开(.+)/,  handler: (m) => ({ cmd: 'OPEN_APP',   params: { app: m[1].trim() } }) },
        { regex: /^启动(.+)/,  handler: (m) => ({ cmd: 'OPEN_APP',   params: { app: m[1].trim() } }) },
        { regex: /^运行(.+)/,  handler: (m) => ({ cmd: 'OPEN_APP',   params: { app: m[1].trim() } }) },
        // 系统控制
        { regex: /锁屏|锁定屏幕|锁定电脑/,                           handler: () => ({ cmd: 'SYSTEM_CMD', params: { action: 'lock' } }) },
        { regex: /静音|关闭声音/,                                    handler: () => ({ cmd: 'SYSTEM_CMD', params: { action: 'volume_mute' } }) },
        { regex: /取消静音|解除静音|打开声音/,                        handler: () => ({ cmd: 'SYSTEM_CMD', params: { action: 'volume_mute' } }) },
        { regex: /音量增加|增加音量|大声|声音大/,                     handler: () => ({ cmd: 'SYSTEM_CMD', params: { action: 'volume_up' } }) },
        { regex: /音量减小|减小音量|小声|声音小/,                     handler: () => ({ cmd: 'SYSTEM_CMD', params: { action: 'volume_down' } }) },
        // 键盘快捷键
        { regex: /^回车$|^确认$|^发送$/, handler: () => ({ cmd: 'KEY_PRESS', params: { keys: 'enter' } }) },
        { regex: /^保存$/,      handler: () => ({ cmd: 'KEY_PRESS', params: { keys: 'ctrl+s' } }) },
        { regex: /^复制$/,      handler: () => ({ cmd: 'KEY_PRESS', params: { keys: 'ctrl+c' } }) },
        { regex: /^粘贴$/,      handler: () => ({ cmd: 'KEY_PRESS', params: { keys: 'ctrl+v' } }) },
        { regex: /^撤销$/,      handler: () => ({ cmd: 'KEY_PRESS', params: { keys: 'ctrl+z' } }) },
        { regex: /^全选$/,      handler: () => ({ cmd: 'KEY_PRESS', params: { keys: 'ctrl+a' } }) },
        { regex: /截图|截屏/,   handler: () => ({ cmd: 'GET_SCREENSHOT' }) },
        { regex: /^取消$/,      handler: () => ({ cmd: 'KEY_PRESS', params: { keys: 'escape' } }) },
        { regex: /返回|退出/,   handler: () => ({ cmd: 'KEY_PRESS', params: { keys: 'escape' } }) },
        { regex: /切换窗口|换窗口|切换应用/,                          handler: () => ({ cmd: 'KEY_PRESS', params: { keys: 'alt+tab' } }) },
        { regex: /关闭窗口|关掉窗口|关闭$/,                           handler: () => ({ cmd: 'KEY_PRESS', params: { keys: 'alt+f4' } }) },
        // 固定文本模板（无需确认）
        { regex: /上报日报/, handler: () => ({ cmd: 'TYPE_TEXT', params: { text: '【上报-日报】' } }) },
        { regex: /上报周报/, handler: () => ({ cmd: 'TYPE_TEXT', params: { text: '【上报-周报】' } }) },
        { regex: /上报异常/, handler: () => ({ cmd: 'TYPE_TEXT', params: { text: '【上报-异常】' } }) },
        { regex: /上报完成/, handler: () => ({ cmd: 'TYPE_TEXT', params: { text: '【上报-完成】' } }) },
        { regex: /上报总结/, handler: () => ({ cmd: 'TYPE_TEXT', params: { text: '【上报-总结】' } }) },
        { regex: /分派个人/, handler: () => ({ cmd: 'TYPE_TEXT', params: { text: '【分派-个人】' } }) },
        { regex: /分派小组/, handler: () => ({ cmd: 'TYPE_TEXT', params: { text: '【分派-小组】' } }) },
        { regex: /分派部门/, handler: () => ({ cmd: 'TYPE_TEXT', params: { text: '【分派-部门】' } }) },
        { regex: /分派全员/, handler: () => ({ cmd: 'TYPE_TEXT', params: { text: '【分派-全员】' } }) },
        { regex: /分派紧急/, handler: () => ({ cmd: 'TYPE_TEXT', params: { text: '【分派-紧急】' } }) },
    ];

    // 确认/取消关键词（仅在有待确认指令时生效）
    const CONFIRM_KEYWORDS = /^(确认|发送|好的|可以|行|对|是|确定|嗯)/;
    const CANCEL_KEYWORDS  = /^(取消|不要|算了|不对|不是|别)/;

    // ---- 初始化 ----

    function init() {
        if (!SpeechRecognition) {
            console.warn('Web Speech API 不可用');
            return false;
        }
        if (recognition) return true;

        recognition = new SpeechRecognition();
        recognition.lang = 'zh-CN';
        recognition.continuous = false;
        recognition.interimResults = false;
        recognition.maxAlternatives = 3;

        recognition.onresult = (event) => {
            let best = '';
            let bestConf = 0;
            for (let i = 0; i < event.results.length; i++) {
                const result = event.results[i];
                if (result.isFinal) {
                    for (let j = 0; j < result.length; j++) {
                        if (result[j].confidence > bestConf) {
                            best = result[j].transcript;
                            bestConf = result[j].confidence;
                        }
                    }
                }
            }
            if (!best) return;

            // 1. 有待确认指令 → 先检查确认/取消
            if (pendingCommand) {
                const text = best.replace(/[，。！？、\s]/g, '');
                if (CONFIRM_KEYWORDS.test(text)) {
                    confirmPending();
                    return;
                }
                if (CANCEL_KEYWORDS.test(text)) {
                    cancelPending();
                    return;
                }
                // 不是确认/取消关键词，忽略（仍在等待确认）
                return;
            }

            // 2. 正常模式匹配
            if (onVoiceCommand) {
                const matched = matchCommand(best);
                if (matched) {
                    if (matched.confirmable) {
                        // 需要确认：暂存指令，通知 UI，不发送
                        setPending(matched);
                    } else {
                        onVoiceCommand({
                            ...matched,
                            transcript: best,
                            confidence: bestConf,
                        });
                    }
                } else {
                    onVoiceCommand({
                        cmd: null,
                        params: null,
                        transcript: best,
                        confidence: bestConf,
                    });
                }
            }

            // 自动重新开始监听
            if (isListening) {
                try { recognition.start(); } catch (e) { /* ignore */ }
            }
        };

        recognition.onerror = (event) => {
            if (event.error === 'not-allowed') {
                console.warn('麦克风权限被拒绝');
                stop();
            }
            if (event.error !== 'aborted' && isListening) {
                setTimeout(() => {
                    if (isListening) {
                        try { recognition.start(); } catch (e) { /* ignore */ }
                    }
                }, 500);
            }
        };

        recognition.onend = () => {
            if (isListening) {
                try { recognition.start(); } catch (e) { /* ignore */ }
            }
        };

        return true;
    }

    // ---- 模式匹配 ----

    function matchCommand(transcript) {
        const text = transcript.replace(/[，。！？、\s]/g, '');
        for (const { regex, handler } of VOICE_PATTERNS) {
            const match = text.match(regex);
            if (match) {
                return handler(match);
            }
        }
        return null;
    }

    // ---- 确认流程 ----

    function setPending(cmd) {
        pendingCommand = cmd;
        if (onConfirmState) onConfirmState({ pending: true, text: cmd.params.text });
        clearTimeout(confirmTimeoutId);
        confirmTimeoutId = setTimeout(() => {
            cancelPending();
        }, CONFIRM_TIMEOUT_MS);
    }

    function confirmPending() {
        const cmd = pendingCommand;
        clearPending();
        if (cmd && onVoiceCommand) {
            onVoiceCommand({
                cmd: cmd.cmd,
                params: cmd.params,
                transcript: '',
                confidence: 1,
                confirmed: true,
            });
        }
    }

    function cancelPending() {
        clearPending();
        if (onConfirmState) onConfirmState({ pending: false });
    }

    function clearPending() {
        pendingCommand = null;
        clearTimeout(confirmTimeoutId);
        confirmTimeoutId = null;
    }

    function hasPending() {
        return !!pendingCommand;
    }

    function getPendingText() {
        return pendingCommand ? pendingCommand.params.text : '';
    }

    // ---- 外部手动确认/取消 ----

    function userConfirm() {
        if (pendingCommand) confirmPending();
    }

    function userCancel() {
        if (pendingCommand) cancelPending();
    }

    // ---- 控制 ----

    function start() {
        if (!init()) return false;
        if (isListening) return true;
        isListening = true;
        try {
            recognition.start();
        } catch (e) {
            isListening = false;
            return false;
        }
        return true;
    }

    function stop() {
        isListening = false;
        clearPending();
        if (recognition) {
            try { recognition.stop(); } catch (e) { /* ignore */ }
        }
    }

    // ---- 公共 API ----

    function setCallback(fn) {
        onVoiceCommand = fn;
    }

    function setConfirmCallback(fn) {
        onConfirmState = fn;
    }

    function getState() {
        return { isListening, hasPending: !!pendingCommand, pendingText: getPendingText() };
    }

    function isSupported() {
        return !!SpeechRecognition;
    }

    return {
        init, start, stop,
        setCallback, setConfirmCallback, getState,
        matchCommand, isSupported,
        userConfirm, userCancel,
        hasPending, getPendingText,
        VOICE_PATTERNS,
    };
})();
