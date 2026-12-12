import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { readingLocation } from '../lib/reading-library';
import { useAppTheme } from './AppThemeProvider';
import {
  mapPersonalCard, nextPersonalReview, parseDelimitedDeck, preparePersonalCards,
  type PersonalCard, type PersonalImport, type PersonalMapping, type PersonalRating,
} from '../lib/personal-deck';
import { parsePersonalApkg } from '../lib/personal-deck-apkg';
import {
  personalDecks, personalQueue, ratePersonalCard, removePersonalDeck, savePersonalDeck, type PersonalQueue,
} from '../lib/personal-deck-store';

type Props = { userId: string; onBack: () => void; onLookup: (word: string) => void };
type Draft = PersonalImport & { id: string; name: string; filename: string; text?: string; header?: boolean };
const fields: [keyof PersonalMapping, string][] = [['front', '正面'], ['back', '背面'], ['example', '例句'], ['translation', '例句译文']];
const ratings: [PersonalRating, string][] = [['again', '重来'], ['hard', '困难'], ['good', '记得'], ['easy', '简单']];

function CardMedia({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const src = URL.createObjectURL(blob);
    setUrl(src);
    setFailed(false);
    return () => URL.revokeObjectURL(src);
  }, [blob]);
  if (failed) return <p role="alert">浏览器无法读取此媒体，请检查原文件或编码格式。</p>;
  if (!url) return null;
  return blob.type.startsWith('audio/')
    ? <audio controls preload="none" src={url} onError={() => setFailed(true)} style={{ maxWidth: '100%' }} />
    : <img src={url} alt="卡片插图" onError={() => setFailed(true)} style={{ maxWidth: '100%', maxHeight: 260, objectFit: 'contain' }} />;
}

function Preview({ draft, change }: { draft: Draft; change: (draft: Draft) => void }) {
  const [groupIndex, setGroupIndex] = useState(0);
  const [index, setIndex] = useState(0);
  const group = draft.groups[groupIndex];
  const row = group.rows[index];
  let preview: PersonalCard | undefined, failure = '';
  try { preview = mapPersonalCard(row, group.mapping); }
  catch (error) { failure = (error as Error).message; }
  return <>
    {draft.groups.length > 1 && <label>笔记类型及卡面
      <select value={groupIndex} onChange={event => { setGroupIndex(Number(event.target.value)); setIndex(0); }}>
        {draft.groups.map((item, i) => <option key={i} value={i}>{item.name} · {item.rows.length} 张</option>)}
      </select>
    </label>}
    <div className="pd-row">{fields.map(([key, label]) =>
      <label key={key} style={{ flex: '1 1 120px', minWidth: 0 }}>{label}
        <select value={group.mapping[key]} onChange={event => {
          const mapping = { ...group.mapping, [key]: Number(event.target.value) };
          change({ ...draft, groups: draft.groups.map(item => item === group ? { ...item, mapping } : item) });
        }}>
          {key !== 'front' && <option value={-1}>{key === 'back' ? '仅用填空答案' : '不使用'}</option>}
          {group.columns.map((column, i) => <option key={i} value={i}>{column}</option>)}
        </select>
      </label>)}</div>
    <div className="pd-row">
      <strong style={{ marginRight: 'auto' }}>预览 {index + 1} / {group.rows.length}</strong>
      <button disabled={!index} onClick={() => setIndex(index - 1)}>上一张</button>
      <button disabled={index + 1 >= group.rows.length} onClick={() => setIndex(index + 1)}>下一张</button>
    </div>
    {preview ? <div className="pd-preview">
      <strong>{preview.front}</strong><div>{preview.back}</div>
      {preview.example && <div>{preview.example}</div>}{preview.translation && <div>{preview.translation}</div>}
      {!!preview.files.length && <small>引用媒体 {preview.files.length} 个</small>}
    </div> : <div role="alert">{failure}</div>}
  </>;
}

async function readFile(file: File): Promise<Draft> {
  const apkg = /\.apkg$/i.test(file.name);
  if (!apkg && !/\.(tsv|csv|txt)$/i.test(file.name)) throw new Error('请选择 APKG、TSV、CSV 或 TXT 文件。');
  if (!file.size || file.size > (apkg ? 256 : 16) * 1024 ** 2) throw new Error('文件为空或超过大小限制（APKG 256 MB、词表 16 MB）。');
  if (!crypto.subtle) throw new Error('请通过 HTTPS 或 localhost 打开本页以校验文件。');
  const bytes = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const id = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
  const info = { id, name: file.name.replace(/\.[^.]+$/, ''), filename: file.name };
  if (apkg) return { ...info, ...await parsePersonalApkg(new Uint8Array(bytes)) };
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new Error('请将词表保存成 UTF-8 编码后重试。'); }
  return { ...info, text, ...parseDelimitedDeck(text, file.name) };
}

function timeUntil(ms: number) {
  const minutes = Math.round(ms / 60000);
  if (minutes >= 1440) return Math.round(minutes / 1440) + ' 天';
  if (minutes >= 60) return Math.round(minutes / 60) + ' 小时';
  return Math.max(1, minutes) + ' 分钟';
}

export function PersonalDecks(props: Props) {
  return <DeckScreen key={props.userId} {...props} />;
}

function DeckScreen({ userId, onBack, onLookup }: Props) {
  const router = useRouter();
  const { colors: c, resolvedAppearance } = useAppTheme();
  const [decks, setDecks] = useState<PersonalQueue['deck'][]>();
  const [draft, setDraft] = useState<Draft>();
  const [media, setMedia] = useState(false);
  const [queue, setQueue] = useState<PersonalQueue>();
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState('');
  const [failure, setFailure] = useState('');
  const filePicker = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pending = useRef(false);

  async function run(label: string, work: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(label);
    setFailure('');
    try { await work(); }
    catch (error) {
      setFailure((error as Error).message || '操作失败，请检查文件及浏览器存储后重试。');
      scroller.current?.scrollTo({ top: 0 });
    }
    finally { pending.current = false; setBusy(''); }
  }
  async function list() {
    setDraft(undefined);
    setQueue(undefined);
    setDecks(await personalDecks(userId));
  }
  async function open(id: string) {
    const next = await personalQueue(userId, id);
    setRevealed(false);
    setQueue(next);
    scroller.current?.scrollTo({ top: 0 });
  }
  useEffect(() => { void run('读取牌组…', list); }, [userId]);
  useEffect(() => {
    if (!queue?.next) return;
    const timer = setTimeout(() => void run('读取到期卡片…', () => open(queue.deck.id)),
      Math.min(2_000_000_000, Math.max(0, queue.next - Date.now() + 50)));
    return () => clearTimeout(timer);
  }, [queue]);
  const card = queue?.card;
  const lookup = card && [card.front, card.back].find(value => /^[a-z]+(?:['’-][a-z]+)*$/i.test(value));
  const now = Date.now();
  const total = draft?.groups.reduce((n, group) => n + group.rows.length, 0);

  return <div className="pd" ref={scroller} style={{ flex: 1, minHeight: 0, overflow: 'auto', colorScheme: resolvedAppearance,
    background: c.background, color: c.foreground, fontFamily: 'system-ui, sans-serif', fontSize: 15, lineHeight: 1.55 }}>
    <style>{[
      '.pd * {box-sizing:border-box} .pd main,.pd section,.pd-preview {display:flex; flex-direction:column; gap:14px; overflow-wrap:anywhere}',
      '.pd main {max-width:740px;margin:auto;padding:16px 16px 60px} .pd section {padding:18px;border:1px solid ' + c.border + ';border-radius:18px;background:' + c.surface + '}',
      '.pd button,.pd input,.pd select {font:inherit;color:inherit;border-radius:10px;border:1px solid ' + c.border + ';padding:8px 12px;background:' + c.surface + '}',
      '.pd select,.pd input[type=text] {display:block;width:100%;margin-top:4px}.pd button {cursor:pointer;min-height:42px;font-weight:600}.pd button:disabled{opacity:.5;cursor:default}',
      '.pd button:enabled:hover {border-color:' + c.primary + '}.pd button.pd-cta {background:' + c.primary + ';color:' + c.primaryForeground + '}',
      '.pd h2,.pd p {margin:0}.pd small {color:' + c.knowledgeForeground + ';font-size:14px}.pd [role=alert]{padding:12px;background:' + c.errorLight + ';border-radius:12px}',
      '.pd-row {display:flex;flex-wrap:wrap;align-items:center;gap:10px}.pd-preview {padding:16px;background:' + c.muted + ';border-radius:12px;white-space:pre-wrap}',
    ].join('\n')}</style>
    <main>
      <div className="pd-row">
        <button disabled={!!busy} onClick={draft || queue ? () => void run('读取牌组…', list) : onBack}>‹ {draft || queue ? '个人牌组' : '返回阅读'}</button>
        <h2>{draft ? '导入预览' : queue?.deck.name || '个人牌组'}</h2>
      </div>
      {failure && <div role="alert">{failure} <button disabled={!!busy} onClick={() => void run('读取牌组…', list)}>刷新列表</button></div>}
      {busy && <div role="status">{busy}</div>}
      {!draft && !queue && <>
        <section>
          <strong>从文件导入</strong>
          <small>支持新版和旧版 Anki 牌组（.apkg）和 UTF-8 词表（.tsv、.csv、.txt）。保留同词不同卡，重新开始 FSRS 复习。卡片和进度仅保存在此账号的当前浏览器，清除站点数据会丢失。</small>
          <input hidden type="file" accept=".apkg,.tsv,.csv,.txt" ref={filePicker} onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void run('正在读取文件…', async () => {
              const imported = await readFile(file);
              setDraft(imported);
              setMedia(!!imported.media);
            });
          }} />
          <button className="pd-cta" disabled={!!busy} onClick={() => filePicker.current?.click()}>选择文件</button>
        </section>
        {!decks?.length && decks && <small>还没有卡片。也可以在阅读时用选中的单词和原句制卡。</small>}
        {decks?.map(deck => <section key={deck.id}>
          <div className="pd-row">
            <div style={{ flex: '1 1 150px' }}><strong>{deck.name}</strong><br /><small>{deck.total} 张卡片</small></div>
            <button disabled={!!busy} onClick={() => {
              if (window.confirm('删除「' + deck.name + '」及其全部本机进度和媒体？删除后无法恢复。')) {
                void run('删除牌组…', async () => { await removePersonalDeck(userId, deck); await list(); });
              }
            }}>删除</button>
            <button className="pd-cta" disabled={!!busy} onClick={() => void run('准备复习…', () => open(deck.id))}>复习</button>
          </div>
        </section>)}
      </>}
      {draft && <section>
        <label>牌组名称<input type="text" maxLength={150} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
        {draft.warnings.map((message, index) => <small key={index}>{message}</small>)}
        <small>按字段生成纯文本卡和填空卡。不会运行原模板，也不会导入原复习历史。请逐个确认各类卡片的映射。</small>
        {draft.header !== undefined && <label><input type="checkbox" checked={draft.header} onChange={e => {
          const header = e.target.checked;
          void run('检查列名…', async () => setDraft({ ...draft, ...parseDelimitedDeck(draft.text!, draft.filename, header) }));
        }} /> 首行为列名</label>}
        {draft.media && <label><input type="checkbox" checked={media} onChange={e => setMedia(e.target.checked)} /> 导入媒体（图片和音频，在翻面后显示）</label>}
        <Preview key={String(draft.header)} draft={draft} change={setDraft} />
        <button className="pd-cta" disabled={!!busy || !draft.name.trim()} onClick={() => void run('正在校验并保存牌组…', async () => {
          const prepared = await preparePersonalCards(draft, media, message => window.confirm(message));
          await savePersonalDeck(userId, draft.id, draft.name, prepared.cards, prepared.files);
          setDraft(undefined);
          await open(draft.id);
        })}>确认导入 {total} 张卡片</button>
      </section>}
      {queue && <section>
        <small>待复习 {queue.due} · 新卡 {queue.fresh} · 共 {queue.deck.total} 张</small>
        {card ? <>
          <div style={{ whiteSpace: 'pre-wrap', fontSize: 24, fontWeight: 600 }}>{card.front}</div>
          {!revealed ? <button className="pd-cta" disabled={!!busy} onClick={() => setRevealed(true)}>显示答案</button> : <>
            <div className="pd-preview">
              <strong>{card.back}</strong>
              {card.example && <div>{card.example}</div>}
              {card.translation && <div>{card.translation}</div>}
              {card.tags && <small>{card.tags}</small>}
              {queue.media.map((blob, i) => <CardMedia key={card.id + '/' + i} blob={blob} />)}
            </div>
            {card.anchor && <button disabled={!!busy} onClick={() => {
              if (card.anchor) router.push(readingLocation({ ...card.anchor, word: card.front }));
            }}>返回制卡原文</button>}
            {lookup && <button disabled={!!busy} onClick={() => onLookup(lookup)}>查看「{lookup}」的阅读出处</button>}
            <div className="pd-row">{ratings.map(([rating, label]) => <button key={rating} disabled={!!busy}
              style={{ flex: '1 1 106px', borderTop: '3px solid ' + c[rating] }} onClick={() => void run('保存评分…', async () => {
                await ratePersonalCard(userId, queue, rating);
                await open(queue.deck.id);
              })}>{label}<br /><small>{timeUntil(nextPersonalReview(card, rating, now).nextReviewMs - now)}</small></button>)}</div>
          </>}
        </> : <><strong>本轮复习完成</strong>{queue.next && <small>下次复习时间为 {new Date(queue.next).toLocaleString()}。</small>}</>}
      </section>}
    </main>
  </div>;
}
