import os

from dotenv import load_dotenv
from pathlib import Path

load_dotenv(Path(__file__).resolve().parent / ".env")

if os.environ.get("NODE_ENV") == "production" and not os.environ.get("APP_ORIGIN", "").startswith("https://"):
    raise SystemExit("Set an HTTPS APP_ORIGIN in production.")

import uvicorn

uvicorn.run("fitness_backend.app:app", host=os.environ.get("HOST", "127.0.0.1"), port=int(os.environ.get("PORT", "4173")), workers=1)
