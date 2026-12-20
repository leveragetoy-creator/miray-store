"""Проверка обезличенного набора заказов MIRAY. Формат в references/order-snapshot.md."""

import argparse
import json
import sys
from pathlib import Path


def ref(value):
    return isinstance(value, str) and value.strip() == value and bool(value)


def ref_list(value):
    return isinstance(value, list) and all(ref(x) for x in value) and len(value) == len(set(value))


def money(value):
    return type(value) is int and value > 0


def check(rows):
    orders, payments, exclusives = {}, {}, {}
    for number, row in enumerate(rows, 1):
        if not isinstance(row, dict):
            yield number, "ожидается объект заказа"
            continue

        def register(index, key, label):
            if key in index:
                return f"{label} повторяет запись {index[key]}"
            index[key] = number
            return None

        if not ref(row.get("order")):
            yield number, "нужен идентификатор заказа"
        elif issue := register(orders, row["order"], "заказ"):
            yield number, issue
        total, currency = row.get("total"), row.get("currency")
        if not money(total) or not (ref(currency) and len(currency) == 3 and
                                   currency.isascii() and currency.isalpha() and currency.isupper()):
            yield number, "нужна положительная сумма в минимальных единицах и код валюты"

        state = row.get("state")
        if state not in ("pending", "review", "hold", "conflict", "cancelled", "rejected", "paid"):
            yield number, "неизвестное состояние"
        paid = state == "paid"
        if type(row.get("jobs")) is not int or row["jobs"] != int(paid):
            yield number, "неверное число уникальных заданий выдачи"
        if type(row.get("ready")) is not bool or type(row.get("sent")) is not bool:
            yield number, "готовность и отправка должны быть логическими значениями"
        if row.get("sent") and not row.get("ready"):
            yield number, "письмо о готовности опередило комплект"
        if not paid and (row.get("ready") or row.get("sent") or row.get("approved_via") is not None):
            yield number, "выдача или подтверждение до разрешения продажи"

        if paid:
            if row.get("approved_via") not in ("owner_admin", "owner_telegram"):
                yield number, "нет подтверждения владельца"
            if not money(row.get("gross")) or row.get("gross") != total or row.get("paid_currency") != currency:
                yield number, "сумма до удержаний или валюта не совпадает"
            source, payment = row.get("source"), row.get("payment")
            if not ref(source) or not ref(payment):
                yield number, "нет проверенного источника или индивидуальной операции"
            elif issue := register(payments, (source, payment), "платёж"):
                yield number, issue

        lines = row.get("items")
        if not isinstance(lines, list) or not lines:
            yield number, "нет позиций заказа"
            continue
        seen = set()
        for i, item in enumerate(lines, 1):
            if not isinstance(item, dict):
                yield number, f"позиция {i} повреждена"
                continue
            key, beat = item.get("line"), item.get("beat")
            if not ref(key) or key in seen:
                yield number, f"позиция {i} без уникального ID"
            else:
                seen.add(key)
            if not ref(beat) or type(item.get("exclusive")) is not bool:
                yield number, f"позиция {i} без ID бита или признака Exclusive"
            elif paid and item["exclusive"]:
                if issue := register(exclusives, beat, "Exclusive"):
                    yield number, issue
            count = item.get("pdf_count")
            if type(count) is not int or count not in (0, 1):
                yield number, f"позиция {i} с неверным числом лицензий"
            elif (not paid and count) or (row.get("ready") and count != 1):
                yield number, f"позиция {i} с несогласованным PDF"
            bought, visible = item.get("expected"), item.get("visible")
            if not ref_list(bought) or not bought or not ref_list(visible):
                yield number, f"позиция {i} с неверными списками версий файлов"
            elif (row.get("ready") and set(bought) != set(visible)) or (not row.get("ready") and visible):
                yield number, f"позиция {i} открывает неверный комплект"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    args = parser.parse_args()
    try:
        rows = json.loads(args.snapshot.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError, RecursionError):
        print("Проверьте доступность файла, UTF-8 и синтаксис JSON.", file=sys.stderr)
        return 2
    if not isinstance(rows, list) or not rows:
        print("Нужен непустой массив заказов.", file=sys.stderr)
        return 2
    errors = 0
    for pos, message in check(rows):
        print(f"Запись {pos} — {message}", file=sys.stderr)
        errors += 1
    print(f"Заказов — {len(rows)}, ошибок — {errors}.")
    return int(errors > 0)


if __name__ == "__main__":
    sys.exit(main())
