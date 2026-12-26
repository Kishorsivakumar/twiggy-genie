from sqlalchemy import event, inspect, text
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase

from app.config import settings


engine = create_async_engine(
    settings.DATABASE_URL,
    echo=False,
    future=True,
)

AsyncSessionLocal = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


if engine.dialect.name == "sqlite":

    @event.listens_for(engine.sync_engine, "connect")
    def _set_sqlite_pragmas(dbapi_conn, _connection_record):
        cursor = dbapi_conn.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA busy_timeout=5000")
        cursor.close()


class Base(DeclarativeBase):
    pass


def _get_table_columns(sync_conn, table_name: str) -> dict:
    inspector = inspect(sync_conn)

    if not inspector.has_table(table_name):
        return {}

    return {
        column["name"]: column
        for column in inspector.get_columns(table_name)
    }


async def _run_safe_migrations(conn) -> None:
    """Add compatible columns and indexes without dropping existing data."""

    user_columns = await conn.run_sync(_get_table_columns, "users")
    if user_columns:
        if "latitude" not in user_columns:
            await conn.execute(
                text("ALTER TABLE users ADD COLUMN latitude FLOAT")
            )
        if "longitude" not in user_columns:
            await conn.execute(
                text("ALTER TABLE users ADD COLUMN longitude FLOAT")
            )

    confirmation_columns = await conn.run_sync(
        _get_table_columns,
        "order_confirmations",
    )
    if confirmation_columns:
        if "cart_hash" not in confirmation_columns:
            await conn.execute(
                text(
                    "ALTER TABLE order_confirmations "
                    "ADD COLUMN cart_hash VARCHAR(64) DEFAULT ''"
                )
            )
        if "invalidated" not in confirmation_columns:
            await conn.execute(
                text(
                    "ALTER TABLE order_confirmations "
                    "ADD COLUMN invalidated BOOLEAN DEFAULT FALSE"
                )
            )

    await conn.execute(
        text(
            "CREATE INDEX IF NOT EXISTS ix_cart_items_user_dish "
            "ON cart_items (user_id, dish_id)"
        )
    )
    await conn.execute(
        text(
            "CREATE INDEX IF NOT EXISTS ix_orders_user_status "
            "ON orders (user_id, status)"
        )
    )
    await conn.execute(
        text(
            "CREATE INDEX IF NOT EXISTS ix_order_confirmations_user_used "
            "ON order_confirmations (user_id, used)"
        )
    )


async def init_db() -> None:
    from app import models  # noqa: F401

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await _run_safe_migrations(conn)


async def get_db():
    async with AsyncSessionLocal() as session:
        yield session