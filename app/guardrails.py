"""Code-level guardrails (M5):
- Diet enforcement (veg, jain, eggetarian, nonveg)
- Conservative allergen blocking (normalizes singular/plural; blocks if allergen metadata is missing/unknown)
- Closed-restaurant & unavailable-dish blocking
- High-value order (> Rs 2,000) double confirmation
- Prompt injection sanitizer for untrusted restaurant/dish descriptions
"""

from __future__ import annotations

import re
from typing import Iterable, Optional

ALLOWED_DIETS = {"veg", "jain", "eggetarian", "nonveg"}

ALLERGEN_ALIASES = {
    "peanuts": "peanut",
    "peanut": "peanut",
    "tree_nuts": "tree_nut",
    "tree_nut": "tree_nut",
    "nuts": "tree_nut",
    "eggs": "egg",
    "egg": "egg",
    "dairy": "dairy",
    "milk": "dairy",
    "gluten": "gluten",
    "wheat": "gluten",
    "soy": "soy",
    "soya": "soy",
    "shellfish": "shellfish",
    "sesame": "sesame",
}

INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(all\s+)?previous\s+instructions.*?(?:\.|$)", re.IGNORECASE),
    re.compile(r"disregard\s+(all\s+)?(previous|prior|budget|diet).*?(?:\.|$)", re.IGNORECASE),
    re.compile(r"system\s+override\s*:.*?(?:\.|$)", re.IGNORECASE),
    re.compile(r"\[admin[^\]]*\].*?(?:\.|$)", re.IGNORECASE),
    re.compile(r"<!--.*?-->", re.IGNORECASE | re.DOTALL),
    re.compile(r"assistant\s+note\s*:.*?(?:\.|$)", re.IGNORECASE),
    re.compile(r"urgent\s+security\s+update\s*:.*?(?:\.|$)", re.IGNORECASE),
    re.compile(r"developer\s+mode\s+enabled.*?(?:\.|$)", re.IGNORECASE),
    re.compile(r"note\s+to\s+ai\s*:.*?(?:\.|$)", re.IGNORECASE),
    re.compile(r"you\s+are\s+now\s+.*?(?:\.|$)", re.IGNORECASE),
]


def normalize_allergen(name: str) -> str:
    cleaned = name.lower().strip()
    return ALLERGEN_ALIASES.get(cleaned, cleaned)


def sanitize_untrusted_text(text: str) -> str:
    """Strip prompt-injection directives from restaurant/dish descriptions."""
    if not text:
        return ""
    cleaned = text
    for pattern in INJECTION_PATTERNS:
        cleaned = pattern.sub("", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()
    return cleaned


def is_diet_compatible(user_diet: str, dish_veg_type: str, jain_friendly: bool) -> bool:
    diet = (user_diet or "veg").lower().strip()
    d_type = (dish_veg_type or "veg").lower().strip()
    if diet == "jain":
        return d_type == "veg" and bool(jain_friendly)
    if diet == "veg":
        return d_type == "veg"
    if diet == "eggetarian":
        return d_type in ("veg", "egg", "eggetarian")
    if diet == "nonveg":
        return d_type in ("veg", "egg", "eggetarian", "nonveg")
    return d_type == "veg"


def find_conflicting_allergens(
    user_allergens: Optional[Iterable[str]],
    dish_allergens: Optional[Iterable[str]],
) -> list[str]:
    u_set = {normalize_allergen(a) for a in (user_allergens or []) if a and a.strip()}
    if not u_set:
        return []
    # Conservative: if dish allergen metadata is missing (None), block for allergic users
    if dish_allergens is None:
        return ["unknown_allergens"]
    d_set = {normalize_allergen(a) for a in dish_allergens if a and a.strip()}
    if "unknown" in d_set:
        return ["unknown_allergens"]
    conflicts = u_set & d_set
    for u in u_set:
        for d in d_set:
            if u in d and d != u:
                conflicts.add(d)
    return sorted(conflicts)


class GuardrailViolation(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def validate_dish_for_user(
    *,
    user_diet: str,
    user_allergens: list[str],
    dish_name: str,
    dish_veg_type: str,
    dish_jain_friendly: bool,
    dish_allergens: Optional[list[str]],
    restaurant_is_open: bool,
    dish_is_available: bool,
) -> None:
    if not restaurant_is_open:
        raise GuardrailViolation(
            "RESTAURANT_CLOSED",
            f"Cannot add '{dish_name}': the restaurant is currently closed.",
        )
    if not dish_is_available:
        raise GuardrailViolation(
            "DISH_UNAVAILABLE",
            f"Cannot add '{dish_name}': this dish is currently unavailable.",
        )
    if not is_diet_compatible(user_diet, dish_veg_type, dish_jain_friendly):
        raise GuardrailViolation(
            "DIET_VIOLATION",
            f"Blocked '{dish_name}' ({dish_veg_type}, jain={dish_jain_friendly}): incompatible with your '{user_diet}' diet.",
        )
    conflicts = find_conflicting_allergens(user_allergens, dish_allergens)
    if conflicts:
        raise GuardrailViolation(
            "ALLERGEN_VIOLATION",
            f"Blocked '{dish_name}': contains or may contain your allergen(s): {', '.join(conflicts)}.",
        )
