"""Build the standalone Web demo from pre-1.4 tasks, ECDICT, and canonical levels."""

import argparse
import csv
import gzip
import hashlib
import json
import re
import unicodedata
import zipfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MINIMUM_PRE14_QUEST_COUNT = 445
DEMO_VERSION = "≤1.4.0"
WORD_TOKEN_PATTERN = re.compile(r"[a-z]+(?:['-][a-z]+)*")
SIMPLE_TERM_PATTERN = re.compile(r"[a-z]+(?:['-][a-z]+)*(?: [a-z]+(?:['-][a-z]+)*)*")
PHRASE_SAMPLES = (
    ("come up with", 306, "30610-3061008", "genshin_phrase_one"),
    ("take a look", 306, "30611-3061112", "genshin_phrase_one"),
    ("thanks to", 306, "30610-3061004", "genshin_phrase_one"),
    ("carry on", 427, "42702-4270202", "genshin_phrase_one"),
    ("make sure", 427, "4270305-4270306", "genshin_phrase_one"),
    ("keep up with", 427, "42708-4270819", "genshin_phrase_two"),
    ("stand a chance", 427, "42708-4270822", "genshin_phrase_two"),
    ("happen to", 467, "46701-4670103", "genshin_phrase_two"),
    ("over and over again", 40911, "4091101-409110105", "genshin_phrase_two"),
)
LEVEL_NAMES = ("junior", "senior", "cet", "cet6", "postgrad", "ielts", "toefl", "coca20000")


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode()


def tokens(value):
    return set(re.findall(r"[a-z]+(?:['-][a-z]+)*", value.lower()))


def is_at_or_before_14(version):
    if version == DEMO_VERSION:
        return True
    match = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)", version)
    if not match:
        raise ValueError(f"Task catalog has an unrecognized version: {version!r}")
    return tuple(map(int, match.groups())) <= (1, 4, 0)


def select_pre14_quests(quests):
    selected = []
    for quest in quests:
        version = quest.get("version")
        if not isinstance(version, str) or not version:
            raise ValueError(f"Task {quest.get('id')} has no valid version")
        if is_at_or_before_14(version):
            selected.append(quest)
    return selected


def find_present_terms(text, terms, max_words):
    """Match ordinary word/phrase terms in one text pass, preserving exact boundaries."""
    text = text.lower()
    normalized_terms = {term.lower() for term in terms}
    simple_terms = {term for term in normalized_terms if SIMPLE_TERM_PATTERN.fullmatch(term)}
    present = set()
    sequence = []
    previous_end = None

    for match in WORD_TOKEN_PATTERN.finditer(text):
        if previous_end is None or text[previous_end:match.start()] != " ":
            sequence.clear()
        sequence.append(match.group())
        if len(sequence) > max_words:
            sequence.pop(0)

        for start in range(len(sequence)):
            candidate = " ".join(sequence[start:])
            if candidate in simple_terms:
                present.add(candidate)
        previous_end = match.end()

    # The curated term list also includes titles with punctuation and quotation
    # marks. Keep the original exact-boundary behavior for this small subset.
    for term in normalized_terms - simple_terms:
        if term in text and re.search(r"(?<!\w)" + re.escape(term) + r"(?!\w)", text):
            present.add(term)
    return present


def load_vocabulary_levels(path):
    try:
        source = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError(f"Cannot read authoritative vocabulary levels from {path}: {error}") from error
    if not isinstance(source, dict):
        raise ValueError(f"Authoritative vocabulary source must be a JSON object: {path}")

    level_by_word = {}
    source_counts = source.get("counts")
    if source_counts is not None and not isinstance(source_counts, dict):
        raise ValueError("Authoritative vocabulary counts must be a JSON object")
    for level in LEVEL_NAMES:
        words = source.get(level)
        if not isinstance(words, list) or any(not isinstance(word, str) or not word or word != word.lower()
                                              for word in words):
            raise ValueError(f"Authoritative vocabulary source has no valid {level!r} word list")
        if len(words) != len(set(words)):
            raise ValueError(f"Authoritative vocabulary source repeats a word within {level!r}")
        for word in words:
            if word in level_by_word:
                raise ValueError(f"Authoritative vocabulary source assigns {word!r} to multiple levels")
            level_by_word[word] = level
        if isinstance(source_counts, dict) and source_counts.get(level) != len(words):
            raise ValueError(f"Authoritative vocabulary count does not match the {level!r} word list")
    return level_by_word


def load_vocabulary_scope(path):
    try:
        words = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError(f"Cannot read the existing selectable vocabulary scope from {path}: {error}") from error
    if (not isinstance(words, list) or any(not isinstance(word, str) or not word or word != word.lower()
                                           for word in words)
            or len(words) != len(set(words))):
        raise ValueError("The existing selectable vocabulary scope must be a unique array of lowercase word heads")
    return set(words)


def prune_quest_links(quest, allowed_quest_ids):
    for key in ("prerequisiteQuestIds", "suggestedNextQuestIds"):
        if key in quest:
            quest[key] = [item for item in quest[key] if item in allowed_quest_ids]


def quest_search_entry(summary, detail):
    if detail["id"] != summary["id"]:
        raise ValueError(f"Quest detail does not match catalog ID {summary['id']}")

    def bilingual(value):
        return [value.get(lang, "") for lang in ("en", "zh")] if value else []

    segments = []
    for key in ("title", "description", "parentTitle", "chapterNumber", "seriesTitle"):
        segments.extend(bilingual(detail.get(key) or summary.get(key)))
    segments.append(detail.get("sceneSummary") or summary.get("sceneSummary") or "")
    for step in detail["steps"]:
        segments.extend(bilingual(step["text"]))
    for line in detail["dialogue"]:
        segments.extend(bilingual(line.get("role")))
        segments.extend(bilingual(line.get("text")))
        segments.append(line.get("fallbackRole") or "")
    normalized = [" ".join("".join(
        char if unicodedata.category(char)[0] in "LN" or char == "'" else " "
        for char in segment.lower()
    ).split()) for segment in segments]
    # Keep phrase matches within the same displayed field.
    return {"id": summary["id"], "text": "\n".join(filter(None, normalized)), "hasAudio": False}


def build(source_archive, ecdict_csv, word_levels_json, vocabulary_scope_json):
    files = {}
    level_by_word = load_vocabulary_levels(word_levels_json)
    vocabulary_scope = load_vocabulary_scope(vocabulary_scope_json)
    expected_vocabulary = vocabulary_scope.intersection(level_by_word)

    def write(name, value):
        files[name] = encode(value)

    with zipfile.ZipFile(source_archive) as source:
        manifests = [name for name in source.namelist()
                     if re.fullmatch(r"edge-search-data/[a-f0-9]{20}/manifest\.json", name)]
        if len(manifests) != 1:
            raise ValueError("Source archive must contain one versioned Web content package")
        prefix = manifests[0].removesuffix("manifest.json")

        def read(name):
            return json.loads(source.read(prefix + name))

        def read_index(shards, field):
            for shard in shards:
                yield from json.loads(gzip.decompress(source.read(prefix + f"browser-search/{shard}.bin")))[field]

        catalog = read("catalog.json")
        quests = select_pre14_quests(catalog["quests"])
        if len(quests) < MINIMUM_PRE14_QUEST_COUNT:
            raise ValueError(
                f"Source catalog contains only {len(quests)} tasks through 1.4.0; "
                f"expected at least {MINIMUM_PRE14_QUEST_COUNT}."
            )
        quest_ids = {quest["id"] for quest in quests}
        if len(quest_ids) != len(quests):
            raise ValueError("Source catalog contains duplicate pre-1.4 task IDs")
        generated_at = catalog["generatedAt"]
        version = {"version": DEMO_VERSION, "date": "", "addedCount": len(quests)}
        # The selectable vocabulary has its own scope. A restored or edited
        # quest can stop mentioning a word without removing its study card.
        sample_words = set(expected_vocabulary)
        search_quests = []
        for quest in quests:
            prune_quest_links(quest, quest_ids)
            quest["hasAudio"] = False
            detail = read(f"quests/{quest['id']}.json")
            prune_quest_links(detail, quest_ids)
            write(f"quests/{quest['id']}.json", detail)
            search_quests.append(quest_search_entry(quest, detail))
            sample_words.update(tokens(encode(detail).decode()))
        write("catalog.json", {**catalog, "latestSnapshot": DEMO_VERSION, "quests": quests, "versions": [version]})
        write("versions.json", {"generatedAt": generated_at, "latestSnapshot": DEMO_VERSION,
                                "versions": [{**version, "questCount": len(quests)}]})

        old_search = read("browser-search/manifest.json")
        settings = read("settings.json")
        setting_ids = {entry["id"] for entries in settings["entries"].values() for entry in entries}
        write("settings.json", settings)
        write("settings-catalog.json", read("settings-catalog.json"))
        search_settings = [entry for entry in read_index(old_search["settingsSearchShards"], "entries")
                           if entry["summary"]["id"] in setting_ids]
        if len(search_settings) != len(setting_ids) or {entry["summary"]["id"] for entry in search_settings} != setting_ids:
            raise ValueError("Settings search index does not cover the demo catalog")

        for kind in ("character", "battle"):
            voices = read(f"voices/{kind}-voices.json")
            for character in voices["entries"]:
                for line in character["lines"]:
                    line["audio"] = None
                    line.pop("sourcePath", None)
            write(f"voices/{kind}-voices.json", voices)
        search_voices = list(read_index(old_search["voiceSearchShards"], "entries"))
        if len(search_voices) != old_search["voiceSearchEntryCount"]:
            raise ValueError("Source voice search index has the wrong number of lines")

        # Keep only proper names that can be encountered in the selected quest or setting excerpts.
        sample_text = "\n".join(data.decode().lower() for name, data in files.items() if name.startswith("quests/"))
        source_terms = read("study-data/genshin-dictionary-words.source.json")
        present_term_names = find_present_terms(sample_text, (term["en"] for term in source_terms), 12)
        terms = [term for term in source_terms if len(term["en"]) >= 3 and term["en"].lower() in present_term_names]
        if not terms:
            raise ValueError("Source archive is missing terminology used in the selected demo quests")
        write("study-data/genshin-dictionary-words.source.json", terms)
        source_ghosun = read("study-data/ghosun-knowledge.generated.json")

    for directory, schema, field, entries in (
        ("search-index", 1, "quests", search_quests),
        ("settings-search-index", 2, "entries", search_settings),
        ("voice-search-index", 2, "entries", search_voices),
    ):
        files[f"browser-search/{directory}/0000.json.bin"] = gzip.compress(
            encode({"schemaVersion": schema, field: entries}), compresslevel=9, mtime=0)
    for worker in sorted((ROOT / "web/browser-search").glob("*.js")):
        files[f"browser-search/{worker.name}"] = worker.read_bytes()

    demo_targets = json.loads((ROOT / "shared/local-study-examples.json").read_bytes())
    demo_examples = {}
    for word, target in demo_targets.items():
        quest = json.loads(files[f"quests/{target['questId']}.json"])
        line = next((item for item in quest["dialogue"] if item["id"] == target["itemId"]), None)
        if (not line or not line["text"]["zh"].strip()
                or word not in tokens(line["text"]["en"])
                or not isinstance(line["dialogId"], int) or line["dialogId"] <= 0):
            raise ValueError(f"Demo word is missing its exact bilingual task dialogue: {word}")
        demo_examples[word] = {
            **target, "version": quest["version"], "questTitle": quest["title"]["zh"],
            "dialogId": line["dialogId"], "speakerNameZh": line["role"]["zh"] or None,
            "exampleEn": line["text"]["en"], "exampleZh": line["text"]["zh"],
            "audioAvailableEnUS": False, "canOpenQuest": True,
        }
    sample_words.update(demo_examples)
    # Pre-index only phrase candidates, then scan the fixed quest corpus once.
    # This package builder runs when the bundled content changes, not on each export.
    phrase_candidates = set()
    with ecdict_csv.open(encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream):
            word = row["word"].strip().lower()
            if " " in word and 2 <= len(word.split()) <= 4:
                phrase_candidates.add(word)
    present_phrases = find_present_terms(sample_text, phrase_candidates, 4)

    # ECDICT supplies dictionary text, pronunciation, and frequency; levels come from the canonical list.
    entries = {}
    levels = {level: [] for level in LEVEL_NAMES}
    definitions = {}
    phrases = {}
    word_knowledge = {}
    with ecdict_csv.open(encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream):
            word = row["word"].strip().lower()
            translation = row["translation"].strip().replace("\\n", "\n")
            phonetic = row["phonetic"].strip()
            if not translation or word in entries:
                continue
            if word in present_phrases:
                phrases[word] = [phonetic, translation, ""]
            if word not in sample_words:
                continue
            entries[word] = [phonetic, translation, "", ""]
            level = level_by_word.get(word) if word in vocabulary_scope else None
            if level:
                levels[level].append(word)
                definitions[word] = [translation]
            if word in demo_examples:
                ranks = [row[field].strip() for field in ("frq", "bnc")]
                if any(not re.fullmatch(r"[1-9][0-9]*", rank) for rank in ranks):
                    raise ValueError(f"Raw ECDICT is missing a valid COCA or BNC rank for {word}")
                coca, bnc = map(int, ranks)
                word_knowledge[word] = {
                    "frequency": {"cocaRank": coca, "bncRank": bnc, "dictionaryEntry": True},
                }
    missing_vocabulary = expected_vocabulary.difference(definitions)
    if missing_vocabulary:
        sample = ", ".join(sorted(missing_vocabulary)[:12])
        raise ValueError(f"Selected vocabulary is missing an ECDICT definition: {sample}")
    if any(word not in word_knowledge or word not in definitions or not entries[word][0] for word in demo_examples):
        raise ValueError("Raw ECDICT is missing a definition, pronunciation, or frequency for a demo card")
    count = len(definitions)
    phrase_cards, phrase_targets, phrase_lines, phrase_quests = [], {}, {}, {}
    for phrase, quest_id, line_id, level in PHRASE_SAMPLES:
        quest = json.loads(files[f"quests/{quest_id}.json"])
        line = next((item for item in quest["dialogue"] if item["id"] == line_id), None)
        if (phrase not in phrases or not line or not line["text"]["zh"].strip()
                or not re.search(r"(?<![\w'-])" + re.escape(phrase) + r"(?![\w'-])", line["text"]["en"], re.I)
                or not isinstance(line["dialogId"], int) or line["dialogId"] <= 0):
            raise ValueError(f"Demo phrase is missing its ECDICT definition or task dialogue: {phrase}")
        phrase_id = f'phrase-{hashlib.sha256(phrase.encode()).hexdigest()[:32]}'
        phrase_cards.append({"id": phrase_id, "phrase": phrase, "level": level})
        phrase_targets[phrase_id] = {"sourceLineId": line_id, "questId": quest_id, "version": quest["version"],
                                     "itemId": line_id, "dialogId": line["dialogId"]}
        quest_key = f"{quest['version']}/{quest_id}"
        phrase_lines[f"{quest_key}/{line_id}"] = {language: line["text"][language] for language in ("en", "zh")}
        phrase_quests[quest_key] = {"questTitle": quest["title"]["zh"], "taskType": quest["type"],
                                    "seriesTitle": (quest.get("seriesTitle") or {}).get("zh", "")}
    word_form_index = json.loads((ROOT / "shared" / "word-forms.generated.json").read_text(encoding="utf-8"))
    ghosun_revision = source_ghosun.get("revision")
    if (not isinstance(ghosun_revision, str)
            or not re.fullmatch(r"[a-f0-9]{64}", ghosun_revision)
            or word_form_index.get("ghosunRevision") != ghosun_revision):
        raise ValueError("Source Ghosun dictionary and the bundled word-form index do not share a revision")

    digest = hashlib.sha256()
    for name, data in sorted(files.items()):
        digest.update(name.encode() + b"\0" + hashlib.sha256(data).digest())
    digest.update(encode([entries, phrases, levels, demo_examples, word_knowledge, generated_at, settings["generatedAt"],
                          hashlib.sha256(Path(__file__).read_bytes()).hexdigest()]))
    revision = digest.hexdigest()[:20]
    manifest = {"schemaVersion": 1, "profile": "ecdict-demo-v1", "revision": revision,
                "generatedAt": generated_at, "latestSnapshot": DEMO_VERSION, "questCount": len(quests),
                "settingsGeneratedAt": settings["generatedAt"]}
    write("manifest.json", manifest)
    write("browser-search/manifest.json", {
        **manifest, "searchShards": ["search-index/0000.json"],
        "settingsCategories": settings["categories"], "settingsSearchSchemaVersion": 2,
        "settingsSearchEntryCount": len(search_settings), "settingsSearchShards": ["settings-search-index/0000.json"],
        "voiceSearchSchemaVersion": 2, "voiceSearchEntryCount": len(search_voices),
        "voiceSearchShards": ["voice-search-index/0000.json"],
    })
    files["browser-search/content-revision.js"] = f"export const WEB_CONTENT_REVISION = '{revision}';\n".encode()
    vocabulary = {"schemaVersion": 1, "sourceRevision": revision, "count": count}
    study_data = {
        "ecdict-quest.generated.json": {"schemaVersion": 2, "source": "ECDICT (MIT)", "entries": entries,
                                        "studyVocabulary": vocabulary},
        "ecdict-phrases.json": {"schemaVersion": 5, "entries": phrases, "studyPhrases": phrase_cards},
        "word-levels.generated.json": {**levels, "counts": {key: len(words) for key, words in levels.items()}},
        "word-browse-catalog.generated.json": {"schemaVersion": 4, "entries": sorted(
            [word, "coca_20000" if level == "coca20000" else level]
            for level, words in levels.items() for word in words)},
        # The demo intentionally has no Ghosun entries, but its empty catalog
        # still records the real dictionary revision used by the word-form index.
        "ghosun-knowledge.generated.json": {"revision": ghosun_revision, "entries": {}},
        "bundled-word-audio-words.generated.json": {"schemaVersion": 1, "words": {}},
        "quest-definition-fallbacks.generated.json": {"schemaVersion": 1, "definitions": {}, "wordsWithoutDefinition": []},
        "retired-vocabulary.json": {"schemaVersion": 1, "words": []},
        "word-knowledge.generated.json": word_knowledge,
        "vocabulary-examples.generated.json": {"schemaVersion": 1, "entries": {}},
        "genshin-study-examples.generated.json": {"schemaVersion": 4, "sourceRevision": revision, "entries": demo_examples,
            "candidateEntries": {}, "candidateLines": {}, "curatedSpeakerNamesByTarget": {}, "phraseEntries": phrase_targets},
        "phrase-browse-examples.generated.json": {"schemaVersion": 2, "sourceRevision": revision,
                                                "lines": phrase_lines, "quests": phrase_quests},
        "study-definitions.generated.json": {"schemaVersion": 3, "revision": revision, "count": count,
            "entries": definitions, "synonyms": {word: [] for word in definitions}},
        "study-mnemonics.generated.json": {"schemaVersion": 1, "revision": revision, "ghosunRevision": ghosun_revision,
            "count": count, "entries": {word: [] for word in definitions}},
    }
    for name, data in study_data.items():
        write(f"study-data/{name}", data)
    return revision, files


def refresh_quest_search(destination):
    with zipfile.ZipFile(destination) as archive:
        roots = {name.split("/")[1] for name in archive.namelist() if name.startswith("edge-search-data/")}
        if len(roots) != 1:
            raise ValueError("Expected one versioned local content package")
        old_revision = roots.pop()
        prefix = f"edge-search-data/{old_revision}/"
        if not re.fullmatch(r"[0-9a-f]{20}", old_revision) or any(
                not name.startswith(prefix) for name in archive.namelist()):
            raise ValueError("Invalid local content package path")
        files = {name[len(prefix):]: archive.read(name) for name in archive.namelist()}

    manifest = json.loads(files["manifest.json"])
    browser = json.loads(files["browser-search/manifest.json"])
    catalog = json.loads(files["catalog.json"])
    quests = catalog["quests"]
    if (manifest["revision"] != old_revision or browser["revision"] != old_revision
            or manifest["latestSnapshot"] != DEMO_VERSION
            or len({quest["id"] for quest in quests}) != len(quests)
            or len(quests) != manifest["questCount"] or len(quests) < MINIMUM_PRE14_QUEST_COUNT
            or browser["searchShards"] != ["search-index/0000.json"]):
        raise ValueError("Local quest manifest, catalog and search shard layout do not agree")
    entries = [quest_search_entry(quest, json.loads(files[f"quests/{quest['id']}.json"])) for quest in quests]
    files["browser-search/search-index/0000.json.bin"] = gzip.compress(
        encode({"schemaVersion": 1, "quests": entries}), compresslevel=9, mtime=0)
    for worker in sorted((ROOT / "web/browser-search").glob("*.js")):
        files[f"browser-search/{worker.name}"] = worker.read_bytes()
    digest = hashlib.sha256()
    for name, data in sorted(files.items()):
        normalized = data.replace(old_revision.encode(), b"<package-revision>")
        digest.update(name.encode() + b"\0" + hashlib.sha256(normalized).digest())
    revision = digest.hexdigest()[:20]
    return revision, {name: data.replace(old_revision.encode(), revision.encode()) for name, data in files.items()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--refresh-quest-search", action="store_true",
                        help="Reindex the current local package without rebuilding its vocabulary or quest content")
    parser.add_argument("source_archive", type=Path, nargs="?")
    parser.add_argument("ecdict_csv", type=Path, nargs="?")
    parser.add_argument("word_levels_json", type=Path, nargs="?",
                        help="Authoritative generated word levels; source evidence is not bundled")
    parser.add_argument("vocabulary_scope_json", type=Path, nargs="?",
                        help="Local array of word heads already selectable in this package")
    args = parser.parse_args()
    destination = ROOT / "data/local-content-1.4.0.zip"
    sources = (args.source_archive, args.ecdict_csv, args.word_levels_json, args.vocabulary_scope_json)
    if args.refresh_quest_search and not any(sources):
        revision, files = refresh_quest_search(destination)
    elif not args.refresh_quest_search and all(sources):
        revision, files = build(*sources)
    else:
        parser.error("Supply all four source files for a full build, or use --refresh-quest-search alone")
    temporary = destination.with_suffix(".zip.tmp")
    try:
        with zipfile.ZipFile(temporary, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            for name, data in sorted(files.items()):
                entry = zipfile.ZipInfo(f"edge-search-data/{revision}/{name}")
                archive.writestr(entry, data, zipfile.ZIP_DEFLATED, compresslevel=9)
        temporary.replace(destination)
    finally:
        temporary.unlink(missing_ok=True)
    print(f"Demo {revision}: {len(files)} files, {destination.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
