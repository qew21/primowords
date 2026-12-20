import { createHash, randomUUID } from 'node:crypto';

const localUser = { id: 'local-user', email: 'local@example.invalid', name: '本地账户', phone: null };
const deck = { id: 'local-deck', name: '本地词库', totalCards: 3, tag: 'local' };
const exampleRevision = 'bundled-quest-example-v5-voiced-quest-first';
const phraseLevels = new Set(['genshin_phrase_one', 'genshin_phrase_two']);
const studyLevels = ['junior', 'senior', 'cet', 'cet6', 'postgrad', 'ielts', 'toefl', 'coca_20000', ...phraseLevels];
const phraseProgress = new Map();
const phraseReviewReceipts = new Set();
const introducedPhraseDays = new Map();
const wordProgress = new Map();
const wordReviewReceipts = new Set();
const introducedWordDays = new Map();
const progressScope = randomUUID();
let lastProgressCursor = 0;

let state = {
  preferences: {
    hasStudyPreferences: false, wordStudyEnabled: true,
    preferredSourceCode: 'genshin', selectedDeckId: deck.id, dailyNewCards: 10, memoryNotesEnabled: true,
    locale: 'zh', schedulerVersion: 'fsrs',
    sources: [{ id: 'genshin', code: 'genshin', name: '游戏例句' }],
    capabilities: { favorites: true, questArchive: true, questAccessVersion: 'public' },
  },
  reviewCount: 0,
  todayReviewCount: 0,
  activitySeconds: 0,
  favoriteWords: [],
  phraseIds: [],
  savedSentences: [],
  profileName: localUser.name,
};

const localCards = [
  ['abandon', '/əˈbændən/', 'to leave someone or something behind'],
  ['ability', '/əˈbɪləti/', 'the power or skill to do something'],
  ['abstract', '/ˈæbstrækt/', 'based on ideas rather than physical things'],
].map(([word, phonetic, definition], index) => {
  return {
    id: 980001 + index,
    noteId: 980001 + index,
    modelId: 0,
    cardOrd: 0,
    fields: [word, phonetic, '', definition, '', ''],
    fieldNames: ['Word', 'Phonetic', 'Part of speech', 'Definition', 'Example', 'Translation'],
    front: word,
    back: definition,
    tags: ['local'],
    study: {
      cardId: `local-card-${index + 1}`,
      queuePhase: 'new',
      isFavorite: false,
      builtInMnemonics: [],
      localExampleRevision: exampleRevision,
      publicComments: [],
    },
  };
});

const localCardLevels = new Map();

export function configureLocalStudyLevels(wordLevels) {
  for (const card of localCards) {
    const levels = Object.entries(wordLevels)
      .filter(([, words]) => Array.isArray(words) && words.includes(card.front))
      .map(([level]) => level === 'coca20000' ? 'coca_20000' : level);
    if (levels.length !== 1) throw new Error(`Expected one bundled level for demo word "${card.front}".`);
    localCardLevels.set(card.id, levels[0]);
  }
  const levels = [...new Set(localCardLevels.values())];
  Object.assign(state.preferences, { wordLevel: levels[0], wordLevels: levels, studyLevels: [...levels, 'genshin_phrase_one'] });
}

function writeJson(response, value, status = 200, method = 'GET') {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(method === 'HEAD' ? undefined : body);
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 1_048_576) throw Object.assign(new Error('本地 API 请求体超过 1 MiB。'), { status: 413 });
    chunks.push(chunk);
  }
  if (!size) return {};
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('本地 API 只接受有效的 JSON 请求。'), { status: 400 }); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Object.assign(new Error('本地 API 请求体必须是 JSON 对象。'), { status: 400 });
  return value;
}

function localDateKey(timestamp = Date.now()) {
  // The same 04:00 Beijing boundary as shared/study-day.ts.
  return new Date(timestamp + 4 * 3600_000).toISOString().slice(0, 10);
}

function shiftDate(key, days) {
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(year, month - 1, day + days, 12);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const memoryNotes = new Map();
let memoryNotesRevision = 0;

function includeMemoryNotes(url) {
  const mode = url.searchParams.get('memoryNotes');
  return mode === 'on' || (mode !== 'off' && state.preferences.memoryNotesEnabled);
}

function updatePreferences(body) {
  if (body.wordStudyEnabled !== undefined && typeof body.wordStudyEnabled !== 'boolean') {
    throw Object.assign(new Error('Invalid word study preference'), { status: 400 });
  }
  if (body.locale !== undefined && !['zh', 'en'].includes(body.locale)) {
    throw Object.assign(new Error('Invalid locale'), { status: 400 });
  }
  const next = { ...state.preferences, ...body, hasStudyPreferences: true };
  let levels = body.studyLevels !== undefined ? body.studyLevels : body.wordLevels;
  if (levels === undefined && body.wordLevel !== undefined) levels = [body.wordLevel];
  if (levels === undefined && !state.preferences.hasStudyPreferences && body.wordStudyEnabled !== undefined) {
    levels = ['cet', 'cet6'];
  }
  if (levels !== undefined) {
    if (!Array.isArray(levels) || !levels.length || levels.some(level => !studyLevels.includes(level))) {
      throw Object.assign(new Error('Invalid study levels'), { status: 400 });
    }
    next.studyLevels = studyLevels.filter(level => levels.includes(level));
    next.wordLevels = next.studyLevels.filter(level => !phraseLevels.has(level));
    next.wordLevel = next.wordLevels.at(-1) ?? 'toefl_ielts';
  }
  state.preferences = next;
  return { success: true, ...next };
}

function todayStudy(url) {
  const dateKey = url.searchParams.get('dateKey') || localDateKey();
  const selectedLevels = [...new Set(state.preferences.studyLevels.filter(level => phraseLevels.has(level)))];
  const cards = localCards.flatMap(card => {
    if (!state.preferences.studyLevels.includes(localCardLevels.get(card.id)) && !state.favoriteWords.includes(card.front)) return [];
    const progress = wordProgress.get(card.id);
    if (progress?.mastered) return [];
    if (progress?.reviewCount === 0 && localDateKey(progress.lastReview) >= dateKey) return [];
    if (progress?.reviewCount > 0) {
      if (progress.lastReview < Date.now() - 24 * 60 * 60 * 1000 && progress.nextReview < Date.now() + 24 * 60 * 60 * 1000) {
        return [{ ...card, study: { ...card.study, queuePhase: progress.interval < 1 ? 'learning' : 'review', isFavorite: state.favoriteWords.includes(card.fields[0]) } }];
      }
      return [];
    }
    return [{ ...card, study: { ...card.study, queuePhase: 'new', isFavorite: state.favoriteWords.includes(card.front) } }];
  });
  if (includeMemoryNotes(url)) {
    for (const card of cards) {
      const note = memoryNotes.get(card.study.cardId);
      if (note) card.study.myComment = note;
    }
  }
  const reviewCount = cards.filter(card => card.study.queuePhase !== 'new').length;
  return {
    dayBoundary: 'beijing-04', dateKey, deck,
    sources: state.preferences.sources,
    preferredSourceCode: state.preferences.preferredSourceCode,
    dailyNewCards: state.preferences.dailyNewCards,
    memoryNotesEnabled: includeMemoryNotes(url),
    schedulerVersion: state.preferences.schedulerVersion,
    studyLevels: state.preferences.studyLevels,
    reviewCount, newCount: cards.length - reviewCount,
    favoriteWords: state.favoriteWords,
    cards,
    progress: Object.fromEntries(wordProgress),
    ...(selectedLevels.length ? { phraseStudy: {
      dayBoundary: 'beijing-04',
      selectedLevels,
      dailyNewCards: state.preferences.dailyNewCards,
      schedulerVersion: state.preferences.schedulerVersion,
      progress: [...phraseProgress.values()],
      introducedTodayPhraseIds: [...(introducedPhraseDays.get(dateKey) ?? [])],
    } } : {}),
  };
}

function offlineStudyBootstrap(url, request) {
  const dateKey = url.searchParams.get('dateKey') || localDateKey();
  const selectedLevels = [...new Set(state.preferences.studyLevels.filter(level => phraseLevels.has(level)))];
  const favoriteCardIds = localCards.filter(card => state.favoriteWords.includes(card.fields[0])).map(card => card.id);
  const cursor = Math.max(Date.now(), lastProgressCursor + 1);
  lastProgressCursor = cursor;
  const previous = Date.parse(url.searchParams.get('progressCursor') ?? '');
  const fullAt = Date.parse(url.searchParams.get('fullProgressAt') ?? '');
  const progressDelta = url.searchParams.get('progressScope') === progressScope
    && url.searchParams.get('phraseProgress') === String(selectedLevels.length > 0)
    && fullAt <= previous && previous <= cursor && cursor - fullAt < 7 * 24 * 60 * 60_000;
  const changed = item => !progressDelta || item.lastReview >= previous - 5 * 60_000;
  const progress = Object.fromEntries([...wordProgress].filter(([, item]) => changed(item)));
  const includeNotes = includeMemoryNotes(url);
  const identityKey = createHash('sha256').update(JSON.stringify([progressScope, state.preferences.studyLevels, favoriteCardIds, includeNotes, includeNotes ? memoryNotesRevision : null])).digest('hex');
  const identitiesUnchanged = url.searchParams.get('identityKey') === identityKey;
  const snapshot = {
    schemaVersion: 1,
    userId: localUser.id,
    vocabularyRevision: request.headers['x-mobile-vocabulary-revision'] || 'local-content-revision',
    identityKey,
    progressScope,
    progressCursor: new Date(cursor).toISOString(),
    fullProgressAt: new Date(progressDelta ? fullAt : cursor).toISOString(),
    deck,
    decks: [deck],
    identities: identitiesUnchanged ? [] : localCards.map(card => ({
      word: card.fields[0],
      cardId: card.id,
      studyCardId: card.study.cardId,
      cardOrd: card.cardOrd,
      noteId: card.noteId,
      modelId: card.modelId,
      audio: card.audio ?? [],
      ...(includeNotes && memoryNotes.has(card.study.cardId) ? { myComment: memoryNotes.get(card.study.cardId) } : {}),
    })),
    preferences: {
      hasStudyPreferences: state.preferences.hasStudyPreferences,
      wordStudyEnabled: state.preferences.wordStudyEnabled,
      locale: state.preferences.locale,
      dailyNewCards: state.preferences.dailyNewCards,
      memoryNotesEnabled: includeMemoryNotes(url),
      schedulerVersion: state.preferences.schedulerVersion,
      studyLevels: state.preferences.studyLevels,
      preferredSourceCode: state.preferences.preferredSourceCode,
    },
    sources: state.preferences.sources,
    favoriteWords: state.favoriteWords,
    favoriteCardIds,
    introducedTodayCardIds: [...(introducedWordDays.get(dateKey) ?? [])],
    dateKey,
    dayBoundary: 'beijing-04',
    ...(selectedLevels.length ? { phraseStudy: {
      selectedLevels,
      dailyNewCards: state.preferences.dailyNewCards,
      schedulerVersion: state.preferences.schedulerVersion,
      progress: [...phraseProgress.values()].filter(changed),
      introducedTodayPhraseIds: [...(introducedPhraseDays.get(dateKey) ?? [])],
    } } : {}),
  };
  return { snapshot, progress, progressDelta, identitiesUnchanged };
}

function recordLocalWordReview(event) {
  if (typeof event.eventId !== 'string' || !event.eventId || event.userId !== localUser.id
    || event.deckId !== deck.id || !Number.isSafeInteger(event.cardId) || !event.studyCardId
    || !/^\d{4}-\d{2}-\d{2}$/.test(event.dateKey)
    || !Number.isSafeInteger(event.reviewCount) || event.reviewCount < 1
    || [event.easeFactor, event.intervalDays, event.lastReview, event.nextReview].some(value => !Number.isFinite(value))) {
    return { status: 400, data: { error: '本地单词评分缺少有效进度，请重试。' } };
  }
  if (wordReviewReceipts.has(event.eventId)) return { status: 200, data: { duplicate: true } };
  wordReviewReceipts.add(event.eventId);
  const previous = wordProgress.get(event.cardId);
  if (!previous || previous.lastReview <= event.lastReview) wordProgress.set(event.cardId, {
    cardId: event.cardId,
    easeFactor: event.easeFactor,
    interval: event.intervalDays,
    lastReview: event.lastReview,
    nextReview: event.nextReview,
    reviewCount: event.reviewCount,
    difficulty: event.difficulty,
    ...(event.mastered ? { mastered: true } : {}),
    schedulerVersion: event.schedulerVersion === 'fsrs' ? 'fsrs' : 'legacy',
    ...(event.fsrsState ? { fsrsState: event.fsrsState } : {}),
  });
  if (event.isNew) {
    const introduced = introducedWordDays.get(event.dateKey) ?? new Set();
    introduced.add(event.cardId);
    introducedWordDays.set(event.dateKey, introduced);
  }
  state.reviewCount += 1;
  state.todayReviewCount += 1;
  return { status: 200, data: { duplicate: false } };
}

function recordLocalPhraseReview(event) {
  const progress = event.localPhraseProgress;
  if (typeof event.eventId !== 'string' || !event.eventId || event.userId !== localUser.id
    || !/^phrase-[a-f0-9]{32}$/.test(event.phraseId) || !/^\d{4}-\d{2}-\d{2}$/.test(event.dateKey)
    || !progress || progress.phraseId !== event.phraseId
    || !Number.isSafeInteger(progress.reviewCount) || progress.reviewCount < 1
    || [progress.easeFactor, progress.intervalDays, progress.lastReview, progress.nextReview].some(value => !Number.isFinite(value))) {
    return { status: 400, data: { error: '本地词组评分缺少有效进度，请重试。' } };
  }
  if (phraseReviewReceipts.has(event.eventId)) return { status: 200, data: { duplicate: true } };
  phraseReviewReceipts.add(event.eventId);
  const previous = phraseProgress.get(event.phraseId);
  if (!previous || previous.lastReview <= progress.lastReview) phraseProgress.set(event.phraseId, progress);
  if (event.isNew) {
    const introduced = introducedPhraseDays.get(event.dateKey) ?? new Set();
    introduced.add(event.phraseId);
    introducedPhraseDays.set(event.dateKey, introduced);
  }
  state.reviewCount += 1;
  state.todayReviewCount += 1;
  return { status: 200, data: { duplicate: false } };
}

function stats(period, dateKey) {
  const today = dateKey || localDateKey();
  const count = Math.max(1, Math.min(90, Number.isFinite(period) ? Math.floor(period) : 90));
  const dailyStats = Array.from({ length: count }, (_, index) => {
    const date = shiftDate(today, index - count + 1);
    const baseCards = date === today ? 0 : 6 + ((index * 7) % 11);
    const cardsStudied = baseCards + (date === today ? state.todayReviewCount : 0);
    const newCards = Math.floor(cardsStudied / 4);
    return {
      date, cardsStudied, newCards, reviewCards: cardsStudied - newCards,
      durationSecs: cardsStudied * 42 + (date === today ? state.activitySeconds : 0),
      sessions: cardsStudied > 0 ? 1 : 0,
    };
  });
  const totalCards = dailyStats.reduce((sum, item) => sum + item.cardsStudied, 0);
  const totalNewCards = dailyStats.reduce((sum, item) => sum + item.newCards, 0);
  const totalReviewCards = totalCards - totalNewCards;
  const totalDuration = dailyStats.reduce((sum, item) => sum + item.durationSecs, 0);
  const studyDays = dailyStats.filter(item => item.cardsStudied > 0).length;
  const todayStat = dailyStats[dailyStats.length - 1];
  const trackedReviews = state.reviewCount + 42;
  return {
    summary: { totalCards, totalNewCards, totalReviewCards, totalDuration, studyDays, streak: Math.min(studyDays, 5) },
    dailyStats,
    insights: {
      trackedReviews,
      today: { ...todayStat, dailyNewGoal: state.preferences.dailyNewCards, goalProgressPercent: Math.min(100, Math.round(todayStat.newCards / Math.max(1, state.preferences.dailyNewCards) * 100)) },
      accuracy: { overall: 86, newCards: 82, reviewCards: 89 },
      difficulty: { again: 5, hard: 9, good: 18 + state.reviewCount, easy: 10 },
      recentDifficultWords: [],
    },
    achievements: [],
  };
}

function favoriteRecord(word) {
  const now = new Date().toISOString();
  return { word, definition: null, learningStatus: 'new', reviewCount: 0, nextReview: null, difficulty: null, questTitle: null, questVersion: null, addedAt: now, updatedAt: now, isFavorite: true };
}

export async function handleLocalApi(request, response, url) {
  const method = request.method || 'GET';
  const route = url.pathname;
  if (!route.startsWith('/api/')) return false;
  try {
    const body = ['GET', 'HEAD'].includes(method) ? {} : await readBody(request);
    if ((route === '/api/mobile/study/bootstrap-lite' || route === '/api/mobile/study/today-lite') && method === 'GET') {
      const study = todayStudy(url);
      return writeJson(response, route.endsWith('bootstrap-lite') ? { decks: [deck], todayStudy: study, progress: {} } : study), true;
    }
    if (route === '/api/mobile/study/offline-bootstrap-lite' && method === 'GET') {
      return writeJson(response, offlineStudyBootstrap(url, request)), true;
    }
    if (route === '/api/study/preferences' && method === 'GET') return writeJson(response, state.preferences), true;
    if (route === '/api/study/preferences' && method === 'POST') {
      return writeJson(response, updatePreferences(body)), true;
    }
    if (route === '/api/stats' && method === 'GET') return writeJson(response, stats(Number(url.searchParams.get('period') || 90), url.searchParams.get('dateKey'))), true;
    if (route === '/api/progress' && method === 'GET') return writeJson(response, { progress: Object.fromEntries(wordProgress) }), true;
    if (route === '/api/progress' && method === 'POST') return writeJson(response, { saved: true, local: true }), true;
    if ((route === '/api/study/cloze' || (route === '/api/study/review' && body.kind === 'cloze')) && method === 'POST') {
      return writeJson(response, { success: true, reason: 'unchanged' }), true;
    }
    if (route === '/api/study/review' && method === 'POST') {
      if (Array.isArray(body.events)) {
        const results = body.events.map(event => {
          if (event.kind === 'phrase') return { eventId: event.eventId, ...recordLocalPhraseReview(event) };
          if (event.kind === 'cloze') return { eventId: event.eventId, status: 200, data: { reason: 'unchanged' } };
          return { eventId: event.eventId, ...recordLocalWordReview(event) };
        });
        return writeJson(response, { results }), true;
      }
      state.reviewCount += 1;
      state.todayReviewCount += 1;
      return writeJson(response, { duplicate: false }), true;
    }
    if (route === '/api/study/activity' && method === 'POST') {
      if (Array.isArray(body.events)) {
        state.activitySeconds += body.events.reduce((sum, item) => sum + (Number.isFinite(item.durationSecs) ? item.durationSecs : 0), 0);
        return writeJson(response, { results: body.events.map(item => ({ eventId: item.eventId, status: 200, data: {} })) }), true;
      }
      return writeJson(response, { duplicate: false }), true;
    }
    if (route === '/api/study/completed' && method === 'GET') {
      const kind = url.searchParams.get('kind') === 'phrase' ? 'phrase' : 'word';
      const records = kind === 'phrase' ? phraseProgress : wordProgress;
      const entries = [...records.values()].filter(item => item.mastered).map(item => {
        const identity = kind === 'phrase' ? { phraseId: item.phraseId }
          : { word: localCards.find(card => card.id === item.cardId)?.front };
        if (kind === 'word' && !identity.word) throw new Error('本地已掌握记录缺少对应的单词。');
        const lastReview = new Date(item.lastReview).toISOString();
        return { ...identity, reviewCount: item.reviewCount, mastered: true, lastReview, nextReview: null, updatedAt: lastReview };
      }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return writeJson(response, { kind, mode: 'snapshot', complete: true, deckId: kind === 'word' ? deck.id : null, entries, cursor: 'local-v1' }), true;
    }
    if (route === '/api/study/completed' && method === 'POST') {
      const phrase = body.kind === 'phrase';
      const id = phrase ? body.phraseId : body.kind === 'word' && typeof body.word === 'string'
        ? localCards.find(card => card.front === body.word.trim().toLowerCase())?.id : null;
      if (!id || (phrase && !/^phrase-[a-f0-9]{32}$/.test(id))) {
        return writeJson(response, { error: '请提供有效的单词或词组编号。' }, 400), true;
      }
      const records = phrase ? phraseProgress : wordProgress;
      const item = records.get(id);
      if (!item?.mastered) return writeJson(response, { success: true, resetCount: 0 }), true;
      // Preserve the reset timestamp so an older, delayed review cannot re-mark it.
      const resetAt = Math.max(Date.now(), item.lastReview) + 1;
      records.set(id, {
        ...(phrase ? { phraseId: id, intervalDays: 1 } : { cardId: id, interval: 1 }),
        schedulerVersion: item.schedulerVersion, easeFactor: 2.5, difficulty: null, reviewCount: 0,
        mastered: false, lastReview: resetAt, nextReview: resetAt,
      });
      return writeJson(response, { success: true, resetCount: 1 }), true;
    }
    if (route === '/api/quest-study' && method === 'GET') {
      const list = url.searchParams.get('list');
      if (list === 'favorites') return writeJson(response, { complete: true, words: state.favoriteWords.map(favoriteRecord), phraseIds: state.phraseIds }), true;
    }
    if (route === '/api/quest-study/sync' && method === 'POST') {
      const mutations = Array.isArray(body.mutations) ? body.mutations : [];
      for (const item of mutations) {
        if (item.kind === 'phrase' && typeof item.phraseId === 'string') {
          state.phraseIds = item.action === 'remove' ? state.phraseIds.filter(id => id !== item.phraseId) : [...new Set([...state.phraseIds, item.phraseId])];
        } else if (item.kind === 'sentence' && item.source) {
          const key = JSON.stringify(item.source);
          state.savedSentences = item.action === 'remove' ? state.savedSentences.filter(ref => JSON.stringify(ref.source) !== key) : [...state.savedSentences.filter(ref => JSON.stringify(ref.source) !== key), { source: item.source, createdAt: new Date().toISOString() }];
        } else if (typeof item.word === 'string') {
          state.favoriteWords = item.action === 'remove' ? state.favoriteWords.filter(word => word !== item.word) : [...new Set([...state.favoriteWords, item.word])];
        }
      }
      return writeJson(response, { acceptedMutationIds: mutations.map(item => item.mutationId), rejected: [] }), true;
    }
    if (route === '/api/saved-sentences' && method === 'GET') return writeJson(response, { complete: true, sentences: state.savedSentences }), true;
    if (/^\/api\/cards\/[^/]+\/memory-notes$/.test(route) && method === 'POST') {
      const cardId = decodeURIComponent(route.split('/')[3]);
      const note = { id: typeof body.id === 'string' ? body.id : `local-note-${cardId}`, content: typeof body.content === 'string' ? body.content : '', isPublic: false, updatedAt: new Date().toISOString() };
      memoryNotes.set(cardId, note);
      memoryNotesRevision += 1;
      return writeJson(response, note), true;
    }
    if (route === '/api/account' && method === 'PATCH') {
      state.profileName = typeof body.name === 'string' ? body.name : null;
      return writeJson(response, { user: { ...localUser, name: state.profileName } }), true;
    }
    if (/^\/api\/(?:quest-audio\/.*\.mp3|game\/characters\/.*\/audio\/.*|game\/characters\/.*\/battle-audio\/.*|vocabulary-audio(?:\/.*)?)$/.test(route)) {
      response.writeHead(204, { 'Cache-Control': 'no-store', 'Content-Type': 'audio/mpeg' });
      response.end();
      return true;
    }
    writeJson(response, { error: `本地 API 尚未实现 ${method} ${route}。`, local: true }, 501, method);
    return true;
  } catch (error) {
    writeJson(response, { error: error instanceof Error ? error.message : '本地 API 请求失败。', local: true }, Number(error?.status) || 500, method);
    return true;
  }
}
