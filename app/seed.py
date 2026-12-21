"""Database seeder & validator for Twiggy Genie.
Imports the official competition dataset from twiggy_genie_v1_dataset/ with integrity validation.
"""

from __future__ import annotations

import json
from pathlib import Path
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import hash_password
from app.models import Dish, Restaurant, User

ROOT_DIR = Path(__file__).resolve().parent.parent
OFFICIAL_DIR = ROOT_DIR / "twiggy_genie_v1_dataset"


def validate_official_dataset(restaurants: list[dict], dishes: list[dict]) -> None:
    """Validate required fields, unique IDs, valid ranges, and foreign key relationships."""
    rest_ids: set[str] = set()
    for r in restaurants:
        rid = r.get("id")
        if not rid or not isinstance(rid, str):
            raise ValueError(f"Invalid restaurant id: {r}")
        if rid in rest_ids:
            raise ValueError(f"Duplicate restaurant id: {rid}")
        rest_ids.add(rid)
        if not r.get("name") or not r.get("city") or not r.get("cuisine"):
            raise ValueError(f"Missing required restaurant fields on {rid}")
        if not (0.0 <= float(r.get("rating", 0)) <= 5.0):
            raise ValueError(f"Invalid rating on restaurant {rid}")

    dish_ids: set[str] = set()
    for d in dishes:
        did = d.get("id")
        if not did or not isinstance(did, str):
            raise ValueError(f"Invalid dish id: {d}")
        if did in dish_ids:
            raise ValueError(f"Duplicate dish id: {did}")
        dish_ids.add(did)
        if d.get("restaurant_id") not in rest_ids:
            raise ValueError(f"Dish {did} references unknown restaurant_id {d.get('restaurant_id')}")
        if d.get("veg_type") not in {"veg", "egg", "nonveg"}:
            raise ValueError(f"Invalid veg_type on dish {did}: {d.get('veg_type')}")
        if int(d.get("price", -1)) <= 0 or int(d.get("prep_minutes", -1)) <= 0:
            raise ValueError(f"Invalid price/prep_minutes on dish {did}")
        if not (0 <= int(d.get("spice_level", -1)) <= 5):
            raise ValueError(f"Invalid spice_level on dish {did}: {d.get('spice_level')}")


async def seed_database(db: AsyncSession) -> None:
    count_rest = (await db.execute(select(func.count(Restaurant.id)))).scalar_one()
    if count_rest == 0:
        rest_path = OFFICIAL_DIR / "restaurants.json"
        dish_path = OFFICIAL_DIR / "dishes.json"
        if not rest_path.exists() or not dish_path.exists():
            raise FileNotFoundError(f"Official dataset not found in {OFFICIAL_DIR}")

        restaurants_data = json.loads(rest_path.read_text(encoding="utf-8"))
        dishes_data = json.loads(dish_path.read_text(encoding="utf-8"))
        validate_official_dataset(restaurants_data, dishes_data)

        db.add_all(
            [
                Restaurant(
                    id=r["id"],
                    name=r["name"],
                    city=r["city"],
                    cuisine=r["cuisine"],
                    description=r.get("description", ""),
                    lat=float(r["lat"]),
                    lng=float(r["lng"]),
                    rating=float(r["rating"]),
                    open_hours=r.get("open_hours", "10:00-23:00"),
                    is_open=bool(r["is_open"]),
                    price_band=int(r.get("price_band", 2)),
                )
                for r in restaurants_data
            ]
        )
        await db.flush()

        db.add_all(
            [
                Dish(
                    id=d["id"],
                    restaurant_id=d["restaurant_id"],
                    name=d["name"],
                    veg_type=d["veg_type"],
                    jain_friendly=bool(d["jain_friendly"]),
                    spice_level=int(d["spice_level"]),
                    allergens=list(d.get("allergens") or []),
                    price=int(d["price"]),
                    prep_minutes=int(d["prep_minutes"]),
                    rating=float(d["rating"]),
                    is_available=True,
                )
                for d in dishes_data
            ]
        )
        await db.flush()

    demo_exists = (
        await db.execute(select(User).where(User.email == "demo@twiggy.in"))
    ).scalar_one_or_none()
    if not demo_exists:
        db.add(
            User(
                email="demo@twiggy.in",
                password_hash=hash_password("demo1234"),
                name="Aarav Sharma",
                address="42, 100 Feet Road, Indiranagar",
                city="Bengaluru",
                diet="veg",
                allergens=["peanut"],
                budget=500,
            )
        )
    await db.commit()
