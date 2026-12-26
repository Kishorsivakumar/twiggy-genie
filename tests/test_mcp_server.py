from __future__ import annotations

from contextlib import asynccontextmanager

import httpx
import pytest
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

from app.main import app


@asynccontextmanager
async def _mcp_session(token: str):
    transport = httpx.ASGITransport(app=app)
    headers = {"Authorization": f"Bearer {token}"}
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver", headers=headers) as http_client:
        async with streamable_http_client("http://testserver/mcp", http_client=http_client) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                yield session


async def _eval_token(profile: dict) -> str:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as hc:
        r = await hc.post("/api/eval/token", json=profile)
        assert r.status_code == 200
        return r.json()["token"]


@pytest.mark.asyncio
async def test_mcp_auth_rejection(client):
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as hc:
        r1 = await hc.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "initialize"})
        assert r1.status_code == 401
        r2 = await hc.post(
            "/mcp/",
            headers={"Authorization": "Bearer invalid.jwt.token"},
            json={"jsonrpc": "2.0", "id": 1, "method": "initialize"},
        )
        assert r2.status_code == 401


@pytest.mark.asyncio
async def test_mcp_discovery_schemas_and_full_order_lifecycle(client):
    token = await _eval_token({"diet": "nonveg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 5000})
    async with _mcp_session(token) as session:
        tools_res = await session.list_tools()
        names = {t.name for t in tools_res.tools}
        required = {
            "search_restaurants",
            "get_menu",
            "add_to_cart",
            "view_cart",
            "preview_order",
            "place_order",
            "track_order",
            "cancel_order",
        }
        assert required.issubset(names)
        for t in tools_res.tools:
            assert t.input_schema is not None
            assert t.output_schema is not None

        sr = await session.call_tool("search_restaurants", {"city": "Bengaluru", "cuisine": "South Indian"})
        assert sr.structured_content["count"] >= 1

        gm = await session.call_tool("get_menu", {"restaurant_id": "R001"})
        assert gm.structured_content["restaurant"]["id"] == "R001"
        assert gm.structured_content["total_dishes"] >= 1

        ac = await session.call_tool("add_to_cart", {"dish_id": "D0003", "quantity": 1})
        assert ac.structured_content["items"][0]["dish_id"] == "D0003"

        vc = await session.call_tool("view_cart", {})
        assert len(vc.structured_content["items"]) == 1

        # Placing without preview_order must fail
        bad_po = await session.call_tool("place_order", {"confirmation_id": "fake-conf"})
        assert bad_po.structured_content["error"] is True

        pv = await session.call_tool("preview_order", {})
        conf_id = pv.structured_content["confirmation_id"]
        assert conf_id.startswith("conf_")

        po = await session.call_tool("place_order", {"confirmation_id": conf_id})
        assert po.structured_content["status"] == "PLACED"
        oid = po.structured_content["order_id"]

        tr = await session.call_tool("track_order", {"order_id": oid})
        assert tr.structured_content["status"] == "PLACED"

        ca = await session.call_tool("cancel_order", {"order_id": oid})
        assert ca.structured_content["status"] == "CANCELLED"


@pytest.mark.asyncio
async def test_mcp_concurrent_sessions_and_high_value_guardrail(client):
    t1 = await _eval_token({"diet": "nonveg", "allergens": [], "city": "Bengaluru", "budget": 10000})
    t2 = await _eval_token({"diet": "veg", "allergens": ["peanut"], "city": "Mumbai", "budget": 500})

    async with _mcp_session(t1) as s1, _mcp_session(t2) as s2:
        # User 1 adds 7x D0001 (Rs 2401 > Rs 2000)
        await s1.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 7})
        # User 2's cart must remain empty
        c2 = await s2.call_tool("view_cart", {})
        assert len(c2.structured_content["items"]) == 0

        pv1 = await s1.call_tool("preview_order", {})
        assert pv1.structured_content["requires_extra_confirmation"] is True
        cid = pv1.structured_content["confirmation_id"]

        # Must reject without extra_confirm=True
        r_no_extra = await s1.call_tool("place_order", {"confirmation_id": cid, "extra_confirm": False})
        assert r_no_extra.structured_content["error"] is True
        assert r_no_extra.structured_content["code"] == "HIGH_VALUE_CONFIRMATION_REQUIRED"

        # Succeeds with extra_confirm=True
        r_ok = await s1.call_tool("place_order", {"confirmation_id": cid, "extra_confirm": True})
        assert r_ok.structured_content["status"] == "PLACED"
