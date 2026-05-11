"""
HANDSFREE 指令协议定义。
所有手机端 -> PC 端的通信遵循此 JSON 格式：
{"cmd": "指令名", "params": {...}, "request_id": "唯一ID", "timestamp": "ISO时间戳"}
"""

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any
import uuid
import json


# ---------- 指令集 ----------
CMD_PING = "PING"
CMD_KEY_PRESS = "KEY_PRESS"
CMD_TYPE_TEXT = "TYPE_TEXT"
CMD_MOUSE_MOVE = "MOUSE_MOVE"
CMD_MOUSE_CLICK = "MOUSE_CLICK"
CMD_MOUSE_SCROLL = "MOUSE_SCROLL"
CMD_OPEN_APP = "OPEN_APP"
CMD_GET_SCREENSHOT = "GET_SCREENSHOT"
CMD_SYSTEM_CMD = "SYSTEM_CMD"

VALID_COMMANDS = frozenset({
    CMD_PING, CMD_KEY_PRESS, CMD_TYPE_TEXT,
    CMD_MOUSE_MOVE, CMD_MOUSE_CLICK, CMD_MOUSE_SCROLL,
    CMD_OPEN_APP, CMD_GET_SCREENSHOT, CMD_SYSTEM_CMD,
})


@dataclass
class Command:
    cmd: str
    params: dict[str, Any] = field(default_factory=dict)
    request_id: str = field(default_factory=lambda: uuid.uuid4().hex[:12])
    timestamp: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())

    def to_json(self) -> str:
        return json.dumps({
            "cmd": self.cmd,
            "params": self.params,
            "request_id": self.request_id,
            "timestamp": self.timestamp,
        }, ensure_ascii=False)

    @staticmethod
    def from_json(data: str) -> "Command":
        obj = json.loads(data)
        return Command(
            cmd=obj["cmd"],
            params=obj.get("params", {}),
            request_id=obj.get("request_id", uuid.uuid4().hex[:12]),
            timestamp=obj.get("timestamp", datetime.now(timezone.utc).isoformat()),
        )


@dataclass
class Response:
    success: bool
    message: str = ""
    data: Any = None
    request_id: str = ""

    def to_json(self) -> str:
        return json.dumps({
            "success": self.success,
            "message": self.message,
            "data": self.data,
            "request_id": self.request_id,
        }, ensure_ascii=False, default=str)


def ok(request_id: str = "", message: str = "OK", data: Any = None) -> Response:
    return Response(success=True, message=message, data=data, request_id=request_id)


def fail(request_id: str = "", message: str = "Error") -> Response:
    return Response(success=False, message=message, request_id=request_id)


def validate_command(cmd: Command) -> Response | None:
    """验证指令合法性，非法时返回错误 Response，合法返回 None。"""
    if not cmd.cmd:
        return fail(cmd.request_id, "缺少 cmd 字段")
    if cmd.cmd not in VALID_COMMANDS:
        return fail(cmd.request_id, f"未知指令: {cmd.cmd}，支持: {sorted(VALID_COMMANDS)}")
    return None
