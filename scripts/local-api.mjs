import { readFileSync } from 'node:fs';

const localExamples = JSON.parse(readFileSync(new URL('../shared/local-study-examples.json', import.meta.url), 'utf8'));
const localUser = { id: 'local-user', email: 'local@example.invalid', name: '本地账户', phone: null };
const deck = { id: 'local-deck', name: '本地词库', totalCards: 3, tag: 'local' };
const exampleRevision = 'bundled-quest-example-v5-voiced-quest-first';
const phraseLevels = new Set(['genshin_phrase_one', 'genshin_phrase_two']);
const phraseProgress = new Map();
const phraseReviewReceipts = new Set();
const introducedPhraseDays = new Map();

let state = {
  preferences: {
    preferredSourceCode: 'genshin', selectedDeckId: deck.id, dailyNewCards: 10, memoryNotesEnabled: true,
    wordLevel: 'toefl', wordLevels: ['toefl'], studyLevels: ['toefl', 'genshin_phrase_one'], locale: 'zh', schedulerVersion: 'fsrs',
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
  const { en: exampleEn, zh: exampleZh } = localExamples[word];
  return {
    id: 980001 + index,
    noteId: 980001 + index,
    modelId: 0,
    cardOrd: 0,
    fields: [word, phonetic, '', definition, exampleEn, exampleZh],
    fieldNames: ['Word', 'Phonetic', 'Part of speech', 'Definition', 'Example', 'Translation'],
    front: word,
    back: definition,
    tags: ['local'],
    study: {
      cardId: `local-card-${index + 1}`,
      queuePhase: 'new',
      isFavorite: false,
      builtInMnemonics: [],
      selectedExample: { sourceCode: 'local', sourceName: '本地例句', exampleEn, exampleZh, isFallback: true, canOpenQuest: false, questTarget: null, audioTarget: null },
      localExampleRevision: exampleRevision,
      publicComments: [],
    },
  };
});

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

function localDateKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

function shiftDate(key, days) {
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(year, month - 1, day + days, 12);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function todayStudy(url) {
  const dateKey = url.searchParams.get('dateKey') || localDateKey();
  const selectedLevels = [...new Set(state.preferences.studyLevels.filter(level => phraseLevels.has(level)))];
  const wordCards = state.preferences.studyLevels.includes('toefl') ? localCards : [];
  return {
    dayBoundary: 'beijing-04', dateKey, deck,
    sources: state.preferences.sources,
    preferredSourceCode: state.preferences.preferredSourceCode,
    dailyNewCards: state.preferences.dailyNewCards,
    memoryNotesEnabled: state.preferences.memoryNotesEnabled,
    schedulerVersion: state.preferences.schedulerVersion,
    studyLevels: state.preferences.studyLevels,
    reviewCount: 0, newCount: wordCards.length,
    favoriteWords: state.favoriteWords,
    cards: wordCards.map(card => ({ ...card, study: { ...card.study, isFavorite: state.favoriteWords.includes(card.fields[0]) } })),
    progress: {},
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
    if (route === '/api/study/preferences' && method === 'GET') return writeJson(response, state.preferences), true;
    if (route === '/api/study/preferences' && method === 'POST') {
      state.preferences = { ...state.preferences, ...body };
      return writeJson(response, state.preferences), true;
    }
    if (route === '/api/stats' && method === 'GET') return writeJson(response, stats(Number(url.searchParams.get('period') || 90), url.searchParams.get('dateKey'))), true;
    if (route === '/api/progress' && method === 'GET') return writeJson(response, { progress: {} }), true;
    if (route === '/api/progress' && method === 'POST') return writeJson(response, { saved: true, local: true }), true;
    if (route === '/api/study/review' && method === 'POST') {
      if (Array.isArray(body.events)) {
        const results = body.events.map(event => {
          if (event.kind === 'phrase') return { eventId: event.eventId, ...recordLocalPhraseReview(event) };
          state.reviewCount += 1;
          state.todayReviewCount += 1;
          return { eventId: event.eventId, status: 200, data: event.kind === 'cloze' ? { reason: 'unchanged' } : { duplicate: false } };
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
      const entries = kind === 'phrase' ? [...phraseProgress.values()].filter(item => item.mastered).map(item => ({
        phraseId: item.phraseId, reviewCount: item.reviewCount, mastered: true,
        lastReview: new Date(item.lastReview).toISOString(), nextReview: new Date(item.nextReview).toISOString(),
        updatedAt: new Date(item.lastReview).toISOString(),
      })) : [];
      return writeJson(response, { kind, mode: 'snapshot', complete: true, deckId: kind === 'word' ? deck.id : null, entries, cursor: 'local-v1' }), true;
    }
    if (route === '/api/study/completed' && method === 'POST' && body.kind === 'phrase') {
      const item = phraseProgress.get(body.phraseId);
      if (item?.mastered) phraseProgress.set(item.phraseId, { ...item, mastered: false });
      return writeJson(response, { success: true, resetCount: item?.mastered ? 1 : 0 }), true;
    }
    if (route === '/api/study/completed' && method === 'POST') return writeJson(response, { saved: true, local: true }), true;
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
      return writeJson(response, { id: typeof body.id === 'string' ? body.id : 'local-note', content: typeof body.content === 'string' ? body.content : '', isPublic: false, updatedAt: new Date().toISOString() }), true;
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
