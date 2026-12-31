# Retail ledger

![Preview](preview.png)

Остатки, движение товаров, продажи по штрихкодам и отчёты для магазинов.

[English](README.md)

Для разработки нужен Python 3.12. Docker необязателен.

Один раз запустите `python init_env.py`. Заполните локальный `.env` и не добавляйте его в Git.

Демо-вход выключен. Для создания администратора выполните в отдельном терминале docker compose exec api python manage.py createsuperuser.

### Запуск через Docker Compose

```sh
docker compose build
docker compose up
```

http://localhost:3000 · Остановка через `docker compose down`.

### Проверка без Docker

В активном виртуальном окружении после создания .env

Нужна отдельная PostgreSQL 16 с pg_trgm. В .env укажите DB_HOST, DB_USER, DB_PASSWORD и DB_NAME тестового сервера. Для тестов нужны права на создание БД.

```sh
python -m pip install -r requirements.lock
python -m pytest
```

Проверка интерфейса

```sh
cd frontend
npm ci
npx tsc --noEmit
```


## Статус выпуска

Первая открытая предварительная версия. Локальные проверки пройдены. Конфигурация CI предоставлена как шаблон. Промышленное развёртывание и внешние интеграции не проверены.

Предупреждение: Pillow 13.0.0 затронут [CVE-2026-137940](https://github.com/advisories/GHSA-rr9w-vmjp-9cg9). Исправленной версии при проверке не было. Прямых вызовов ImageMath в приложениях нет. Перед развёртыванием проверьте обновления.
