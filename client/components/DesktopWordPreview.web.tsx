import { useAppPreferences } from '../lib/app-preferences';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { canonicalKnowledgeWord } from '../../shared/ghosun-knowledge';
import { getStoredUser } from '../lib/api';
import { lookupLocalGenshinTerm, type LocalGenshinTerm } from '../lib/quest-content-store';
import { lookupQuestVocabularyDefinition } from '../lib/sentence-tools';
import { readOfflineStudyNotes } from '../lib/study-sync-queue';
import { initializeWebContentStudyData } from '../lib/web-content-study-data';
import { updateWebDesktopPreferences, useWebDesktopPreferences } from '../lib/web-desktop';
import { useAppTheme } from './AppThemeProvider';

type WordTarget = { node: Node; start: number; word: string; rect: DOMRect };
const tokenPattern = /[A-Za-z]+(?:['’‐‑‒–—−-][A-Za-z]+)*/g;

type PointerPosition = { clientX: number; clientY: number };

function wordUnderPointer({ clientX, clientY }: PointerPosition): WordTarget | null {
  const element = document.elementFromPoint(clientX, clientY);
  if (!(element instanceof Element)) return null;
  const text = element.closest('[data-word-preview-text]');
  if (!text?.closest('[data-word-preview-reader]')) return null;
  const caretDocument = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  const position = caretDocument.caretPositionFromPoint?.(clientX, clientY);
  const range = position ? null : document.caretRangeFromPoint?.(clientX, clientY);
  const node = position?.offsetNode ?? range?.startContainer;
  const offset = position?.offset ?? range?.startOffset;
  if (!node || node.nodeType !== Node.TEXT_NODE || !text.contains(node) || offset === undefined) return null;
  for (const match of (node.textContent ?? '').matchAll(tokenPattern)) {
    const start = match.index;
    if (offset < start || offset > start + match[0].length) continue;
    const token = document.createRange();
    token.setStart(node, start);
    token.setEnd(node, start + match[0].length);
    const rect = Array.from(token.getClientRects()).find(box => clientX >= box.left && clientX <= box.right
      && clientY >= box.top && clientY <= box.bottom);
    if (rect) return { node, start, word: match[0], rect };
  }
  return null;
}

export function DesktopWordPreview({ english }: { english: boolean }) {
  const { colors } = useAppTheme();
  const preferences = useWebDesktopPreferences();
  const [target, setTarget] = useState<WordTarget | null>(null);
  const [definition, setDefinition] = useState<{ word: string; text: string | null; term: LocalGenshinTerm | null } | null>(null);
  const [notes, setNotes] = useState<Map<string, string | null> | null>();
  const [failure, setFailure] = useState<{ word: string; mode: 'definition' | 'notes'; message: string } | null>(null);
  const [preferenceError, setPreferenceError] = useState('');
  const popup = useRef<HTMLDivElement>(null);
  const { wordStudyEnabled } = useAppPreferences();
  const showNotes = wordStudyEnabled && preferences.notes;
  const mode = showNotes ? preferences.preview : 'definition';
  const word = target?.word;
  useEffect(() => {
    let candidate: WordTarget | null = null;
    let opened = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const close = () => {
      clearTimeout(timer);
      candidate = null;
      opened = false;
      setTarget(null);
    };
    let pointer: PointerPosition | null = null;
    function previewAt(position: PointerPosition, ctrlHeld: boolean) {
      const next = ctrlHeld || opened ? wordUnderPointer(position) : null;
      if (next && candidate?.node === next.node && candidate.start === next.start) {
        if (opened) clearTimeout(timer);
        return;
      }
      clearTimeout(timer);
      if (opened && (!ctrlHeld || !next)) {
        timer = setTimeout(close, 180);
        return;
      }
      if (opened) {
        setTarget(null);
        opened = false;
      }
      candidate = next;
      if (next && ctrlHeld) timer = setTimeout(() => {
        opened = next.node.isConnected;
        if (opened) setTarget(next);
      }, 350);
    }
    function move(event: PointerEvent) {
      if (event.pointerType === 'touch' || event.buttons || window.getSelection()?.toString()) {
        pointer = null;
        if (!(event.target instanceof Node && popup.current?.contains(event.target))) close();
        return;
      }
      pointer = { clientX: event.clientX, clientY: event.clientY };
      if (event.target instanceof Node && popup.current?.contains(event.target)) {
        clearTimeout(timer);
        return;
      }
      previewAt(pointer, event.ctrlKey && !event.altKey && !event.metaKey);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape' && opened) {
        event.preventDefault();
        close();
      } else if (event.key === 'Control' && !event.repeat && !event.altKey && !event.metaKey
        && pointer && !window.getSelection()?.toString()
        && !popup.current?.contains(document.elementFromPoint(pointer.clientX, pointer.clientY))) {
        previewAt(pointer, true);
      }
    }
    function onKeyUp(event: KeyboardEvent) {
      if (!event.ctrlKey && !opened) close();
    }
    function onPointerOut(event: PointerEvent) {
      if (!event.relatedTarget) {
        pointer = null;
        close();
      }
    }
    function onScroll(event: Event) {
      if (!(event.target instanceof Node) || !popup.current?.contains(event.target)) close();
    }
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerout', onPointerOut);
    document.addEventListener('pointerdown', onScroll);
    document.addEventListener('scroll', onScroll, true);
    document.addEventListener('keydown', onKey);
    document.addEventListener('keyup', onKeyUp);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerout', onPointerOut);
      document.removeEventListener('pointerdown', onScroll);
      document.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, []);

  useEffect(() => {
    if (!word || mode !== 'definition') return;
    let active = true;
    void initializeWebContentStudyData('lexical').then(async () => {
      if (!active) return;
      const key = canonicalKnowledgeWord(word);
      const exact = lookupQuestVocabularyDefinition(word);
      const text = exact.definition ?? lookupQuestVocabularyDefinition(key).definition;
      const term = text === null ? await lookupLocalGenshinTerm(word) : null;
      if (!active) return;
      setDefinition({ word, text: text ?? term?.zh ?? null, term });
      setFailure(null);
    }).catch(() => {
      if (active) setFailure({ word, mode, message: english
        ? 'Could not read the local dictionary. Reopen this page to retry.' : '本地词典读取失败，请重新打开页面。' });
    });
    return () => { active = false; };
  }, [english, mode, word]);

  useEffect(() => {
    if (!word || mode !== 'notes' || notes !== undefined) return;
    let active = true;
    void Promise.all([getStoredUser(), AsyncStorage.getItem('selectedDeckId')]).then(([user, deck]) =>
      user?.id && deck ? readOfflineStudyNotes(user.id, deck) : null,
    ).then(value => {
      if (active) {
        setNotes(value);
        setFailure(null);
      }
    }).catch(() => {
      if (active) setFailure({ word, mode, message: english
        ? 'Could not read notes. Open Study to sync again.' : '本机笔记读取失败，请重新打开学习页同步。' });
    });
    return () => { active = false; };
  }, [english, mode, notes, word]);

  if (!target || !word) return null;
  const width = 320;
  const above = window.innerHeight - target.rect.bottom < 220;
  const left = Math.min(Math.max(12, target.rect.left), window.innerWidth - width - 12);
  const note = notes?.get(canonicalKnowledgeWord(word));
  const term = mode === 'definition' && definition?.word === word ? definition.term : null;
  const error = failure?.mode === mode && failure.word === word ? failure.message : null;
  const content = error || (mode === 'notes'
    ? notes === undefined ? (english ? 'Loading notes…' : '正在读取笔记…')
      : notes === null ? (english ? 'Notes have not synced. Open Study to sync.' : '笔记尚未同步，请先打开学习页。')
      : note === undefined ? (english ? 'No cached study card for this word' : '本机未缓存这个词的学习卡')
      : note ?? (english ? 'No personal notes' : '暂无个人笔记')
    : definition?.word === word ? definition.text ?? (english ? 'No local definition' : '本地词典暂无释义') : (english ? 'Loading definition…' : '正在读取释义…'));
  return createPortal(<div ref={popup} aria-label={english ? `Look up ${word}` : `查词：${word}`} style={{
    position: 'fixed', zIndex: 1000, left, width, maxHeight: 220, overflow: 'auto', boxSizing: 'border-box',
    top: above ? undefined : target.rect.bottom, bottom: above ? window.innerHeight - target.rect.top : undefined,
    background: colors.surface, color: colors.foreground, border: `1px solid ${colors.border}`, borderRadius: 12,
    padding: 14, boxShadow: '0 8px 24px rgba(15,23,42,0.18)', fontSize: 14, lineHeight: 1.5,
  }}>
    <strong>{word}</strong>
    {showNotes ? <div aria-label={english ? 'Word preview tab' : '查词内容'} style={{ display: 'flex', gap: 8, margin: '8px 0' }}>
      {(['definition', 'notes'] as const).map(tab => <button key={tab} type="button" aria-pressed={mode === tab}
        onClick={() => {
          try { updateWebDesktopPreferences({ preview: tab }); setPreferenceError(''); }
          catch { setPreferenceError(english ? 'Could not save browser preference.' : '无法保存浏览器偏好。'); }
        }} style={{
          background: mode === tab ? colors.primarySoft : colors.background, color: colors.foreground,
          border: `1px solid ${colors.border}`, padding: '4px 8px', borderRadius: 6,
        }}>{tab === 'definition' ? (english ? 'Definition' : '释义') : (english ? 'My notes' : '我的笔记')}</button>)}
    </div> : null}
    <div style={{ whiteSpace: 'pre-wrap' }}>{content}</div>
    {term && !error ? <div style={{ marginTop: 8, color: colors.mutedForeground, fontSize: 12 }}>
      <span>{english ? 'Genshin Impact term' : '原神专有名词'}</span>
      {term.notesZh ? <div>{term.notesZh}</div> : null}
    </div> : null}
    {showNotes && preferenceError ? <div role="status">{preferenceError}</div> : null}
  </div>, document.body);
}
