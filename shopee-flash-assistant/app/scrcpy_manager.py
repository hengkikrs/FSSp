from __future__ import annotations
import shutil
import subprocess
from typing import Optional


class ScrcpyNotFoundError(RuntimeError):
    pass


class ScrcpyManager:
    """Manages launching Genymobile scrcpy on Windows so the user can view
    and directly interact with the Android Shopee screen alongside the assistant."""

    def __init__(self, executable: str = "scrcpy") -> None:
        self.executable = executable
        self._process: Optional[subprocess.Popen[bytes]] = None

    def locate_scrcpy(self) -> str:
        resolved = shutil.which(self.executable)
        if not resolved:
            raise ScrcpyNotFoundError(
                "scrcpy tidak ditemukan di PATH. Jalankan install-windows.ps1 atau: winget install Genymobile.scrcpy"
            )
        return resolved

    def build_command(
        self,
        device_serial: str,
        *,
        window_title: str = "Shopee Flash Assistant — Android Mirror",
        max_size: int = 1024,
        max_fps: int = 60,
        always_on_top: bool = True,
        stay_awake: bool = True,
    ) -> list[str]:
        if not device_serial or any(c.isspace() for c in device_serial):
            raise ValueError("Serial perangkat ADB tidak valid untuk scrcpy.")
        cmd = [
            self.executable,
            "--serial",
            device_serial,
            "--window-title",
            window_title,
            "--max-size",
            str(max_size),
            "--max-fps",
            str(max_fps),
            "--no-audio",
        ]
        if always_on_top:
            cmd.append("--always-on-top")
        if stay_awake:
            cmd.append("--stay-awake")
        return cmd

    def start_mirror(self, device_serial: str, model: str = "Android") -> list[str]:
        exe = self.locate_scrcpy()
        self.stop_mirror()
        cmd = self.build_command(
            device_serial,
            window_title=f"Shopee Flash Assistant — {model}",
        )
        cmd[0] = exe
        # Never use shell=True; pass explicit argv list
        self._process = subprocess.Popen(cmd)
        return cmd

    def is_running(self) -> bool:
        return self._process is not None and self._process.poll() is None

    def stop_mirror(self) -> None:
        if self._process is not None and self._process.poll() is None:
            self._process.terminate()
            try:
                self._process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self._process.kill()
        self._process = None
