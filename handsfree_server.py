"""
HANDSFREE 服务器 — HTTP 静态文件 + WebSocket 指令接收。
手机浏览器访问 http://IP:9876 获取控制页面，WebSocket 收发指令。
"""

import asyncio
import json
import logging
import os
import ssl
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import websockets
from websockets.asyncio.server import serve
from websockets.http11 import Response
from websockets.datastructures import Headers

from handsfree_protocol import Command, ok, fail, validate_command
from handsfree_executor import execute

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger("handsfree")

HOST = os.environ.get("HANDSFREE_HOST", "0.0.0.0")
PORT = int(os.environ.get("HANDSFREE_PORT", "9876"))

WEB_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")

MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".wasm": "application/wasm",
    ".task": "application/octet-stream",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
}

CONNECTED_CLIENTS: set = set()

CERT_DIR = Path(os.path.dirname(os.path.abspath(__file__)))
CERT_FILE = CERT_DIR / "cert.pem"
KEY_FILE = CERT_DIR / "key.pem"


def _ensure_cert():
    """生成自签名证书（如不存在）。"""
    if CERT_FILE.exists() and KEY_FILE.exists():
        return

    from cryptography import x509
    from cryptography.x509.oid import NameOID
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa

    logger.info("生成自签名 SSL 证书...")

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    subject = issuer = x509.Name([
        x509.NameAttribute(NameOID.COUNTRY_NAME, "CN"),
        x509.NameAttribute(NameOID.STATE_OR_PROVINCE_NAME, "Local"),
        x509.NameAttribute(NameOID.LOCALITY_NAME, "LAN"),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, "HANDSFREE"),
        x509.NameAttribute(NameOID.COMMON_NAME, "handsfree.local"),
    ])

    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(datetime.now(timezone.utc))
        .not_valid_after(datetime.now(timezone.utc) + timedelta(days=3650))
        .add_extension(x509.SubjectAlternativeName([x509.DNSName("handsfree.local")]), critical=False)
        .sign(key, hashes.SHA256())
    )

    KEY_FILE.write_bytes(key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ))

    CERT_FILE.write_bytes(cert.public_bytes(serialization.Encoding.PEM))

    logger.info("SSL 证书已生成: cert.pem / key.pem")


def _serve_static(path: str) -> tuple[int, str, bytes] | None:
    """返回 (状态码, content_type, body_bytes)。"""
    if path == "/":
        path = "/index.html"
    filepath = os.path.join(WEB_DIR, path.lstrip("/"))
    if not os.path.realpath(filepath).startswith(os.path.realpath(WEB_DIR)):
        return 403, "text/plain", b"Forbidden"
    if not os.path.isfile(filepath):
        return None
    ext = os.path.splitext(filepath)[1].lower()
    mime = MIME_TYPES.get(ext, "application/octet-stream")
    with open(filepath, "rb") as f:
        body = f.read()
    return 200, mime, body


async def process_request(connection, request):
    """HTTP 请求处理：返回带正确 Content-Type 的静态文件；WebSocket 升级放行。"""
    if request.headers.get("Upgrade", "").lower() == "websocket":
        return None
    if request.path is None:
        return None

    result = _serve_static(request.path)
    if result is None:
        return Response(404, "Not Found", Headers(), b"Not Found")

    status, mime, body = result
    return Response(status, "OK", Headers({"Content-Type": mime}), body)


async def handler(websocket) -> None:
    """WebSocket 连接处理。"""
    remote = websocket.remote_address
    logger.info(f"WebSocket 连接: {remote}")
    CONNECTED_CLIENTS.add(websocket)
    try:
        async for raw in websocket:
            try:
                cmd = Command.from_json(raw)
                logger.info(f"收到指令: {cmd.cmd} | params={cmd.params} | from={remote}")

                error = validate_command(cmd)
                if error:
                    await websocket.send(error.to_json())
                    continue

                result = execute(cmd)
                await websocket.send(result.to_json())
                logger.info(f"执行结果: success={result.success} | {result.message}")

            except json.JSONDecodeError as e:
                resp = fail(message=f"JSON 解析失败: {e}")
                await websocket.send(resp.to_json())
            except Exception as e:
                resp = fail(message=str(e))
                await websocket.send(resp.to_json())

    except websockets.exceptions.ConnectionClosed:
        logger.info(f"WebSocket 断开: {remote}")
    finally:
        CONNECTED_CLIENTS.discard(websocket)


def get_local_ip() -> str:
    import socket
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0.1)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return "127.0.0.1"


async def main():
    _ensure_cert()

    ssl_context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ssl_context.load_cert_chain(CERT_FILE, KEY_FILE)

    local_ip = get_local_ip()
    logger.info("=" * 50)
    logger.info("  HANDSFREE 服务器启动 (HTTPS)")
    logger.info(f"  手机访问: https://{local_ip}:{PORT}")
    logger.info(f"  本地测试: https://localhost:{PORT}")
    logger.info(f"  WebSocket: wss://{local_ip}:{PORT}")
    logger.info("  自签名证书 - 手机浏览器请点击'继续访问'")
    logger.info("=" * 50)

    async with serve(handler, HOST, PORT, process_request=process_request, ssl=ssl_context) as server:
        logger.info("等待连接... (Ctrl+C 停止)")
        await asyncio.get_running_loop().create_future()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        logger.info("服务器已停止")
    except OSError as e:
        logger.error(f"端口 {PORT} 可能被占用: {e}")
        sys.exit(1)
