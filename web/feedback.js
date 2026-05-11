/**
 * HANDSFREE 反馈模块。
 * 命令执行结果的视觉+听觉反馈：Toast 提示、截图弹窗、合成音效。
 */

const FeedbackEngine = (() => {

    let audioCtx = null;
    let $toastContainer = null;
    let $screenshotModal = null;
    let $screenshotImg = null;

    // ---- 初始化 ----

    function init() {
        // 创建 Toast 容器
        $toastContainer = document.getElementById('toast-container');
        if (!$toastContainer) {
            $toastContainer = document.createElement('div');
            $toastContainer.id = 'toast-container';
            document.body.appendChild($toastContainer);
        }

        // 创建截图弹窗
        $screenshotModal = document.getElementById('screenshot-modal');
        if (!$screenshotModal) {
            $screenshotModal = document.createElement('div');
            $screenshotModal.id = 'screenshot-modal';
            $screenshotModal.innerHTML = '<img id="screenshot-img" alt="截图">';
            $screenshotModal.addEventListener('click', hideScreenshot);
            document.body.appendChild($screenshotModal);
        }
        $screenshotImg = document.getElementById('screenshot-img');

        // 初始化音频上下文（需要用户交互后才能创建）
        try {
            audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        } catch (e) {
            console.warn('Web Audio API 不可用');
        }
    }

    // ---- Toast 提示 ----

    function showToast(message, type = 'info') {
        if (!$toastContainer) init();

        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;
        toast.textContent = message;

        $toastContainer.appendChild(toast);

        // 触发动画
        requestAnimationFrame(() => {
            toast.classList.add('toast-visible');
        });

        // 2.5 秒后自动消失
        setTimeout(() => {
            toast.classList.remove('toast-visible');
            toast.addEventListener('transitionend', () => {
                if (toast.parentNode) toast.parentNode.removeChild(toast);
            });
        }, 2500);
    }

    // ---- 截图弹窗 ----

    function showScreenshot(base64) {
        if (!$screenshotModal) init();
        if (!$screenshotImg) return;

        $screenshotImg.src = `data:image/png;base64,${base64}`;
        $screenshotModal.classList.add('visible');
    }

    function hideScreenshot() {
        if ($screenshotModal) {
            $screenshotModal.classList.remove('visible');
        }
    }

    // ---- 合成音效 ----

    function playSound(type = 'success') {
        if (!audioCtx) {
            // 尝试延迟初始化
            try {
                audioCtx = new (window.AudioContext || window.webkitAudioContext)();
            } catch (e) {
                return;
            }
        }

        // 恢复被浏览器挂起的 AudioContext
        if (audioCtx.state === 'suspended') {
            audioCtx.resume();
        }

        const now = audioCtx.currentTime;

        if (type === 'success') {
            // 两声短促高频音 (800Hz, 1000Hz)
            playTone(800, now, 0.08);
            playTone(1000, now + 0.1, 0.08);
        } else if (type === 'error') {
            // 一声低频音 (200Hz)
            playTone(200, now, 0.25);
        } else if (type === 'click') {
            // 短促点击音
            playTone(600, now, 0.04);
        } else if (type === 'mode-enter') {
            // 模式进入: 上升音阶
            playTone(400, now, 0.06);
            playTone(600, now + 0.07, 0.06);
            playTone(800, now + 0.14, 0.08);
        }
    }

    function playTone(freq, startTime, duration) {
        if (!audioCtx) return;
        try {
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.type = 'sine';
            osc.frequency.value = freq;
            gain.gain.setValueAtTime(0.3, startTime);
            gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);
            osc.connect(gain);
            gain.connect(audioCtx.destination);
            osc.start(startTime);
            osc.stop(startTime + duration);
        } catch (e) { /* ignore */ }
    }

    return {
        init,
        showToast,
        showScreenshot,
        hideScreenshot,
        playSound,
    };
})();
