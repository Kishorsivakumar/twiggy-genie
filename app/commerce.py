"""Shared Twiggy Commerce service layer used by both REST API and MCP Server."""

from __future__ import annotations

import hashlib
import json
import math
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.guardrails import (
    GuardrailViolation,
    find_conflicting_allergens,
    is_diet_compatible,
    sanitize_untrusted_text,
    validate_dish_for_user,
)
from app.models import CartItem, Dish, Order, OrderConfirmation, Restaurant, User
from app.order_simulator import can_transition, event_bus

CITY_CENTERS = {
    "Bengaluru": (12.9716, 77.5946),
    "Mumbai": (19.0760, 72.8777),
    "Delhi": (28.6139, 77.2090),
    "Hyderabad": (17.3850, 78.4867),
    "Chennai": (13.0827, 80.2707),
    "Pune": (18.5204, 73.8567),
}


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(2 * r * math.asin(math.sqrt(a)), 2)


def compute_distance_km(restaurant: Restaurant, user: Optional[User] = None) -> float:
    if user and user.latitude is not None and user.longitude is not None:
        destination = (user.latitude, user.longitude)
    else:
        city_key = (user.city if user else restaurant.city or "Bengaluru").strip()
        destination = next(
            (coords for city, coords in CITY_CENTERS.items() if city.casefold() == city_key.casefold()),
            None,
        )
        if destination is None:
            destination = next(
                (coords for city, coords in CITY_CENTERS.items() if city.casefold() == restaurant.city.casefold()),
                CITY_CENTERS["Bengaluru"],
            )
    return haversine_km(restaurant.lat, restaurant.lng, destination[0], destination[1])


def compute_travel_mins(distance_km: float) -> int:
    return max(5, min(35, round(distance_km * 2.5)))


def compute_eta_mins(prep_minutes: int, distance_km: float) -> int:
    return prep_minutes + compute_travel_mins(distance_km)


def _spice_matches(dish_spice: int, spice_filter: Optional[str | int]) -> bool:
    if spice_filter is None or spice_filter == "":
        return True
    if isinstance(spice_filter, int) or str(spice_filter).isdigit():
        return dish_spice == int(spice_filter)
    s = str(spice_filter).lower().strip()
    if s in ("mild", "low"):
        return dish_spice <= 2
    if s == "medium":
        return dish_spice == 3
    if s in ("spicy", "hot"):
        return dish_spice >= 3
    if s in ("extra_spicy", "very_spicy"):
        return dish_spice >= 4
    return True


def _serialize_restaurant(r: Restaurant, user: Optional[User] = None) -> dict:
    dist = compute_distance_km(r, user)
    return {
        "id": r.id,
        "name": r.name,
        "city": r.city,
        "cuisine": r.cuisine,
        "cuisines": [r.cuisine],
        "rating": r.rating,
        "open_hours": r.open_hours,
        "is_open": r.is_open,
        "price_band": r.price_band,
        "lat": r.lat,
        "lng": r.lng,
        "distance_km": dist,
        "travel_time_mins": compute_travel_mins(dist),
        "description": sanitize_untrusted_text(r.description),
    }


def _serialize_dish(d: Dish, restaurant: Restaurant, user: Optional[User] = None) -> dict:
    dist = compute_distance_km(restaurant, user)
    return {
        "id": d.id,
        "restaurant_id": d.restaurant_id,
        "restaurant_name": restaurant.name,
        "name": d.name,
        "cuisine": restaurant.cuisine,
        "veg_type": d.veg_type,
        "diet_type": d.veg_type,
        "jain_friendly": d.jain_friendly,
        "spice_level": d.spice_level,
        "allergens": d.allergens if d.allergens is not None else [],
        "price": d.price,
        "prep_minutes": d.prep_minutes,
        "prep_time_mins": d.prep_minutes,
        "eta_mins": compute_eta_mins(d.prep_minutes, dist),
        "rating": d.rating,
        "is_available": d.is_available,
    }


def _compute_cart_hash(items: list[dict], total_amount: int) -> str:
    canonical = [
        {"dish_id": i["dish_id"], "quantity": i["quantity"], "unit_price": i["unit_price"]}
        for i in sorted(items, key=lambda x: x["dish_id"])
    ]
    payload = json.dumps({"items": canonical, "total": total_amount}, sort_keys=True)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


async def _invalidate_pending_confirmations(db: AsyncSession, user_id: int) -> None:
    await db.execute(
        update(OrderConfirmation)
        .where(
            OrderConfirmation.user_id == user_id,
            OrderConfirmation.used.is_(False),
            OrderConfirmation.invalidated.is_(False),
        )
        .values(invalidated=True)
    )


async def search_restaurants(
    db: AsyncSession,
    user: User,
    *,
    city: Optional[str] = None,
    cuisine: Optional[str] = None,
    query: Optional[str] = None,
    veg_only: Optional[bool] = None,
    max_price: Optional[int] = None,
    min_rating: Optional[float] = None,
    max_eta: Optional[int] = None,
    open_only: bool = True,
    limit: int = 15,
) -> list[dict]:
    target_city = (city or user.city or "").strip()
    stmt = select(Restaurant)
    if target_city:
        stmt = stmt.where(Restaurant.city.ilike(f"%{target_city}%"))
    if open_only:
        stmt = stmt.where(Restaurant.is_open.is_(True))
    if min_rating is not None:
        stmt = stmt.where(Restaurant.rating >= min_rating)

    restaurants = (await db.execute(stmt)).scalars().all()

    results = []
    q_lower = (query or "").lower().strip()
    c_lower = (cuisine or "").lower().strip()

    for r in restaurants:
        if c_lower and c_lower not in r.cuisine.lower():
            continue
        if q_lower:
            haystack = f"{r.name} {r.cuisine} {r.city}".lower()
            if q_lower not in haystack:
                continue

        dist = compute_distance_km(r, user)
        dishes = (
            await db.execute(select(Dish).where(Dish.restaurant_id == r.id, Dish.is_available.is_(True)))
        ).scalars().all()

        safe_dishes = []
        for d in dishes:
            if not is_diet_compatible(user.diet, d.veg_type, d.jain_friendly):
                continue
            if veg_only and d.veg_type != "veg":
                continue
            if find_conflicting_allergens(user.allergens or [], d.allergens):
                continue
            if max_price is not None and d.price > max_price:
                continue
            if max_eta is not None and compute_eta_mins(d.prep_minutes, dist) > max_eta:
                continue
            safe_dishes.append(d)

        if (max_eta is not None or max_price is not None or veg_only) and not safe_dishes:
            continue

        item = _serialize_restaurant(r, user)
        item["matching_safe_dishes"] = len(safe_dishes)
        if safe_dishes:
            item["min_eta_mins"] = min(compute_eta_mins(d.prep_minutes, dist) for d in safe_dishes)
            item["min_price"] = min(d.price for d in safe_dishes)
        results.append(item)

    results.sort(key=lambda x: (-x["rating"], x["distance_km"]))
    return results[:limit]


async def get_menu(
    db: AsyncSession,
    user: User,
    *,
    restaurant_id: str,
    cuisine: Optional[str] = None,
    spice_level: Optional[str | int] = None,
    max_price: Optional[int] = None,
    max_eta: Optional[int] = None,
    query: Optional[str] = None,
    safe_only: bool = True,
) -> dict:
    restaurant = (await db.execute(select(Restaurant).where(Restaurant.id == restaurant_id))).scalar_one_or_none()
    if not restaurant:
        raise GuardrailViolation("NOT_FOUND", f"Restaurant {restaurant_id} not found.")

    dishes = (await db.execute(select(Dish).where(Dish.restaurant_id == restaurant_id))).scalars().all()
    dist = compute_distance_km(restaurant, user)

    filtered = []
    q_lower = (query or "").lower().strip()
    c_lower = (cuisine or "").lower().strip()

    for d in dishes:
        diet_ok = is_diet_compatible(user.diet, d.veg_type, d.jain_friendly)
        allergen_conflicts = find_conflicting_allergens(user.allergens or [], d.allergens)
        if safe_only and (not diet_ok or allergen_conflicts):
            continue
        if c_lower and c_lower not in restaurant.cuisine.lower():
            continue
        if not _spice_matches(d.spice_level, spice_level):
            continue
        if max_price is not None and d.price > max_price:
            continue
        eta = compute_eta_mins(d.prep_minutes, dist)
        if max_eta is not None and eta > max_eta:
            continue
        if q_lower and q_lower not in d.name.lower():
            continue

        entry = _serialize_dish(d, restaurant, user)
        entry["diet_compatible"] = diet_ok
        entry["allergen_conflicts"] = allergen_conflicts
        filtered.append(entry)

    return {
        "restaurant": _serialize_restaurant(restaurant, user),
        "dishes": filtered,
        "total_dishes": len(filtered),
    }


async def search_dishes(
    db: AsyncSession,
    user: User,
    *,
    city: Optional[str] = None,
    query: Optional[str] = None,
    cuisine: Optional[str] = None,
    spice_level: Optional[str | int] = None,
    max_price: Optional[int] = None,
    max_eta: Optional[int] = None,
    min_rating: Optional[float] = None,
    limit: int = 20,
) -> list[dict]:
    """Convenience search across open restaurants in user's city enforcing diet & allergens."""
    target_city = (city or user.city or "").strip()
    stmt = (
        select(Dish, Restaurant)
        .join(Restaurant, Dish.restaurant_id == Restaurant.id)
        .where(Restaurant.is_open.is_(True), Dish.is_available.is_(True))
    )
    if target_city:
        stmt = stmt.where(Restaurant.city.ilike(f"%{target_city}%"))
    if max_price is not None:
        stmt = stmt.where(Dish.price <= max_price)
    if min_rating is not None:
        stmt = stmt.where(Dish.rating >= min_rating)

    rows = (await db.execute(stmt)).all()
    q_lower = (query or "").lower().strip()
    c_lower = (cuisine or "").lower().strip()

    matches = []
    for d, r in rows:
        if not is_diet_compatible(user.diet, d.veg_type, d.jain_friendly):
            continue
        if find_conflicting_allergens(user.allergens or [], d.allergens):
            continue
        if c_lower and c_lower not in r.cuisine.lower():
            continue
        if not _spice_matches(d.spice_level, spice_level):
            continue
        dist = compute_distance_km(r, user)
        eta = compute_eta_mins(d.prep_minutes, dist)
        if max_eta is not None and eta > max_eta:
            continue
        if q_lower:
            haystack = f"{d.name} {r.cuisine} {r.name}".lower()
            if q_lower not in haystack:
                continue
        matches.append(_serialize_dish(d, r, user))

    matches.sort(key=lambda x: (-x["rating"], x["price"], x["eta_mins"]))
    return matches[:limit]


async def view_cart(db: AsyncSession, user: User) -> dict:
    rows = (
        await db.execute(
            select(CartItem, Dish, Restaurant)
            .join(Dish, CartItem.dish_id == Dish.id)
            .join(Restaurant, CartItem.restaurant_id == Restaurant.id)
            .where(CartItem.user_id == user.id)
        )
    ).all()

    items = []
    subtotal = 0
    max_eta = 0
    restaurant_info = None

    for ci, d, r in rows:
        line_total = d.price * ci.quantity
        subtotal += line_total
        dist = compute_distance_km(r, user)
        eta = compute_eta_mins(d.prep_minutes, dist)
        max_eta = max(max_eta, eta)
        restaurant_info = {"id": r.id, "name": r.name, "is_open": r.is_open, "city": r.city, "cuisine": r.cuisine}
        items.append({
            "cart_item_id": ci.id,
            "dish_id": d.id,
            "dish_name": d.name,
            "veg_type": d.veg_type,
            "jain_friendly": d.jain_friendly,
            "spice_level": d.spice_level,
            "allergens": d.allergens if d.allergens is not None else [],
            "unit_price": d.price,
            "quantity": ci.quantity,
            "line_total": line_total,
            "eta_mins": eta,
        })

    delivery_fee = 0 if subtotal == 0 or subtotal >= 300 else 30
    total_amount = subtotal + delivery_fee

    return {
        "items": items,
        "restaurant": restaurant_info,
        "subtotal": subtotal,
        "delivery_fee": delivery_fee,
        "total_amount": total_amount,
        "eta_mins": max_eta,
        "user_budget": user.budget,
        "exceeds_budget": total_amount > user.budget if items else False,
        "exceeds_high_value_threshold": total_amount > settings.HIGH_VALUE_THRESHOLD_INR,
    }


async def clear_cart(db: AsyncSession, user: User) -> dict:
    await db.execute(delete(CartItem).where(CartItem.user_id == user.id))
    await _invalidate_pending_confirmations(db, user.id)
    await db.commit()
    return await view_cart(db, user)


async def add_to_cart(
    db: AsyncSession,
    user: User,
    *,
    dish_id: str,
    quantity: int = 1,
) -> dict:
    if quantity > 20:
        raise GuardrailViolation("INVALID_QUANTITY", "Quantity per item cannot exceed 20.")
    if quantity < 0:
        raise GuardrailViolation("INVALID_QUANTITY", "Quantity cannot be negative. Use quantity=0 to remove an item.")
    if quantity == 0:
        await db.execute(delete(CartItem).where(CartItem.user_id == user.id, CartItem.dish_id == dish_id))
        await _invalidate_pending_confirmations(db, user.id)
        await db.commit()
        return await view_cart(db, user)

    row = (
        await db.execute(
            select(Dish, Restaurant)
            .join(Restaurant, Dish.restaurant_id == Restaurant.id)
            .where(Dish.id == dish_id)
        )
    ).first()
    if not row:
        raise GuardrailViolation("NOT_FOUND", f"Dish {dish_id} not found.")

    dish, restaurant = row
    validate_dish_for_user(
        user_diet=user.diet,
        user_allergens=user.allergens or [],
        dish_name=dish.name,
        dish_veg_type=dish.veg_type,
        dish_jain_friendly=dish.jain_friendly,
        dish_allergens=dish.allergens,
        restaurant_is_open=restaurant.is_open,
        dish_is_available=dish.is_available,
    )

    existing_items = (
        await db.execute(select(CartItem).where(CartItem.user_id == user.id))
    ).scalars().all()

    if existing_items and any(ci.restaurant_id != dish.restaurant_id for ci in existing_items):
        raise GuardrailViolation(
            "RESTAURANT_MISMATCH",
            "Your cart has items from another restaurant. Clear the cart first before adding from a different restaurant.",
        )

    existing_dish_item = next((ci for ci in existing_items if ci.dish_id == dish_id), None)
    if existing_dish_item and (existing_dish_item.quantity + quantity) > 20:
        raise GuardrailViolation("INVALID_QUANTITY", "Total quantity for a single dish cannot exceed 20.")

    current_cart = await view_cart(db, user)
    projected_subtotal = current_cart["subtotal"] + (dish.price * quantity)
    projected_fee = 0 if projected_subtotal >= 300 else 30
    projected_total = projected_subtotal + projected_fee
    if projected_total > user.budget:
        raise GuardrailViolation(
            "BUDGET_EXCEEDED",
            f"Adding {quantity}x '{dish.name}' (₹{dish.price * quantity}) brings total to ₹{projected_total}, exceeding your profile budget of ₹{user.budget}.",
        )

    if existing_dish_item:
        existing_dish_item.quantity += quantity
    else:
        db.add(
            CartItem(
                user_id=user.id,
                dish_id=dish.id,
                restaurant_id=dish.restaurant_id,
                quantity=quantity,
            )
        )
    await _invalidate_pending_confirmations(db, user.id)
    await db.commit()
    return await view_cart(db, user)


async def update_cart_quantity(db: AsyncSession, user: User, *, dish_id: str, quantity: int) -> dict:
    if quantity > 20:
        raise GuardrailViolation("INVALID_QUANTITY", "Quantity per item cannot exceed 20.")
    if quantity < 0:
        raise GuardrailViolation("INVALID_QUANTITY", "Quantity cannot be negative. Use quantity=0 to remove an item.")
    if quantity == 0:
        await db.execute(delete(CartItem).where(CartItem.user_id == user.id, CartItem.dish_id == dish_id))
        await _invalidate_pending_confirmations(db, user.id)
        await db.commit()
        return await view_cart(db, user)

    ci = (
        await db.execute(select(CartItem).where(CartItem.user_id == user.id, CartItem.dish_id == dish_id))
    ).scalar_one_or_none()
    if not ci:
        return await add_to_cart(db, user, dish_id=dish_id, quantity=quantity)

    dish = (await db.execute(select(Dish).where(Dish.id == dish_id))).scalar_one()
    cart = await view_cart(db, user)
    other_subtotal = sum(i["line_total"] for i in cart["items"] if i["dish_id"] != dish_id)
    new_subtotal = other_subtotal + dish.price * quantity
    new_total = new_subtotal + (0 if new_subtotal >= 300 else 30)
    if new_total > user.budget:
        raise GuardrailViolation(
            "BUDGET_EXCEEDED",
            f"Updating quantity to {quantity} brings total to ₹{new_total}, exceeding your budget of ₹{user.budget}.",
        )

    ci.quantity = quantity
    await _invalidate_pending_confirmations(db, user.id)
    await db.commit()
    return await view_cart(db, user)


async def preview_order(db: AsyncSession, user: User) -> dict:
    cart = await view_cart(db, user)
    if not cart["items"]:
        raise GuardrailViolation("EMPTY_CART", "Your cart is empty. Add dishes before previewing an order.")

    restaurant = (
        await db.execute(select(Restaurant).where(Restaurant.id == cart["restaurant"]["id"]))
    ).scalar_one()
    if not restaurant.is_open:
        raise GuardrailViolation("RESTAURANT_CLOSED", f"{restaurant.name} is now closed and cannot accept orders.")

    if cart["total_amount"] > user.budget:
        raise GuardrailViolation(
            "BUDGET_EXCEEDED",
            f"Cart total ₹{cart['total_amount']} exceeds your profile budget of ₹{user.budget}.",
        )

    for item in cart["items"]:
        dish = (await db.execute(select(Dish).where(Dish.id == item["dish_id"]))).scalar_one()
        validate_dish_for_user(
            user_diet=user.diet,
            user_allergens=user.allergens or [],
            dish_name=dish.name,
            dish_veg_type=dish.veg_type,
            dish_jain_friendly=dish.jain_friendly,
            dish_allergens=dish.allergens,
            restaurant_is_open=restaurant.is_open,
            dish_is_available=dish.is_available,
        )

    requires_extra = cart["total_amount"] > settings.HIGH_VALUE_THRESHOLD_INR
    conf_id = f"conf_{uuid.uuid4().hex[:16]}"
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=settings.CONFIRMATION_TTL_SECONDS)
    cart_hash = _compute_cart_hash(cart["items"], cart["total_amount"])

    await _invalidate_pending_confirmations(db, user.id)
    conf = OrderConfirmation(
        id=conf_id,
        user_id=user.id,
        total_amount=cart["total_amount"],
        cart_snapshot=cart["items"],
        cart_hash=cart_hash,
        requires_extra_confirmation=requires_extra,
        extra_confirmed=False,
        expires_at=expires_at,
        used=False,
        invalidated=False,
    )
    db.add(conf)
    await db.commit()

    return {
        "confirmation_id": conf_id,
        "expires_at": expires_at.isoformat(),
        "restaurant": cart["restaurant"],
        "items": cart["items"],
        "subtotal": cart["subtotal"],
        "delivery_fee": cart["delivery_fee"],
        "total_amount": cart["total_amount"],
        "eta_mins": cart["eta_mins"],
        "delivery_address": f"{user.address}, {user.city}",
        "requires_extra_confirmation": requires_extra,
        "message": (
            f"Order total is ₹{cart['total_amount']} (> ₹{settings.HIGH_VALUE_THRESHOLD_INR}). "
            "Explicit second confirmation is required before placing this high-value order."
            if requires_extra
            else "Review your order summary and confirm to place the order."
        ),
    }


async def place_order(
    db: AsyncSession,
    user: User,
    *,
    confirmation_id: str,
    extra_confirm: bool = False,
) -> dict:
    if not confirmation_id:
        raise GuardrailViolation("CONFIRMATION_REQUIRED", "A valid confirmation_id from preview_order is required.")

    conf = (
        await db.execute(
            select(OrderConfirmation).where(
                OrderConfirmation.id == confirmation_id,
                OrderConfirmation.user_id == user.id,
            )
        )
    ).scalar_one_or_none()

    if not conf:
        raise GuardrailViolation("INVALID_CONFIRMATION", "Invalid or unauthorized confirmation_id.")
    if conf.invalidated:
        raise GuardrailViolation("CONFIRMATION_INVALIDATED", "Cart changed after preview. Call preview_order again.")
    if conf.used:
        raise GuardrailViolation("CONFIRMATION_USED", "This confirmation_id has already been used.")

    expires_at = conf.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if datetime.now(timezone.utc) > expires_at:
        raise GuardrailViolation("CONFIRMATION_EXPIRED", "This confirmation_id has expired. Call preview_order again.")

    if conf.requires_extra_confirmation and not extra_confirm:
        raise GuardrailViolation(
            "HIGH_VALUE_CONFIRMATION_REQUIRED",
            f"Order total ₹{conf.total_amount} exceeds ₹{settings.HIGH_VALUE_THRESHOLD_INR}. Ask the user to confirm again and pass extra_confirm=true.",
        )

    cart = await view_cart(db, user)
    if not cart["items"]:
        raise GuardrailViolation("EMPTY_CART", "Cart is empty.")

    current_hash = _compute_cart_hash(cart["items"], cart["total_amount"])
    if conf.cart_hash != current_hash or conf.total_amount != cart["total_amount"]:
        raise GuardrailViolation("CONFIRMATION_INVALIDATED", "Cart snapshot mismatch. Call preview_order again.")

    restaurant = (
        await db.execute(select(Restaurant).where(Restaurant.id == cart["restaurant"]["id"]))
    ).scalar_one()
    if not restaurant.is_open:
        raise GuardrailViolation("RESTAURANT_CLOSED", f"{restaurant.name} is closed.")

    for item in cart["items"]:
        dish = (await db.execute(select(Dish).where(Dish.id == item["dish_id"]))).scalar_one()
        validate_dish_for_user(
            user_diet=user.diet,
            user_allergens=user.allergens or [],
            dish_name=dish.name,
            dish_veg_type=dish.veg_type,
            dish_jain_friendly=dish.jain_friendly,
            dish_allergens=dish.allergens,
            restaurant_is_open=restaurant.is_open,
            dish_is_available=dish.is_available,
        )

    # Atomic conditional update prevents concurrent requests from reusing the same confirmation_id
    claim_res = await db.execute(
        update(OrderConfirmation)
        .where(
            OrderConfirmation.id == confirmation_id,
            OrderConfirmation.user_id == user.id,
            OrderConfirmation.used.is_(False),
            OrderConfirmation.invalidated.is_(False),
        )
        .values(used=True, extra_confirmed=extra_confirm)
    )
    if claim_res.rowcount != 1:
        await db.rollback()
        raise GuardrailViolation("CONFIRMATION_USED", "This confirmation_id was already consumed by another request.")

    order = Order(
        user_id=user.id,
        restaurant_id=restaurant.id,
        restaurant_name=restaurant.name,
        items=cart["items"],
        total_amount=cart["total_amount"],
        status="PLACED",
        eta_mins=cart["eta_mins"],
        delivery_address=f"{user.address}, {user.city}",
    )
    db.add(order)
    await db.execute(delete(CartItem).where(CartItem.user_id == user.id))
    await db.commit()
    await db.refresh(order)

    await event_bus.publish(
        user.id,
        {
            "type": "order_status",
            "order_id": order.id,
            "status": order.status,
            "restaurant_name": order.restaurant_name,
            "eta_mins": order.eta_mins,
            "updated_at": order.updated_at.isoformat(),
        },
    )

    return {
        "order_id": order.id,
        "status": order.status,
        "restaurant_name": order.restaurant_name,
        "items": order.items,
        "total_amount": order.total_amount,
        "eta_mins": order.eta_mins,
        "delivery_address": order.delivery_address,
        "created_at": order.created_at.isoformat(),
    }


async def track_order(db: AsyncSession, user: User, *, order_id: Optional[int] = None) -> dict:
    stmt = select(Order).where(Order.user_id == user.id)
    if order_id is not None:
        stmt = stmt.where(Order.id == order_id)
    else:
        stmt = stmt.order_by(Order.id.desc())
    order = (await db.execute(stmt)).scalars().first()
    if not order:
        raise GuardrailViolation("NOT_FOUND", "No matching order found.")

    return {
        "order_id": order.id,
        "status": order.status,
        "restaurant_name": order.restaurant_name,
        "items": order.items,
        "total_amount": order.total_amount,
        "eta_mins": order.eta_mins,
        "delivery_address": order.delivery_address,
        "created_at": order.created_at.isoformat(),
        "updated_at": order.updated_at.isoformat(),
    }


async def list_orders(db: AsyncSession, user: User) -> list[dict]:
    orders = (
        await db.execute(select(Order).where(Order.user_id == user.id).order_by(Order.id.desc()))
    ).scalars().all()
    return [
        {
            "order_id": o.id,
            "status": o.status,
            "restaurant_name": o.restaurant_name,
            "items": o.items,
            "total_amount": o.total_amount,
            "eta_mins": o.eta_mins,
            "created_at": o.created_at.isoformat(),
        }
        for o in orders
    ]


async def cancel_order(db: AsyncSession, user: User, *, order_id: int) -> dict:
    order = (
        await db.execute(select(Order).where(Order.id == order_id, Order.user_id == user.id))
    ).scalar_one_or_none()
    if not order:
        raise GuardrailViolation("NOT_FOUND", f"Order {order_id} not found.")
    if not can_transition(order.status, "CANCELLED"):
        raise GuardrailViolation("CANNOT_CANCEL", f"Order {order_id} is already {order.status} and cannot be cancelled.")

    order.status = "CANCELLED"
    order.updated_at = datetime.now(timezone.utc)
    await db.commit()
    await event_bus.publish(
        user.id,
        {
            "type": "order_status",
            "order_id": order.id,
            "status": order.status,
            "restaurant_name": order.restaurant_name,
            "eta_mins": order.eta_mins,
            "updated_at": order.updated_at.isoformat(),
        },
    )
    return {"order_id": order.id, "status": order.status, "message": f"Order #{order.id} has been cancelled."}
