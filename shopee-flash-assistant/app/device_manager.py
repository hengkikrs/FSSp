from __future__ import annotations
from dataclasses import dataclass
import shutil
import subprocess


@dataclass(frozen=True)
class AdbDevice:
    serial: str
    state: str  # device | unauthorized | offline
    model: str = "Unknown"


class AdbNotFoundError(RuntimeError):
    pass


class DeviceManager:
    def __init__(self, adb_executable: str = "adb") -> None:
        self.adb_executable = adb_executable

    def locate_adb(self) -> str:
        resolved = shutil.which(self.adb_executable)
        if not resolved:
            raise AdbNotFoundError(
                "ADB tidak ditemukan di PATH. Pasang Android Platform Tools terlebih dahulu."
            )
        return resolved

    def list_devices(self, timeout_s: float = 2.0) -> list[AdbDevice]:
        adb_path = self.locate_adb()
        proc = subprocess.run(
            [adb_path, "devices", "-l"],
            capture_output=True,
            text=True,
            timeout=timeout_s,
            check=True,
        )
        return self.parse_adb_output(proc.stdout)

    @staticmethod
    def parse_adb_output(stdout: str) -> list[AdbDevice]:
        devices: list[AdbDevice] = []
        for line in stdout.splitlines()[1:]:
            parts = line.strip().split()
            if len(parts) < 2:
                continue
            serial, raw_state = parts[0], parts[1]
            model = "Android"
            for token in parts[2:]:
                if token.startswith("model:"):
                    model = token.split(":", 1)[1]
            devices.append(AdbDevice(serial=serial, state=raw_state, model=model))
        return devices

    @staticmethod
    def validate_selected_device(
        devices: list[AdbDevice], selected_serial: str | None
    ) -> AdbDevice:
        if not selected_serial:
            raise ValueError(
                "Perangkat harus dipilih secara eksplisit sebelum sesi dapat divalidasi."
            )
        for dev in devices:
            if dev.serial == selected_serial:
                if dev.state != "device":
                    raise PermissionError(
                        f"Perangkat {dev.serial} berstatus '{dev.state}'. Otorisasi USB Debugging di ponsel."
                    )
                return dev
        raise ConnectionError("Perangkat terpilih sudah terputus dari USB.")
