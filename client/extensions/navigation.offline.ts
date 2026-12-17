import { ReadingPractice } from '../reading/ReadingPractice';
import type { PracticeView, ToolLink } from './types';

export const extraScreens: string[] = [];
export const Practice: PracticeView = ReadingPractice;
export function useReaderTool(): ToolLink | undefined { return undefined; }
export function useSettingsTool(_english: boolean): ToolLink | undefined { void _english; return undefined; }
