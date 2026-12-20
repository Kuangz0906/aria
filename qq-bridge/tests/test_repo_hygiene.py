"""仓库卫生检查。凭证、依赖与本地数据不得进版本库。

直接调用 git 判断，而不是比对 .gitignore 的文本。
"""

import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

# 必须被忽略的路径。写法与真实文件一致，文件不存在时 git 也能按规则判断。
PROTECTED = [
    "node_modules/react",
    "qq-bridge/.venv/pyvenv.cfg",
    "data/m0/qq-credential.json",
    "data/m0/netease-cookie.txt",
    "qq-bridge/.device-cache",
    "qq-bridge/.device-cache.cache.json",
    ".env",
    ".env.local",
]

# 必须被跟踪的路径。忽略规则不能误伤它们。
TRACKED = [
    "PRD.md",
    "PLAN.md",
    "AGENTS.md",
    "qq-bridge/pyproject.toml",
    "qq-bridge/uv.lock",
    "package-lock.json",
]


def is_ignored(path: str) -> bool:
    result = subprocess.run(["git", "check-ignore", "-q", path], cwd=ROOT, capture_output=True)
    return result.returncode == 0


class RepoHygieneTest(unittest.TestCase):
    def test_protected_paths_are_ignored(self):
        for path in PROTECTED:
            with self.subTest(path=path):
                self.assertTrue(is_ignored(path), f"git 没有忽略 {path}")

    def test_project_files_are_not_ignored(self):
        for path in TRACKED:
            with self.subTest(path=path):
                self.assertFalse(is_ignored(path), f"git 误忽略了 {path}")


if __name__ == "__main__":
    unittest.main()
