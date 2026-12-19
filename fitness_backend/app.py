import hashlib
import os
import time
from datetime import datetime, timedelta
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from .coach import API_KEY, ask
from .database import SessionLocal
from .models import Account, ChatMessage, Conversation, FitnessProfile, LoginSession, ProgressEntry
from .security import DUMMY_PASSWORD_HASH, field_etag, hash_password, new_session_token, token_digest, verify_password
from .validation import consent, conversations, credentials, profile, progress

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
PRODUCTION = os.environ.get("NODE_ENV") == "production"
APP_ORIGIN = os.environ.get("APP_ORIGIN", "").rstrip("/")
HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "4173"))
COOKIE = "__Host-fitness_buddy" if PRODUCTION else "fitness_buddy"
SESSION_SECONDS = 7 * 24 * 60 * 60
rate_buckets: dict[str, tuple[int, float]] = {}

app = FastAPI(title="Your Fitness Buddy API", docs_url=None, redoc_url=None)


def get_db():
    with SessionLocal() as db:
        yield db


def account_snapshot(db: Session, account: Account | None) -> dict:
    if account is None:
        return {"user": None, "profile": None, "progress": [], "conversations": [], "versions": {}, "aiConfigured": bool(API_KEY)}
    entries = db.scalars(select(ProgressEntry).where(ProgressEntry.account_id == account.id).order_by(ProgressEntry.entry_date)).all()
    threads = db.scalars(select(Conversation).options(selectinload(Conversation.messages)).where(Conversation.account_id == account.id).order_by(Conversation.updated_at, Conversation.id)).all()
    stored_profile = account.profile_record
    profile_data = ({"age": stored_profile.age, "sex": stored_profile.sex, "height": stored_profile.height,
                    "weight": stored_profile.weight, "goalWeight": stored_profile.goal_weight,
                    "experience": stored_profile.experience, "goal": stored_profile.goal,
                    "frequency": stored_profile.frequency, "activity": stored_profile.activity,
                    "diet": stored_profile.diet} if stored_profile else None)
    return {
        "user": {"email": account.email}, "profile": profile_data,
        "progress": [{"date": row.entry_date.isoformat(), "weight": row.weight, "calories": row.calories, "protein": row.protein, "workouts": row.workouts} for row in entries],
        "conversations": [{"id": row.external_id, "title": row.title, "messages": [{"role": m.role, "content": m.content} for m in row.messages]} for row in threads],
        "versions": {field: field_etag(account.id, field, getattr(account, f"{field}_version")) for field in ("profile", "progress", "conversations")},
        "aiConfigured": bool(API_KEY),
    }


def current_account(request: Request, db: Session) -> Account | None:
    token = request.cookies.get(COOKIE, "")
    if len(token) != 64 or any(ch not in "0123456789abcdef" for ch in token):
        return None
    record = db.get(LoginSession, token_digest(token))
    if not record or record.expires_at <= datetime.utcnow():
        return None
    return db.get(Account, record.account_id)


def require_account(request: Request, db: Session) -> Account:
    account = current_account(request, db)
    if not account:
        raise HTTPException(401, "Sign in to use this feature.")
    return account


def enforce_browser(request: Request, api: bool = False) -> None:
    allowed = {f"127.0.0.1:{PORT}", f"localhost:{PORT}", f"[::1]:{PORT}"}
    if APP_ORIGIN:
        from urllib.parse import urlsplit
        allowed = {urlsplit(APP_ORIGIN).netloc}
    if request.headers.get("host") not in allowed:
        raise HTTPException(421, "Open the configured application address.")
    origin = request.headers.get("origin")
    expected = APP_ORIGIN or f"http://{request.headers.get('host')}"
    if api and (request.headers.get("sec-fetch-site") == "cross-site" or (origin and origin != expected)):
        raise HTTPException(403, "Open this feature from the fitness app.")


def limit(key: str, maximum: int):
    now = time.monotonic()
    if len(rate_buckets) >= 10000 and key not in rate_buckets:
        expired = [bucket for bucket, (_, expiry) in rate_buckets.items() if expiry <= now]
        for bucket in expired:
            rate_buckets.pop(bucket, None)
        if len(rate_buckets) >= 10000:
            raise HTTPException(429, "Too many requests. Try again later.")
    count, expires = rate_buckets.get(key, (0, now + 900))
    if expires <= now:
        count, expires = 0, now + 900
    if count >= maximum:
        raise HTTPException(429, "Too many requests. Try again later.")
    rate_buckets[key] = count + 1, expires


def set_session(response: Response, token: str, age: int):
    response.set_cookie(COOKIE, token, max_age=age, path="/", httponly=True, secure=PRODUCTION, samesite="strict")


@app.middleware("http")
async def headers_and_origin(request: Request, call_next):
    rejected = None
    if request.url.path.startswith("/api/"):
        try:
            enforce_browser(request, api=True)
        except HTTPException as exc:
            rejected = JSONResponse({"error": exc.detail}, status_code=exc.status_code)
        size = request.headers.get("content-length")
        if not rejected and size and (not size.isdigit() or int(size) > 524288):
            rejected = JSONResponse({"error": "This request is too large."}, status_code=413)
    response = rejected or await call_next(request)
    response.headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data:; font-src 'self' https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    if PRODUCTION:
        response.headers["Strict-Transport-Security"] = "max-age=31536000"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(HTTPException)
async def api_error(_request: Request, exc: HTTPException):
    message = exc.detail if isinstance(exc.detail, str) else "The request could not be completed."
    return JSONResponse({"error": message}, status_code=exc.status_code, headers=exc.headers)


@app.get("/api/account")
def get_account(request: Request, db: Session = Depends(get_db)):
    return account_snapshot(db, current_account(request, db))


@app.post("/api/register", status_code=201)
def register(body: dict, request: Request, response: Response, db: Session = Depends(get_db)):
    email, password = credentials(body)
    consent(body.get("accountConsent"))
    limit(f"identity:{request.client.host if request.client else 'unknown'}", 60)
    limit(f"email:{hashlib.sha256(email.encode()).hexdigest()}", 12)
    if db.scalar(select(Account.id).where(Account.email == email)):
        raise HTTPException(409, "An account with that email already exists.")
    account = Account(email=email, password_hash=hash_password(password), consent_at=datetime.utcnow())
    db.add(account)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "An account with that email already exists.") from None
    token = new_session_token()
    db.add(LoginSession(token_hash=token_digest(token), account_id=account.id, expires_at=datetime.utcnow() + timedelta(seconds=SESSION_SECONDS)))
    db.commit()
    set_session(response, token, SESSION_SECONDS)
    return account_snapshot(db, account)


@app.post("/api/login")
def login(body: dict, request: Request, response: Response, db: Session = Depends(get_db)):
    email, password = credentials(body)
    limit(f"identity:{request.client.host if request.client else 'unknown'}", 60)
    limit(f"email:{hashlib.sha256(email.encode()).hexdigest()}", 12)
    account = db.scalar(select(Account).where(Account.email == email))
    valid, upgrade = verify_password(password, account.password_hash if account else DUMMY_PASSWORD_HASH)
    if not valid or not account:
        raise HTTPException(401, "Email or password is incorrect.")
    if upgrade:
        account.password_hash = hash_password(password)
    old = request.cookies.get(COOKIE, "")
    if len(old) == 64:
        db.execute(delete(LoginSession).where(LoginSession.token_hash == token_digest(old)))
    db.execute(delete(LoginSession).where(LoginSession.expires_at <= datetime.utcnow()))
    token = new_session_token()
    db.add(LoginSession(token_hash=token_digest(token), account_id=account.id, expires_at=datetime.utcnow() + timedelta(seconds=SESSION_SECONDS)))
    db.commit()
    set_session(response, token, SESSION_SECONDS)
    return account_snapshot(db, account)


@app.post("/api/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    token = request.cookies.get(COOKIE, "")
    if len(token) == 64:
        db.execute(delete(LoginSession).where(LoginSession.token_hash == token_digest(token)))
        db.commit()
    set_session(response, "", 0)
    return account_snapshot(db, None)


@app.delete("/api/account")
def delete_account(body: dict, request: Request, response: Response, db: Session = Depends(get_db)):
    account = require_account(request, db)
    limit(f"delete:{account.id}", 8)
    password = body.get("password")
    if not isinstance(password, str) or len(password) > 128 or not verify_password(password, account.password_hash)[0]:
        raise HTTPException(401, "Enter your current password.")
    db.delete(account)
    db.commit()
    set_session(response, "", 0)
    return account_snapshot(db, None)


@app.put("/api/{field}")
def update_field(field: str, body: dict, request: Request, response: Response, db: Session = Depends(get_db)):
    if field not in ("profile", "progress", "conversations"):
        raise HTTPException(404, "This feature could not be found.")
    account = require_account(request, db)
    consent(body.get("consent"))
    if field not in body:
        raise HTTPException(400, f"Enter {field} data.")
    value = {"profile": profile, "progress": progress, "conversations": conversations}[field](body[field])
    db.rollback()
    locked = db.scalar(select(Account).where(Account.id == account.id).with_for_update())
    if not locked:
        raise HTTPException(401, "Sign in to use this feature.")
    version_attr = f"{field}_version"
    expected = request.headers.get("if-match")
    if expected and expected != field_etag(locked.id, field, getattr(locked, version_attr)):
        db.rollback()
        raise HTTPException(412, "This information changed since you opened it. Review the latest data and try again.")
    if field == "profile":
        if value is None:
            if locked.profile_record:
                db.delete(locked.profile_record)
        elif locked.profile_record:
            locked.profile_record.age = value["age"]
            locked.profile_record.sex = value["sex"]
            locked.profile_record.height = value["height"]
            locked.profile_record.weight = value["weight"]
            locked.profile_record.goal_weight = value["goalWeight"]
            locked.profile_record.experience = value["experience"]
            locked.profile_record.goal = value["goal"]
            locked.profile_record.frequency = value["frequency"]
            locked.profile_record.activity = value["activity"]
            locked.profile_record.diet = value["diet"]
        else:
            db.add(FitnessProfile(account_id=locked.id, age=value["age"], sex=value["sex"], height=value["height"], weight=value["weight"], goal_weight=value["goalWeight"], experience=value["experience"], goal=value["goal"], frequency=value["frequency"], activity=value["activity"], diet=value["diet"]))
    elif field == "progress":
        db.execute(delete(ProgressEntry).where(ProgressEntry.account_id == locked.id))
        db.add_all([ProgressEntry(account_id=locked.id, entry_date=datetime.strptime(row["date"], "%Y-%m-%d").date(), weight=row["weight"], calories=row["calories"], protein=row["protein"], workouts=row["workouts"]) for row in value])
    else:
        existing = db.scalars(select(Conversation).where(Conversation.account_id == locked.id)).all()
        for item in existing:
            db.delete(item)
        db.flush()
        for thread in value:
            db.add(Conversation(account_id=locked.id, external_id=thread["id"], title=thread["title"], messages=[ChatMessage(position=i, role=msg["role"], content=msg["content"]) for i, msg in enumerate(thread["messages"])]))
    setattr(locked, version_attr, getattr(locked, version_attr) + 1)
    db.commit()
    response.headers["ETag"] = field_etag(locked.id, field, getattr(locked, version_attr))
    return {field: value}


@app.post("/api/chat")
async def chat(body: dict, request: Request, db: Session = Depends(get_db)):
    account = require_account(request, db)
    limit("chat:global", 100)
    limit(f"chat:{account.id}", 20)
    return await ask(body, account_snapshot(db, account)["profile"])


@app.api_route("/api/{unmatched:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
def unknown_api(unmatched: str):
    raise HTTPException(404, "This feature could not be found.")


app.mount("/", StaticFiles(directory=PUBLIC, html=True, check_dir=True), name="public")
