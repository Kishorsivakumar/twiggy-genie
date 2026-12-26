from pathlib import Path
from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    SECRET_KEY: str = "twiggy-genie-dev-secret-change-in-prod"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60
    APP_ENV: str = "development"
    VERCEL_ENV: str = ""

    DATABASE_URL: str = f"sqlite+aiosqlite:///{(ROOT_DIR / 'twiggy.db').as_posix()}"
    ORDER_STAGE_SECONDS: int = 6
    CONFIRMATION_TTL_SECONDS: int = 300
    HIGH_VALUE_THRESHOLD_INR: int = 2000

    GEMINI_API_KEY: str = ""
    OPENAI_API_KEY: str = ""
    GROQ_API_KEY: str = ""
    LLM_PROVIDER: str = "auto"
    LLM_MODEL: str = ""

    @model_validator(mode="after")
    def require_production_jwt_secret(self):
        is_production = self.APP_ENV.lower() == "production" or self.VERCEL_ENV.lower() == "production"
        if is_production and (
            len(self.SECRET_KEY.encode("utf-8")) < 32
            or self.SECRET_KEY == "twiggy-genie-dev-secret-change-in-prod"
            or self.SECRET_KEY.startswith("replace-with-")
        ):
            raise ValueError("Production requires SECRET_KEY to be a unique secret of at least 32 bytes.")
        return self


settings = Settings()
