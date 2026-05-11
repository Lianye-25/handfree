"""
HANDSFREE 测试客户端。
在命令行中模拟手机端发送指令到 PC 服务器，用于开发调试。

用法:
    python test_client.py                  # 默认连接 ws://localhost:9876
    python test_client.py ws://192.168.1.5:9876   # 连接指定服务器
"""

import asyncio
import json
import sys

import websockets

from handsfree_protocol import Command, CMD_PING


HELP_TEXT = """
HANDSFREE 测试客户端 — 可用指令
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  PING                          心跳检测
  KEY_PRESS <组合键>            模拟按键，如: KEY_PRESS win+r, KEY_PRESS ctrl+v
  TYPE_TEXT <文本>              输入文本（支持中文）
  MOUSE_MOVE <x> <y> [时长]     移动鼠标，如: MOUSE_MOVE 500 300 0.5
  MOUSE_CLICK [left|right|middle] [x] [y]  鼠标点击
  MOUSE_SCROLL <数值>           滚轮滚动，正数向上，负数向下
  OPEN_APP <应用名>             打开应用，如: OPEN_APP 记事本, OPEN_APP calc
  SCREENSHOT                    截取屏幕
  SYSTEM <操作>                 系统操作: volume_up/volume_down/volume_mute/lock/sleep

  HELP                          显示此帮助
  QUIT                          退出
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
"""


async def send_command(ws, cmd: Command):
    """发送指令并等待回复。"""
    await ws.send(cmd.to_json())
    resp_raw = await ws.recv()
    resp = json.loads(resp_raw)
    status = "OK" if resp.get("success") else "FAIL"
    print(f"  [{status}] {resp.get('message', '')}")
    if resp.get("data"):
        data = resp["data"]
        if isinstance(data, dict) and "image_base64" in data:
            print(f"  [截图] base64 长度: {len(data['image_base64'])} 字符")
        else:
            print(f"  数据: {data}")


def parse_line(line: str) -> Command | None:
    """解析用户输入行，返回 Command 或 None（无效时）。"""
    parts = line.strip().split()
    if not parts:
        return None
    action = parts[0].upper()

    if action == "PING":
        return Command(cmd=CMD_PING)

    if action == "KEY_PRESS" and len(parts) >= 2:
        return Command(cmd="KEY_PRESS", params={"keys": " ".join(parts[1:])})

    if action == "TYPE_TEXT":
        text = line[len("TYPE_TEXT "):].strip() if len(line) > len("TYPE_TEXT ") else ""
        if text:
            return Command(cmd="TYPE_TEXT", params={"text": text})

    if action == "MOUSE_MOVE" and len(parts) >= 3:
        return Command(cmd="MOUSE_MOVE", params={
            "x": int(parts[1]), "y": int(parts[2]),
            "duration": float(parts[3]) if len(parts) >= 4 else 0.2,
        })

    if action == "MOUSE_CLICK":
        params = {}
        if len(parts) >= 2:
            params["button"] = parts[1]
        if len(parts) >= 4:
            params["x"] = int(parts[2])
            params["y"] = int(parts[3])
        return Command(cmd="MOUSE_CLICK", params=params)

    if action == "MOUSE_SCROLL" and len(parts) >= 2:
        return Command(cmd="MOUSE_SCROLL", params={"amount": int(parts[1])})

    if action == "OPEN_APP" and len(parts) >= 2:
        return Command(cmd="OPEN_APP", params={"app": " ".join(parts[1:])})

    if action == "SCREENSHOT":
        return Command(cmd="GET_SCREENSHOT")

    if action == "SYSTEM" and len(parts) >= 2:
        return Command(cmd="SYSTEM_CMD", params={"action": parts[1].lower()})

    return None


async def main():
    url = sys.argv[1] if len(sys.argv) > 1 else "ws://localhost:9876"
    print(f"正在连接 HANDSFREE 服务器: {url}")
    try:
        async with websockets.connect(url) as ws:
            print("已连接！输入指令（HELP 查看帮助，QUIT 退出）\n")
            # 先 ping 测试
            resp = await ws.recv()  # 不需要主动 ping，服务器连接即就绪
            print("服务器就绪。")

            while True:
                try:
                    line = input("HANDSFREE> ").strip()
                except (EOFError, KeyboardInterrupt):
                    print("\n退出。")
                    break

                if not line:
                    continue

                upper = line.upper()
                if upper == "HELP":
                    print(HELP_TEXT)
                    continue
                if upper in ("QUIT", "EXIT", "Q"):
                    break

                cmd = parse_line(line)
                if cmd is None:
                    print("  无法解析指令，输入 HELP 查看帮助。")
                    continue

                await send_command(ws, cmd)

    except OSError as e:
        print(f"连接失败: {e}")
        print("请确保服务器已启动: python handsfree_server.py")
    except KeyboardInterrupt:
        print("\n退出。")


if __name__ == "__main__":
    asyncio.run(main())
