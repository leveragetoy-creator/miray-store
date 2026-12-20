"""Локальная сверка обезличенного снимка MIRAY. Формат в references/catalog-check.md."""

import argparse
import json
import math
import sys
from pathlib import Path


def is_ref(value):
    return isinstance(value, str) and bool(value) and value == value.strip()


def references(value):
    return isinstance(value, list) and all(map(is_ref, value))


def check(rows):
    ids = {}
    private = set()
    previews = {}
    for pos, row in enumerate(rows, 1):
        if not isinstance(row, dict):
            yield pos, "record", "ожидается объект"
            continue
        track_id = row.get("id")
        if not is_ref(track_id):
            yield pos, "id", "нужен непустой строковый идентификатор без пробелов по краям"
        elif track_id in ids:
            yield pos, "id", f"дубль записи {ids[track_id]}"
        else:
            ids[track_id] = pos

        bpm = row.get("bpm")
        if bpm is not None and not (
            (type(bpm) is int or (type(bpm) is float and math.isfinite(bpm))) and bpm > 0
        ):
            yield pos, "bpm", "нужно конечное положительное число или null"

        for field in ("published", "exclusive_sold", "on_sale"):
            if not isinstance(row.get(field), bool):
                yield pos, field, "нужно логическое значение"
        if row.get("exclusive_sold") is True and row.get("on_sale") is True:
            yield pos, "on_sale", "бит снова продаётся после Exclusive"

        stored, required = row.get("private"), row.get("required")
        for field, values in (("private", stored), ("required", required)):
            if references(values):
                private.update(values)
            else:
                yield pos, field, "ожидается список идентификаторов версий"
        if references(stored) and references(required):
            missing = set(required).difference(stored)
            if missing:
                yield pos, "required", f"недостающих версий для заказов и лицензий — {len(missing)}"

        preview = row.get("preview")
        waveform = row.get("waveform_for")
        if row.get("published") is True or preview is not None or waveform is not None:
            if not is_ref(preview):
                yield pos, "preview", "нет идентификатора версии превью"
            else:
                previews[pos] = preview
                if waveform != preview:
                    yield pos, "waveform_for", "нет данных о пиках для этой версии превью"

    # Превью может указывать на оригинал другого бита, включая более поздние строки.
    for pos, preview in previews.items():
        if preview in private:
            yield pos, "preview", "версия закрытого файла указана как превью"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    args = parser.parse_args()
    try:
        rows = json.loads(args.snapshot.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError, RecursionError):
        print("Проверьте доступность файла, кодировку UTF-8 и синтаксис JSON.", file=sys.stderr)
        return 2
    if not isinstance(rows, list) or not rows:
        print("Нужен непустой массив записей.", file=sys.stderr)
        return 2
    errors = 0
    for pos, field, message in check(rows):
        print(f"Запись {pos}, {field} — {message}", file=sys.stderr)
        errors += 1
    print(f"Записей — {len(rows)}, ошибок — {errors}.")
    return int(errors > 0)


if __name__ == "__main__":
    sys.exit(main())
