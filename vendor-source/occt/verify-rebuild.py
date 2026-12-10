#!/usr/bin/env python3
"""Check the pinned OCCT build inputs or compare an actual rebuild with vendor."""
import argparse
import hashlib
import json
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("stage", choices=["prepare", "compare"])
parser.add_argument("--out", type=Path, default=ROOT / "reports/occt-rebuild")
args = parser.parse_args()
out = args.out.resolve()
out.mkdir(parents=True, exist_ok=True)
provenance = json.loads((HERE / "provenance.json").read_text(encoding="utf-8"))

def identity(file):
    data = file.read_bytes()
    return {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}

report = {"schema": "datumleaf.occt-rebuild/v1", "ok": False,
          "stage": args.stage, "timestamp": datetime.now(timezone.utc).isoformat(),
          "mode": "pinned-image-relink", "occtRecompiledFromSource": False,
          "image": provenance["image"]["reference"], "checks": {}, "errors": []}
try:
    for name, expected in provenance["recipeInputs"].items():
        actual = identity(HERE / name)
        if actual["sha256"] != expected["sha256"] or actual["bytes"] != expected["bytes"]:
            raise ValueError("Pinned build input changed: " + name)
        report["checks"][name] = actual
    for name, expected in provenance["expectedArtifacts"].items():
        current = identity(ROOT / expected["vendoredPath"])
        if current["sha256"] != expected["sha256"] or current["bytes"] != expected["bytes"]:
            raise ValueError("Vendor changed; this recipe no longer targets it: " + name)
    manifest = identity(HERE / "image-manifest.json")
    config = identity(HERE / "image-config.json")
    if "sha256:" + manifest["sha256"] != report["image"].split("@")[1]:
        raise ValueError("Recorded image manifest does not match the pinned digest")
    if config["sha256"] != provenance["image"]["configSha256"]:
        raise ValueError("Recorded image config does not match its digest")
    if args.stage == "prepare":
        for name in ["custom_build_single.yml", "Dockerfile.upstream", "provenance.json",
                     "LICENSE-opencascadejs.txt", "LICENSE-replicad-opencascadejs.txt"]:
            shutil.copyfile(HERE / name, out / name)
    else:
        inspect_path = out / "image-inspect.json"
        inspected = json.loads(inspect_path.read_text(encoding="utf-8"))[0]
        if report["image"] not in inspected.get("RepoDigests", []):
            raise ValueError("Executed image does not have the pinned repository digest")
        if inspected.get("Architecture") != "amd64" or inspected.get("Os") != "linux":
            raise ValueError("Wrong build image platform")
        report["checks"]["imageId"] = inspected.get("Id")
        for name, expected in provenance["expectedArtifacts"].items():
            built = out / name
            if not built.is_file():
                report["errors"].append("Missing rebuilt output: " + name)
                continue
            actual = identity(built)
            matched = actual["sha256"] == expected["sha256"] and actual["bytes"] == expected["bytes"]
            report["checks"][name] = {"actual": actual, "expected": expected, "matched": matched}
            if not matched:
                report["errors"].append("Rebuilt output differs from vendor: " + name)
        archive = out / "occt-source-inputs.tar.gz"
        if archive.is_file():
            report["checks"]["sourceInputsArchive"] = identity(archive)
    report["ok"] = not report["errors"]
except Exception as error:
    report["errors"].append(str(error))

destination = out / ("input-check.json" if args.stage == "prepare" else "rebuild-comparison.json")
destination.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
print(json.dumps(report, indent=2))
sys.exit(0 if report["ok"] else 1)
