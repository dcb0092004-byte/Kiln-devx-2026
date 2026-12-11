import json
import os
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from deepseek_harness import DeepSeekHarness

root = Path(__file__).resolve().parent
message = json.load(sys.stdin)["message"]
skill = (root / "skills" / "wallet-plan" / "SKILL.md").read_text(encoding="utf-8")

with TemporaryDirectory(prefix="kiln-dsh-") as workspace:
    with DeepSeekHarness(
        cwd=workspace,
        dsh_home=str(Path(workspace) / "harness"),
        profile="sdk-minimal",
        provider="deepseek-official",
        model=os.environ.get("DSH_MODEL", "deepseek-flash"),
        max_tokens=2048,
        patches=(str(root / "plan.patch.yml"),),
    ) as harness:
        result = harness.run(skill + "\n\nUser message (JSON): " + json.dumps(message, ensure_ascii=False))
        response = json.loads(result.final_response.strip())

json.dump(response, sys.stdout)
