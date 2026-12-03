"""Publish room settings exported by the teacher panel to GitHub Pages."""

import argparse
import json
import re
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlsplit


REPOSITORY = "https://github.com/ShooraIT/student-control.git"
BRANCH = "main"
PUBLIC_FIELDS = {"room", "room_id", "schedule", "relay", "topic", "public_key"}
TIME = re.compile(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]")


def load_room(path):
    def require(condition, message):
        if not condition:
            raise ValueError(f"{path.name}: {message}")

    require(path.stat().st_size <= 65_536, "файл настроек слишком большой.")
    cfg = json.loads(path.read_text(encoding="utf-8-sig"))
    require(isinstance(cfg, dict) and cfg.keys() == PUBLIC_FIELDS,
            "выберите публичный файл из кнопки «Скачать настройки онлайн-формы».")
    room_id, room = cfg["room_id"], cfg["room"]
    require(isinstance(room_id, str) and re.fullmatch(r"[a-f0-9]{16}", room_id),
            "некорректный идентификатор кабинета.")
    require(isinstance(room, str) and 1 <= len(room.strip()) <= 80,
            "некорректное название кабинета.")
    require(isinstance(cfg["topic"], str) and re.fullmatch(r"[A-Za-z0-9_-]{1,64}", cfg["topic"]),
            "некорректный адрес канала кабинета.")
    require(isinstance(cfg["relay"], str), "некорректный адрес ретранслятора.")
    relay = urlsplit(cfg["relay"])
    require(relay.scheme == "https" and relay.hostname and not (relay.username or relay.password
            or relay.query or relay.fragment), "адрес ретранслятора должен быть публичной ссылкой HTTPS.")

    key = cfg["public_key"]
    require(isinstance(key, dict) and key.keys() == {"kty", "alg", "ext", "key_ops", "n", "e"},
            "в файле должен быть только открытый ключ.")
    require(key["kty"] == "RSA" and key["alg"] == "RSA-OAEP-256" and key["ext"] is True
            and key["key_ops"] == ["encrypt"]
            and all(isinstance(key[field], str) and re.fullmatch(r"[A-Za-z0-9_-]+", key[field])
                    for field in ("n", "e")), "некорректный открытый ключ.")

    schedule = cfg["schedule"]
    require(isinstance(schedule, dict) and schedule.keys() == {"pairs", "days"},
            "некорректное расписание.")
    pairs, days = schedule["pairs"], schedule["days"]
    require(isinstance(pairs, list) and pairs and all(
        isinstance(pair, dict) and pair.keys() == {"id", "name", "shift"}
        and all(isinstance(value, str) and value for value in pair.values()) for pair in pairs
    ), "некорректные данные о парах.")
    pair_ids = {pair["id"] for pair in pairs}
    require(isinstance(days, dict) and days.keys() == {"mon", "tue_sat"}, "некорректные дни расписания.")
    for day in days.values():
        require(isinstance(day, dict) and day and day.keys() <= pair_ids, "некорректные пары в расписании.")
        for periods in day.values():
            require(isinstance(periods, list) and periods and all(
                isinstance(period, list) and len(period) == 2
                and all(isinstance(clock, str) and TIME.fullmatch(clock) for clock in period)
                and period[0] < period[1] for period in periods
            ), "некорректное время в расписании.")
    return cfg


def git(*args, checkout=None):
    subprocess.run(["git", *args], cwd=checkout, check=True)


def publish(configs, repository=REPOSITORY):
    with tempfile.TemporaryDirectory(prefix="pc-monitor-rooms-") as temporary:
        checkout = Path(temporary) / "checkout"
        git("clone", "--depth", "1", "--branch", BRANCH, "--", repository, str(checkout))
        form = checkout / "docs" / "index.html"
        if not form.is_file() or "c.room_id !== roomId" not in form.read_text(encoding="utf-8"):
            raise ValueError("Сначала опубликуйте версию онлайн-формы с поддержкой отдельных кабинетов.")
        directory = checkout / "docs" / "rooms"
        directory.mkdir(exist_ok=True)
        changes = []
        for room_id, cfg in configs.items():
            target = directory / f"{room_id}.json"
            if target.exists():
                previous = load_room(target)
                identity = ("public_key", "topic", "relay")
                if any(previous[field] != cfg[field] for field in identity):
                    raise ValueError(f"{room_id}: кабинет уже настроен с другим ключом или каналом.")
                if previous == cfg:
                    continue
            target.write_text(json.dumps(cfg, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
            changes.append(target.relative_to(checkout).as_posix())
        if not changes:
            print("Эти настройки уже опубликованы.")
            return
        git("add", "--", *changes, checkout=checkout)
        git("commit", "-m", "Обновить настройки онлайн-форм кабинетов", checkout=checkout)
        git("push", "origin", f"HEAD:{BRANCH}", checkout=checkout)
        print(f"Отправлено настроек кабинетов: {len(changes)}. Дождитесь публикации GitHub Pages.")


def main():
    parser = argparse.ArgumentParser(description="Опубликовать публичные настройки кабинетов на GitHub Pages.")
    parser.add_argument("files", nargs="+", type=Path, help="файлы, скачанные из настроек кабинетов")
    args = parser.parse_args()
    try:
        configs = {}
        for path in args.files:
            cfg = load_room(path)
            room_id = cfg["room_id"]
            if room_id in configs and configs[room_id] != cfg:
                raise ValueError(f"{room_id}: переданы разные настройки одного кабинета.")
            configs[room_id] = cfg
        publish(configs)
    except FileNotFoundError as error:
        return parser.exit(1, f"Не найден Git или файл настроек: {error.filename}\n")
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        return parser.exit(1, f"Публикация не завершена: {error}\n")


if __name__ == "__main__":
    main()
