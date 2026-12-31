# Retail ledger

![Preview](preview.png)

Track stock movements, barcode sales and reports for small shops.

[Русский](README.ru.md)

Python 3.12. Docker Compose is optional.

Run `python init_env.py` once. Edit the new `.env` locally. Keep it out of Git.

Demo login is off. In a separate shell create an admin via docker compose exec api python manage.py createsuperuser.

### Run with Docker Compose

```sh
docker compose build
docker compose up
```

http://localhost:3000 · Stop with `docker compose down`.

### Test without Docker

In a virtual environment after creating .env

Use a dedicated PostgreSQL 16 instance with pg_trgm. Configure DB_HOST, DB_USER, DB_PASSWORD and DB_NAME in .env. The test role needs CREATEDB.

```sh
python -m pip install -r requirements.lock
python -m pytest
```

Frontend check

```sh
cd frontend
npm ci
npx tsc --noEmit
```


## Release status

Initial open-source preview. Local checks passed. CI configuration is provided as a template. Production deployment and live external integrations have not been verified.

Dependency notice: Pillow 13.0.0 is affected by [CVE-2026-137940](https://github.com/advisories/GHSA-rr9w-vmjp-9cg9). No patched release was listed during review. The apps do not directly call ImageMath. Review updates before production deployment.
