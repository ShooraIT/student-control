"""Build the standalone Windows teacher application with PyInstaller."""

import os
import tempfile
from pathlib import Path

from PyInstaller.__main__ import run


def main():
    root = Path(__file__).resolve().parent
    with tempfile.TemporaryDirectory(prefix="pc-monitor-build-") as temporary:
        run([
            "--onefile",
            "--name", "PC-Monitor",
            "--distpath", str(root / "dist"),
            "--workpath", str(Path(temporary) / "work"),
            "--specpath", temporary,
            "--add-data", f"{root / 'static'}{os.pathsep}static",
            "--add-data", f"{root / 'docs' / 'index.html'}{os.pathsep}docs",
            str(root / "server.py"),
        ])


if __name__ == "__main__":
    main()
