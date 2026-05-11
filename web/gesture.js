/**
 * HANDSFREE 手势识别引擎。
 * 基于 MediaPipe HandLandmarker 的 21 个手部关键点，
 * 识别方向手势（↑↓←→）和手指数量（角度法）。
 */

const GestureEngine = (() => {

    // ---- 手部关键点索引 ----
    const WRIST = 0;
    const THUMB_TIP = 4, THUMB_IP = 3, THUMB_MCP = 2;
    const INDEX_TIP = 8, INDEX_PIP = 6, INDEX_MCP = 5;
    const MIDDLE_TIP = 12, MIDDLE_PIP = 10, MIDDLE_MCP = 9;
    const RING_TIP = 16, RING_PIP = 14, RING_MCP = 13;
    const PINKY_TIP = 20, PINKY_PIP = 18, PINKY_MCP = 17;

    // ---- 方向定义 ----
    const DIR_NONE = 0;
    const DIR_UP = 1;
    const DIR_DOWN = 2;
    const DIR_LEFT = 3;
    const DIR_RIGHT = 4;

    const DIR_NAMES = { 0: '', 1: '↑', 2: '↓', 3: '←', 4: '→' };

    // ---- 手指伸直角度阈值 ----
    const EXTEND_THRESHOLD = 160;  // 四指 MCP→PIP→TIP 夹角阈值
    const THUMB_EXTEND_THRESHOLD = 150;  // 拇指阈值稍低

    // ---- 状态 ----
    let currentDirection = DIR_NONE;
    let currentFingerCount = 0;
    let currentHandedness = '';
    let landmarks = null;
    let fingerAngles = {};    // { thumb: 162, index: 168, middle: 115, ... }
    let directionRaw = { dx: 0, dy: 0, dist: 0 };

    // 防抖：连续 N 帧相同手势才触发
    let gestureVotes = {};
    const VOTE_THRESHOLD = 15;
    let lastTriggerTime = 0;
    const COOLDOWN = 1500;
    let gestureReleased = true;

    /** 已识别的稳定手势回调 */
    let onGestureStable = null;

    // ---- 工具函数 ----

    function calcAngle(a, b, c) {
        // 计算 ∠ABC (B 为顶点)，返回角度（度）
        const v1 = { x: a.x - b.x, y: a.y - b.y, z: (a.z || 0) - (b.z || 0) };
        const v2 = { x: c.x - b.x, y: c.y - b.y, z: (c.z || 0) - (b.z || 0) };
        const dot = v1.x * v2.x + v1.y * v2.y + v1.z * v2.z;
        const mag1 = Math.sqrt(v1.x ** 2 + v1.y ** 2 + v1.z ** 2);
        const mag2 = Math.sqrt(v2.x ** 2 + v2.y ** 2 + v2.z ** 2);
        if (mag1 < 0.001 || mag2 < 0.001) return 0;
        return Math.acos(Math.max(-1, Math.min(1, dot / (mag1 * mag2)))) * 180 / Math.PI;
    }

    // ---- 公共 API ----

    function setCallback(fn) {
        onGestureStable = fn;
    }

    function getState() {
        return {
            direction: currentDirection,
            directionName: DIR_NAMES[currentDirection],
            fingerCount: currentFingerCount,
            handedness: currentHandedness,
            landmarks: landmarks,
        };
    }

    function getDebugInfo() {
        const key = `${currentDirection}_${currentFingerCount}`;
        return {
            fingerAngles: { ...fingerAngles },
            directionRaw: { ...directionRaw },
            gestureKey: key,
            voteProgress: gestureVotes[key] || 0,
            voteThreshold: VOTE_THRESHOLD,
        };
    }

    function processResult(result) {
        if (!result.landmarks || result.landmarks.length === 0) {
            currentDirection = DIR_NONE;
            currentFingerCount = 0;
            landmarks = null;
            fingerAngles = {};
            directionRaw = { dx: 0, dy: 0, dist: 0 };
            gestureReleased = true;  // 手离开画面，允许下次触发
            return;
        }

        const lm = result.landmarks[0];
        landmarks = lm;

        if (result.handednesses && result.handednesses.length > 0) {
            const cat = result.handednesses[0][0];
            currentHandedness = cat ? cat.categoryName : '';
        }

        const dir = detectDirection(lm);
        const count = countFingers(lm);

        currentDirection = dir;
        currentFingerCount = count;

        // 手势回中（无方向或无手指）→ 释放，允许再次触发
        if (dir === DIR_NONE || count === 0) {
            gestureReleased = true;
        }

        // 防抖投票
        const key = `${dir}_${count}`;
        gestureVotes[key] = (gestureVotes[key] || 0) + 1;

        for (const k in gestureVotes) {
            if (k !== key) gestureVotes[k] = Math.max(0, gestureVotes[k] - 1);
        }

        if (gestureVotes[key] >= VOTE_THRESHOLD && gestureReleased) {
            const now = Date.now();
            if (now - lastTriggerTime > COOLDOWN) {
                lastTriggerTime = now;
                gestureReleased = false;
                gestureVotes[key] = 0;
                if (onGestureStable) {
                    onGestureStable({
                        direction: dir,
                        directionName: DIR_NAMES[dir],
                        fingerCount: count,
                        fingerLabel: fingerLabel(count),
                    });
                }
            }
        }
    }

    // ---- 方向检测 ----

    function detectDirection(lm) {
        const dx = lm[MIDDLE_TIP].x - lm[WRIST].x;
        const dy = lm[MIDDLE_TIP].y - lm[WRIST].y;

        const dist = Math.sqrt(dx * dx + dy * dy);
        directionRaw = { dx, dy, dist };

        if (dist < 0.15) return DIR_NONE;

        const absX = Math.abs(dx);
        const absY = Math.abs(dy);

        if (absY > absX * 1.2) {
            return dy < 0 ? DIR_UP : DIR_DOWN;
        } else if (absX > absY * 1.2) {
            return dx < 0 ? DIR_RIGHT : DIR_LEFT;
        }
        return DIR_NONE;
    }

    // ---- 手指数量检测（角度法） ----

    function countFingers(lm) {
        let count = 0;
        const angles = {};

        // 拇指：MCP(2)→IP(3)→TIP(4)
        const thumbAngle = calcAngle(lm[THUMB_MCP], lm[THUMB_IP], lm[THUMB_TIP]);
        angles['thumb'] = thumbAngle;
        if (thumbAngle > THUMB_EXTEND_THRESHOLD) count++;

        // 其余四指：MCP→PIP→TIP
        const fingers = [
            ['index',  INDEX_MCP,  INDEX_PIP,  INDEX_TIP],
            ['middle', MIDDLE_MCP, MIDDLE_PIP, MIDDLE_TIP],
            ['ring',   RING_MCP,   RING_PIP,   RING_TIP],
            ['pinky',  PINKY_MCP,  PINKY_PIP,  PINKY_TIP],
        ];
        for (const [name, mcp, pip, tip] of fingers) {
            const angle = calcAngle(lm[mcp], lm[pip], lm[tip]);
            angles[name] = angle;
            if (angle > EXTEND_THRESHOLD) count++;
        }

        fingerAngles = angles;
        return count;
    }

    // ---- 标签 ----

    function fingerLabel(count) {
        const labels = { 0: '✊握拳', 1: '1指', 2: '2指', 3: '3指', 4: '4指', 5: '5指' };
        return labels[count] || `${count}指`;
    }

    function isExtended(angle, isThumb) {
        const threshold = isThumb ? THUMB_EXTEND_THRESHOLD : EXTEND_THRESHOLD;
        return angle > threshold;
    }

    // ---- 手指连线定义（每段属于哪个手指） ----

    const FINGER_SEGMENTS = [
        { joints: [0, 1, 2, 3, 4], name: 'thumb', mcp: THUMB_MCP, pip: THUMB_IP, tip: THUMB_TIP },
        { joints: [0, 5, 6, 7, 8], name: 'index', mcp: INDEX_MCP, pip: INDEX_PIP, tip: INDEX_TIP },
        { joints: [5, 9, 13, 17, 0], name: 'palm', mcp: -1, pip: -1, tip: -1 },  // 手掌线，不判断
        { joints: [0, 9, 10, 11, 12], name: 'middle', mcp: MIDDLE_MCP, pip: MIDDLE_PIP, tip: MIDDLE_TIP },
        { joints: [0, 13, 14, 15, 16], name: 'ring', mcp: RING_MCP, pip: RING_PIP, tip: RING_TIP },
        { joints: [0, 17, 18, 19, 20], name: 'pinky', mcp: PINKY_MCP, pip: PINKY_PIP, tip: PINKY_TIP },
    ];

    // ---- 画线 ----

    function drawLandmarks(ctx, lm, canvasW, canvasH) {
        if (!lm) return;

        // 确定每根手指的伸直状态
        const extStatus = {};
        for (const seg of FINGER_SEGMENTS) {
            if (seg.name === 'palm') continue;
            const angle = fingerAngles[seg.name] || 0;
            const thumb = seg.name === 'thumb';
            extStatus[seg.name] = angle > (thumb ? THUMB_EXTEND_THRESHOLD : EXTEND_THRESHOLD);
        }

        // 绘制手指连线（按伸直/弯曲分色）
        for (const seg of FINGER_SEGMENTS) {
            if (seg.name === 'palm') {
                ctx.strokeStyle = '#555';
                ctx.lineWidth = 1;
            } else {
                const ext = extStatus[seg.name];
                ctx.strokeStyle = ext ? '#00ff44' : '#ff3333';
                ctx.lineWidth = ext ? 3 : 2;
            }
            ctx.beginPath();
            for (let i = 0; i < seg.joints.length - 1; i++) {
                const a = seg.joints[i];
                const b = seg.joints[i + 1];
                ctx.moveTo(lm[a].x * canvasW, lm[a].y * canvasH);
                ctx.lineTo(lm[b].x * canvasW, lm[b].y * canvasH);
            }
            ctx.stroke();
        }

        // 绘制关键点
        for (let i = 0; i < lm.length; i++) {
            const x = lm[i].x * canvasW;
            const y = lm[i].y * canvasH;
            ctx.beginPath();

            let radius = 3;
            let color = '#00ccff';

            if ([THUMB_TIP, INDEX_TIP, MIDDLE_TIP, RING_TIP, PINKY_TIP].includes(i)) {
                radius = 5;
                // 找到该指尖对应的手指名
                const fingerName = (i === THUMB_TIP) ? 'thumb' :
                    (i === INDEX_TIP) ? 'index' :
                    (i === MIDDLE_TIP) ? 'middle' :
                    (i === RING_TIP) ? 'ring' : 'pinky';
                color = extStatus[fingerName] ? '#00ff44' : '#ff3333';
            } else if (i === WRIST) {
                radius = 5;
                color = '#ffaa00';
            }

            ctx.arc(x, y, radius, 0, Math.PI * 2);
            ctx.fillStyle = color;
            ctx.fill();
        }

        // 在 PIP 关节旁标注角度
        ctx.font = '10px monospace';
        for (const seg of FINGER_SEGMENTS) {
            if (seg.name === 'palm' || seg.pip < 0) continue;
            const angle = fingerAngles[seg.name];
            if (angle === undefined) continue;
            const px = lm[seg.pip].x * canvasW + 12;
            const py = lm[seg.pip].y * canvasH - 6;
            const ext = extStatus[seg.name];
            ctx.fillStyle = ext ? '#00ff44' : '#ff3333';
            ctx.fillText(`${Math.round(angle)}°`, px, py);
        }
    }

    return {
        processResult,
        getState,
        getDebugInfo,
        setCallback,
        drawLandmarks,
        DIR_UP, DIR_DOWN, DIR_LEFT, DIR_RIGHT,
        DIR_NAMES,
        WRIST, THUMB_TIP, INDEX_TIP, MIDDLE_TIP, RING_TIP, PINKY_TIP,
    };
})();
