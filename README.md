# MIRAY STORE — Dark Trap & Rage Beat Marketplace

Полнофункциональный интернет-магазин битов уровня BeatStars / Airbit с собственной тёмной эстетикой (`#070709` + `#B9FF38`), интерактивным waveform-плеером, гостевой корзиной, отдельными SEO-страницами битов, генерацией подписанных PDF-лицензий, Telegram-уведомлениями и студийной админ-панелью.

## Технологический стек
- **Frontend:** React 19, TypeScript, Vite 6, Tailwind CSS v4, Lucide Icons
- **Backend:** Node.js, Express 5, Multer, PDFKit, Nodemailer
- **Storage:** Supabase Storage + JSON store (с локальным fallback в `server/data/store.json`)
- **Auth & Alerts:** Email OTP (HTTPS Webhook / SMTP), Telegram Login Widget, Telegram Bot уведомления о заказах

## Основные возможности
- **Витрина & Поиск:** умный поиск по BPM (`159`, `159 bpm`, `159BPM`), тональности (`Cm`, `C Min`, `C minor`), жанру, настроению, тегам и Type Beat; двойной BPM-ползунок, URL-синхронизация фильтров, мобильный Bottom Sheet и горизонтальная карусель Spotlight.
- **Аудиоплеер:** Play/Pause, Prev/Next, Shuffle, Repeat (Off/All/One), очередь воспроизведения, интерактивная `#B9FF38` звуковая волна (клик + drag), горячие клавиши (`Space`, стрелки, `M`, `Ctrl+K`, `Escape`), Media Session API и полноэкранный мобильный плеер.
- **Покупка без барьеров:** гостевая корзина и избранное (объединяются при входе), сохранение выбранной лицензии на карточке бита, сравнение лицензий, серверный расчёт цен, Bundle Deals (`Buy 2 Get 1 Free`, `Buy 3 Get 2 Free`), промокоды с защитой от двойного суммирования и автоматическая генерация PDF-контрактов.
- **Страницы битов & SEO:** публичные URL `/beats/:slug` с похожими битами, SSR-метатегами Open Graph / Twitter / Schema.org (`Product` + `MusicRecording`), `/sitemap.xml`, `/robots.txt`, HTTP 404 и поддержкой своего домена через `SITE_URL`.
- **Бесплатные демо (Free Tagged Demo):** отдельная загрузка тегированного демо-файла, email-форма с валидацией, honeypot и временными подписанными ссылками.
- **Личный кабинет & Админка (`/admin`):** 8 разделов в кабинете артиста; в админке — массовая загрузка битов с автоопределением BPM/Key, WebP-кроппер обложек, назначение Featured Beat, 14-дневные графики продаж и прослушиваний, CSV-экспорт, управление акциями, Placements и автоснятие бита при продаже эксклюзива.
- **Мультиязычность:** полная поддержка **EN** (по умолчанию) и **RU**.

---

## Локальный запуск

```bash
# 1. Перейти в папку проекта и установить зависимости
cd beat-store
npm install

# 2. (Опционально) скопировать шаблон переменных окружения
cp .env.example .env

# 3. Заполнить локальный каталог демо-битами (если локальная БД пустая)
npm run seed

# 4. Запуск в режиме разработки (Frontend :5173 + Backend API :3040)
npm run dev

# ИЛИ production-сборка и запуск единого сервера на :3040
npm run build
npm start
```

Локальный адрес: `http://localhost:3040` (админ-панель: `http://localhost:3040/admin`).

---

## Переменные окружения (`.env.example`)

| Переменная | Обязательна | Описание |
|---|---|---|
| `PORT` | Нет (`3040`) | Порт Express-сервера (Render задаёт автоматически) |
| `SITE_URL` | Рекомендуется | Публичный канонический URL (`https://miray-store.onrender.com` или ваш домен `https://miraybeats.com`) |
| `ADMIN_PASSWORD` | Да (в prod) | Пароль для входа в `/admin` |
| `SUPABASE_URL` | Для облака | URL проекта Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | Для облака | Service Role ключ Supabase (только на сервере!) |
| `SUPABASE_BUCKET` | Нет | Имя публичного бакета (`miray-media`) |
| `SUPABASE_PRIVATE_BUCKET` | Нет | Имя приватного бакета (`miray-private`) |
| `TELEGRAM_BOT_USERNAME` | Опционально | Username бота без `@` для Telegram Login |
| `TELEGRAM_BOT_TOKEN` | Опционально | Токен бота от `@BotFather` для логина и уведомлений о заказах |
| `TELEGRAM_ADMIN_CHAT_ID` | Опционально | Chat ID продюсера для мгновенных алертов |
| `EMAIL_WEBHOOK_URL` | Опционально | HTTPS-релей (Google Apps Script) для отправки писем на Render Free |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Опционально | Прямой SMTP (если не используется webhook) |
| `ALLOWED_ORIGINS` | Опционально | Белый список CORS-доменов через запятую |
| `DATA_ROOT` | Опционально | Изолированный путь для локального хранения `data/` и `uploads/` |

---

## Обновление проекта на Render

1. Проверьте изменения в ветке `feat/miray-store-v2` и после одобрения влейте в `main`:
   ```bash
   git checkout main
   git merge feat/miray-store-v2
   git push origin main
   ```
2. В панели **Render → Environment** проверьте наличие `SITE_URL` (например, `https://miray-store.onrender.com`, а после подключения своего домена — `https://your-domain.com`).
3. Render автоматически выполнит `npm install && npm run build` и запустит `npm start` (согласно `render.yaml`).
4. **Миграция данных:** ручных SQL-миграций не требуется — при старте `server/storage.js` автоматически и безопасно дополняет существующий `store.json` в Supabase новыми полями (`slug`, `dealConfig` с `active: false`, `showPublicPlays: false`, `showSpotlight: true`, `placements: []`, `dailyStats: {}`), не удаляя ни одного бита, заказа или пользователя.
