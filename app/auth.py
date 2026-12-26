from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Header, status
from argon2 import PasswordHasher, exceptions as argon2_exceptions
from jose import JWTError, jwt
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.guardrails import normalize_allergen
from app.models import User

router = APIRouter(tags=["auth"])

DietType = Literal["veg", "jain", "eggetarian", "nonveg"]
password_hasher = PasswordHasher()


def hash_password(password: str) -> str:
    """Hash new passwords with Argon2id."""
    return password_hasher.hash(password)


def verify_password(password: str, stored: str) -> bool:
    """Verify current Argon2id hashes and legacy PBKDF2 hashes during migration."""
    if stored.startswith("$argon2id$"):
        try:
            return password_hasher.verify(stored, password)
        except (argon2_exceptions.VerificationError, argon2_exceptions.InvalidHashError):
            return False

    try:
        salt, expected_hex = stored.split("$", 1)
    except ValueError:
        return False
    if not salt or not expected_hex:
        return False
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000)
    return hmac.compare_digest(dk.hex(), expected_hex)


def create_access_token(user_id: int, email: str) -> str:
    expire = datetime.now(timezone.utc) + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    payload = {"sub": str(user_id), "email": email, "exp": expire}
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


async def resolve_user_from_token(token: str, db: AsyncSession) -> User:
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        user_id = int(payload.get("sub", 0))
    except (JWTError, ValueError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")

    user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    return user


async def get_current_user(
    authorization: Optional[str] = Header(default=None),
    db: AsyncSession = Depends(get_db),
) -> User:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing bearer token")
    token = authorization.split(" ", 1)[1].strip()
    return await resolve_user_from_token(token, db)


class SignupRequest(BaseModel):
    email: str
    password: str = Field(min_length=12, max_length=128)
    name: str = "Twiggy User"
    address: str = "12, MG Road"
    city: str = "Bengaluru"
    diet: DietType = "veg"
    allergens: list[str] = Field(default_factory=list)
    budget: int = Field(default=500, ge=50)
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)

    @model_validator(mode="after")
    def require_coordinate_pair(self):
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("latitude and longitude must be provided together")
        return self


class LoginRequest(BaseModel):
    email: str
    password: str


class ProfileUpdateRequest(BaseModel):
    name: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    diet: Optional[DietType] = None
    allergens: Optional[list[str]] = None
    budget: Optional[int] = Field(default=None, ge=50)
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)

    @model_validator(mode="after")
    def require_coordinate_pair(self):
        latitude_sent = "latitude" in self.model_fields_set
        longitude_sent = "longitude" in self.model_fields_set
        if latitude_sent != longitude_sent:
            raise ValueError("latitude and longitude must be updated together")
        if latitude_sent and (self.latitude is None) != (self.longitude is None):
            raise ValueError("latitude and longitude must both be set or both be null")
        return self


class EvalTokenRequest(BaseModel):
    diet: DietType = "veg"
    allergens: list[str] = Field(default_factory=list)
    city: str = "Bengaluru"
    budget: int = Field(default=500, ge=50)
    address: str = "Test Address, 1st Main"
    name: str = "Eval User"
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)

    @model_validator(mode="after")
    def require_coordinate_pair(self):
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("latitude and longitude must be provided together")
        return self


def serialize_user(user: User) -> dict:
    return {
        "id": user.id,
        "email": user.email,
        "name": user.name,
        "address": user.address,
        "city": user.city,
        "latitude": user.latitude,
        "longitude": user.longitude,
        "diet": user.diet,
        "allergens": user.allergens or [],
        "budget": user.budget,
    }


@router.post("/api/auth/signup")
async def signup(body: SignupRequest, db: AsyncSession = Depends(get_db)):
    existing = (await db.execute(select(User).where(User.email == body.email))).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=409, detail="Email already registered")

    user = User(
        email=body.email,
        password_hash=hash_password(body.password),
        name=body.name,
        address=body.address,
        city=body.city,
        latitude=body.latitude,
        longitude=body.longitude,
        diet=body.diet,
        allergens=sorted({normalize_allergen(a) for a in body.allergens if a.strip()}),
        budget=body.budget,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    token = create_access_token(user.id, user.email)
    return {"token": token, "user": serialize_user(user)}


@router.post("/api/auth/login")
async def login(body: LoginRequest, db: AsyncSession = Depends(get_db)):
    user = (await db.execute(select(User).where(User.email == body.email))).scalar_one_or_none()
    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    # Upgrade legacy PBKDF2 hashes after a successful login without forcing a reset.
    if not user.password_hash.startswith("$argon2id$"):
        user.password_hash = hash_password(body.password)
        await db.commit()
    token = create_access_token(user.id, user.email)
    return {"token": token, "user": serialize_user(user)}


@router.get("/api/auth/me")
async def me(user: User = Depends(get_current_user)):
    return {"user": serialize_user(user)}


@router.put("/api/auth/profile")
async def update_profile(
    body: ProfileUpdateRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    safety_changed = False
    if body.diet is not None and body.diet != user.diet:
        safety_changed = True
    if body.allergens is not None:
        normalized_allergens = sorted({normalize_allergen(a) for a in body.allergens if a.strip()})
        safety_changed = safety_changed or normalized_allergens != sorted(user.allergens or [])
    if body.name is not None:
        user.name = body.name
    if body.address is not None:
        user.address = body.address
    if body.city is not None:
        user.city = body.city
    if body.diet is not None:
        user.diet = body.diet
    if body.allergens is not None:
        user.allergens = normalized_allergens
    if body.budget is not None:
        user.budget = body.budget
    if "latitude" in body.model_fields_set and "longitude" in body.model_fields_set:
        user.latitude = body.latitude
        user.longitude = body.longitude
    elif body.address is not None or body.city is not None:
        # Address/city changes without replacement coordinates use the documented city-center fallback.
        user.latitude = None
        user.longitude = None
    if safety_changed:
        from sqlalchemy import update
        from app.models import OrderConfirmation
        await db.execute(
            update(OrderConfirmation)
            .where(OrderConfirmation.user_id == user.id, OrderConfirmation.used.is_(False))
            .values(invalidated=True)
        )
    await db.commit()
    await db.refresh(user)
    return {"user": serialize_user(user)}


@router.post("/api/eval/token")
async def create_eval_token(body: EvalTokenRequest, db: AsyncSession = Depends(get_db)):
    """Required automated-test contract: creates a fresh isolated user and returns a bearer token."""
    unique_email = f"eval-{uuid.uuid4().hex[:12]}@twiggy.test"
    user = User(
        email=unique_email,
        password_hash=hash_password(secrets.token_hex(12)),
        name=body.name,
        address=body.address,
        city=body.city,
        latitude=body.latitude,
        longitude=body.longitude,
        diet=body.diet,
        allergens=sorted({normalize_allergen(a) for a in body.allergens if a.strip()}),
        budget=body.budget,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    token = create_access_token(user.id, user.email)
    return {"token": token, "user_id": user.id, "profile": serialize_user(user)}
