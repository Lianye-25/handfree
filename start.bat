@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ========================================
echo   HANDSFREE 视觉手势控制系统 - PC端
echo ========================================
echo.
echo 启动 WebSocket 服务器...
echo 默认地址: ws://0.0.0.0:9876
echo 按 Ctrl+C 停止服务器
echo.
call "C:\Users\30633\AppData\Local\Programs\Python\Python312\python.exe" handsfree_server.py
pause
