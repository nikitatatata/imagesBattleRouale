# Images Battle Royale

Веб-игра в реальном времени (FastAPI + MongoDB + React + WebSocket), где **Хост** рисует загаданное слово в SVG в реальном времени, а **Игроки** угадывают его без ограничений на количество попыток.

Подробное описание архитектуры находится в [Архитектура.md](./Архитектура.md).

---

## Чек-лист реализации

### 1. Бэкенд (`backend/`)
- [x] Настройка подключения к MongoDB (`db.py`) с поддержкой переменных окружения и TTL-индексов для комнат
- [x] Модели данных Pydantic (`models.py`) для `users`, `rooms`, `rounds` и WebSocket-сообщений
- [x] Санитизатор SVG (`svg_sanitizer.py`) для защиты от XSS (удаление `<script>`, `on*`, опасных тегов)
- [x] Менеджер WebSocket-подключений (`ws_manager.py`) с отслеживанием участников и кэшем SVG
- [x] REST API профилей:
  - [x] `POST /api/users` — создание неизменяемого пользователя (ник + опциональный аватар)
  - [x] Дедупликация аватаров на диске по SHA-256 хэшу (`upload/avatars/{hash}.{ext}`)
  - [x] `GET /api/users/{user_id}` и `GET /api/users/{user_id}/avatar`
- [x] REST API комнат:
  - [x] `POST /api/rooms` — создание комнаты (возвращает `room_id` и `host_token`)
  - [x] `GET /api/rooms/{room_id}` — проверка и базовая информация о комнате
- [x] WebSocket `/ws/{room_id}`:
  - [x] Проверка ролей (`host_token`) и отправка `room_state` при подключении
  - [x] `ping` → `pong` с `players_count`, `player_ids` и `player_links`
  - [x] `draw` и `clear_canvas` (только от хоста, с санитизацией SVG)
  - [x] `start_round` / `end_round` (управление раундами хостом)
  - [x] `predict` без rate limit, точная нормализация `strip().lower()` (без замены `ё` на `е`), начисление очков и `round_won`
  - [x] События `player_joined`, `player_left`, `round_ended`, `error`
- [x] Автоматические тесты бэкенда (`uv run pytest`)

### 2. Фронтенд (`frontend/`)
- [x] Настройка Tailwind CSS v4, Ky, TypeScript-типов и Vite proxy для `/api` и `/ws`
- [x] Экран простой авторизации (ввод ника + загрузка аватара при создании профиля)
- [x] Лобби (создание комнаты, вход по `room_id` / ссылке-приглашению, кнопка создания нового профиля)
- [x] Холст рисования SVG для хоста (цвета, толщина кисти, отмена, очистка) и рендер SVG в реальном времени для игроков
- [x] Игровая комната:
  - [x] Панель управления раундами для хоста (загадать слово, старт/стоп раунда)
  - [x] Периодический `ping` → `pong` и загрузка профилей игроков по ссылкам `player_links`
  - [x] Лента догадок (`predict`) и отправка ответов без ограничений
  - [x] Отображение счёта, победителя раунда и статусов подключения
- [x] Проверка сборки (`npm run build`) и линтера (`npm run lint`)

### 3. Контейнеризация и инфраструктура
- [x] Единый multi-stage `Dockerfile` (сборка React в Node + запуск FastAPI через `uv` с раздачей статики фронтенда без Nginx)
- [x] Обновление `podman-compose.yaml` (`mongo`, `app`, volumes для БД и аватаров)

### 4. CI/CD и DevOps

Раздел адаптирован под фактический стек проекта: **FastAPI + React + MongoDB**.
Отдельное учебное Node.js-приложение с Jest и PostgreSQL не создаётся, потому что
этот репозиторий уже содержит готовое приложение на Python и TypeScript.

#### Репозиторий и ветвление

- [x] Подготовлен `.gitignore` для Python, Node.js, локальных баз данных, сборок и секретов
- [x] Подготовлена локальная ветка `main` для Git-репозитория
- [ ] Создать первый коммит
- [ ] Создать на GitHub репозиторий `imagesBattleRouale`
- [ ] Отправить ветки `main` и `develop`
- [ ] Работать над изменениями в ветках `feature/*`
- [ ] Настроить Branch protection для `main`: обязательный Pull Request и успешный CI

Рекомендуемый порядок работы:

```bash
git switch -c develop
git push -u origin develop
git switch -c feature/ci-cd
# внести изменения и проверить их локально
git add .
git commit -m "Add CI/CD configuration"
git push -u origin feature/ci-cd
```

Затем создаётся Pull Request `feature/ci-cd -> develop`, после проверки —
Pull Request `develop -> main`. Пароль и токены GitHub не передаются в репозиторий.

#### GitHub Actions

- [x] Создан `.github/workflows/ci-cd.yml`
- [x] Job `lint`: Python 3.13, `uv sync --locked`, ESLint и frontend build
- [x] Job `test`: зависит от `lint`, запускает MongoDB 7 service с health check и `pytest`
- [x] Job `build-and-push`: зависит от `test`, работает только при push в `main`
- [x] Настроена публикация образа в GHCR с тегами `latest` и SHA коммита (проверяется после merge в `main`)
- [ ] Проверить pipeline через Pull Request в `develop`
- [ ] Проверить публикацию образа после слияния в `main`
- [ ] Намеренно сломать тест и убедиться, что `build-and-push` не запускается
- [ ] Добавить интеграционный тест с реальной MongoDB: текущие unit-тесты используют FakeDB

Для публикации в GHCR workflow использует встроенный `GITHUB_TOKEN`; вручную
добавлять секрет для него не требуется. В настройках репозитория необходимо
включить разрешение Actions на запись Packages.

#### Пошаговая реализация CI/CD

Ниже приведён фактический порядок выполнения задания для этого репозитория. Он
относится к существующему приложению FastAPI и заменяет учебный пример с
Node.js/Jest/PostgreSQL: добавление второго приложения создало бы дублирование
и не проверяло бы код игры.

1. Создать GitHub-репозиторий и привязать его как `origin`:

   ```bash
   gh repo create imagesBattleRouale --public --source=. --remote=origin
   git add .
   git commit -m "Initial Images Battle Royale implementation"
   git push -u origin main
   ```

2. Создать `develop` и рабочую feature-ветку:

   ```bash
   git switch -c develop
   git push -u origin develop
   git switch -c feature/ci-cd
   ```

3. После изменений выполнить локальные проверки, создать commit и открыть PR:

   ```bash
   cd backend
   uv sync --locked
   uv run pytest -v
   cd ../frontend
   npm ci
   npm run lint
   npm run build
   cd ..
   git add .
   git commit -m "Document deployment and CI/CD"
   git push -u origin feature/ci-cd
   gh pr create --base develop --head feature/ci-cd --title "Add deployment documentation"
   ```

4. В GitHub открыть Settings → Branches → Branch protection rules и для `main`
   включить обязательный Pull Request, обязательное прохождение job `Lint` и
   `Test`, запретить прямой push (при необходимости включить администраторам
   применение правила). После этого выполнить PR `develop -> main`.

5. Проверить workflow через CLI:

   ```bash
   gh run list --workflow ci-cd.yml
   gh run watch
   ```

   Для PR jobs `lint` и `test` должны завершиться успешно. После merge в `main`
   должен появиться `build-and-push`, а в разделе Packages — образ
   `ghcr.io/<owner>/images-battle-royale` с тегами `latest` и SHA коммита.

6. Проверить защиту от публикации невалидного образа: временно изменить
   ожидаемое значение в backend-тесте, запушить commit в feature-ветку и открыть
   PR. Job `test` должен завершиться ошибкой, а `build-and-push` не должен быть
   запущен, поскольку он зависит от `test` и разрешён только для push в `main`.
   После проверки вернуть тест и сделать новый commit. Скриншот результата
   сохраняется как подтверждение выполнения задания.

#### Локальный Podman

- [x] Существующий `Dockerfile` совместим с Podman
- [x] Существующий `podman-compose.yaml` использует MongoDB и health check
- [ ] Проверить полный запуск стека на чистой системе Debian 13

```bash
podman-compose up -d --build
podman-compose ps
curl http://localhost:8000/api/health
podman-compose logs -f app
```

Перед запуском проверьте, что порты `8000` и `27017` свободны. Успешный
результат — контейнеры `ibr-app` и `my-mongodb` запущены, а endpoint
`/api/health`
возвращает JSON со статусом `ok`. Остановить стек можно командой
`podman-compose down`; данные MongoDB и загруженные аватары сохраняются в
именованных volumes.

GitHub Actions использует Docker Buildx внутри runner, а локальная разработка и
деплой на Debian 13 выполняются через Podman. Dockerfile и OCI-образы совместимы
между этими инструментами.

#### Ansible

- [x] Создан `ansible/deploy.yml`
- [x] Playbook устанавливает `podman` и `podman-compose` на Debian
- [x] Создаёт `/opt/images-battle-royale`
- [x] Копирует compose-файл, Dockerfile, исходники и конфигурацию мониторинга
- [x] Запускает app, mongo, Prometheus и Grafana через `podman-compose`
- [ ] Установить Ansible и выполнить playbook на Debian 13
- [ ] Запустить playbook повторно и проверить отсутствие лишних изменений

```bash
sudo apt update
sudo apt install -y ansible
ansible-playbook -i localhost, -c local -K ansible/deploy.yml
ansible-playbook -i localhost, -c local -K ansible/deploy.yml
sudo podman-compose -f /opt/images-battle-royale/podman-compose.yaml ps
```

Первый запуск выполняет установку зависимостей, копирование файлов и сборку.
Повторный запуск нужно завершить командой `PLAY RECAP` без изменений для
неизменившихся файлов (либо с изменением только состояния, если контейнер был
остановлен):

```bash
ansible-playbook -i localhost, -c local -K ansible/deploy.yml
ansible-playbook -i localhost, -c local -K ansible/deploy.yml
```

Так как playbook использует `become: true`, для запуска требуется sudo. На
системах без Debian задачи установки Podman могут потребовать адаптации
пакетного менеджера.

Первый запуск может собрать образ и поэтому будет изменяющим. Повторный запуск
не должен повторно копировать неизменённые файлы или выполнять пересборку.
Playbook запускает Podman от root; его контейнеры и тома отдельны от rootless
контейнеров текущего пользователя. Не запускайте оба стека одновременно на тех
же портах. Playbook пока не проверен запуском и не удаляет файлы исходников,
которые были удалены из проекта после предыдущего деплоя.

#### Наблюдаемость

- [x] Добавлен endpoint `/metrics` на основе `prometheus-client`
- [x] Prometheus и Grafana добавлены в compose-стек
- [x] `prometheus.yml` настроен на scrape приложения
- [x] Проверены Grafana, datasource и target `UP`

Метрики: http://localhost:8000/metrics; Prometheus: http://localhost:9090;
Grafana: http://localhost:3001. Datasource Prometheus подключён автоматически.
Для локальной проверки Grafana использует `admin/admin`; перед внешним доступом
задайте `GRAFANA_ADMIN_USER` и `GRAFANA_ADMIN_PASSWORD` и ограничьте доступ.

```bash
podman-compose up -d --build
curl http://localhost:8000/metrics
curl http://localhost:9090/api/v1/targets
curl http://localhost:3001/api/health
```

Ansible syntax-check пройден через `uvx --from ansible-core ansible-playbook
-i localhost, -c local --syntax-check ansible/deploy.yml`. Полный запуск и
проверка идемпотентности пока не выполнены: sudo требует пароль.

#### Итог текущей проверки

- [x] `frontend`: `npm run lint`
- [x] `frontend`: `npm run build`
- [x] `backend`: 4 теста прошли в отдельном окружении, созданном через `uv`
- [ ] Восстановить локальный `backend/.venv`: при первоначальном запуске в нём
  отсутствовал модуль `_pytest` (попробуйте `uv sync --locked`)
- [x] Доступны команды `podman`, `podman-compose` и `docker`
- [x] GitHub CLI авторизован под `nikitatatata`

---

## Запуск проекта

### Через Podman Compose
```bash
podman-compose up -d --build
```
Для последующих запусков без пересборки:
```bash
podman-compose up -d
```
После запуска:
- Веб-приложение, API и WebSocket (FastAPI): http://localhost:8000
- MongoDB: `localhost:27017`

### Проверка CI локально

```bash
cd backend
uv sync --locked
uv run pytest -v

cd ../frontend
npm ci
npm run lint
npm run build
```

### Локальная разработка

**1. Запустить MongoDB:**
```bash
podman-compose up -d mongo
```

**2. Запустить Backend (через `uv`):**
```bash
cd backend
uv sync
uv run uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

**3. Запустить тесты Backend:**
```bash
cd backend
uv run pytest -v
```

**4. Запустить Frontend:**
```bash
cd frontend
npm ci
npm run dev
```
