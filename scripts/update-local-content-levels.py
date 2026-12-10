"""Refresh the checked-in demo ZIP's vocabulary levels without rebuilding quest content."""

import argparse
import hashlib
import json
import re
import zipfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / "data" / "local-content-1.4.0.zip"
LEVEL_NAMES = ("junior", "senior", "cet", "cet6", "postgrad", "ielts", "toefl", "coca20000")
MINIMUM_PRE14_QUEST_COUNT = 445


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode()


def read_json(files, name):
    try:
        return json.loads(files[name])
    except KeyError as error:
        raise ValueError(f"The local content package is missing {name}") from error
    except json.JSONDecodeError as error:
        raise ValueError(f"The local content package has invalid JSON in {name}") from error


def load_levels(path):
    source = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(source, dict):
        raise ValueError("The authoritative vocabulary levels must be a JSON object")
    level_by_word = {}
    counts = source.get("counts")
    if counts is not None and not isinstance(counts, dict):
        raise ValueError("Authoritative vocabulary counts must be a JSON object")
    for level in LEVEL_NAMES:
        words = source.get(level)
        if (not isinstance(words, list)
                or any(not isinstance(word, str) or not word or word != word.lower() for word in words)
                or len(words) != len(set(words))):
            raise ValueError(f"The authoritative {level!r} list must contain unique lowercase word heads")
        if isinstance(counts, dict) and counts.get(level) != len(words):
            raise ValueError(f"The authoritative count does not match the {level!r} list")
        for word in words:
            if word in level_by_word:
                raise ValueError(f"The authoritative levels assign {word!r} more than once")
            level_by_word[word] = level
    return source, level_by_word


def load_scope(path):
    words = json.loads(path.read_text(encoding="utf-8"))
    if (not isinstance(words, list)
            or any(not isinstance(word, str) or not word or word != word.lower() for word in words)
            or len(words) != len(set(words))):
        raise ValueError("The local vocabulary scope must be a unique array of lowercase word heads")
    return set(words)


def package_revision(files, old_revision):
    marker = b"<package-revision>"
    digest = hashlib.sha256()
    old_revision_bytes = old_revision.encode()
    for name, data in sorted(files.items()):
        normalized = data.replace(old_revision_bytes, marker)
        digest.update(name.encode() + b"\0" + hashlib.sha256(normalized).digest())
    return digest.hexdigest()[:20]


def refresh(word_levels_path, vocabulary_scope_path):
    _, level_by_word = load_levels(word_levels_path)
    scope = load_scope(vocabulary_scope_path)
    with zipfile.ZipFile(PACKAGE) as archive:
        names = archive.namelist()
        manifest_paths = [name for name in names
                          if name.endswith("/manifest.json") and "/browser-search/" not in name]
        if len(manifest_paths) != 1:
            raise ValueError("The local content ZIP must contain exactly one package manifest")
        manifest_path = manifest_paths[0]
        prefix = manifest_path.removesuffix("manifest.json")
        for name in names:
            if not name.startswith(prefix) or "\\" in name:
                raise ValueError("The local content ZIP contains entries outside its versioned package")
            parts = name[len(prefix):].split("/")
            if any(not part or part in {".", ".."} or ":" in part for part in parts):
                raise ValueError(f"The local content ZIP has an unsafe entry path: {name}")
        files = {name[len(prefix):]: archive.read(name) for name in names}

    manifest = read_json(files, "manifest.json")
    catalog = read_json(files, "catalog.json")
    quest_ids = {quest["id"] for quest in catalog["quests"]}
    if (manifest.get("profile") != "ecdict-demo-v1" or manifest.get("latestSnapshot") != "≤1.4.0"
            or len(quest_ids) != len(catalog["quests"])
            or len(quest_ids) != manifest.get("questCount") or len(quest_ids) < MINIMUM_PRE14_QUEST_COUNT):
        raise ValueError("The local content ZIP has an incomplete ≤1.4.0 task catalog")
    if any(Path(name).suffix.lower() in {".mp3", ".ogg", ".wav", ".m4a", ".flac", ".wem", ".opus", ".aac"}
           for name in files):
        raise ValueError("The local content ZIP unexpectedly contains audio files")

    old_levels = read_json(files, "study-data/word-levels.generated.json")
    if not isinstance(old_levels, dict):
        raise ValueError("The local content ZIP has invalid word-level data")
    for level in LEVEL_NAMES:
        if not isinstance(old_levels.get(level), list):
            raise ValueError(f"The local content ZIP has no valid {level!r} word list")
    old_words = {word for level in LEVEL_NAMES for word in old_levels[level]}
    if not old_words or not old_words.issubset(scope):
        raise ValueError("The local vocabulary scope omits words already present in the package")
    old_browse = read_json(files, "study-data/word-browse-catalog.generated.json")
    if {row[0] for row in old_browse.get("entries", [])} != old_words:
        raise ValueError("The local word-browse catalog and level lists do not match")
    selected = scope.intersection(level_by_word)
    by_level = {level: sorted(word for word in selected if level_by_word[word] == level)
                for level in LEVEL_NAMES}
    selected_ordered = sorted(selected)

    dictionary = read_json(files, "study-data/ecdict-quest.generated.json")
    definitions = read_json(files, "study-data/study-definitions.generated.json")
    mnemonics = read_json(files, "study-data/study-mnemonics.generated.json")
    available = set(dictionary.get("entries", {}))
    missing = selected.difference(available)
    if missing:
        raise ValueError(f"The local dictionary is missing selected words: {', '.join(sorted(missing)[:12])}")
    definition_entries = definitions.get("entries", {})
    synonym_entries = definitions.get("synonyms", {})
    mnemonic_entries = mnemonics.get("entries", {})
    if selected.difference(definition_entries) or selected.difference(synonym_entries) or selected.difference(mnemonic_entries):
        raise ValueError("The local definition or mnemonic data is incomplete for the selected vocabulary")

    browse = old_browse
    browse["entries"] = [[word, "coca_20000" if level_by_word[word] == "coca20000" else level_by_word[word]]
                         for word in selected_ordered]
    files["study-data/word-levels.generated.json"] = encode({
        **by_level, "counts": {level: len(words) for level, words in by_level.items()},
    })
    files["study-data/word-browse-catalog.generated.json"] = encode(browse)
    definitions["entries"] = {word: definition_entries[word] for word in selected_ordered}
    definitions["synonyms"] = {word: synonym_entries[word] for word in selected_ordered}
    definitions["count"] = len(selected)
    files["study-data/study-definitions.generated.json"] = encode(definitions)
    mnemonics["entries"] = {word: mnemonic_entries[word] for word in selected_ordered}
    mnemonics["count"] = len(selected)
    files["study-data/study-mnemonics.generated.json"] = encode(mnemonics)
    dictionary["studyVocabulary"]["count"] = len(selected)
    files["study-data/ecdict-quest.generated.json"] = encode(dictionary)

    old_revision = manifest.get("revision")
    if not isinstance(old_revision, str) or not re.fullmatch(r"[a-f0-9]{20}", old_revision):
        raise ValueError("The local content manifest has an invalid revision")
    new_revision = package_revision(files, old_revision)
    new_prefix = prefix.replace(old_revision, new_revision)
    if prefix.count(old_revision) != 1:
        raise ValueError("The local content ZIP path does not match its manifest revision")
    for name, data in files.items():
        files[name] = data.replace(old_revision.encode(), new_revision.encode())

    updated_manifest = read_json(files, "manifest.json")
    if updated_manifest.get("revision") != new_revision:
        raise ValueError("The local package revision did not update consistently")
    temporary = PACKAGE.with_suffix(".zip.tmp")
    try:
        with zipfile.ZipFile(temporary, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            for name, data in sorted(files.items()):
                archive.writestr(zipfile.ZipInfo(f"{new_prefix}{name}"), data,
                                 zipfile.ZIP_DEFLATED, compresslevel=9)
        with zipfile.ZipFile(temporary) as archive:
            root = new_prefix
            verify_manifest = json.loads(archive.read(root + "manifest.json"))
            verify_catalog = json.loads(archive.read(root + "catalog.json"))
            verify_levels = json.loads(archive.read(root + "study-data/word-levels.generated.json"))
            verify_browse = json.loads(archive.read(root + "study-data/word-browse-catalog.generated.json"))
            if (verify_manifest.get("revision") != new_revision
                    or verify_manifest.get("questCount") != len(quest_ids)
                    or len(verify_catalog["quests"]) != len(quest_ids)
                    or {quest["id"] for quest in verify_catalog["quests"]} != quest_ids):
                raise ValueError("The rewritten local content ZIP failed package verification")
            if {word for level in LEVEL_NAMES for word in verify_levels[level]} != selected:
                raise ValueError("The rewritten local content ZIP failed vocabulary verification")
            if {word for word, _ in verify_browse.get("entries", [])} != selected:
                raise ValueError("The rewritten local content ZIP failed word-browse verification")
            if json.loads(archive.read(root + "browser-search/manifest.json")).get("revision") != new_revision:
                raise ValueError("The rewritten local content ZIP has a mismatched browser-search revision")
        temporary.replace(PACKAGE)
    finally:
        temporary.unlink(missing_ok=True)

    return old_words, selected, by_level, new_revision


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("word_levels_json", type=Path)
    parser.add_argument("vocabulary_scope_json", type=Path)
    args = parser.parse_args()
    old_words, selected, levels, revision = refresh(args.word_levels_json, args.vocabulary_scope_json)
    print(f"Updated {PACKAGE}: revision {revision}, {len(old_words)} prior words, {len(selected)} selectable")
    print("Levels: " + ", ".join(f"{level}={len(words)}" for level, words in levels.items()))
    print(f"Removed from selectable package: {len(old_words - selected)}")


if __name__ == "__main__":
    main()
