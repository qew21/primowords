import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollView } from 'react-native';
import { getReadingProgressSnapshot, subscribeReadingProgress } from '../lib/reading-progress';

const currentAccount=()=>getReadingProgressSnapshot().account;
export function useArchivePosition(ref:RefObject<ScrollView|null>,id:string|null){
  const account=useSyncExternalStore(subscribeReadingProgress,currentAccount,currentAccount);
  const key=account && id ? 'archive:position:v1:'+JSON.stringify([account,id]) : null;
  // Ignore delayed failures from a previous account or reader session.
  const session = useMemo(() => ({ key }), [key]);
  const [failure, setFailure] = useState<{ session: typeof session; message: string }>();
  const error = failure?.session === session ? failure.message : '';
  const report = useCallback((message: string) => setFailure({ session, message }), [session]);
  const viewport=useRef(0);
  const size=useRef(0);
  const restored=useRef(false);
  const offset=useRef<number|null>(null);
  const pending=useRef<number|null>(null);
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const restore=useCallback(()=>{
    if(restored.current || !viewport.current || !size.current || offset.current===null)return;
    restored.current=true;
    ref.current?.scrollTo({animated:false,y:Math.max(0,size.current-viewport.current)*offset.current});
  },[ref]);
  const flush=useCallback(()=>{
    clearTimeout(timer.current);
    if(!key||pending.current===null)return;
    const next=pending.current;
    pending.current=null;
    void AsyncStorage.setItem(key,String(next)).catch(e=>{console.warn('[archive] position write',e);report('无法保存阅读进度，请检查本机存储。');});
  },[key,report]);
  useLayoutEffect(()=>{
    let active=true;
    restored.current=false;
    offset.current=null;
    if(key)void AsyncStorage.getItem(key).then(raw=>{
      if(!active)return;
      if(raw!==null && (!raw.trim() || !Number.isFinite(Number(raw)) || Number(raw)<0 || Number(raw)>1))throw Error('Invalid reading position');
      offset.current=raw===null?0:Number(raw);
      restore();
    }).catch(e=>{if(active){console.warn('[archive] position read',e);report('读取进度失败，请重新打开。');}});
    return ()=>{active=false;flush();};
  },[key,restore,flush,report]);
  return {error,onSize:(n:number)=>{size.current=n;restore();},onViewport:(n:number)=>{viewport.current=n;restore();},
    onScroll:(e:NativeSyntheticEvent<NativeScrollEvent>)=>{
      const range=size.current-viewport.current;
      if(!key||!restored.current||range<=0)return;
      pending.current=Math.min(1,Math.max(0,e.nativeEvent.contentOffset.y/range));
      clearTimeout(timer.current);
      timer.current=setTimeout(flush,400);
    }};
}
