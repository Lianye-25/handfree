"""
HANDSFREE 局域网设备发现。
PC 端定期 UDP 广播自身地址，手机端可扫描发现。
"""

import json
import logging
import socket
import threading
import time

logger = logging.getLogger("handsfree.discovery")

DISCOVERY_PORT = 9877
BROADCAST_INTERVAL = 3  # 秒


def _get_local_ip() -> str:
    """获取本机局域网 IP 地址。"""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0.1)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return "127.0.0.1"


def _get_hostname() -> str:
    return socket.gethostname()


class DiscoveryBroadcaster:
    """UDP 广播：定期向局域网宣告 HANDSFREE 服务存在。"""

    def __init__(self, ws_port: int = 9876):
        self._ws_port = ws_port
        self._running = False
        self._thread = None

    def start(self):
        self._running = True
        self._thread = threading.Thread(target=self._broadcast_loop, daemon=True, name="discovery-bcast")
        self._thread.start()
        logger.info(f"设备发现广播已启动 (间隔 {BROADCAST_INTERVAL}s)")

    def stop(self):
        self._running = False
        if self._thread:
            self._thread.join(timeout=5)

    def _broadcast_loop(self):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        sock.settimeout(BROADCAST_INTERVAL)
        msg = json.dumps({
            "service": "HANDSFREE_SERVER",
            "hostname": _get_hostname(),
            "ip": _get_local_ip(),
            "port": self._ws_port,
        }).encode("utf-8")

        while self._running:
            try:
                sock.sendto(msg, ("255.255.255.255", DISCOVERY_PORT))
                logger.debug("已发送广播")
            except OSError as e:
                logger.debug(f"广播发送失败: {e}")
            time.sleep(BROADCAST_INTERVAL)
        sock.close()


class DiscoveryListener:
    """UDP 监听：手机端用此扫描局域网内的 HANDSFREE 服务器。"""

    def __init__(self):
        self._running = False
        self._thread = None
        self._servers: dict[str, dict] = {}  # key=hostname, value=server info

    @property
    def servers(self) -> list[dict]:
        return list(self._servers.values())

    def start(self):
        self._running = True
        self._thread = threading.Thread(target=self._listen_loop, daemon=True, name="discovery-listen")
        self._thread.start()

    def stop(self):
        self._running = False
        if self._thread:
            self._thread.join(timeout=5)

    def _listen_loop(self):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.settimeout(1.0)
        try:
            sock.bind(("0.0.0.0", DISCOVERY_PORT))
        except OSError:
            logger.warning(f"端口 {DISCOVERY_PORT} 已被占用，发现监听启动失败")
            sock.close()
            return

        while self._running:
            try:
                data, addr = sock.recvfrom(4096)
                msg = json.loads(data.decode("utf-8"))
                if msg.get("service") == "HANDSFREE_SERVER":
                    hostname = msg.get("hostname", addr[0])
                    self._servers[hostname] = {
                        "hostname": hostname,
                        "ip": msg.get("ip", addr[0]),
                        "port": msg.get("port", 9876),
                        "last_seen": time.time(),
                    }
            except socket.timeout:
                continue
            except (json.JSONDecodeError, OSError):
                continue
        sock.close()
