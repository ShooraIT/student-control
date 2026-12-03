"""Мониторинг рабочих мест компьютерного класса.

Запуск:  py server.py
Студенты: онлайн-форма на GitHub Pages (QR-код на столе) — анкета шифруется в телефоне
          открытым ключом преподавателя и через ретранслятор ntfy.sh приходит сюда.
          Запасной вариант в локальной сети: http://<IP>:<порт>/form?pc=N
Преподаватель: http://localhost:<порт>/teacher

Только стандартная библиотека Python 3.9+. Данные — в SQLite (data.db), закрытый
ключ — в teacher_key.json; оба файла остаются только на этом компьютере.
"""
import csv
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import socket
import sqlite3
import sys
import threading
import time
import urllib.request
from datetime import datetime
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, urlparse

import rsa_lite

RESOURCE_DIR = os.path.dirname(os.path.abspath(__file__))
FROZEN = getattr(sys, "frozen", False)
EXE_DIR = os.path.dirname(sys.executable)
USE_PROFILE = FROZEN and not os.path.exists(os.path.join(EXE_DIR, "config.json"))
BASE_DIR = (os.path.join(os.environ.get("LOCALAPPDATA") or os.path.expanduser("~"), "PC-Monitor")
            if USE_PROFILE else EXE_DIR if FROZEN else RESOURCE_DIR)
os.makedirs(BASE_DIR, exist_ok=True)
STATIC_DIR = os.path.join(RESOURCE_DIR, "static")
FORM_PATH = os.path.join(RESOURCE_DIR, "docs", "index.html")
CONFIG_PATH = os.path.join(BASE_DIR, "config.json")
DB_PATH = os.path.join(BASE_DIR, "data.db")
KEY_PATH = os.path.join(BASE_DIR, "teacher_key.json")
DOCS_DIR = os.path.join(BASE_DIR, "docs")
LAUNCH_TICKET = None

DEFAULT_CONFIG = {
    "seat_signing_key": "",
    "port": 8080,
    # 127.0.0.1 — сервер виден только этому компьютеру (студенты работают через онлайн-форму).
    # "0.0.0.0" — открыть для локальной сети (запасная форма /form), нужен доступ в брандмауэре.
    "host": "127.0.0.1",
    # Рассадка: ряды слева направо (как видит преподаватель со своего места),
    # в каждом ряду номера мест от стола преподавателя к задней стене (нумерация «змейкой»).
    "layout": {
        "rows": [
            [1, 2, 3, 4, 5, 6, 7],
            [14, 13, 12, 11, 10, 9, 8],
            [15, 16, 17, 18, 19, 20, 21],
            [30, 29, 28, 27, 26, 25, 24, 23, 22],
        ],
        "aisles_after": [1, 3],   # проход после 1-го и после 3-го ряда
        "teacher_rows": [2, 3],   # стол преподавателя перед этими рядами
    },
    "teacher_password": "teacher",
    "room": "Аудитория",
    "room_id": "",  # пустой идентификатор сохраняет адреса исходного кабинета
    "standalone_qr": False,
    # Расписание звонков колледжа (с 02.11.2026). Пара — это id; у пары может быть
    # несколько частей (между ними обед). "mon" — понедельник, "tue_sat" — вторник–суббота.
    "schedule": {
        "pairs": [
            {"id": "1-rov", "name": "Разговоры о важном", "shift": "I"},
            {"id": "1-1", "name": "1 пара", "shift": "I"},
            {"id": "1-2", "name": "2 пара", "shift": "I"},
            {"id": "1-3", "name": "3 пара", "shift": "I"},
            {"id": "2-rov", "name": "Разговоры о важном", "shift": "II"},
            {"id": "2-1", "name": "1 пара", "shift": "II"},
            {"id": "2-2", "name": "2 пара", "shift": "II"},
            {"id": "2-3", "name": "3 пара", "shift": "II"},
        ],
        "days": {
            "mon": {
                "1-rov": [["08:00", "08:45"]],
                "1-1": [["08:50", "10:20"]],
                "1-2": [["10:30", "11:15"], ["11:35", "12:20"]],
                "1-3": [["12:40", "13:25"], ["13:45", "14:30"]],
                "2-rov": [["13:45", "14:30"]],
                "2-1": [["14:35", "15:20"], ["15:40", "16:25"]],
                "2-2": [["16:45", "18:15"]],
                "2-3": [["18:25", "19:55"]],
            },
            "tue_sat": {
                "1-1": [["08:20", "09:50"]],
                "1-2": [["10:00", "10:45"], ["11:05", "11:50"]],
                "1-3": [["12:10", "12:55"], ["13:15", "14:00"]],
                "2-1": [["14:20", "15:05"], ["15:25", "16:10"]],
                "2-2": [["16:30", "18:00"]],
                "2-3": [["18:10", "19:40"]],
            },
        },
    },
    # Онлайн-форма для студентов (GitHub Pages) — на неё ведут QR-коды
    "public_form_url": "https://shoorait.github.io/student-control/",
    # Ретранслятор: телефон отправляет туда зашифрованную анкету, сервер её забирает
    "relay": "https://ntfy.sh",
    "topic": "",  # генерируется автоматически при первом запуске
    # Адрес сервера в локальной сети (запасной вариант). Пусто — определить автоматически
    "base_url": "",
}


def load_config():
    stored = {}
    if os.path.exists(CONFIG_PATH):
        with open(CONFIG_PATH, encoding="utf-8") as f:
            stored = json.load(f)
    cfg = {**DEFAULT_CONFIG, **stored}
    # дописать новые параметры в старый config.json и убрать устаревшие (например, "pairs")
    changed = set(stored) != set(DEFAULT_CONFIG)
    if not os.path.exists(CONFIG_PATH):
        cfg["room_id"] = secrets.token_hex(8)
        if USE_PROFILE:
            cfg["standalone_qr"] = True
            cfg["teacher_password"] = secrets.token_urlsafe(12)
    if cfg["room_id"] and (not isinstance(cfg["room_id"], str) or not re.fullmatch(r"[a-f0-9]{16}", cfg["room_id"])):
        raise ValueError("room_id должен быть пустым или содержать 16 шестнадцатеричных символов")
    if not cfg["seat_signing_key"]:
        cfg["seat_signing_key"] = secrets.token_hex(32)
        changed = True
    if not cfg.get("topic"):
        cfg["topic"] = "pcmon-" + secrets.token_urlsafe(18).replace("_", "x").replace("-", "y")
        changed = True
    cfg = {k: cfg[k] for k in DEFAULT_CONFIG}
    if changed:
        with open(CONFIG_PATH, "w", encoding="utf-8") as f:
            json.dump(cfg, f, ensure_ascii=False, indent=2)
    return cfg


def load_key():
    if os.path.exists(KEY_PATH):
        with open(KEY_PATH, encoding="utf-8") as f:
            return rsa_lite.from_json(json.load(f))
    print("Создаю ключ шифрования (несколько секунд)...")
    key = rsa_lite.generate(2048)
    with open(KEY_PATH, "w", encoding="utf-8") as f:
        json.dump(rsa_lite.to_json(key), f)
    return key


CONFIG = load_config()


def seat_positions(layout):
    return {pc: {"row": r + 1, "place": i + 1}
            for r, row in enumerate(layout["rows"])
            for i, pc in enumerate(row)}


def save_config_values(values):
    with open(CONFIG_PATH + ".tmp", "w", encoding="utf-8") as f:
        json.dump({**CONFIG, **values}, f, ensure_ascii=False, indent=2)
    os.replace(CONFIG_PATH + ".tmp", CONFIG_PATH)
    CONFIG.update(values)


def save_layout(rows, expected):
    with DB_LOCK:
        current = CONFIG["layout"]
        if current["rows"] != expected:
            return 409, {"error": "Схема уже изменилась. Откройте настройки заново."}
        if not isinstance(rows, list) or not len(current["rows"]) <= len(rows) <= max(8, len(current["rows"])):
            return 400, {"error": "Некорректное число рядов."}
        if any(not isinstance(row, list) for row in rows):
            return 400, {"error": "Некорректный список мест."}
        pcs = [pc for row in rows for pc in row]
        if len(pcs) > 200 or any(type(pc) is not int or not 1 <= pc <= 9999 for pc in pcs):
            return 400, {"error": "Допустимо до 200 мест с номерами от 1 до 9999."}
        if len(pcs) != len(set(pcs)):
            return 400, {"error": "Номера мест должны быть уникальными."}
        retired = set(current.get("retired", []))
        if retired.intersection(pcs):
            return 400, {"error": "Удалённые номера нельзя использовать повторно. Выберите новый номер."}
        retired.update(set(seat_positions(current)).difference(pcs))
        layout = {**current, "rows": rows, "retired": sorted(retired)}
        try:
            save_config_values({"layout": layout})
        except OSError:
            return 500, {"error": "Не удалось сохранить схему в config.json."}
        return 200, {"ok": True}


KEY = load_key()
PAIR_LABEL = {p["id"]: f'{p["name"]} ({p["shift"]} смена)' for p in CONFIG["schedule"]["pairs"]}


def pair_label(pid):
    return PAIR_LABEL.get(str(pid), f"{pid} пара")
DB_LOCK = threading.Lock()


def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    with db() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS registrations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ts TEXT NOT NULL,
                pc INTEGER NOT NULL,
                fio TEXT NOT NULL,
                grp TEXT NOT NULL,
                pair TEXT NOT NULL,           -- id пары из schedule, напр. "1-2"
                state TEXT NOT NULL,          -- ok | problem
                comment TEXT NOT NULL DEFAULT '',
                resolved_at TEXT,             -- когда преподаватель закрыл проблему
                relay_id TEXT UNIQUE,         -- id сообщения ретранслятора (защита от дублей)
                cancelled_at TEXT,            -- регистрацию отменил преподаватель
                left_at TEXT,
                leave_state TEXT,
                leave_comment TEXT NOT NULL DEFAULT '',
                expires_at TEXT
            );
            CREATE TABLE IF NOT EXISTS departure_keys (
                digest TEXT PRIMARY KEY,
                registration_id INTEGER NOT NULL REFERENCES registrations(id)
            );
            CREATE TABLE IF NOT EXISTS release_notifications (digest TEXT PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
            CREATE TABLE IF NOT EXISTS manual_busy (pc INTEGER PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS teacher_sessions (token TEXT PRIMARY KEY);
            """
        )
        cols = {r[1] for r in conn.execute("PRAGMA table_info(registrations)")}
        if "cancelled_at" not in cols:
            conn.execute("ALTER TABLE registrations ADD COLUMN cancelled_at TEXT")
        for name, definition in (("left_at", "TEXT"), ("leave_state", "TEXT"),
                                 ("leave_comment", "TEXT NOT NULL DEFAULT ''"), ("expires_at", "TEXT")):
            if name not in cols:
                conn.execute(f"ALTER TABLE registrations ADD COLUMN {name} {definition}")
        if "relay_id" not in cols:
            conn.execute("ALTER TABLE registrations ADD COLUMN relay_id TEXT")
            conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS ux_relay ON registrations(relay_id)")


def now():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def base_url():
    return CONFIG["base_url"].rstrip("/") or f"http://{lan_ip()}:{CONFIG['port']}"


def public_config():
    """То, что видит телефон студента: рассадка, звонки, канал и ОТКРЫТЫЙ ключ."""
    return {"room": CONFIG["room"], "room_id": CONFIG["room_id"],
            "schedule": CONFIG["schedule"], "seats": seat_positions(CONFIG["layout"]),
            "relay": CONFIG["relay"].rstrip("/"), "topic": CONFIG["topic"],
            "public_key": rsa_lite.public_jwk(KEY)}


def public_config_file():
    room_id = CONFIG["room_id"]
    return f"rooms/{room_id}.json" if room_id else "public.json"


def inline_room():
    if (not CONFIG["standalone_qr"] or not CONFIG["public_form_url"]
            or CONFIG["relay"].rstrip("/") != DEFAULT_CONFIG["relay"]
            or CONFIG["schedule"] != DEFAULT_CONFIG["schedule"]):
        return None
    key = rsa_lite.public_jwk(KEY)
    return {"key": key["n"], "topic": CONFIG["topic"]} if key["e"] == "AQAB" else None


def public_config_text():
    cfg = public_config()
    # Для отдельных кабинетов форма получает номер места из подписанного QR.
    if cfg["room_id"]:
        cfg.pop("seats")
    else:
        cfg.pop("room_id")
    return json.dumps(cfg, ensure_ascii=False, indent=1) + "\n"


def write_public_json():
    """Записывает файл текущего кабинета для GitHub Pages."""
    target = os.path.join(DOCS_DIR, public_config_file())
    text = public_config_text()
    old = open(target, encoding="utf-8").read() if os.path.exists(target) else ""
    if old == text:
        return False
    os.makedirs(os.path.dirname(target), exist_ok=True)
    with open(target, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    return True


def form_url():
    return CONFIG["public_form_url"] or base_url() + "/form"


# ---------- приём анкет ----------
def seat_signature(pc):
    key = bytes.fromhex(CONFIG["seat_signing_key"])
    return hmac.digest(key, f"pc-monitor:seat:v1:{pc}".encode("ascii"), "sha256").hex()


LEAVE_LABELS = {
    "ok": "Всё в порядке",
    "not_used": "Не включал(а), видимых проблем нет",
    "problem": "Есть проблема",
    "teacher": "Освободил преподаватель",
    "pair_end": "Пара закончилась",
}


def departure_digest(token):
    if (not isinstance(token, str) or len(token) != 32
            or any(char not in "0123456789abcdef" for char in token)):
        return None
    return hashlib.sha256(token.encode("ascii")).hexdigest()


def save_registration(data, ts, relay_id=None, *, by_teacher=False):
    """Проверяет и сохраняет анкету. Возвращает текст ошибки или ''."""
    def clean(key, limit):
        return " ".join(str(data.get(key, "")).split())[:limit]

    fio, grp, comment = clean("fio", 100), clean("grp", 30), clean("comment", 300)
    state = data.get("state")
    try:
        pc = int(data.get("pc", 0))
    except (TypeError, ValueError):
        pc = 0
    pair = str(data.get("pair", ""))
    token = data.get("leave_token")
    digest = departure_digest(token)

    errors = []
    if token is not None and digest is None:
        errors.append("Обновите форму регистрации")
    if not 1 <= pc <= 9999:
        errors.append("Не выбрано рабочее место")
    elif not by_teacher:
        signature = data.get("seat_sig")
        if (not isinstance(signature, str) or len(signature) != 64
                or not signature.isascii()
                or not hmac.compare_digest(signature, seat_signature(pc))):
            errors.append("Отсканируйте действующий QR-код на рабочем месте")
    if len(fio) < 3:
        errors.append("Укажите ФИО")
    if not grp:
        errors.append("Укажите группу")
    if pair not in PAIR_LABEL:
        errors.append("Выберите пару")
    if state not in ("ok", "problem"):
        errors.append("Укажите состояние компьютера")
    if state == "problem" and not comment:
        errors.append("Опишите проблему в комментарии")
    if errors:
        return "; ".join(errors)

    with DB_LOCK, db() as conn:
        if pc not in seat_positions(CONFIG["layout"]):
            return "Такого рабочего места больше нет в схеме кабинета."
        date, active_pair = sync_manual_marks(conn)
        expires_at = None
        if by_teacher:
            if data.get("date") != date or pair != active_pair:
                return "Пара сменилась. Выберите место ещё раз."
            at = datetime.fromisoformat(ts)
            periods = CONFIG["schedule"]["days"][day_type(at)][pair]
            expires_at = f"{date} {periods[-1][1]}:00"
            if now() >= expires_at:
                return "Пара уже закончилась."
            occupied = conn.execute(
                "SELECT 1 FROM registrations WHERE pc=? AND pair=? AND substr(ts, 1, 10)=? "
                "AND left_at IS NULL AND cancelled_at IS NULL", (pc, pair, date)).fetchone()
            if occupied:
                return "На этом месте уже есть действующая регистрация."
        if digest and conn.execute("SELECT 1 FROM departure_keys WHERE digest=?", (digest,)).fetchone():
            return ""
        inserted = conn.execute(
            "INSERT OR IGNORE INTO registrations(ts, pc, fio, grp, pair, state, comment, relay_id, expires_at) "
            "VALUES (?,?,?,?,?,?,?,?,?)", (ts, pc, fio, grp, pair, state, comment, relay_id, expires_at))
        if not inserted.rowcount:
            return ""
        if digest and not by_teacher:
            conn.execute("INSERT INTO departure_keys(digest, registration_id) VALUES (?,?)",
                         (digest, inserted.lastrowid))
        if ts[:10] == date and pair == active_pair:
            conn.execute("DELETE FROM manual_busy WHERE pc=?", (pc,))
    return ""


def save_departure(data, ts):
    digest = departure_digest(data.get("leave_token"))
    state = data.get("state")
    comment = " ".join(str(data.get("comment", "")).split())[:300] if state == "problem" else ""
    if digest is None or state not in ("ok", "not_used", "problem"):
        return "Не удалось подтвердить уход с места"
    if state == "problem" and not comment:
        return "Опишите проблему в комментарии"
    with DB_LOCK, db() as conn:
        row = conn.execute(
            "SELECT r.id, r.left_at FROM registrations r JOIN departure_keys k "
            "ON k.registration_id=r.id WHERE k.digest=? AND r.cancelled_at IS NULL",
            (digest,)).fetchone()
        if row is None:
            return "Регистрация не найдена или отменена"
        if not row["left_at"]:
            conn.execute(
                "UPDATE registrations SET left_at=?, leave_state=?, leave_comment=?, "
                "resolved_at=CASE WHEN ?='problem' THEN NULL ELSE resolved_at END "
                "WHERE id=?", (ts, state, comment, state, row["id"]))
    return ""


def teacher_released(token):
    digest = departure_digest(token)
    if digest is None:
        return False
    with db() as conn:
        row = conn.execute(
            "SELECT r.leave_state FROM registrations r JOIN departure_keys k "
            "ON k.registration_id=r.id WHERE k.digest=?", (digest,)).fetchone()
    return bool(row and row["leave_state"] == "teacher")


def release_by_teacher(conn, registration_id):
    result = conn.execute(
        "UPDATE registrations SET left_at=?, leave_state='teacher' "
        "WHERE id=? AND left_at IS NULL AND cancelled_at IS NULL",
        (now(), registration_id))
    if result.rowcount:
        conn.execute(
            "INSERT OR IGNORE INTO release_notifications(digest) "
            "SELECT k.digest FROM departure_keys k JOIN registrations r ON r.id=k.registration_id "
            "WHERE r.id=? AND r.relay_id IS NOT NULL", (registration_id,))


def send_release_notifications():
    with db() as conn:
        pending = conn.execute("SELECT digest FROM release_notifications ORDER BY rowid LIMIT 20").fetchall()
    for row in pending:
        digest = row["digest"]
        # Этот канал привязан к одной регистрации. В сообщении нет персональных данных.
        url = f"{CONFIG['relay'].rstrip('/')}/pcmon-left-{digest[:48]}"
        request = urllib.request.Request(url, data=b"teacher-released",
                                         headers={"User-Agent": "pc-monitor"}, method="POST")
        with urllib.request.urlopen(request, timeout=10):
            pass
        with DB_LOCK, db() as conn:
            conn.execute("DELETE FROM release_notifications WHERE digest=?", (digest,))


def release_notification_loop():
    while True:
        try:
            send_release_notifications()
        except (OSError, sqlite3.Error) as error:
            print(f"[онлайн] не удалось передать отметку об уходе: {error}")
            time.sleep(25)
        time.sleep(3)


RELAY_STATUS = {"ok": False, "since": None, "error": "ещё не подключено", "received": 0,
                "form_mismatch": False, "form_check": ""}


def get_setting(key, default=None):
    with db() as conn:
        row = conn.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return row["value"] if row else default


def set_setting(key, value):
    with DB_LOCK, db() as conn:
        conn.execute("INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)", (key, value))


def handle_relay_message(msg):
    if msg.get("event") != "message":
        return
    ts = datetime.fromtimestamp(msg.get("time", time.time())).strftime("%Y-%m-%d %H:%M:%S")
    try:
        data = json.loads(rsa_lite.decrypt_message(KEY, msg.get("message", "")).decode("utf-8"))
        if data.get("action") == "leave":
            err = save_departure(data, ts)
        else:
            err = save_registration(data, ts, relay_id=msg["id"])
        if err:
            print(f"[онлайн] анкета отклонена: {err}")
        else:
            RELAY_STATUS["received"] += 1
    except Exception as ex:  # чужое/повреждённое сообщение — пропускаем
        print(f"[онлайн] не удалось расшифровать сообщение {msg.get('id')}: {ex}")
    set_setting("relay_last_id", msg["id"])


def relay_loop():
    """Держит потоковое подключение к ntfy и забирает зашифрованные анкеты.
    Сообщения хранятся на ntfy.sh 12 часов, так что анкеты, отправленные
    пока сервер был выключен, будут получены при следующем запуске."""
    base = CONFIG["relay"].rstrip("/") + "/" + quote(CONFIG["topic"])
    while True:
        since = get_setting("relay_last_id") or "12h"
        url = f"{base}/json?since={quote(since)}"
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "pc-monitor"})
            with urllib.request.urlopen(req, timeout=90) as resp:
                RELAY_STATUS.update(ok=True, since=now(), error="")
                for line in resp:
                    line = line.strip()
                    if line:
                        handle_relay_message(json.loads(line))
        except Exception as ex:
            RELAY_STATUS.update(ok=False, error=str(ex)[:200])
            time.sleep(5)


def day_type(date):
    return "mon" if date.weekday() == 0 else "tue_sat"


def scheduled_pair(at):
    clock = at.strftime("%H:%M")
    schedule = CONFIG["schedule"]
    periods = schedule["days"][day_type(at)]
    # Сохраняем одну пару на обе её части, включая перерыв между ними.
    slots = sorted((parts[0][0], parts[-1][1], pair["id"])
                   for pair in schedule["pairs"]
                   if (parts := periods.get(pair["id"])))
    if not slots:
        return ""
    active = [pair for start, end, pair in slots if start <= clock <= end]
    if active:
        return active[-1]
    return next((pair for start, _, pair in slots if start > clock), slots[-1][2])


def sync_manual_marks(conn):
    at = datetime.now()
    expire_teacher_registrations(conn, at.strftime("%Y-%m-%d %H:%M:%S"))
    date, pair = at.date().isoformat(), scheduled_pair(at)
    context = f"{date}/{pair}"
    stored = conn.execute("SELECT value FROM settings WHERE key='manual_context'").fetchone()
    if not stored or stored["value"] != context:
        conn.execute("DELETE FROM manual_busy")
        conn.execute("INSERT OR REPLACE INTO settings(key, value) VALUES ('manual_context', ?)",
                     (context,))
    return date, pair


def expire_teacher_registrations(conn, timestamp):
    conn.execute(
        "UPDATE registrations SET left_at=expires_at, leave_state='pair_end' "
        "WHERE expires_at<=? AND left_at IS NULL AND cancelled_at IS NULL",
        (timestamp,))


def history(date_str):
    """Регистрации за день, по парам. Отменённые не показываются."""
    try:
        date = datetime.strptime(date_str, "%Y-%m-%d")
    except ValueError:
        date = datetime.now()
    d = date.strftime("%Y-%m-%d")
    with DB_LOCK, db() as conn:
        expire_teacher_registrations(conn, now())
        regs = [dict(r) for r in conn.execute(
            "SELECT * FROM registrations WHERE substr(ts, 1, 10) = ? AND cancelled_at IS NULL "
            "ORDER BY id", (d,))]
        days = [dict(r) for r in conn.execute(
            "SELECT substr(ts, 1, 10) AS date, COUNT(*) AS n FROM registrations "
            "WHERE cancelled_at IS NULL GROUP BY 1 ORDER BY 1 DESC LIMIT 30")]
    for r in regs:
        r["pair_label"] = pair_label(r["pair"])
    counts = {}
    for r in regs:
        counts[str(r["pair"])] = counts.get(str(r["pair"]), 0) + 1
    day = CONFIG["schedule"]["days"][day_type(date)]
    pairs = [{"id": p["id"], "label": pair_label(p["id"]),
              "time": ", ".join("–".join(t) for t in day[p["id"]]), "count": counts.pop(p["id"], 0)}
             for p in CONFIG["schedule"]["pairs"] if p["id"] in day]
    pairs += [{"id": k, "label": pair_label(k), "time": "", "count": n} for k, n in counts.items()]
    layout = CONFIG["layout"]
    positions = seat_positions(layout)
    return {"date": d, "pairs": pairs, "regs": regs, "days": days,
            "seats": [{"pc": n, **positions[n]} for n in sorted(positions)], "layout": layout}


def board_state():
    with DB_LOCK, db() as conn:
        layout = CONFIG["layout"]
        date, pair = sync_manual_marks(conn)
        regs = conn.execute(
            "SELECT * FROM registrations WHERE substr(ts, 1, 10) = ? AND pair = ? "
            "AND cancelled_at IS NULL ORDER BY id", (date, pair)
        ).fetchall()
        open_problems = conn.execute(
            "SELECT * FROM registrations WHERE (state='problem' OR leave_state='problem') AND resolved_at IS NULL "
            "AND cancelled_at IS NULL ORDER BY id"
        ).fetchall()
        manual = {r["pc"] for r in conn.execute("SELECT pc FROM manual_busy")}

    positions = seat_positions(layout)
    seats = {n: {"pc": n, **positions[n], "regs": [], "problems": [], "manual": n in manual}
             for n in sorted(positions)}
    regs = [{**r, "pair_label": pair_label(r["pair"])} for r in map(dict, regs)]
    open_problems = [{**r, "pair_label": pair_label(r["pair"])} for r in map(dict, open_problems)]
    for r in regs:
        if r["pc"] in seats:
            seats[r["pc"]]["regs"].append(r)
    for r in open_problems:
        if r["pc"] in seats:
            seats[r["pc"]]["problems"].append(r)
    return {
        "active_date": date,
        "active_pair": pair,
        "active_pair_label": pair_label(pair) if pair else "",
        "seats": list(seats.values()),
        "problems": open_problems,
        "layout": layout,
        "room": CONFIG["room"],
        "room_id": CONFIG["room_id"],
        "standalone_qr": inline_room() is not None,
        "server_time": now(),
        "relay": RELAY_STATUS,
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "PCMonitor/1.0"

    # ---------- помощники ----------
    def log_message(self, fmt, *args):  # тише в консоли
        if "/api/state" not in str(args[0] if args else ""):
            super().log_message(fmt, *args)

    def send(self, code, body, ctype="application/json; charset=utf-8", headers=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False)
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def redirect(self, to, headers=None):
        self.send_response(303)
        self.send_header("Location", to)
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()

    def page(self, name):
        with open(os.path.join(STATIC_DIR, name), encoding="utf-8") as f:
            self.send(200, f.read(), "text/html; charset=utf-8")

    def is_teacher(self):
        c = cookies.SimpleCookie(self.headers.get("Cookie", ""))
        if "t" not in c:
            return False
        with db() as conn:
            return conn.execute("SELECT 1 FROM teacher_sessions WHERE token=?",
                                (c["t"].value,)).fetchone() is not None

    def teacher_session(self, to):
        token = secrets.token_urlsafe(24)
        with DB_LOCK, db() as conn:
            conn.execute("INSERT INTO teacher_sessions(token) VALUES (?)", (token,))
        return self.redirect(to, {
            "Set-Cookie": f"t={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000",
            "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
        })

    def read_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(min(length, 100_000)).decode("utf-8")
        if "json" in (self.headers.get("Content-Type") or ""):
            return json.loads(raw or "{}")
        return {k: v[0] for k, v in parse_qs(raw).items()}

    # ---------- GET ----------
    def do_GET(self):
        global LAUNCH_TICKET
        url = urlparse(self.path)
        path = url.path.rstrip("/") or "/"
        if path == "/launch":
            supplied = parse_qs(url.query).get("ticket", [""])[0]
            with DB_LOCK:
                authorized = bool(
                    self.client_address[0] == "127.0.0.1"
                    and LAUNCH_TICKET and supplied.isascii()
                    and secrets.compare_digest(supplied, LAUNCH_TICKET)
                )
                if authorized:
                    LAUNCH_TICKET = None
            return self.teacher_session("/teacher") if authorized else self.redirect("/teacher")

        if path in ("/", "/form"):
            with open(FORM_PATH, encoding="utf-8") as f:
                return self.send(200, f.read(), "text/html; charset=utf-8")
        if path == "/public.json" or path == "/" + public_config_file():
            return self.send(200, {**public_config(), "local": True})
        if path.startswith("/rooms/"):
            return self.send(404, {"error": "Кабинет не найден"})
        if path == "/login":
            return self.page("login.html")

        # всё ниже — только для преподавателя
        if not self.is_teacher():
            if path.startswith("/api/") or path.endswith(".csv"):
                return self.send(401, {"error": "auth"})
            return self.redirect("/login?next=" + quote(path))

        if path == "/teacher":
            return self.page("teacher.html")
        if path == "/qr":
            return self.page("qr.html")
        if path == "/api/state":
            return self.send(200, board_state())
        if path == "/api/qrinfo":
            positions = seat_positions(CONFIG["layout"])
            return self.send(200, {"form_url": form_url(), "local_url": base_url() + "/form",
                                   "signatures": {pc: seat_signature(pc) for pc in positions},
                                   "seats": positions, "room": CONFIG["room"], "room_id": CONFIG["room_id"],
                                   "inline_room": inline_room()})
        if path == "/api/room-config":
            return self.send(200, public_config_text(), "application/json; charset=utf-8",
                             {"Content-Disposition": f'attachment; filename="{os.path.basename(public_config_file())}"'})
        if path == "/api/history":
            return self.send(200, history(parse_qs(url.query).get("date", [""])[0]))
        if path == "/export.csv":
            q = parse_qs(url.query)
            return self.export_csv(q.get("date", [""])[0], q.get("pair", [""])[0])
        return self.send(404, {"error": "not found"})

    def export_csv(self, date="", pair=""):
        sql, args = "SELECT * FROM registrations WHERE 1=1", []
        if date:
            sql += " AND substr(ts, 1, 10) = ?"; args.append(date)
        if pair:
            sql += " AND pair = ?"; args.append(pair)
        with DB_LOCK, db() as conn:
            expire_teacher_registrations(conn, now())
            rows = conn.execute(sql + " ORDER BY id", args).fetchall()
        buf = io.StringIO()
        w = csv.writer(buf, delimiter=";")
        w.writerow(["Отметка времени", "ФИО студента", "Группа студента", "Пара",
                    "Рабочее место", "Состояние компьютера", "Комментарий", "Проблема закрыта",
                    "Регистрация отменена", "Время ухода", "Состояние при уходе", "Комментарий при уходе"])
        for r in rows:
            w.writerow([r["ts"], r["fio"], r["grp"], pair_label(r["pair"]), r["pc"],
                        "Исправен" if r["state"] == "ok" else "Есть проблемы",
                        r["comment"], r["resolved_at"] or "", r["cancelled_at"] or "",
                        r["left_at"] or "", LEAVE_LABELS.get(r["leave_state"], ""), r["leave_comment"]])
        name = f"registrations_{date or datetime.now().strftime('%Y-%m-%d')}{'_' + pair if pair else ''}.csv"
        self.send(200, "﻿" + buf.getvalue(), "text/csv; charset=utf-8",
                  {"Content-Disposition": f'attachment; filename="{name}"'})

    # ---------- POST ----------
    def do_POST(self):
        path = urlparse(self.path).path.rstrip("/")
        try:
            data = self.read_body()
        except (ValueError, UnicodeDecodeError):
            return self.send(400, {"error": "Некорректные данные"})
        if not isinstance(data, dict):
            return self.send(400, {"error": "Некорректные данные"})

        if path == "/login":
            nxt = data.get("next") if data.get("next") in ("/teacher", "/qr") else "/teacher"
            if secrets.compare_digest(str(data.get("password", "")),
                                      str(CONFIG["teacher_password"])):
                return self.teacher_session(nxt)
            return self.redirect("/login?error=1&next=" + quote(nxt))

        if path == "/api/register":
            err = save_registration(data, now())
            return self.send(400, {"error": err}) if err else self.send(200, {"ok": True})
        if path == "/api/leave":
            err = save_departure(data, now())
            return self.send(400, {"error": err}) if err else self.send(200, {"ok": True})
        if path == "/api/leave/status":
            return self.send(200, {"released": teacher_released(data.get("leave_token"))})

        if not self.is_teacher():
            return self.send(401, {"error": "auth"})

        if path == "/api/layout":
            status, result = save_layout(data.get("rows"), data.get("expected"))
            return self.send(status, result)
        if path == "/api/room":
            value = data.get("name")
            name = " ".join(value.split()) if isinstance(value, str) else ""
            if not 1 <= len(name) <= 80:
                return self.send(400, {"error": "Название кабинета должно содержать от 1 до 80 символов."})
            try:
                with DB_LOCK:
                    save_config_values({"room": name})
            except OSError:
                return self.send(500, {"error": "Не удалось сохранить название кабинета."})
            return self.send(200, {"ok": True})

        if path == "/api/teacher/register":
            err = save_registration(data, now(), by_teacher=True)
            return self.send(400, {"error": err}) if err else self.send(200, {"ok": True})

        with DB_LOCK, db() as conn:
            expire_teacher_registrations(conn, now())
            if path == "/api/resolve":
                conn.execute("UPDATE registrations SET resolved_at=? WHERE id=? AND resolved_at IS NULL",
                             (now(), int(data.get("id", 0))))
            elif path == "/api/resolve_pc":
                conn.execute("UPDATE registrations SET resolved_at=? WHERE pc=? "
                             "AND (state='problem' OR leave_state='problem') "
                             "AND resolved_at IS NULL", (now(), int(data.get("pc", 0))))
            elif path == "/api/release":
                release_by_teacher(conn, int(data.get("id", 0)))
            elif path == "/api/cancel":  # отменить одну регистрацию
                conn.execute("UPDATE registrations SET cancelled_at=? WHERE id=? AND cancelled_at IS NULL",
                             (now(), int(data.get("id", 0))))
            elif path == "/api/cancel_pc":  # отменить регистрации места на текущей паре
                date, pair = sync_manual_marks(conn)
                if data.get("date") != date or data.get("pair") != pair:
                    return self.send(409, {"error": "Пара сменилась, схема обновляется"})
                conn.execute("UPDATE registrations SET cancelled_at=? WHERE pc=? "
                             "AND substr(ts, 1, 10)=? AND pair=? AND cancelled_at IS NULL",
                             (now(), int(data.get("pc", 0)), date, pair))
            elif path == "/api/toggle_manual":
                date, pair = sync_manual_marks(conn)
                if data.get("date") != date or data.get("pair") != pair:
                    return self.send(409, {"error": "Пара сменилась, схема обновляется"})
                pc = int(data.get("pc", 0))
                if conn.execute("SELECT 1 FROM manual_busy WHERE pc=?", (pc,)).fetchone():
                    conn.execute("DELETE FROM manual_busy WHERE pc=?", (pc,))
                else:
                    conn.execute("INSERT INTO manual_busy(pc) VALUES (?)", (pc,))
            else:
                return self.send(404, {"error": "not found"})
        return self.send(200, {"ok": True})


def check_online_form():
    """Сверяет опубликованную онлайн-форму с ключом и каналом этого компьютера."""
    if not CONFIG["public_form_url"]:
        return
    url = CONFIG["public_form_url"].rstrip("/") + "/" + public_config_file()
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "pc-monitor", "Cache-Control": "no-cache"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            online = json.load(resp)
    except Exception as ex:
        RELAY_STATUS["form_check"] = f"не удалось проверить онлайн-форму: {ex}"
        return
    mine = public_config()
    if online.get("public_key", {}).get("n") != mine["public_key"]["n"] or online.get("topic") != mine["topic"]:
        RELAY_STATUS["form_mismatch"] = True
        print("\n" + "!" * 60)
        print("  ОНЛАЙН-ФОРМА НАСТРОЕНА НА ДРУГОЙ КОМПЬЮТЕР — анкеты сюда НЕ придут.")
        print("  Скопируйте в эту папку teacher_key.json и config.json с компьютера,")
        print("  где форма настраивалась, и перезапустите сервер. Либо загрузите")
        print(f"  docs/{public_config_file()} из этой папки на GitHub (с тем же путём).")
        print("!" * 60 + "\n")
    elif online.get("schedule") != mine["schedule"]:
        RELAY_STATUS["form_check"] = "звонки на этом компьютере отличаются от онлайн-формы"


def start_server():
    """Слушаем только этот компьютер (студенты отправляют анкеты через интернет).
    Если порт занят или запрещён политикой Windows — берём следующий свободный."""
    host, port = CONFIG["host"], int(CONFIG["port"])
    # На Windows SO_REUSEADDR позволяет двум программам «занять» один порт — отключаем
    ThreadingHTTPServer.allow_reuse_address = os.name != "nt"
    for p in list(range(port, port + 20)) + [0]:
        try:
            return ThreadingHTTPServer((host, p), Handler)
        except OSError as ex:
            print(f"  Порт {p} недоступен ({ex.strerror or ex}), пробую другой...")
    raise SystemExit("Не удалось открыть ни один порт")


def main():
    global LAUNCH_TICKET
    init_db()
    standalone = inline_room() is not None
    changed = not standalone and write_public_json()
    threading.Thread(target=relay_loop, daemon=True).start()
    threading.Thread(target=release_notification_loop, daemon=True).start()
    srv = start_server()
    port = srv.server_address[1]
    teacher = f"http://localhost:{port}/teacher"
    print("=" * 60)
    print(f"  Преподаватель:  {teacher}  (пароль в config.json)")
    print(f"  QR-коды мест:   http://localhost:{port}/qr")
    print(f"  Онлайн-форма:   {form_url()}")
    if CONFIG["host"] not in ("127.0.0.1", "localhost"):
        print(f"  Запасная форма в локальной сети: {base_url()}/form")
    print("  Не закрывайте это окно, пока идут занятия. Остановить: Ctrl+C")
    print("=" * 60)
    if changed:
        print(f"  (обновлён docs/{public_config_file()})")
    if not standalone:
        check_online_form()
    if not os.environ.get("PCMON_NO_BROWSER"):
        try:
            import webbrowser
            if USE_PROFILE:
                LAUNCH_TICKET = secrets.token_urlsafe(32)
                webbrowser.open(f"http://localhost:{port}/launch?ticket={LAUNCH_TICKET}")
            else:
                webbrowser.open(teacher)
        except Exception:
            pass
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
