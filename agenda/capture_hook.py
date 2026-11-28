"""PostToolUse hook for the collector run: saves each connector call's raw input + output to DRIP_CAPTURE_DIR."""
import json, os, sys, time
d = os.environ.get("DRIP_CAPTURE_DIR")
if d:
    data = json.load(sys.stdin)
    name = data.get("tool_name", "tool").split("__")[-1]
    path = os.path.join(d, f"{time.time_ns()}_{name}.json")
    with open(path, "w") as f:
        json.dump({"tool": data.get("tool_name"), "input": data.get("tool_input"), "response": data.get("tool_response")}, f)
