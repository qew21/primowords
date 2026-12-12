# PrimoWords

[English](README.md) | [简体中文](README.zh-CN.md)

> A local-first English-learning app for vocabulary, example sentences, and Genshin Impact quest dialogue.

This repository contains the client source and a self-contained local web preview. The preview runs with bundled content and does not need the production backend or external content services.

## Explore the app

- **Study** — review vocabulary, read example sentences, and listen to pronunciations.
- **Game** — browse and search quests, read dialogue, and explore character voice lines.
- **Data** — view learning statistics and progress.
- **Me** — manage favorites and preferences.

In **Game → Content catalog → Reading shelf** (游戏 → 内容目录 → 阅读书架), try the original bilingual stories, import a book or browser excerpts, or open a personal Anki deck. Select an English word to save its context, choose a preferred example, or make a card. Books and cards stay in the current browser profile and site. Keep the original files. See the [reading and import guide](docs/reading-library.md) for formats and limitations.

![Study screen](docs/screenshots/local-study.jpg)

![Quest catalog](docs/screenshots/local-quests.jpg)

![Quest reading screen](docs/screenshots/local-reading.jpg)

## Run the local web preview

Install Node.js and npm, then run these commands from the repository root:

```sh
cd web
npm ci
npm run export
npm run preview
```

Open <http://127.0.0.1:4173> in your browser. The export prepares local content from `data/local-content-1.4.0.zip` and creates a default `web/.env.local`; no API key, external content source, or machine-specific path is required.

## What is included

The demo includes all 446 quests from version 1.4.0 or earlier, nine study phrases with linked quest dialogue, searchable game settings and character dialogue, and an [ECDICT](https://github.com/skywind3000/ECDICT) dictionary subset. The three word cards (abandon, ability, and abstract) each include a word recording, ECDICT frequency ranks, and an example linked to its original quest dialogue. Quest dialogue uses browser speech synthesis by default. An optional `EXPO_PUBLIC_GAME_VOICE_API_URL` provides original English, Japanese, Chinese, and Korean recordings from a compatible media service.

The preview uses a same-origin local API and does not send requests to the production backend or external content services. The login screen's **Start learning** action opens the app directly. Favorites, study records, and settings are kept in the preview process's memory and reset when the preview server restarts.

The local preview does not implement registration, password management, notifications, feedback, or release updates. Unsupported local API routes return `501 Not Implemented` instead of reporting false success.

## License

The [MIT license](LICENSE) applies to this project's original source code and documentation. ECDICT-derived data is covered by its separate [MIT notice](shared/word-form-index.LICENSE.txt), which is also available from the [ECDICT project](https://github.com/skywind3000/ECDICT).

### Third-party data and trademarks

PrimoWords is an independent learning project. It is not affiliated with, endorsed by, or sponsored by miHoYo / HoYoverse. The demo content bundle includes Genshin Impact quest text, game settings, character and battle dialogue, and derived search indexes. Genshin Impact, its names, characters, game text, and trademarks belong to miHoYo / HoYoverse or their respective rights holders. Their inclusion does not mean this project owns them or grants permission to reuse or redistribute them. The MIT license above does not cover third-party game content.

The content bundle does not include Genshin Impact voice recordings. The three separate MP3 files are word recordings for the demo cards; they remain subject to their applicable rights and are not covered by the project's source-code license.

The optional reading sample *Goat, Dog, and Cow* includes 16 English and Mandarin audio clips from Storybooks Canada under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). See [text, translation, and narration credits](docs/reading-library.md).
