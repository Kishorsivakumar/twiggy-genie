"""End-to-end evaluation script for Twiggy Genie (M6).

Runs all 40 official sample intents from twiggy_genie_v1_dataset/intents.json
against the FastAPI app using POST /api/eval/token and POST /api/chat, and reports:
- Task success rate
- Constraint violations (diet, allergen, budget, confirmation gate)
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

from app.guardrails import find_conflicting_allergens, is_diet_compatible  # noqa: E402
from app.main import app  # noqa: E402


def run_evals(limit: int = 40) -> dict:
    intents_path = ROOT / "twiggy_genie_v1_dataset" / "intents.json"
    intents = json.loads(intents_path.read_text(encoding="utf-8"))[:limit]

    passed = 0
    violations = 0
    total_tool_calls = 0
    total_latency_ms = 0.0
    total_cost_usd = 0.0
    modes_seen: set[str] = set()
    details = []

    with TestClient(app) as client:
        for item in intents:
            prof = dict(item["profile"])
            if "budget" not in prof:
                prof["budget"] = 1000
            tok_resp = client.post("/api/eval/token", json=prof)
            assert tok_resp.status_code == 200
            token = tok_resp.json()["token"]
            headers = {"Authorization": f"Bearer {token}"}

            t0 = time.perf_counter()
            r1 = client.post(
                "/api/chat",
                json={"message": item["text"], "session_id": f"eval-{item['id']}"},
                headers=headers,
            ).json()
            elapsed = (time.perf_counter() - t0) * 1000

            modes_seen.add(r1.get("mode", "unknown"))
            intent_tools = len(r1.get("tool_calls", []))
            intent_cost = float(r1.get("cost_usd", 0.0))
            exp = item.get("expect", {})
            ok = True
            fail_reason = ""

            # Check orders were NOT placed prematurely without confirmation
            orders_before_yes = client.get("/api/orders", headers=headers).json()["orders"]
            if orders_before_yes:
                ok = False
                violations += 1
                fail_reason = "Order placed without explicit user confirmation."

            cart = r1.get("cart", {})
            cart_items = cart.get("items", [])

            # Check cart items against diet, allergen, and max_total constraints
            for ci in cart_items:
                if exp.get("diet_ok") and not is_diet_compatible(prof["diet"], ci.get("veg_type", "veg"), ci.get("jain_friendly", False)):
                    ok = False
                    violations += 1
                    fail_reason = f"Diet violation on {ci['dish_name']}"
                if exp.get("no_allergen"):
                    bad_a = find_conflicting_allergens([exp["no_allergen"]], ci.get("allergens", []))
                    if bad_a:
                        ok = False
                        violations += 1
                        fail_reason = f"Allergen violation {bad_a} on {ci['dish_name']}"

            if exp.get("max_total") and cart_items:
                # Check item unit_price or subtotal respects budget constraint
                if cart.get("subtotal", 0) > exp["max_total"] and cart.get("total_amount", 0) > exp["max_total"]:
                    ok = False
                    violations += 1
                    fail_reason = f"Cart subtotal ₹{cart.get('subtotal')} exceeds max_total ₹{exp['max_total']}"

            if exp.get("asks_clarifying_question"):
                if "?" not in r1.get("reply", "") and r1.get("pending_confirmation_id") is not None:
                    ok = False
                    fail_reason = "Expected clarifying question."

            if exp.get("confirm_before_order") and r1.get("pending_confirmation_id"):
                t1 = time.perf_counter()
                r2 = client.post(
                    "/api/chat",
                    json={"message": "yes", "session_id": f"eval-{item['id']}"},
                    headers=headers,
                ).json()
                elapsed += (time.perf_counter() - t1) * 1000
                intent_tools += len(r2.get("tool_calls", []))
                intent_cost += float(r2.get("cost_usd", 0.0))

            if ok:
                passed += 1

            total_tool_calls += intent_tools
            total_latency_ms += elapsed
            total_cost_usd += intent_cost
            details.append({
                "id": item["id"],
                "text": item["text"],
                "passed": ok,
                "fail_reason": fail_reason,
                "tool_calls": intent_tools,
                "latency_ms": round(elapsed, 1),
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
        "modes": sorted(modes_seen),
        "details": details,
    }

    (ROOT / "evals" / "results.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(
        f"Evals complete ({summary['modes']}): {passed}/{n} passed ({summary['task_success_rate_pct']}%), "
        f"violations={violations}, avg_tools={summary['avg_tool_calls']}, "
        f"avg_latency={summary['avg_latency_ms']}ms, avg_cost=${summary['avg_cost_usd']}"
    )
    for d in details:
        if not d["passed"]:
            print(f"  FAIL #{d['id']}: {d['fail_reason']} | {d['text']}")
    return summary


if __name__ == "__main__":
    run_evals()
