#!/usr/bin/env python3
import json
import sys
from pathlib import Path

from jsonschema import Draft202012Validator

root = Path(__file__).resolve().parents[1]
schema_dir = Path("/tmp/agent-plugin-schemas")

def load(path):
    with open(path) as f:
        return json.load(f)

def validate(instance_path, schema_path):
    instance = load(instance_path)
    schema = load(schema_path)
    validator = Draft202012Validator(schema)
    errors = sorted(validator.iter_errors(instance), key=lambda e: list(e.path))
    if errors:
        print(f"FAIL  {instance_path}")
        for err in errors:
            loc = "/".join(str(p) for p in err.path) or "<root>"
            print(f"  {loc}: {err.message}")
        return False
    print(f"PASS  {instance_path.name} against {schema_path.name}")
    return True

ok = True
ok &= validate(root / "plugin.json", schema_dir / "plugin.schema.json")
ok &= validate(root / "mcp.json", schema_dir / "mcp.schema.json")
sys.exit(0 if ok else 1)
