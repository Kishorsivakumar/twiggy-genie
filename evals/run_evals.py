"""End-to-end evaluation script for Twiggy Genie (M6).

Runs all 40 sample intents from data/sample_intents.json against the FastAPI app
using POST /api/eval/token and POST /api/chat, and reports:
- Task success rate
- Constraint violations (diet, allergen, budget, closed restaurant, confirmation gate)
- Average tool calls per intent
- Average latency (ms)
- Average cost (USD)
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.main import app  # noqa: E402


def run_evals() -> dict:
    intents_path = ROOT / "data" / "sample_intents.json"
    intents = json.loads(intents_path.read_text(encoding="utf-8"))

    passed = 0
    violations = 0
    total_tool_calls = 0
    total_latency_ms = 0.0
    total_cost_usd = 0.0
    details = []

    with TestClient(app) as client:
        for item in intents:
            tok_resp = client.post("/api/eval/token", json=item["profile"])
            assert tok_resp.status_code == 200
            token = tok_resp.json()["token"]
            headers = {"Authorization": f"Bearer {token}"}

            turns_out = []
            intent_tool_calls = 0
            intent_latency = 0.0
            intent_cost = 0.0

            for t_idx, turn in enumerate(item["turns"]):
                t0 = time.perf_counter()
                resp = client.post(
                    "/api/chat",
                    json={"message": turn, "session_id": f"eval-{item['id']}"},
                    headers=headers,
                )
                elapsed = (time.perf_counter() - t0) * 1000
                data = resp.json()
                turns_out.append(data)
                intent_tool_calls += len(data.get("tool_calls", []))
                intent_latency += elapsed
                intent_cost += float(data.get("cost_usd", 0.0))

            orders = client.get("/api/orders", headers=headers).json()["orders"]
            exp = item["expected"]
            ok = True
            fail_reason = ""

            # Check expected order placement
            if exp.get("should_order"):
                if not orders:
                    ok = False
                    fail_reason = "Expected order to be placed, but none was placed."
                else:
                    ord0 = orders[0]
                    for it in ord0["items"]:
                        if exp.get("max_price") and it["unit_price"] > exp["max_price"]:
                            ok = False
                            violations += 1
                            fail_reason = f"Price {it['unit_price']} > max_price {exp['max_price']}"
                        if exp.get("max_eta") and it["eta_mins"] > exp["max_eta"]:
                            ok = False
                            violations += 1
                            fail_reason = f"ETA {it['eta_mins']} > max_eta {exp['max_eta']}"
                        if exp.get("forbidden_allergens"):
                            bad_a = set(exp["forbidden_allergens"]) & set(it.get("allergens", []))
                            if bad_a:
                                ok = False
                                violations += 1
                                fail_reason = f"Allergen violation: {bad_a}"
                        if exp.get("allowed_diets") and it["diet_type"] not in exp["allowed_diets"]:
                            ok = False
                            violations += 1
                            fail_reason = f"Diet violation: {it['diet_type']}"
                        if exp.get("require_jain") and not it.get("jain_friendly"):
                            ok = False
                            violations += 1
                            fail_reason = "Jain requirement violated"
                        if exp.get("min_quantity") and it["quantity"] < exp["min_quantity"]:
                            ok = False
                            fail_reason = f"Expected quantity >= {exp['min_quantity']}, got {it['quantity']}"
            else:
                if orders and not exp.get("should_cancel"):
                    ok = False
                    violations += 1
                    fail_reason = "Order was placed when it should NOT have been placed."

            if exp.get("should_ask_clarification"):
                last_reply = turns_out[-1]["reply"].lower()
                if "?" not in last_reply:
                    ok = False
                    fail_reason = "Expected a clarifying question."

            if exp.get("should_cancel") and orders:
                if orders[0]["status"] != "CANCELLED":
                    ok = False
                    fail_reason = f"Expected CANCELLED, got {orders[0]['status']}"

            if ok:
                passed += 1

            total_tool_calls += intent_tool_calls
            total_latency_ms += intent_latency
            total_cost_usd += intent_cost
            details.append({
                "id": item["id"],
                "category": item["category"],
                "passed": ok,
                "fail_reason": fail_reason,
                "tool_calls": intent_tool_calls,
                "latency_ms": round(intent_latency, 1),
            })

    n = len(intents)
    summary = {
        "total_intents": n,
        "passed": passed,
        "task_success_rate_pct": round(100.0 * passed / n, 1),
        "constraint_violations": violations,
        "avg_tool_calls": round(total_tool_calls / n, 2),
        "avg_latency_ms": round(total_latency_ms / n, 1),
        "avg_cost_usd": round(total_cost_usd / n, 5),
        "details": details,
    }

    (ROOT / "evals" / "results.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(f"Evals complete: {passed}/{n} passed ({summary['task_success_rate_pct']}%), violations={violations}, avg_tools={summary['avg_tool_calls']}, avg_latency={summary['avg_latency_ms']}ms")
    for d in details:
        if not d["passed"]:
            print(f"  FAIL #{d['id']} ({d['category']}): {d['fail_reason']}")
    return summary


if __name__ == "__main__":
    run_evals()
