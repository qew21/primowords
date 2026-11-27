# PrimoWords

[English](README.md) | [简体中文](README.zh-CN.md)

> A local-first English-learning app for vocabulary, example sentences, and Genshin Impact quest dialogue.

This repository contains the client source and a self-contained local web preview. The preview runs with bundled content and does not need the production backend or external content services.

## Explore the app

- **Study** — review vocabulary, read example sentences, and listen to pronunciations.
- **Game** — browse and search quests, read dialogue, and explore character voice lines.
- **Data** — view learning statistics and progress.
- **Me** — manage favorites and preferences.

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

The local content bundle includes 445 quests through version 1.4.0, along with the dictionary, search indexes, vocabulary levels, word audio, character data, and game settings used by the preview. Bundled word and example audio can be played directly. Quest lines without recordings use browser speech synthesis.

The preview uses a same-origin local API and does not send requests to the production backend or external content services. The login screen's **Start learning** action opens the app directly. Favorites, study records, and settings are kept in the preview process's memory and reset when the preview server restarts.

The local preview does not implement registration, password management, notifications, feedback, or release updates. Unsupported local API routes return `501 Not Implemented` instead of reporting false success.

## License

See [LICENSE](LICENSE) for the repository's license terms.
