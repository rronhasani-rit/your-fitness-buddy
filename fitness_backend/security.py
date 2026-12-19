import hashlib
import hmac
import secrets

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

password_hasher = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=2, hash_len=32, salt_len=16)


def hash_password(password: str) -> str:
    return password_hasher.hash(password)


DUMMY_PASSWORD_HASH = hash_password("fitness-buddy-invalid-login-placeholder")


def verify_password(password: str, stored: str) -> tuple[bool, bool]:
    """Return (valid, needs_rehash); accepts the legacy Node scrypt format."""
    if stored.startswith("$"):
        try:
            valid = password_hasher.verify(stored, password)
            return valid, valid and password_hasher.check_needs_rehash(stored)
        except (VerifyMismatchError, VerificationError, InvalidHashError):
            return False, False
    try:
        salt_hex, key_hex = stored.split(":", 1)
        actual = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt_hex), n=32768,
                                r=8, p=1, dklen=64, maxmem=64 * 1024 * 1024)
        valid = hmac.compare_digest(actual, bytes.fromhex(key_hex))
        return valid, valid
    except (ValueError, TypeError):
        return False, False


def new_session_token() -> str:
    return secrets.token_hex(32)


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def field_etag(account_id: int, field: str, version: int) -> str:
    digest = hashlib.sha256(f"{account_id}:{field}:{version}".encode()).hexdigest()
    return f'"{digest}"'
