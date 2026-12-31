"""Create local settings once. Never print secrets or overwrite an existing file."""
from pathlib import Path
import os, secrets, base64
directory = Path(__file__).resolve().parent
values = dict(line.split("=", 1) for line in (directory / ".env.example").read_text().splitlines() if line)
for key in ("DJANGO_SECRET_KEY", "SECRET_KEY", "DB_PASSWORD", "STATS_PASSWORD"):
    if key in values:
        values[key] = secrets.token_urlsafe(48)
if "TOKEN_ENCRYPTION_KEY" in values:
    values["TOKEN_ENCRYPTION_KEY"] = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode()
with os.fdopen(os.open(directory / ".env", os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as file:
    for key, value in values.items():
        print(key, value, sep="=", file=file)
