"""
HANDSFREE 指令执行引擎。
将协议指令翻译为 PyAutoGUI / 系统调用，操作桌面。
"""

import subprocess
import os
from handsfree_protocol import (
    Command, Response, ok, fail,
    CMD_PING, CMD_KEY_PRESS, CMD_TYPE_TEXT,
    CMD_MOUSE_MOVE, CMD_MOUSE_CLICK, CMD_MOUSE_SCROLL,
    CMD_OPEN_APP, CMD_GET_SCREENSHOT, CMD_SYSTEM_CMD,
)

import pyautogui
import pyperclip

# PyAutoGUI 安全设置
pyautogui.FAILSAFE = True
pyautogui.PAUSE = 0.05

# 常见应用快捷名 → 可执行命令映射 (Windows)
APP_MAP = {
    "记事本": "notepad",
    "notepad": "notepad",
    "计算器": "calc",
    "calc": "calc",
    "画图": "mspaint",
    "mspaint": "mspaint",
    "资源管理器": "explorer",
    "explorer": "explorer",
    "cmd": "cmd",
    "终端": "cmd",
    "powershell": "powershell",
    "浏览器": "start https://www.google.com",
    "browser": "start https://www.google.com",
    "edge": "start microsoft-edge:",
    "任务管理器": "taskmgr",
    "taskmgr": "taskmgr",
    "vscode": "code",
    "code": "code",
    "微信": "start weixin:",
    "wechat": "start weixin:",
}


def execute(cmd: Command) -> Response:
    """主入口：根据指令路由到具体执行函数。"""
    handlers = {
        CMD_PING: _do_ping,
        CMD_KEY_PRESS: _do_key_press,
        CMD_TYPE_TEXT: _do_type_text,
        CMD_MOUSE_MOVE: _do_mouse_move,
        CMD_MOUSE_CLICK: _do_mouse_click,
        CMD_MOUSE_SCROLL: _do_mouse_scroll,
        CMD_OPEN_APP: _do_open_app,
        CMD_GET_SCREENSHOT: _do_screenshot,
        CMD_SYSTEM_CMD: _do_system_cmd,
    }
    try:
        handler = handlers.get(cmd.cmd)
        if handler is None:
            return fail(cmd.request_id, f"未注册的处理函数: {cmd.cmd}")
        return handler(cmd)
    except Exception as e:
        return fail(cmd.request_id, str(e))


def _do_ping(cmd: Command) -> Response:
    return ok(cmd.request_id, "PONG", {"hostname": os.environ.get("COMPUTERNAME", "unknown")})


# ---------- 键盘 ----------

def _do_key_press(cmd: Command) -> Response:
    """模拟按键。支持组合键，用 + 连接。如: ctrl+c, win+r, alt+f4"""
    keys = cmd.params.get("keys", "")
    if not keys:
        return fail(cmd.request_id, "缺少 keys 参数")
    key_list = [k.strip().lower() for k in keys.split("+")]
    try:
        if len(key_list) == 1:
            pyautogui.press(key_list[0])
        else:
            pyautogui.hotkey(*key_list)
        return ok(cmd.request_id, f"按键完成: {keys}")
    except Exception as e:
        return fail(cmd.request_id, str(e))


def _do_type_text(cmd: Command) -> Response:
    """输入文本。优先使用剪贴板粘贴以支持中文。"""
    text = cmd.params.get("text", "")
    if not text:
        return fail(cmd.request_id, "缺少 text 参数")
    try:
        pyperclip.copy(text)
        pyautogui.hotkey("ctrl", "v")
        return ok(cmd.request_id, f"已输入文本 ({len(text)} 字符)")
    except Exception as e:
        return fail(cmd.request_id, str(e))


# ---------- 鼠标 ----------

def _do_mouse_move(cmd: Command) -> Response:
    """移动鼠标到指定坐标。params: x, y, duration(秒,可选)"""
    x = cmd.params.get("x", 0)
    y = cmd.params.get("y", 0)
    duration = cmd.params.get("duration", 0.2)
    try:
        pyautogui.moveTo(x, y, duration=duration)
        return ok(cmd.request_id, f"鼠标移动到 ({x}, {y})")
    except Exception as e:
        return fail(cmd.request_id, str(e))


def _do_mouse_click(cmd: Command) -> Response:
    """鼠标点击。params: button(left/right/middle), x, y(可选)"""
    button = cmd.params.get("button", "left")
    x = cmd.params.get("x")
    y = cmd.params.get("y")
    try:
        if x is not None and y is not None:
            pyautogui.click(x, y, button=button)
        else:
            pyautogui.click(button=button)
        return ok(cmd.request_id, f"鼠标{button}键点击完成")
    except Exception as e:
        return fail(cmd.request_id, str(e))


def _do_mouse_scroll(cmd: Command) -> Response:
    """滚轮滚动。params: amount(正=向上,负=向下)"""
    amount = cmd.params.get("amount", 0)
    try:
        pyautogui.scroll(amount)
        return ok(cmd.request_id, f"滚轮滚动 {amount}")
    except Exception as e:
        return fail(cmd.request_id, str(e))


# ---------- 应用 ----------

def _do_open_app(cmd: Command) -> Response:
    """打开应用。params: app(应用名或路径)"""
    app = cmd.params.get("app", "")
    if not app:
        return fail(cmd.request_id, "缺少 app 参数")
    try:
        executable = APP_MAP.get(app.lower(), app)
        subprocess.Popen(executable, shell=True)
        return ok(cmd.request_id, f"已启动: {app}")
    except Exception as e:
        return fail(cmd.request_id, str(e))


# ---------- 截图 ----------

def _do_screenshot(_cmd: Command) -> Response:
    """截取当前屏幕，返回 base64 编码。"""
    import base64
    import io
    try:
        img = pyautogui.screenshot()
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        buf.seek(0)
        b64 = base64.b64encode(buf.read()).decode()
        return ok(_cmd.request_id, "截图完成", {"image_base64": b64})
    except Exception as e:
        return fail(_cmd.request_id, str(e))


# ---------- 系统 ----------

def _do_system_cmd(cmd: Command) -> Response:
    """
    系统操作。
    params:
      - action: volume_up / volume_down / volume_mute / lock / sleep / shutdown / brightness_up / brightness_down
      - value: 可选参数
    """
    action = cmd.params.get("action", "")
    actions = {
        "volume_up":   "powershell (New-Object -ComObject WScript.Shell).SendKeys([char]175)",
        "volume_down": "powershell (New-Object -ComObject WScript.Shell).SendKeys([char]174)",
        "volume_mute": "powershell (New-Object -ComObject WScript.Shell).SendKeys([char]173)",
        "lock":        "rundll32.exe user32.dll,LockWorkStation",
        "sleep":       "rundll32.exe powrprof.dll,SetSuspendState 0,1,0",
        "shutdown":    "shutdown /s /t 60",
        "shutdown_cancel": "shutdown /a",
        "camera":      "start microsoft.windows.camera:",
        "settings":    "start ms-settings:",
        "brightness_up": (
            "powershell -Command "
            "\"$m = Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods; "
            "$b = (Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightness).CurrentBrightness; "
            "$b = [Math]::Min($b + 10, 100); $m.WmiSetBrightness(1, $b)\""
        ),
        "brightness_down": (
            "powershell -Command "
            "\"$m = Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods; "
            "$b = (Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightness).CurrentBrightness; "
            "$b = [Math]::Max($b - 10, 10); $m.WmiSetBrightness(1, $b)\""
        ),
    }
    if action not in actions:
        return fail(cmd.request_id, f"不支持的系统操作: {action}，可选: {sorted(actions.keys())}")
    try:
        subprocess.Popen(actions[action], shell=True)
        return ok(cmd.request_id, f"系统操作完成: {action}")
    except Exception as e:
        return fail(cmd.request_id, str(e))
