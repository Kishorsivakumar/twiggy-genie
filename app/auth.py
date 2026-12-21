from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Header, status
from jose import JWTError, jwt
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.guardrails import normalize_allergen
from app.models import User

router = APIRouter(tags=["auth"])

DietType = Literal["veg", "jain", "eggetarian", "nonveg"]


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000)
    return f"{salt}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        salt, expected_hex = stored.split("$", 1)
    except ValueError:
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
    password: str = Field(min_length=4)
    name: str = "Twiggy User"
    address: str = "12, MG Road"
    city: str = "Bengaluru"
    diet: DietType = "veg"
    allergens: list[str] = Field(default_factory=list)
    budget: int = Field(default=500, ge=50)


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


class EvalTokenRequest(BaseModel):
    diet: DietType = "veg"
    allergens: list[str] = Field(default_factory=list)
    city: str = "Bengaluru"
    budget: int = Field(default=500, ge=50)
    address: str = "Test Address, 1st Main"
    name: str = "Eval User"


def serialize_user(user: User) -> dict:
    return {
        "id": user.id,
        "email": user.email,
        "name": user.name,
        "address": user.address,
        "city": user.city,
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
    if body.name is not None:
        user.name = body.name
    if body.address is not None:
        user.address = body.address
    if body.city is not None:
        user.city = body.city
    if body.diet is not None:
        user.diet = body.diet
    if body.allergens is not None:
        user.allergens = sorted({normalize_allergen(a) for a in body.allergens if a.strip()})
    if body.budget is not None:
        user.budget = body.budget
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
        diet=body.diet,
        allergens=sorted({normalize_allergen(a) for a in body.allergens if a.strip()}),
        budget=body.budget,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    token = create_access_token(user.id, user.email)
    return {"token": token, "user_id": user.id, "profile": serialize_user(user)}
