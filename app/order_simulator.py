"""Background order lifecycle simulator & live SSE broadcaster (M2, G3).
Transitions orders: PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED.
"""

from __future__ import annotations

import asyncio
import json
from datetime import datetime, timezone
from typing import Dict, Set

from sqlalchemy import select

from app.config import settings
from app.database import AsyncSessionLocal
from app.models import Order

LIFECYCLE = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]

VALID_TRANSITIONS = {
    "PLACED": {"ACCEPTED", "CANCELLED"},
    "ACCEPTED": {"PREPARING", "CANCELLED"},
    "PREPARING": {"OUT_FOR_DELIVERY", "CANCELLED"},
    "OUT_FOR_DELIVERY": {"DELIVERED"},
    "DELIVERED": set(),
    "CANCELLED": set(),
}


def can_transition(current_status: str, next_status: str) -> bool:
    return next_status in VALID_TRANSITIONS.get(current_status, set())


class OrderEventBus:
    def __init__(self) -> None:
        self._subscribers: Dict[int, Set[asyncio.Queue]] = {}

    def subscribe(self, user_id: int) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue()
        self._subscribers.setdefault(user_id, set()).add(q)
        return q

    def unsubscribe(self, user_id: int, q: asyncio.Queue) -> None:
        if user_id in self._subscribers:
            self._subscribers[user_id].discard(q)

    async def publish(self, user_id: int, event: dict) -> None:
        for q in list(self._subscribers.get(user_id, set())):
            await q.put(json.dumps(event))


event_bus = OrderEventBus()


async def run_order_simulator(stop_event: asyncio.Event) -> None:
    """Periodically advance active orders through the delivery lifecycle."""
    while not stop_event.is_set():
        try:
            async with AsyncSessionLocal() as db:
                result = await db.execute(
                    select(Order).where(Order.status.in_(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"]))
                )
                active_orders = result.scalars().all()
                now = datetime.now(timezone.utc)
                for order in active_orders:
                    updated = order.updated_at
                    if updated.tzinfo is None:
                        updated = updated.replace(tzinfo=timezone.utc)
                    elapsed = (now - updated).total_seconds()
                    if elapsed >= settings.ORDER_STAGE_SECONDS:
                        idx = LIFECYCLE.index(order.status)
                        if idx + 1 < len(LIFECYCLE):
                            next_status = LIFECYCLE[idx + 1]
                            if can_transition(order.status, next_status):
                                order.status = next_status
                                order.updated_at = now
                                await db.commit()
                                await event_bus.publish(
                                    order.user_id,
                                    {
                                        "type": "order_status",
                                        "order_id": order.id,
                                        "status": order.status,
                                        "restaurant_name": order.restaurant_name,
                                        "eta_mins": order.eta_mins,
                                        "updated_at": now.isoformat(),
                                    },
                                )
        except Exception:
            pass

        try:
            await asyncio.wait_for(stop_event.wait(), timeout=2.0)
        except asyncio.TimeoutError:
            continue
