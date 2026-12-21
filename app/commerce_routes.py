from __future__ import annotations

import asyncio
import secrets
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import commerce
from app.auth import get_current_user, resolve_user_from_token
from app.database import get_db
from app.guardrails import GuardrailViolation
from app.models import Dish, GroupOrder, Restaurant, User
from app.order_simulator import event_bus

router = APIRouter(prefix="/api", tags=["commerce"])


def _handle_violation(exc: GuardrailViolation):
    code_map = {
        "NOT_FOUND": 404,
        "EMPTY_CART": 400,
        "CONFIRMATION_REQUIRED": 400,
        "INVALID_CONFIRMATION": 400,
        "CONFIRMATION_USED": 409,
        "CONFIRMATION_INVALIDATED": 409,
        "CONFIRMATION_EXPIRED": 410,
        "INVALID_QUANTITY": 400,
        "HIGH_VALUE_CONFIRMATION_REQUIRED": 428,
        "RESTAURANT_CLOSED": 400,
        "DISH_UNAVAILABLE": 400,
        "DIET_VIOLATION": 422,
        "ALLERGEN_VIOLATION": 422,
        "BUDGET_EXCEEDED": 422,
        "RESTAURANT_MISMATCH": 409,
        "CANNOT_CANCEL": 409,
    }
    raise HTTPException(status_code=code_map.get(exc.code, 400), detail={"code": exc.code, "message": exc.message})


@router.get("/restaurants")
async def api_search_restaurants(
    city: Optional[str] = None,
    cuisine: Optional[str] = None,
    query: Optional[str] = None,
    veg_only: Optional[bool] = None,
    max_price: Optional[int] = None,
    min_rating: Optional[float] = None,
    max_eta: Optional[int] = None,
    open_only: bool = True,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    results = await commerce.search_restaurants(
        db,
        user,
        city=city,
        cuisine=cuisine,
        query=query,
        veg_only=veg_only,
        max_price=max_price,
        min_rating=min_rating,
        max_eta=max_eta,
        open_only=open_only,
    )
    return {"restaurants": results}


@router.get("/restaurants/{restaurant_id}/menu")
async def api_get_menu(
    restaurant_id: str,
    cuisine: Optional[str] = None,
    spice_level: Optional[str] = None,
    max_price: Optional[int] = None,
    max_eta: Optional[int] = None,
    query: Optional[str] = None,
    safe_only: bool = True,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await commerce.get_menu(
            db,
            user,
            restaurant_id=restaurant_id,
            cuisine=cuisine,
            spice_level=spice_level,
            max_price=max_price,
            max_eta=max_eta,
            query=query,
            safe_only=safe_only,
        )
    except GuardrailViolation as exc:
        _handle_violation(exc)


@router.get("/dishes/search")
async def api_search_dishes(
    city: Optional[str] = None,
    query: Optional[str] = None,
    cuisine: Optional[str] = None,
    spice_level: Optional[str] = None,
    max_price: Optional[int] = None,
    max_eta: Optional[int] = None,
    min_rating: Optional[float] = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    dishes = await commerce.search_dishes(
        db, user, city=city, query=query, cuisine=cuisine, spice_level=spice_level,
        max_price=max_price, max_eta=max_eta, min_rating=min_rating,
    )
    return {"dishes": dishes}


class AddToCartRequest(BaseModel):
    dish_id: str
    quantity: int = Field(default=1, ge=0, le=20)


@router.get("/cart")
async def api_view_cart(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    return await commerce.view_cart(db, user)


@router.post("/cart/add")
async def api_add_to_cart(
    body: AddToCartRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await commerce.add_to_cart(db, user, dish_id=body.dish_id, quantity=body.quantity)
    except GuardrailViolation as exc:
        _handle_violation(exc)


@router.put("/cart/item")
async def api_update_cart(
    body: AddToCartRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await commerce.update_cart_quantity(db, user, dish_id=body.dish_id, quantity=body.quantity)
    except GuardrailViolation as exc:
        _handle_violation(exc)


@router.delete("/cart")
async def api_clear_cart(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    return await commerce.clear_cart(db, user)


@router.post("/orders/preview")
async def api_preview_order(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    try:
        return await commerce.preview_order(db, user)
    except GuardrailViolation as exc:
        _handle_violation(exc)


class PlaceOrderRequest(BaseModel):
    confirmation_id: str
    extra_confirm: bool = False


@router.post("/orders/place")
async def api_place_order(
    body: PlaceOrderRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await commerce.place_order(db, user, confirmation_id=body.confirmation_id, extra_confirm=body.extra_confirm)
    except GuardrailViolation as exc:
        _handle_violation(exc)


@router.get("/orders")
async def api_list_orders(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    return {"orders": await commerce.list_orders(db, user)}


@router.get("/orders/{order_id}")
async def api_track_order(order_id: int, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    try:
        return await commerce.track_order(db, user, order_id=order_id)
    except GuardrailViolation as exc:
        _handle_violation(exc)


@router.post("/orders/{order_id}/cancel")
async def api_cancel_order(order_id: int, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    try:
        return await commerce.cancel_order(db, user, order_id=order_id)
    except GuardrailViolation as exc:
        _handle_violation(exc)


@router.get("/orders/stream/live")
async def api_order_stream(token: str = Query(...), db: AsyncSession = Depends(get_db)):
    """SSE endpoint pushing live order status transitions (G3)."""
    user = await resolve_user_from_token(token, db)
    queue = event_bus.subscribe(user.id)

    async def event_generator():
        try:
            yield "data: {\"type\": \"connected\"}\n\n"
            while True:
                try:
                    data = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield f"data: {data}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            event_bus.unsubscribe(user.id, queue)

    return StreamingResponse(event_generator(), media_type="text/event-stream")


# Bonus: Group Orders via shared link
@router.post("/group-orders")
async def create_group_order(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    code = f"grp_{secrets.token_hex(4)}"
    grp = GroupOrder(id=code, creator_user_id=user.id, city=user.city, items=[])
    db.add(grp)
    await db.commit()
    return {"group_id": code, "share_url": f"/?group={code}", "city": grp.city, "items": []}


@router.get("/group-orders/{group_id}")
async def get_group_order(group_id: str, db: AsyncSession = Depends(get_db)):
    grp = (await db.execute(select(GroupOrder).where(GroupOrder.id == group_id))).scalar_one_or_none()
    if not grp:
        raise HTTPException(status_code=404, detail="Group order not found")
    return {"group_id": grp.id, "city": grp.city, "items": grp.items or []}


class GroupAddItem(BaseModel):
    dish_id: str
    quantity: int = Field(default=1, ge=1, le=10)
    added_by: str = "Friend"


@router.post("/group-orders/{group_id}/add")
async def add_to_group_order(group_id: str, body: GroupAddItem, db: AsyncSession = Depends(get_db)):
    grp = (await db.execute(select(GroupOrder).where(GroupOrder.id == group_id))).scalar_one_or_none()
    if not grp:
        raise HTTPException(status_code=404, detail="Group order not found")
    row = (
        await db.execute(
            select(Dish, Restaurant).join(Restaurant, Dish.restaurant_id == Restaurant.id).where(Dish.id == body.dish_id)
        )
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Dish not found")
    dish, rest = row
    if not rest.is_open:
        raise HTTPException(status_code=400, detail="Restaurant is closed")
    items = list(grp.items or [])
    items.append({
        "added_by": body.added_by,
        "dish_id": dish.id,
        "dish_name": dish.name,
        "restaurant_id": rest.id,
        "restaurant_name": rest.name,
        "price": dish.price,
        "quantity": body.quantity,
    })
    grp.items = items
    await db.commit()
    return {"group_id": grp.id, "city": grp.city, "items": grp.items}
