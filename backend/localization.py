"""Explicit system-message translations. Never translate user-provided fields."""
import copy
import json
import re
from pathlib import Path

CATALOG = json.loads((Path(__file__).parent / 'data' / 'locales.json').read_text(encoding='utf-8'))
LANGUAGES = ('ru', 'kk', 'en')


def language_of(user):
    try:
        value = json.loads(user.settings).get('language', 'ru') if user else 'ru'
        return value if value in LANGUAGES else 'ru'
    except (ValueError, AttributeError):
        return 'ru'


def request_language(value):
    value = str(value or '').split(',', 1)[0].split(';', 1)[0].split('-', 1)[0].lower()
    return value if value in LANGUAGES else 'ru'


PATTERNS = []
for key, translations in CATALOG.items():
    ids = [int(x) for x in re.findall(r'\{(\d+)\}', key)]
    if ids:
        parts = re.split(r'\{\d+\}', key)
        PATTERNS.append((sum(map(len, parts)), key, ids, re.compile('^' + '(.*?)'.join(map(re.escape, parts)) + '$', re.S), translations))
PATTERNS.sort(key=lambda p: p[0], reverse=True)


def translate(text, language='ru'):
    if language not in ('en', 'kk') or not isinstance(text, str):
        return text
    if text in CATALOG:
        return CATALOG[text].get(language, text)
    for _, key, ids, regex, values in PATTERNS:
        match = regex.fullmatch(text)
        if not match:
            continue
        args = dict(zip(ids, match.groups()))
        # Only these positions contain another system phrase, never a person's name.
        if key.startswith('Жеребьёвка «') and 1 in args:
            args[1] = translate(args[1], language)
        if key.startswith('🎁 {0}\nУчастников:') and 2 in args:
            args[2] = translate(args[2], language)
        return re.sub(r'\{(\d+)\}', lambda m: args.get(int(m[1]), m[0]), values[language])
    return text


def translate_reply(reply, language):
    result = copy.deepcopy(reply)
    def walk(node):
        if isinstance(node, dict):
            for key, value in node.items():
                if key in ('text', 'description', 'title', 'input_field_placeholder') and isinstance(value, str):
                    node[key] = translate(value, language)
                elif isinstance(value, (dict, list)):
                    walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)
    walk(result)
    return result
