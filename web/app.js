/**
 * HANDSFREE 主应用逻辑。
 * WebSocket 通信 + MediaPipe 手势识别 + 直接指令映射。
 */

const HANDSFREE = (() => {

    // ---- DOM 元素 ----
    const $statusDot = document.getElementById('status-dot');
    const $statusText = document.getElementById('status-text');
    const $fpsDisplay = document.getElementById('fps-display');
    const $video = document.getElementById('video');
    const $canvas = document.getElementById('overlay');
    const $placeholder = document.getElementById('placeholder');
    const $gestureIcon = document.getElementById('gesture-icon');
    const $gestureLabel = document.getElementById('gesture-label');
    const $gestureAction = document.getElementById('gesture-action');
    const $serverAddr = document.getElementById('server-addr');
    const $btnConnect = document.getElementById('btn-connect');
    const $btnCamera = document.getElementById('btn-camera');
    const $btnScreenshot = document.getElementById('btn-screenshot');
    const $btnDiscover = document.getElementById('btn-auto-discover');
    const $btnVoice = document.getElementById('btn-voice');
    const $voiceResult = document.getElementById('voice-result');
    const $confirmBar = document.getElementById('confirm-bar');
    const $btnConfirmText = document.getElementById('btn-confirm-text');
    const $btnConfirmOk = document.getElementById('btn-confirm-ok');
    const $btnConfirmCancel = document.getElementById('btn-confirm-cancel');
    const $btnTestMode = document.getElementById('btn-test-mode');
    const $debugPanel = document.getElementById('debug-panel');
    const $eventLog = document.getElementById('event-log');

    // 通讯录面板 DOM
    const $contactsPanel = document.getElementById('contacts-panel');
    const $btnToggleContacts = document.getElementById('btn-toggle-contacts');
    const $contactsTabs = document.querySelectorAll('.contacts-tab');
    const $contactsList = document.getElementById('contacts-list');
    const $contactsNewName = document.getElementById('contacts-new-name');
    const $contactsNewChannel = document.getElementById('contacts-new-channel');
    const $contactsNewAddress = document.getElementById('contacts-new-address');
    const $btnContactsAdd = document.getElementById('btn-contacts-add');
    const $btnContactsExport = document.getElementById('btn-contacts-export');
    const $btnContactsImport = document.getElementById('btn-contacts-import');
    const $contactsImportFile = document.getElementById('contacts-import-file');
    let contactsActiveDir = 'up';

    // ---- 状态 ----
    let ws = null;
    let wsConnected = false;
    let cameraOn = false;
    let handLandmarker = null;
    let animationFrameId = null;
    let lastGesture = null;
    let testMode = false;
    let eventLog = [];
    let debugFrameCounter = 0;

    // 手势映射由 Hub 中枢路由层处理（hub.js）

    // 自动填充服务器地址
    if (location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
        $serverAddr.value = `${location.hostname}:${location.port || 9876}`;
    }

    // ---- WebSocket ----

    function connectWS() {
        const addr = $serverAddr.value.trim() || `${location.hostname}:9876`;
        const proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
        const url = `${proto}${addr}`;
        updateStatus('connecting', '连接中...');
        try {
            ws = new WebSocket(url);
        } catch (e) {
            updateStatus('disconnected', '地址无效');
            return;
        }
        ws.onopen = () => {
            wsConnected = true;
            updateStatus('connected', `已连接 ${addr}`);
            $btnConnect.textContent = '断开';
            $btnScreenshot.disabled = false;
        };
        ws.onclose = () => {
            wsConnected = false;
            updateStatus('disconnected', '连接断开');
            $btnConnect.textContent = '连接PC';
            $btnScreenshot.disabled = true;
        };
        ws.onerror = () => {
            updateStatus('disconnected', '连接失败');
        };
        ws.onmessage = (event) => {
            try {
                const resp = JSON.parse(event.data);
                if (resp.success) {
                    FeedbackEngine.playSound('success');
                    if (resp.data && resp.data.image_base64) {
                        FeedbackEngine.showScreenshot(resp.data.image_base64);
                        FeedbackEngine.showToast('截图完成', 'success');
                    } else {
                        FeedbackEngine.showToast(resp.message || '执行成功', 'success');
                    }
                } else {
                    FeedbackEngine.playSound('error');
                    FeedbackEngine.showToast(resp.message || '执行失败', 'error');
                }
            } catch (e) { /* ignore */ }
        };
    }

    function disconnectWS() {
        if (ws) ws.close();
        ws = null;
        wsConnected = false;
        updateStatus('disconnected', '未连接');
        $btnConnect.textContent = '连接PC';
        $btnScreenshot.disabled = true;
    }

    function sendCommand(cmdName, params = {}) {
        if (testMode) {
            FeedbackEngine.showToast(`🧪 测试模式: 未发送指令`, 'info');
            return;
        }
        if (!ws || !wsConnected) return;
        const msg = {
            cmd: cmdName,
            params: params,
            request_id: Math.random().toString(36).slice(2, 10),
            timestamp: new Date().toISOString(),
        };
        ws.send(JSON.stringify(msg));
    }

    // ---- 测试模式 ----

    function toggleTestMode() {
        testMode = !testMode;
        if (testMode) {
            $btnTestMode.textContent = '🧪 测试中';
            $btnTestMode.classList.add('active');
            document.body.classList.add('test-mode-active');
            FeedbackEngine.showToast('测试模式：手势识别正常，但不发送指令', 'info');
        } else {
            $btnTestMode.textContent = '🧪 测试';
            $btnTestMode.classList.remove('active');
            document.body.classList.remove('test-mode-active');
        }
    }

    // ---- 事件日志 ----

    function logGestureEvent(key, label) {
        const now = new Date();
        const time = now.toLocaleTimeString('zh-CN', { hour12: false });
        eventLog.unshift({ time, key, label });
        if (eventLog.length > 20) eventLog.pop();
        renderEventLog();
    }

    function renderEventLog() {
        if (eventLog.length === 0) {
            $eventLog.innerHTML = '<span class="log-empty">等待手势触发...</span>';
            return;
        }
        $eventLog.innerHTML = eventLog.map(e =>
            `<div class="log-entry">
                <span class="log-time">${e.time}</span>
                <span class="log-key">${e.key}</span>
                <span class="log-label">${e.label}</span>
            </div>`
        ).join('');
    }

    // ---- 摄像头 & MediaPipe ----

    async function toggleCamera() {
        if (cameraOn) {
            stopCamera();
            return;
        }
        try {
            await initMediaPipe();
            const stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: 'environment', width: 640, height: 480 }
            });
            $video.srcObject = stream;
            $video.onloadedmetadata = () => {
                $canvas.width = $video.videoWidth;
                $canvas.height = $video.videoHeight;
                $placeholder.style.display = 'none';
                $video.style.display = 'block';
                $canvas.style.display = 'block';
            };
            await $video.play();
            cameraOn = true;
            $btnCamera.textContent = '关闭摄像头';
            $btnCamera.classList.add('active');
            startDetection();
        } catch (err) {
            alert('摄像头启动失败: ' + err.message);
            console.error(err);
        }
    }

    function stopCamera() {
        cameraOn = false;
        if (animationFrameId) cancelAnimationFrame(animationFrameId);
        if ($video.srcObject) {
            $video.srcObject.getTracks().forEach(t => t.stop());
            $video.srcObject = null;
        }
        $video.style.display = 'none';
        $canvas.style.display = 'none';
        $placeholder.style.display = 'flex';
        $btnCamera.textContent = '开启摄像头';
        $btnCamera.classList.remove('active');
        $fpsDisplay.textContent = '-- fps';
        $gestureIcon.textContent = '--';
        $gestureLabel.textContent = '等待手势...';
        $gestureAction.textContent = '';
        if ($debugPanel) $debugPanel.innerHTML = '';
        if ($eventLog) $eventLog.innerHTML = '<span class="log-empty">等待手势触发...</span>';
        eventLog = [];
    }

    async function initMediaPipe() {
        if (handLandmarker) return;

        const { HandLandmarker, FilesetResolver } = await import('/mp/vision_bundle.mjs');

        const vision = await FilesetResolver.forVisionTasks('/mp/');

        const isSafari = /Safari/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent);
        const delegate = isSafari ? 'CPU' : 'GPU';

        handLandmarker = await HandLandmarker.createFromOptions(vision, {
            baseOptions: {
                modelAssetPath: '/mp/hand_landmarker.task',
                delegate: delegate,
            },
            runningMode: 'VIDEO',
            numHands: 1,
        });
    }

    // ---- 检测循环 ----

    let lastFrameTime = 0;
    let fpsCounter = 0;
    let fpsLastUpdate = 0;

    function startDetection() {
        GestureEngine.setCallback(onGestureStable);

        function detectLoop(timestamp) {
            if (!cameraOn) return;

            fpsCounter++;
            if (timestamp - fpsLastUpdate >= 1000) {
                const fps = Math.round(fpsCounter / ((timestamp - fpsLastUpdate) / 1000));
                $fpsDisplay.textContent = `${fps} fps`;
                fpsCounter = 0;
                fpsLastUpdate = timestamp;
            }

            if (handLandmarker && $video.readyState >= 2) {
                try {
                    const result = handLandmarker.detectForVideo($video, timestamp);
                    GestureEngine.processResult(result);

                    const ctx = $canvas.getContext('2d');
                    ctx.clearRect(0, 0, $canvas.width, $canvas.height);
                    const state = GestureEngine.getState();
                    if (state.landmarks) {
                        GestureEngine.drawLandmarks(ctx, state.landmarks, $canvas.width, $canvas.height);
                    }

                    if (state.direction || state.fingerCount > 0) {
                        $gestureIcon.textContent = state.directionName || '✋';
                        $gestureLabel.textContent = `${state.fingerCount}指 ${state.handedness ? '(' + state.handedness + ')' : ''}`;
                    }

                    // 每 5 帧更新调试面板
                    debugFrameCounter++;
                    if ($debugPanel && debugFrameCounter % 5 === 0) {
                        updateDebugPanel();
                    }
                } catch (e) {
                    // GPU delegate 在 iOS Safari 上可能崩溃，静默降级
                    console.warn('detectForVideo error:', e);
                }
            }

            animationFrameId = requestAnimationFrame(detectLoop);
        }
        animationFrameId = requestAnimationFrame(detectLoop);
    }

    // ---- 调试面板 ----

    function updateDebugPanel() {
        const info = GestureEngine.getDebugInfo();
        const fa = info.fingerAngles;
        const dr = info.directionRaw;

        const fingerNames = ['thumb', 'index', 'middle', 'ring', 'pinky'];
        const fingerLines = fingerNames.map(name => {
            const angle = fa[name];
            if (angle === undefined) return `<span class="db-item">${name}: --</span>`;
            const ext = (name === 'thumb' ? angle > 150 : angle > 160) ? '✓' : '✗';
            const cls = ext === '✓' ? 'db-green' : 'db-red';
            return `<span class="db-item ${cls}">${name}: ${Math.round(angle)}° ${ext}</span>`;
        }).join('');

        const dirName = GestureEngine.DIR_NAMES[GestureEngine.getState().direction] || '无';

        $debugPanel.innerHTML = `
            <div class="db-row">${fingerLines}</div>
            <div class="db-row db-dim">
                方向: ${dirName} | dx=${dr.dx.toFixed(3)} dy=${dr.dy.toFixed(3)} dist=${dr.dist.toFixed(3)}
                | key=${info.gestureKey} | 投票 ${info.voteProgress}/${info.voteThreshold}
            </div>`;
    }

    // ---- 手势 → 直接指令映射 ----

    function onGestureStable(gesture) {
        lastGesture = gesture;
        const { direction, directionName, fingerCount, fingerLabel } = gesture;

        $gestureIcon.textContent = directionName || '✊';
        $gestureLabel.textContent = fingerLabel;

        // 握拳（0指+无方向）→ 确认待确认意图
        if (direction === 0 && fingerCount === 0) {
            if (Hub.hasPending()) {
                Hub.confirmIntent();
            }
            $gestureAction.textContent = Hub.hasPending() ? '' : '✊ 无待确认意图';
            return;
        }

        // 回中（无方向但有手指）→ 取消待确认意图
        if (direction === 0 && fingerCount > 0 && Hub.hasPending()) {
            Hub.cancelIntent();
            $gestureAction.textContent = '已取消';
            return;
        }

        // 有方向 → 路由到手势分派
        if (direction > 0) {
            Hub.routeGesture(direction, fingerCount);
        }
    }

    // ---- 截图 ----

    function takeScreenshot() {
        sendCommand('GET_SCREENSHOT');
    }

    // ---- 语音识别 ----

    function toggleVoice() {
        if (VoiceEngine.getState().isListening) {
            VoiceEngine.stop();
            $btnVoice.textContent = '🎤 语音';
            $btnVoice.classList.remove('active');
            $voiceResult.textContent = '';
            $voiceResult.className = '';
            $confirmBar.style.display = 'none';
        } else {
            const ok = VoiceEngine.start();
            if (ok) {
                $btnVoice.textContent = '🎤 停止';
                $btnVoice.classList.add('active');
                $voiceResult.textContent = '正在听...';
                $voiceResult.className = '';
            } else {
                FeedbackEngine.showToast('语音不可用，请用 Chrome 并允许麦克风权限', 'error');
            }
        }
    }

    // ---- UI 辅助 ----

    function updateStatus(state, text) {
        $statusDot.className = 'dot ' + state;
        $statusText.textContent = text;
    }

    // ---- Hub 中枢路由设置 ----

    // ---- 事件绑定 ----

    $btnConnect.addEventListener('click', () => {
        if (wsConnected) disconnectWS();
        else connectWS();
    });

    $btnCamera.addEventListener('click', toggleCamera);
    $btnScreenshot.addEventListener('click', takeScreenshot);
    $btnVoice.addEventListener('click', toggleVoice);
    $btnConfirmOk.addEventListener('click', () => VoiceEngine.userConfirm());
    $btnConfirmCancel.addEventListener('click', () => VoiceEngine.userCancel());
    $btnTestMode.addEventListener('click', toggleTestMode);

    $btnDiscover.addEventListener('click', () => {
        $btnDiscover.textContent = '⏳';
        $serverAddr.placeholder = '扫描中...';
        setTimeout(() => {
            $serverAddr.value = `${location.hostname}:${location.port || 9876}`;
            $btnDiscover.textContent = '🔍';
            $serverAddr.placeholder = '192.168.x.x:9876';
        }, 1000);
    });

    // 语音回调 → 路由到 Hub
    VoiceEngine.setCallback((result) => {
        if (result.confirmed) {
            Hub.routeVoice(result.cmd, result.params);
            $voiceResult.textContent = `"${result.params.text}" → 已发送`;
            $voiceResult.className = 'recognized';
            FeedbackEngine.playSound('click');
            return;
        }
        if (result.cmd) {
            Hub.routeVoice(result.cmd, result.params);
            $voiceResult.textContent = `"${result.transcript}" → 已发送`;
            $voiceResult.className = 'recognized';
            FeedbackEngine.playSound('click');
        } else {
            $voiceResult.textContent = `"${result.transcript}" — 未匹配`;
            $voiceResult.className = 'unmatched';
        }
    });

    // 确认状态变化 → 更新 UI
    VoiceEngine.setConfirmCallback((state) => {
        if (state.pending) {
            $btnConfirmText.textContent = state.text;
            $confirmBar.style.display = 'flex';
            $voiceResult.textContent = `"${state.text}" — 请说「确认」或点击 ✓`;
            $voiceResult.className = 'recognized';
            FeedbackEngine.showToast(`将输入: ${state.text}`, 'info');
        } else {
            $confirmBar.style.display = 'none';
            $voiceResult.textContent = '';
            $voiceResult.className = '';
        }
    });

    // ---- Hub 中枢路由初始化 ----

    Hub.init();

    Hub.setCallbacks({
        onSendCommand: (cmd, params) => {
            if (!testMode) sendCommand(cmd, params);
            else FeedbackEngine.showToast(`测试模式: ${cmd} → ${JSON.stringify(params)}`, 'info');
        },
        onPreviewIntent: (intent) => {
            $gestureAction.textContent =
                `将${intent.directionName}: ${intent.target.name} (${intent.target.channel || '未设渠道'}) ✊确认`;
            $gestureAction.classList.add('pop');
            setTimeout(() => $gestureAction.classList.remove('pop'), 500);
        },
        onClearPreview: () => {
            $gestureAction.textContent = '';
        },
        onLogEvent: (key, label) => logGestureEvent(key, label),
    });

    // ---- 通讯录面板管理 ----

    function renderContactsList(dir) {
        const list = Contacts.getContacts(dir);
        if (list.length === 0) {
            $contactsList.innerHTML = '<div class="contacts-empty">暂无联系人，在下方添加</div>';
            return;
        }
        $contactsList.innerHTML = list.map((c, i) =>
            `<div class="contact-item">
                <span class="contact-item-name">${i + 1}. ${c.name}</span>
                <span class="contact-item-channel">${c.channel || '未设'}</span>
                <span class="contact-item-address">${c.address || ''}</span>
                <button class="contact-item-del" data-id="${c.id}" data-dir="${dir}">✕</button>
            </div>`
        ).join('');

        // 绑定删除按钮
        $contactsList.querySelectorAll('.contact-item-del').forEach(btn => {
            btn.addEventListener('click', () => {
                Contacts.removeContact(btn.dataset.dir, btn.dataset.id);
                renderContactsList(contactsActiveDir);
            });
        });
    }

    function switchContactsTab(dir) {
        contactsActiveDir = dir;
        $contactsTabs.forEach(t => t.classList.toggle('active', t.dataset.dir === dir));
        renderContactsList(dir);
    }

    // Tab 切换
    $contactsTabs.forEach(tab => {
        tab.addEventListener('click', () => switchContactsTab(tab.dataset.dir));
    });

    // 添加联系人
    $btnContactsAdd.addEventListener('click', () => {
        const name = $contactsNewName.value.trim();
        if (!name) { FeedbackEngine.showToast('请输入名称', 'error'); return; }
        Contacts.addContact(contactsActiveDir, {
            name: name,
            channel: $contactsNewChannel.value.trim(),
            address: $contactsNewAddress.value.trim(),
        });
        $contactsNewName.value = '';
        $contactsNewChannel.value = '';
        $contactsNewAddress.value = '';
        renderContactsList(contactsActiveDir);
        FeedbackEngine.showToast(`已添加: ${name}`, 'success');
    });

    // 导出/导入
    $btnContactsExport.addEventListener('click', () => {
        const json = Contacts.exportData();
        navigator.clipboard.writeText(json).then(() => {
            FeedbackEngine.showToast('通讯录已复制到剪贴板', 'success');
        }).catch(() => {
            FeedbackEngine.showToast('复制失败，请手动复制', 'error');
            // fallback: show in a prompt-alike
            const ta = document.createElement('textarea');
            ta.value = json;
            ta.style.position = 'fixed'; ta.style.top = '0'; ta.style.left = '-9999px';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            document.body.removeChild(ta);
        });
    });

    $btnContactsImport.addEventListener('click', () => $contactsImportFile.click());
    $contactsImportFile.addEventListener('change', () => {
        const file = $contactsImportFile.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            if (Contacts.importData(reader.result)) {
                renderContactsList(contactsActiveDir);
                FeedbackEngine.showToast('通讯录导入成功', 'success');
            } else {
                FeedbackEngine.showToast('导入失败：JSON 格式错误', 'error');
            }
        };
        reader.readAsText(file);
        $contactsImportFile.value = '';
    });

    // 面板开关
    $btnToggleContacts.addEventListener('click', () => {
        const visible = $contactsPanel.style.display !== 'none';
        $contactsPanel.style.display = visible ? 'none' : 'block';
        $btnToggleContacts.textContent = visible ? '📇' : '📇';
        if (!visible) {
            switchContactsTab(contactsActiveDir);
        }
    });

    // Contacts 数据变化时自动刷新当前列表
    Contacts.setChangeCallback(() => renderContactsList(contactsActiveDir));

    // ---- 初始化 ----

    FeedbackEngine.init();
    renderEventLog();

    return { connectWS, disconnectWS, sendCommand, toggleCamera, stopCamera };
})();
