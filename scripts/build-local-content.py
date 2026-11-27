"""Build the standalone Web demo from a reviewed set of content samples and raw ECDICT."""

import argparse
import csv
import gzip
import hashlib
import json
import re
import zipfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
QUEST_IDS = {306, 427, 467, 468, 40911}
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
DEMO_VERSION = "≤1.4.0"
LEVELS = {
    "junior": "zk", "senior": "gk", "cet": "cet4", "cet6": "cet6",
    "postgrad": "ky", "toefl": "toefl", "ielts": "ielts",
}


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode()


def tokens(value):
    return set(re.findall(r"[a-z]+(?:['-][a-z]+)*", value.lower()))


def prune_quest_links(quest):
    for key in ("prerequisiteQuestIds", "suggestedNextQuestIds"):
        if key in quest:
            quest[key] = [item for item in quest[key] if item in QUEST_IDS]


def build(source_archive, ecdict_csv):
    files = {}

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
        quests = [quest for quest in catalog["quests"] if quest["id"] in QUEST_IDS]
        if {quest["id"] for quest in quests} != QUEST_IDS or any(quest["version"] != DEMO_VERSION for quest in quests):
            raise ValueError("Source archive does not contain all selected demo quests at the expected version")
        generated_at = catalog["generatedAt"]
        version = {"version": DEMO_VERSION, "date": "", "addedCount": len(quests)}
        sample_words = set()
        for quest in quests:
            prune_quest_links(quest)
            quest["hasAudio"] = False
            detail = read(f"quests/{quest['id']}.json")
            prune_quest_links(detail)
            write(f"quests/{quest['id']}.json", detail)
            sample_words.update(tokens(encode(detail).decode()))
        write("catalog.json", {**catalog, "latestSnapshot": DEMO_VERSION, "quests": quests, "versions": [version]})
        write("versions.json", {"generatedAt": generated_at, "latestSnapshot": DEMO_VERSION,
                                "versions": [{**version, "questCount": len(quests)}]})

        old_search = read("browser-search/manifest.json")
        search_quests = [{**entry, "hasAudio": False} for entry in read_index(old_search["searchShards"], "quests")
                         if entry["id"] in QUEST_IDS]
        if len(search_quests) != len(quests) or {entry["id"] for entry in search_quests} != QUEST_IDS:
            raise ValueError("Quest search index does not cover the demo catalog")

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
        terms = []
        for term in read("study-data/genshin-dictionary-words.source.json"):
            name = term["en"].lower()
            if len(name) >= 3 and name in sample_text and re.search(r"(?<!\w)" + re.escape(name) + r"(?!\w)", sample_text):
                terms.append(term)
        if not terms:
            raise ValueError("Source archive is missing terminology used in the selected demo quests")
        write("study-data/genshin-dictionary-words.source.json", terms)

    for directory, schema, field, entries in (
        ("search-index", 1, "quests", search_quests),
        ("settings-search-index", 2, "entries", search_settings),
        ("voice-search-index", 2, "entries", search_voices),
    ):
        files[f"browser-search/{directory}/0000.json.bin"] = gzip.compress(
            encode({"schemaVersion": schema, field: entries}), compresslevel=9, mtime=0)
    for worker in sorted((ROOT / "web/browser-search").glob("*.js")):
        files[f"browser-search/{worker.name}"] = worker.read_bytes()

    demo_examples = json.loads((ROOT / "shared/local-study-examples.json").read_bytes())
    sample_words.update(demo_examples)
    for example in demo_examples.values():
        sample_words.update(tokens(example["en"]))
    # The CSV is the only input for dictionary text, IPA, and exam tags.
    entries = {}
    levels = {**{level: [] for level in LEVELS}, "coca20000": []}
    definitions = {}
    phrases = {}
    with ecdict_csv.open(encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream):
            word = row["word"].strip().lower()
            translation = row["translation"].strip().replace("\\n", "\n")
            phonetic = row["phonetic"].strip()
            if not translation or word in entries:
                continue
            if " " in word and word in sample_text and 2 <= len(word.split()) <= 4:
                if re.search(r"(?<!\w)" + re.escape(word) + r"(?!\w)", sample_text):
                    phrases[word] = [phonetic, translation, ""]
            if word not in sample_words:
                continue
            entries[word] = [phonetic, translation, "", ""]
            tags = row["tag"].split()
            level = "toefl" if word in demo_examples else next(
                (level for level, tag in LEVELS.items() if tag in tags), None)
            if level:
                levels[level].append(word)
                definitions[word] = [translation]
    if any(word not in definitions or not entries[word][0] for word in demo_examples):
        raise ValueError("Raw ECDICT is missing a definition or pronunciation for a demo card")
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
    digest = hashlib.sha256()
    for name, data in sorted(files.items()):
        digest.update(name.encode() + b"\0" + hashlib.sha256(data).digest())
    digest.update(encode([entries, phrases, levels, demo_examples, generated_at, settings["generatedAt"],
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
        # These explicit demo catalogs describe features with no supplied content.
        "ghosun-knowledge.generated.json": {"revision": revision, "entries": {}},
        "bundled-word-audio-words.generated.json": {"schemaVersion": 1, "words": {}},
        "quest-definition-fallbacks.generated.json": {"schemaVersion": 1, "definitions": {}, "wordsWithoutDefinition": []},
        "retired-vocabulary.json": {"schemaVersion": 1, "words": []},
        "word-knowledge.generated.json": {},
        "vocabulary-examples.generated.json": {"schemaVersion": 1, "entries": {}},
        "genshin-study-examples.generated.json": {"schemaVersion": 4, "sourceRevision": revision, "entries": {},
            "candidateEntries": {}, "candidateLines": {}, "curatedSpeakerNamesByTarget": {}, "phraseEntries": phrase_targets},
        "phrase-browse-examples.generated.json": {"schemaVersion": 2, "sourceRevision": revision,
                                                "lines": phrase_lines, "quests": phrase_quests},
        "study-definitions.generated.json": {"schemaVersion": 3, "revision": revision, "count": count,
            "entries": definitions, "synonyms": {word: [] for word in definitions}},
        "study-mnemonics.generated.json": {"schemaVersion": 1, "revision": revision, "ghosunRevision": revision,
            "count": count, "entries": {word: [] for word in definitions}},
    }
    for name, data in study_data.items():
        write(f"study-data/{name}", data)
    return revision, files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source_archive", type=Path)
    parser.add_argument("ecdict_csv", type=Path)
    args = parser.parse_args()
    destination = ROOT / "data/local-content-1.4.0.zip"
    if args.source_archive.resolve() == destination:
        parser.error("Use a separate input archive containing the original sample content")
    revision, files = build(args.source_archive, args.ecdict_csv)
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
