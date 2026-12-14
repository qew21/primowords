import { ReaderControlIcon } from '../../components/ReaderControlIcon';
import { updateWebDesktopPreferences, useDesktopWeb, useWebDesktopPreferences } from '../../lib/web-desktop';
import { useThemeStyles, useAppTheme } from '../../components/AppThemeProvider';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Link, useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUpdateManager } from '../../components/UpdateProvider';
import { getAnswerMode, getDifficultyMode, getExampleAudioAutoplay, getFilterNonGenshinExamples, getOxfordDefinitionsEnabled, setAnswerMode, setDifficultyMode, setExampleAudioAutoplay, setFilterNonGenshinExamples, setOxfordDefinitionsEnabled, type AnswerMode, type DifficultyMode } from '../../lib/study-preferences';
import { readAutoplaySleepTimer, resetAutoplaySleepTimerSession, setAutoplaySleepDuration, subscribeAutoplaySleepTimer, type AutoplaySleepTimerSnapshot } from '../../lib/autoplay-sleep-timer';
import { AppBottomNav } from '../../components/AppBottomNav';
import { useTabletLayout } from '../../hooks/useTabletLayout';
import { useTabBack } from '../../hooks/useTabBack';
import { FeedbackModal } from '../../components/FeedbackModal';
import { OneHandedModeSetting } from '../../components/OneHandedModeSetting';
import { SelectionOption, SelectionSheet } from '../../components/SelectionSheet';
import { PERF_DEBUG_ENABLED } from '../../lib/app-logger';
import { publicClientConfig } from '../../lib/public-client-config';
import {
  signOutSession,
  changePassword,
  deleteAccount,
  fetchNotificationSummary,
  getStoredUser,
  updateProfileName,
  type MobileUser,
} from '../../lib/api';
import { useAppPreferences } from '../../lib/app-preferences';
import { readNotificationSummaryCache, writeNotificationSummaryCache } from '../../lib/notification-cache';
import { VOICE_LANGUAGE_OPTIONS, DEFAULT_VOICE_LANGUAGE, getVoiceLanguagePreference, saveVoiceLanguagePreference, type VoiceLanguagePreference } from '../../lib/voice-preferences';
import { DEFAULT_QUEST_READER_FONT_SIZE, getQuestReaderFontSize, QUEST_READER_FONT_SIZES, saveQuestReaderFontSize, type QuestReaderFontSize } from '../../lib/quest-font-size';
import { DEFAULT_QUEST_STUDY_WORD_HIGHLIGHTS, readQuestStudyWordHighlights, resetQuestStudyWordHighlights, saveQuestStudyWordHighlights, subscribeQuestStudyWordHighlights } from '../../lib/quest-study-word-highlights';
import type { NotificationSummary } from '../../types/notifications';
import { spacing, borderRadius, createSegmentedControlStyles, layoutSpacing, shadows, surfaceRadius, typography, type ThemePalette } from '../../theme';
import {
  PHRASE_LEVEL_ONE,
  PHRASE_LEVEL_TWO,
  STUDY_LEVELS,
  STUDY_LEVEL_LABELS,
  type AppLocale,
  type StudyLevel,
  normalizeStudyLevels,
  wordLevelsFromStudyLevels,
} from '../../../shared/preferences';
import { wordLevelCounts } from '../../../shared/word-levels';
import { getGenshinExampleWordLevelCounts } from '../../lib/genshin-example-word-level-counts';
import { PHRASE_ONE_COUNT, PHRASE_TWO_COUNT } from '../../lib/phrase-study-counts';
import { getWebContentLexicalData, initializeWebContentStudyData } from '../../lib/web-content-study-data';
import { getNewWordOrder, setNewWordOrder } from '../../lib/study-preferences';
import { NEW_WORD_ORDERS, type NewWordOrder } from '../../lib/new-word-order';

const NEW_WORD_ORDER_LABELS: Record<NewWordOrder, Record<AppLocale, string>> = {
  original: { zh: '原顺序', en: 'Original order' },
  frequency: { zh: '常用词优先', en: 'Most frequent first' },
  alphabetical: { zh: '字母顺序', en: 'Alphabetical' },
  random: { zh: '随机', en: 'Random' },
};

function SettingRow({
  title,
  detail,
  onPress,
  destructive = false,
  last = false,
}: {
  title: string;
  detail?: string;
  onPress?: () => void;
  destructive?: boolean;
  last?: boolean;
}) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();

  return (
    <TouchableOpacity
      accessibilityRole={onPress ? 'button' : undefined}
      onPress={onPress}
      disabled={!onPress}
      activeOpacity={0.72}
      style={[styles.settingRow, last && styles.settingRowLast]}
    >
      <Text style={[styles.settingTitle, destructive && styles.destructiveText]}>{title}</Text>
      <View style={styles.settingValueWrap}>
        {!!detail && <Text style={styles.settingDetail}>{detail}</Text>}
        {!!onPress && <ReaderControlIcon kind="forward" size={18} color={destructive ? colors.error : colors.mutedForeground} />}
      </View>
    </TouchableOpacity>
  );
}

export default function SettingsScreen() {
  const { preferences, wordStudyEnabled, locale, saving, updateAppPreferences } = useAppPreferences();
  const [preferenceError, setPreferenceError] = useState<string | null>(null);
  const zh = locale === 'zh';
  const { schedulerVersion, capabilities: { favorites: favoritesAccess } } = preferences;
  const styles = useThemeStyles(createStyles);
  const tabletLayout = useTabletLayout();
  const webPreferences = useWebDesktopPreferences();
  const desktop = useDesktopWeb();
  const { colors } = useAppTheme();

  const router = useRouter();
  const insets = useSafeAreaInsets();
  const isLocalWebDemo = Platform.OS === 'web' && publicClientConfig.localMode;
  const { appearance, setAppearance } = useAppTheme();
  const {
    versionInfo,
    release,
    checking,
    storeUpdate,
    checkForUpdates,
    openStore,
  } = useUpdateManager();
  const [user, setUser] = useState<MobileUser | null>(null);
  const [voiceLanguage, setVoiceLanguage] = useState<VoiceLanguagePreference>(DEFAULT_VOICE_LANGUAGE);
  const [questReaderFontSize, setQuestReaderFontSize] = useState<QuestReaderFontSize>(DEFAULT_QUEST_READER_FONT_SIZE);
  const [questStudyWordHighlights, setQuestStudyWordHighlights] = useState(DEFAULT_QUEST_STUDY_WORD_HIGHLIGHTS);
  const [questStudyWordHighlightsReady, setQuestStudyWordHighlightsReady] = useState(false);
  const [questStudyWordHighlightsError, setQuestStudyWordHighlightsError] = useState<string | null>(null);
  const [savingQuestStudyWordHighlights, setSavingQuestStudyWordHighlights] = useState(false);
  const studyLevels = normalizeStudyLevels(preferences.studyLevels ?? preferences.wordLevels ?? preferences.wordLevel);
  const [newWordOrder, setNewWordOrderState] = useState<NewWordOrder | null>(null);
  const [newWordOrderOpen, setNewWordOrderOpen] = useState(false);
  const [savingNewWordOrder, setSavingNewWordOrder] = useState(false);
  const [levelDraft, setLevelDraft] = useState<StudyLevel[]>(studyLevels);
  const [dailyDraft, setDailyDraft] = useState<string | null>(null);
  const dailyNewCards = dailyDraft ?? String(preferences.dailyNewCards);
  const validDailyGoal = /^\d{1,3}$/.test(dailyNewCards) && Number(dailyNewCards) >= 1 && Number(dailyNewCards) <= 200;
  const memoryNotesEnabled = Platform.OS === 'web' ? webPreferences.notes : preferences.memoryNotesEnabled === true;
  const [oxfordDefinitionsEnabled, setOxfordDefinitionsEnabledState] = useState(false);
  const [savingOxfordDefinitions, setSavingOxfordDefinitions] = useState(false);
  const [difficultyMode, setDifficultyModeState] = useState<DifficultyMode>('four');
  const [answerMode, setAnswerModeState] = useState<AnswerMode>('after-answer');
  const [exampleAudioAutoplay, setExampleAudioAutoplayState] = useState(false);
  const [autoplaySleepTimer, setAutoplaySleepTimer] = useState<AutoplaySleepTimerSnapshot>({ durationMinutes: 0, endsAt: null, expired: false });
  const [autoplaySleepTimerOpen, setAutoplaySleepTimerOpen] = useState(false);
  const [customSleepMinutes, setCustomSleepMinutes] = useState('90');
  const [autoplaySleepTimerError, setAutoplaySleepTimerError] = useState<string | null>(null);
  const [filterNonGenshinExamples, setFilterNonGenshinExamplesState] = useState(false);
  const [levelLoading, setLevelLoading] = useState(false);
  const levelRequest = useRef(0);
  const [levelOpen, setLevelOpen] = useState(false);
  const [fontSizeOpen, setFontSizeOpen] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [nameSaving, setNameSaving] = useState(false);
  const questStudyWordHighlightsRevisionRef = useRef(0);
  const [announcementState, setAnnouncementState] = useState<NotificationSummary>({ total: 0, unreadCount: 0, latestPublishedAt: null });
  const accountMenuInPage = (Platform.OS as string) === 'harmony';
  const closeAccountMenu = useCallback(() => setAccountOpen(false), []);
  const closeAccountMenuOnBack = useCallback(() => {
    if (!accountMenuInPage || !accountOpen) return false;
    closeAccountMenu();
    return true;
  }, [accountMenuInPage, accountOpen, closeAccountMenu]);
  useTabBack(closeAccountMenuOnBack, locale);

  useEffect(() => {
    let active = true;
    if (!wordStudyEnabled) {
      levelRequest.current += 1;
      setLevelLoading(false);
      setLevelOpen(false);
      setNewWordOrderOpen(false);
      setDailyDraft(null);
      return;
    }
    void getNewWordOrder().then(order => {
      if (active) setNewWordOrderState(current => current ?? order);
    }).catch(error => {
      if (active) setPreferenceError(zh ? (error instanceof Error ? error.message : '读取新词顺序失败，请重新选择。') : 'Could not load the word order. Please choose it again.');
    });
    return () => { active = false; };
  }, [wordStudyEnabled, zh]);

  const chooseNewWordOrder = async (order: NewWordOrder) => {
    if (savingNewWordOrder) return;
    setSavingNewWordOrder(true);
    try {
      await setNewWordOrder(order);
      setNewWordOrderState(order);
      setNewWordOrderOpen(false);
    } catch (error) {
      Alert.alert(locale === 'zh' ? '保存失败' : 'Could not save', error instanceof Error ? error.message : undefined);
    } finally {
      setSavingNewWordOrder(false);
    }
  };

  useEffect(() => {
    const unsubscribe = subscribeAutoplaySleepTimer(setAutoplaySleepTimer);
    void readAutoplaySleepTimer().then((value) => {
      setAutoplaySleepTimer(value);
      setAutoplaySleepTimerError(null);
    }).catch((caught) => {
      setAutoplaySleepTimerError(caught instanceof Error ? caught.message : '读取自动播放定时设置失败，请重试。');
    });
    return () => { unsubscribe(); };
  }, []);

  useEffect(() => {
    let active = true;
    if (!wordStudyEnabled) return;
    const revisionAtRead = questStudyWordHighlightsRevisionRef.current;
    const unsubscribe = subscribeQuestStudyWordHighlights((enabled) => {
      questStudyWordHighlightsRevisionRef.current += 1;
      setQuestStudyWordHighlights(enabled);
      setQuestStudyWordHighlightsReady(true);
      setQuestStudyWordHighlightsError(null);
    });
    void readQuestStudyWordHighlights().then((enabled) => {
      if (!active || questStudyWordHighlightsRevisionRef.current !== revisionAtRead) return;
      setQuestStudyWordHighlights(enabled);
      setQuestStudyWordHighlightsReady(true);
      setQuestStudyWordHighlightsError(null);
    }).catch((caught: unknown) => {
      if (!active || questStudyWordHighlightsRevisionRef.current !== revisionAtRead) return;
      const message = caught instanceof Error ? caught.message : '剧情词汇标记设置读取失败，请重试。';
      setQuestStudyWordHighlightsReady(false);
      setQuestStudyWordHighlightsError(message);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [wordStudyEnabled]);

  const chooseAutoplaySleepDuration = async (minutes: number) => {
    try {
      await setAutoplaySleepDuration(minutes);
      setAutoplaySleepTimerError(null);
      setAutoplaySleepTimerOpen(false);
    } catch (caught) {
      setAutoplaySleepTimerError(caught instanceof Error ? caught.message : '保存自动播放定时设置失败，请重试。');
    }
  };

  const updateExampleAudioAutoplay = async (enabled: boolean) => {
    try {
      if (enabled) await resetAutoplaySleepTimerSession();
      await setExampleAudioAutoplay(enabled);
      setExampleAudioAutoplayState(enabled);
    } catch (caught) {
      Alert.alert(locale === 'zh' ? '保存失败' : 'Could not save', caught instanceof Error ? caught.message : (locale === 'zh' ? '自动播放设置保存失败，请重试。' : 'Could not save autoplay settings. Please try again.'));
    }
  };

  const updateOxfordDefinitions = async (enabled: boolean) => {
    setSavingOxfordDefinitions(true);
    try {
      await setOxfordDefinitionsEnabled(enabled);
      setOxfordDefinitionsEnabledState(enabled);
    } catch (caught) {
      Alert.alert(locale === 'zh' ? '保存失败' : 'Could not save', caught instanceof Error ? caught.message : (locale === 'zh' ? '牛津释义设置保存失败，请重试。' : 'Could not save Oxford definition settings. Please try again.'));
    } finally {
      setSavingOxfordDefinitions(false);
    }
  };

  useEffect(() => {
    let active = true;
    void Promise.all([getStoredUser(), getVoiceLanguagePreference(), getQuestReaderFontSize()])
      .then(([storedUser, voice, fontSize]) => {
        if (!active) return;
        setUser(storedUser);
        setVoiceLanguage(voice);
        setQuestReaderFontSize(fontSize);
      }).catch((error: unknown) => {
        if (active) setPreferenceError(error instanceof Error ? error.message : (zh ? '设置读取失败，请重试。' : 'Could not load settings. Please try again.'));
      });
    return () => { active = false; };
  }, [zh]);

  useEffect(() => {
    if (!wordStudyEnabled) return;
    let active = true;
    void Promise.all([getDifficultyMode(), getAnswerMode(), getExampleAudioAutoplay(), getFilterNonGenshinExamples(), getOxfordDefinitionsEnabled()])
      .then(([difficulty, answer, autoplay, filter, oxford]) => {
        if (!active) return;
        setDifficultyModeState(difficulty);
        setAnswerModeState(answer);
        setExampleAudioAutoplayState(autoplay);
        setFilterNonGenshinExamplesState(filter);
        setOxfordDefinitionsEnabledState(oxford);
      }).catch((error: unknown) => {
        if (active) setPreferenceError(error instanceof Error ? error.message : (zh ? '学习设置读取失败，请重试。' : 'Could not load study settings. Please try again.'));
      });
    return () => { active = false; };
  }, [wordStudyEnabled, zh]);

  useFocusEffect(useCallback(() => {
    if (!user?.id || isLocalWebDemo) return;
    let cancelled = false;
    void (async () => {
      try {
        const cached = await readNotificationSummaryCache(user.id);
        if (cancelled) return;
        if (cached) setAnnouncementState(cached.data);
        const summary = await fetchNotificationSummary();
        if (cancelled) return;
        setAnnouncementState(summary);
        await writeNotificationSummaryCache(user.id, summary);
      } catch (caught) {
        if (!cancelled) console.warn('[notifications] summary not updated; previous state retained', caught);
        // Keep the last rendered snapshot. Opening notifications reports the
        // actionable read error without a modal on every visit to My.
      }
    })();
    return () => { cancelled = true; };
  }, [isLocalWebDemo, user?.id]));

  const updatePreferences = async (next: Parameters<typeof updateAppPreferences>[0]) => {
    if (saving) return false;
    setPreferenceError(null);
    try {
      if (Platform.OS === 'web' && next.memoryNotesEnabled !== undefined) {
        updateWebDesktopPreferences({ notes: next.memoryNotesEnabled });
      } else {
        await updateAppPreferences(next);
      }
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      const detail = zh && message.includes('private note setting')
        ? '服务端尚不支持单词笔记设置，请先更新服务端。'
        : message;
      const title = zh ? '保存失败，请重试。' : 'Could not save. Please try again.';
      if (Platform.OS === 'web' || next.locale || next.wordStudyEnabled !== undefined) {
        setPreferenceError([title, detail].filter(Boolean).join(' '));
      } else {
        Alert.alert(title, detail);
      }
      return false;
    }
  };

  useFocusEffect(useCallback(() => {
    setLevelLoading(false);
    return () => { levelRequest.current += 1; };
  }, []));

  const openLevelPicker = async () => {
    if (levelLoading || saving) return;
    setPreferenceError(null);
    const request = ++levelRequest.current;
    try {
      // Account and reading preferences stay accessible without the study dictionary.
      if (Platform.OS === 'web') {
        setLevelLoading(true);
        // The example filter can finish loading while the picker is opening.
        await initializeWebContentStudyData('word-knowledge');
      }
      if (levelRequest.current !== request) return;
      setLevelDraft([...studyLevels]);
      setLevelOpen(true);
    } catch (error) {
      if (levelRequest.current === request) {
        setPreferenceError(error instanceof Error ? error.message : (zh ? '学习范围读取失败，请重试。' : 'Could not load study levels. Try again.'));
      }
    } finally {
      if (levelRequest.current === request) setLevelLoading(false);
    }
  };

  const closeLevelPicker = () => {
    if (saving) return;
    setPreferenceError(null);
    setLevelDraft([...studyLevels]);
    setLevelOpen(false);
  };

  const confirmLevelPicker = async () => {
    if (saving) return;
    const unchanged = levelDraft.length === studyLevels.length
      && levelDraft.every((level) => studyLevels.includes(level));
    if (unchanged) {
      setLevelOpen(false);
      return;
    }
    if (await updatePreferences({ studyLevels: levelDraft })) setLevelOpen(false);
  };

  const saveDailyNewCards = async () => {
    if (validDailyGoal && await updatePreferences({ dailyNewCards: Number(dailyNewCards) })) setDailyDraft(null);
  };

  const updateVoiceLanguage = async (next: VoiceLanguagePreference) => {
    setVoiceLanguage(next);
    await saveVoiceLanguagePreference(next).catch(() => Alert.alert(locale === 'zh' ? '保存失败' : 'Could not save', locale === 'zh' ? '语音设置保存失败。' : 'Could not save voice preference.'));
  };

  const updateGenshinExampleFilter = (value: boolean) => {
    const previous = filterNonGenshinExamples;
    setFilterNonGenshinExamplesState(value);
    void setFilterNonGenshinExamples(value).catch(() => {
      setFilterNonGenshinExamplesState(previous);
      Alert.alert(
        locale === 'zh' ? '保存失败' : 'Could not save',
        locale === 'zh' ? '例句筛选设置保存失败。' : 'Could not save the example filter.',
      );
    });
  };

  const updateQuestStudyWordHighlights = async (enabled: boolean) => {
    setSavingQuestStudyWordHighlights(true);
    try {
      await saveQuestStudyWordHighlights(enabled);
      setQuestStudyWordHighlights(enabled);
      setQuestStudyWordHighlightsReady(true);
      setQuestStudyWordHighlightsError(null);
    } catch (caught) {
      Alert.alert(
        locale === 'zh' ? '保存失败' : 'Could not save',
        caught instanceof Error ? caught.message : (locale === 'zh' ? '剧情词汇标记设置保存失败，请重试。' : 'Could not save the story vocabulary highlight setting.'),
      );
    } finally {
      setSavingQuestStudyWordHighlights(false);
    }
  };

  const restoreQuestStudyWordHighlights = async () => {
    setSavingQuestStudyWordHighlights(true);
    try {
      await resetQuestStudyWordHighlights();
      setQuestStudyWordHighlights(DEFAULT_QUEST_STUDY_WORD_HIGHLIGHTS);
      setQuestStudyWordHighlightsReady(true);
      setQuestStudyWordHighlightsError(null);
    } catch (caught) {
      Alert.alert(
        locale === 'zh' ? '恢复失败' : 'Could not restore',
        caught instanceof Error ? caught.message : (locale === 'zh' ? '剧情词汇标记设置恢复失败，请重试。' : 'Could not restore the story vocabulary highlight setting.'),
      );
    } finally {
      setSavingQuestStudyWordHighlights(false);
    }
  };

  const performSignOut = async () => {
    if (signingOut) return;
    setSignOutError(null);
    setSigningOut(true);
    try {
      await signOutSession();
      setAccountOpen(false);
      router.replace('/login');
    } catch (error) {
      setSignOutError(error instanceof Error ? error.message : locale === 'zh' ? '退出登录失败，请重试。' : 'Could not sign out. Try again.');
    } finally {
      setSigningOut(false);
    }
  };

  const signOut = () => {
    if (Platform.OS === 'web') {
      void performSignOut();
      return;
    }
    Alert.alert(
      locale === 'zh' ? '退出登录？' : 'Sign out?',
      locale === 'zh' ? '本机登录状态会被清除，学习记录仍保留在账户中。' : 'Your session on this device will be cleared.',
      [
        { text: locale === 'zh' ? '取消' : 'Cancel', style: 'cancel' },
        {
          text: locale === 'zh' ? '退出登录' : 'Sign out',
          style: 'destructive',
          onPress: () => void performSignOut(),
        },
      ]
    );
  };

  const openNameEditor = () => {
    setAccountOpen(false);
    setNameDraft(user?.name || '');
    setEditingName(true);
  };

  const openNotifications = () => {
    setAccountOpen(false);
    router.push({ pathname: '/notifications', params: { locale } });
  };

  const beginAccountDeletion = () => {
    setAccountOpen(false);
    setDeletePassword('');
    setDeleteDialogOpen(true);
  };

  const beginPasswordChange = () => {
    setAccountOpen(false);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmNewPassword('');
    setPasswordDialogOpen(true);
  };

  const performPasswordChange = async () => {
    setChangingPassword(true);
    try {
      await changePassword(currentPassword, newPassword);
      setPasswordDialogOpen(false);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      Alert.alert(locale === 'zh' ? '修改成功' : 'Password changed', locale === 'zh' ? '你的密码已更新。' : 'Your password has been updated.');
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      const friendlyMessage = message === 'Invalid current password'
        ? (locale === 'zh' ? '当前密码不正确，请重新输入。' : 'The current password is incorrect. Please try again.')
        : message === 'New password must be different from current password'
          ? (locale === 'zh' ? '新密码不能与当前密码相同。' : 'Choose a password different from your current one.')
          : message === 'New password must be 8–128 characters'
            ? (locale === 'zh' ? '新密码需要 8–128 位。' : 'The new password must be 8–128 characters.')
            : (message || (locale === 'zh' ? '请检查网络后重试。' : 'Check your connection and try again.'));
      Alert.alert(locale === 'zh' ? '修改失败' : 'Could not change password', friendlyMessage);
    } finally {
      setChangingPassword(false);
    }
  };

  const submitPasswordChange = () => {
    if (!currentPassword) {
      Alert.alert(locale === 'zh' ? '请输入当前密码' : 'Enter your current password');
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      Alert.alert(locale === 'zh' ? '新密码需要 8–128 位' : 'The new password must be 8–128 characters');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      Alert.alert(locale === 'zh' ? '两次输入的新密码不一致' : 'The new passwords do not match');
      return;
    }
    void performPasswordChange();
  };

  const performAccountDeletion = async () => {
    setDeletingAccount(true);
    try {
      await deleteAccount(deletePassword);
      setDeleteDialogOpen(false);
      setUser(null);
      router.replace('/login');
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      const invalidPassword = message === 'Invalid password' || message === 'Password is required';
      Alert.alert(
        locale === 'zh' ? '删除失败' : 'Could not delete account',
        invalidPassword
          ? (locale === 'zh' ? '密码不正确，请重新输入。' : 'The password is incorrect. Please try again.')
          : (message || (locale === 'zh' ? '请检查网络后重试。' : 'Check your connection and try again.')),
      );
    } finally {
      setDeletingAccount(false);
    }
  };

  const confirmAccountDeletion = () => {
    if (!deletePassword) {
      Alert.alert(locale === 'zh' ? '请输入密码' : 'Enter your password');
      return;
    }
    const title = locale === 'zh' ? '最后确认' : 'Final confirmation';
    const message = locale === 'zh'
      ? '账号和全部云端学习数据将被永久删除，此操作无法撤销。'
      : 'Your account and all cloud learning data will be permanently deleted. This cannot be undone.';
    if (Platform.OS === 'web') {
      const confirmed = (globalThis as typeof globalThis & { confirm?: (text: string) => boolean }).confirm?.(`${title}\n\n${message}`) ?? false;
      if (confirmed) void performAccountDeletion();
      return;
    }
    Alert.alert(title, message, [
      { text: locale === 'zh' ? '取消' : 'Cancel', style: 'cancel' },
      {
        text: locale === 'zh' ? '永久删除' : 'Delete permanently',
        style: 'destructive',
        onPress: () => void performAccountDeletion(),
      },
    ]);
  };

  const saveName = async () => {
    const name = nameDraft.trim();
    if (!name) {
      Alert.alert(locale === 'zh' ? '请输入昵称' : 'Enter a nickname');
      return;
    }
    setNameSaving(true);
    try {
      setUser(await updateProfileName(name));
      setEditingName(false);
    } catch (error) {
      Alert.alert(
        locale === 'zh' ? '保存失败' : 'Could not save',
        error instanceof Error ? error.message : (locale === 'zh' ? '请稍后重试。' : 'Please try again later.'),
      );
    } finally {
      setNameSaving(false);
    }
  };

  const versionAction = storeUpdate.available && release?.storeUrl
    ? () => void openStore()
    : () => void checkForUpdates({ manual: true });
  const isWebPlatform = Platform.OS === 'web';
  const webBuildNumber = isWebPlatform
    ? ((globalThis as typeof globalThis & { __CUSTOM_ANKI_WEB_BUILD_NUMBER__?: string }).__CUSTOM_ANKI_WEB_BUILD_NUMBER__?.trim()
      || (locale === 'zh' ? '本地开发' : 'Local development'))
    : '';
  const webBuildSuffix = webBuildNumber.match(/-(\d{3}Z)$/u)?.[1];
  const webVersionLabel = `v${versionInfo.appVersion}${webBuildSuffix ? ` (${webBuildSuffix})` : ''}`;
  const installedVersionDetail = isWebPlatform
    ? `v${versionInfo.appVersion}${PERF_DEBUG_ENABLED ? ' Debug' : ''}`
    : `v${versionInfo.appVersion} (build ${versionInfo.buildNumber || '—'})${PERF_DEBUG_ENABLED ? ' Debug' : ''}`;
  const updateStatus = storeUpdate.available
    ? (locale === 'zh' ? `可更新至 v${release?.version}` : `Update to v${release?.version}`)
    : '';
  const updateDetail = [installedVersionDetail, updateStatus].filter(Boolean).join(' · ');
  const showLevelPicker = wordStudyEnabled && levelOpen;
  const visibleWordLevelCounts = showLevelPicker && filterNonGenshinExamples ? getGenshinExampleWordLevelCounts() : wordLevelCounts;
  const demoPhrases = showLevelPicker && isLocalWebDemo ? getWebContentLexicalData().phraseDictionary.studyPhrases : null;
  const phraseOneCount = demoPhrases ? demoPhrases.filter(item => item.level === PHRASE_LEVEL_ONE).length : PHRASE_ONE_COUNT;
  const phraseTwoCount = demoPhrases ? demoPhrases.filter(item => item.level === PHRASE_LEVEL_TWO).length : PHRASE_TWO_COUNT;
  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <ScrollView contentContainerStyle={[styles.content, tabletLayout && styles.contentTablet]} showsVerticalScrollIndicator={false}>
        <View style={styles.pageHeading}>
          <Text style={styles.pageTitle}>{locale === 'zh' ? '我的' : 'My account'}</Text>
          <Text style={styles.pageSubtitle}>{locale === 'zh' ? '管理账户、界面和阅读偏好' : 'Manage your account and reading preferences'}</Text>
        </View>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={locale === 'zh' ? '账户管理' : 'Account management'}
          activeOpacity={0.82}
          onPress={() => setAccountOpen(true)}
          style={styles.profileCard}
        >
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{(user?.name || user?.email || 'A').slice(0, 1).toUpperCase()}</Text>
          </View>
          <View style={styles.profileText}>
            <Text numberOfLines={1} style={styles.profileName}>{user?.name || (locale === 'zh' ? '学习者' : 'Learner')}</Text>
            <Text numberOfLines={1} style={styles.profileEmail}>{user?.phone || user?.email || (locale === 'zh' ? '已登录账户' : 'Signed-in account')}</Text>
          </View>
          <View style={styles.profileCardAction}>
            {announcementState.unreadCount > 0 && <View style={styles.notificationDot} />}
            <View style={styles.profileManage}>
              <Text style={styles.profileManageText}>{locale === 'zh' ? '账户管理' : 'Manage'}</Text>
              <ReaderControlIcon kind="forward" size={17} color={colors.primary} />
            </View>
          </View>
        </TouchableOpacity>

        <View style={styles.section}>
          <View style={styles.sectionHeading}>
            <Text style={styles.sectionTitle}>{zh ? '通用' : 'General'}</Text>
          </View>
          <View style={styles.group}>
            <View style={styles.settingRow}>
              <Text style={styles.settingTitle}>{zh ? '界面语言' : 'App language'}</Text>
              <View style={styles.segment}>
                {(['zh', 'en'] as const).map(language => (
                  <TouchableOpacity
                    key={language}
                    accessibilityRole="radio"
                    aria-checked={locale === language}
                    accessibilityState={{ checked: locale === language, disabled: saving }}
                    disabled={saving}
                    onPress={() => { if (locale !== language) void updatePreferences({ locale: language }); }}
                    style={[styles.segmentButton, locale === language && styles.segmentButtonActive]}
                  >
                    <Text style={[styles.segmentText, locale === language && styles.segmentTextActive]}>{language === 'zh' ? '中文' : 'English'}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
            <View style={styles.settingRow}>
              <Text style={styles.settingTitle}>{locale === 'zh' ? '外观' : 'Appearance'}</Text>
              <View style={styles.segment}>
                {(['system', 'light', 'dark'] as const).map((item) => (
                  <TouchableOpacity key={item} onPress={() => void setAppearance(item)} style={[styles.segmentButton, appearance === item && styles.segmentButtonActive]}>
                    <Text style={[styles.segmentText, appearance === item && styles.segmentTextActive]}>{item === 'system' ? (locale === 'zh' ? '系统' : 'System') : item === 'light' ? (locale === 'zh' ? '浅色' : 'Light') : (locale === 'zh' ? '深色' : 'Dark')}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
            <OneHandedModeSetting locale={locale} />
            <View style={[styles.settingRow, styles.settingRowLast, styles.preferenceRow]}>
              <View style={styles.dailyCopy}>
                <Text style={styles.settingTitle}>{zh ? '背单词' : 'Vocabulary practice'}</Text>
                <Text style={styles.optionCaption}>{zh ? '显示学习和数据页，关闭后保留进度。' : 'Show Study and Stats. Turning this off keeps your progress.'}</Text>
              </View>
              <View style={styles.segment}>
                {[false, true].map(enabled => (
                  <TouchableOpacity
                    key={String(enabled)}
                    accessibilityRole="button"
                    accessibilityLabel={zh ? `${enabled ? '开启' : '关闭'}背单词` : `${enabled ? 'Enable' : 'Disable'} vocabulary practice`}
                    aria-selected={wordStudyEnabled === enabled}
                    accessibilityState={{ selected: wordStudyEnabled === enabled, disabled: saving }}
                    disabled={saving}
                    onPress={() => { if (enabled !== wordStudyEnabled) void updatePreferences({ wordStudyEnabled: enabled }); }}
                    style={[styles.segmentButton, wordStudyEnabled === enabled && styles.segmentButtonActive]}
                  >
                    <Text style={[styles.segmentText, wordStudyEnabled === enabled && styles.segmentTextActive]}>{enabled ? (zh ? '开' : 'On') : (zh ? '关' : 'Off')}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          </View>
          {!!preferenceError && !showLevelPicker && <Text accessibilityRole="alert" style={styles.settingErrorText}>{preferenceError}</Text>}
        </View>

        {wordStudyEnabled && <View style={styles.section}>
          <View style={styles.sectionHeading}>
            <Text style={styles.sectionTitle}>{zh ? '背单词设置' : 'Vocabulary settings'}</Text>
          </View>
          <Text style={styles.subsectionLabel}>{zh ? '学习计划' : 'STUDY PLAN'}</Text>
          <View style={styles.group}>
            <SettingRow
              title={locale === 'zh' ? '学习范围' : 'Study levels'}
              detail={levelLoading ? (zh ? '加载中…' : 'Loading…') : studyLevels.map(level => STUDY_LEVEL_LABELS[level][locale]).slice(0, 2).join(' · ') + (studyLevels.length > 2 ? ` +${studyLevels.length - 2}` : '')}
              onPress={() => void openLevelPicker()}
            />
            <View style={styles.settingRow}>
              <View style={styles.dailyCopy}>
                <Text style={styles.settingTitle}>{locale === 'zh' ? '每日新学' : 'Daily new items'}</Text>
                <Text style={[styles.optionCaption, !validDailyGoal && styles.settingErrorText]}>
                  {validDailyGoal ? (zh ? '范围 1–200' : '1–200') : (zh ? '请输入 1–200 的整数' : 'Enter a number from 1 to 200')}
                </Text>
              </View>
              <View style={styles.dailyControls}>
                <TextInput
                  value={dailyNewCards}
                  accessibilityLabel={zh ? '每日新学数量' : 'Daily new items'}
                  editable={!saving}
                  onChangeText={(value) => setDailyDraft(value.replace(/[^\d]/g, '').slice(0, 3))}
                  keyboardType="number-pad"
                  style={styles.numberInput}
                />
                <TouchableOpacity disabled={saving || !validDailyGoal} onPress={() => void saveDailyNewCards()} style={[styles.saveButton, !validDailyGoal && styles.buttonDisabled]}>
                  <Text style={styles.saveButtonText}>{saving ? '…' : (locale === 'zh' ? '保存' : 'Save')}</Text>
                </TouchableOpacity>
              </View>
            </View>
            <SettingRow
              title={locale === 'zh' ? '新词顺序' : 'New word order'}
              detail={newWordOrder ? NEW_WORD_ORDER_LABELS[newWordOrder][locale] : undefined}
              onPress={() => setNewWordOrderOpen(true)}
            />
            <View style={styles.settingRow}>
              <View style={styles.dailyCopy}>
                <Text style={styles.settingTitle}>{locale === 'zh' ? '过滤非原神例句' : 'Filter non-Genshin examples'}</Text>
              </View>
              <View style={styles.segment}>
                {[false, true].map((value) => (
                  <TouchableOpacity
                    key={String(value)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: filterNonGenshinExamples === value }}
                    onPress={() => updateGenshinExampleFilter(value)}
                    style={[styles.segmentButton, filterNonGenshinExamples === value && styles.segmentButtonActive]}
                  >
                    <Text style={[styles.segmentText, filterNonGenshinExamples === value && styles.segmentTextActive]}>
                      {value ? (locale === 'zh' ? '开' : 'On') : (locale === 'zh' ? '关' : 'Off')}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
            <SettingRow
              title={locale === 'zh' ? '浏览词库' : 'Browse vocabulary'}
              onPress={() => router.push('/vocabulary?scope=selected')}
              last={!favoritesAccess}
            />
            {favoritesAccess ? (
              <SettingRow
                title={locale === 'zh' ? '收藏词库' : 'Favorite vocabulary'}
                onPress={() => router.push('/vocabulary?scope=favorites')}
                last
              />
            ) : null}
          </View>
          <Text style={styles.subsectionLabel}>{zh ? '卡片与例句' : 'CARDS & EXAMPLES'}</Text>
          <View style={styles.group}>
            <View style={styles.settingRow}>
              <View style={styles.dailyCopy}>
                <Text style={styles.settingTitle}>{locale === 'zh' ? '例句自动播放' : 'Autoplay examples'}</Text>
              </View>
              <View style={styles.segment}>
                {[false, true].map((value) => (
                  <TouchableOpacity key={String(value)} onPress={() => void updateExampleAudioAutoplay(value)} style={[styles.segmentButton, exampleAudioAutoplay === value && styles.segmentButtonActive]}>
                    <Text style={[styles.segmentText, exampleAudioAutoplay === value && styles.segmentTextActive]}>{value ? (locale === 'zh' ? '开' : 'On') : (locale === 'zh' ? '关' : 'Off')}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
            <View style={styles.settingRow}>
              <Text style={styles.settingTitle}>{locale === 'zh' ? '剧情中标记可学词' : 'Mark learnable words in quests'}</Text>
              <View style={styles.segment}>
                {[false, true].map((enabled) => (
                  <TouchableOpacity
                    key={String(enabled)}
                    disabled={!questStudyWordHighlightsReady || savingQuestStudyWordHighlights}
                    onPress={() => void updateQuestStudyWordHighlights(enabled)}
                    style={[styles.segmentButton, questStudyWordHighlights === enabled && styles.segmentButtonActive]}
                  >
                    <Text style={[styles.segmentText, questStudyWordHighlights === enabled && styles.segmentTextActive]}>
                      {enabled ? (locale === 'zh' ? '开' : 'On') : (locale === 'zh' ? '关' : 'Off')}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
            {questStudyWordHighlightsError ? <View style={styles.studyWordHighlightRecovery}>
              <Text style={styles.settingErrorText}>{locale === 'zh' ? questStudyWordHighlightsError : 'Could not read the saved setting. Restore the default to continue.'}</Text>
              <TouchableOpacity disabled={savingQuestStudyWordHighlights} onPress={() => void restoreQuestStudyWordHighlights()} style={styles.studyWordHighlightRecoveryButton}>
                <Text style={styles.studyWordHighlightRecoveryText}>{locale === 'zh' ? '恢复默认并开启' : 'Restore default and enable'}</Text>
              </TouchableOpacity>
            </View> : null}
            <View style={styles.settingRow}>
              <View style={styles.dailyCopy}>
                <Text style={styles.settingTitle}>{locale === 'zh' ? '单词笔记' : 'Word notes'}</Text>
                <Text style={styles.optionCaption}>
                  {locale === 'zh' ? '仅自己可见' : 'Notes stay private'}
                </Text>
              </View>
              <View style={styles.segment}>
                {[false, true].map((value) => (
                  <TouchableOpacity
                    key={String(value)}
                    disabled={saving}
                    onPress={() => { if (memoryNotesEnabled !== value) void updatePreferences({ memoryNotesEnabled: value }); }}
                    style={[styles.segmentButton, memoryNotesEnabled === value && styles.segmentButtonActive]}
                  >
                    <Text style={[styles.segmentText, memoryNotesEnabled === value && styles.segmentTextActive]}>
                      {value ? (locale === 'zh' ? '开' : 'On') : (locale === 'zh' ? '关' : 'Off')}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
            <View style={[styles.settingRow, styles.settingRowLast]}>
              <View style={styles.dailyCopy}>
                <Text style={styles.settingTitle}>{locale === 'zh' ? '牛津释义' : 'Oxford definitions'}</Text>
                <Text style={styles.optionCaption}>{locale === 'zh' ? '替换学习卡主释义' : 'Replaces the study card definition'}</Text>
              </View>
              <View style={styles.segment}>
                {[false, true].map((value) => (
                  <TouchableOpacity
                    key={String(value)}
                    disabled={savingOxfordDefinitions}
                    accessibilityRole="button"
                    accessibilityState={{ selected: oxfordDefinitionsEnabled === value }}
                    onPress={() => { if (oxfordDefinitionsEnabled !== value) void updateOxfordDefinitions(value); }}
                    style={[styles.segmentButton, oxfordDefinitionsEnabled === value && styles.segmentButtonActive]}
                  >
                    <Text style={[styles.segmentText, oxfordDefinitionsEnabled === value && styles.segmentTextActive]}>
                      {value ? (locale === 'zh' ? '开' : 'On') : (locale === 'zh' ? '关' : 'Off')}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          </View>
          <Text style={styles.subsectionLabel}>{locale === 'zh' ? '复习方式' : 'REVIEW'}</Text>
          <View style={styles.group}>
            <View style={styles.settingRow}>
              <View style={styles.dailyCopy}>
                <Text style={styles.settingTitle}>{locale === 'zh' ? '评分前显示答案' : 'Show answer before rating'}</Text>
              </View>
              <View style={styles.segment}>
                {(['after-answer', 'skip-answer'] as const).map((value) => (
                  <TouchableOpacity key={value} onPress={() => { setAnswerModeState(value); void setAnswerMode(value); }} style={[styles.segmentButton, answerMode === value && styles.segmentButtonActive]}>
                    <Text style={[styles.segmentText, answerMode === value && styles.segmentTextActive]}>{value === 'after-answer' ? (locale === 'zh' ? '先看答案' : 'Show') : (locale === 'zh' ? '跳过答案' : 'Skip')}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
            <View style={styles.settingRow}>
              <View style={styles.dailyCopy}>
                <Text style={styles.settingTitle}>{locale === 'zh' ? '评分按钮' : 'Rating buttons'}</Text>
              </View>
              <View style={styles.segment}>
                {(['four', 'two'] as const).map((value) => (
                  <TouchableOpacity key={value} onPress={() => { setDifficultyModeState(value); void setDifficultyMode(value); }} style={[styles.segmentButton, difficultyMode === value && styles.segmentButtonActive]}>
                    <Text style={[styles.segmentText, difficultyMode === value && styles.segmentTextActive]}>{value === 'four' ? (locale === 'zh' ? '四档' : '4') : (locale === 'zh' ? '二档' : '2')}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
            <View style={[styles.settingRow, styles.settingRowLast]}>
              <View style={styles.dailyCopy}>
                <Text style={styles.settingTitle}>{locale === 'zh' ? 'FSRS 智能排程' : 'FSRS scheduler'}</Text>
              </View>
              <View style={styles.segment}>
                {(['legacy', 'fsrs'] as const).map((value) => (
                  <TouchableOpacity
                    key={value}
                    disabled={saving}
                    onPress={() => void updatePreferences({ schedulerVersion: value })}
                    style={[styles.segmentButton, schedulerVersion === value && styles.segmentButtonActive]}
                  >
                    <Text style={[styles.segmentText, schedulerVersion === value && styles.segmentTextActive]}>{value === 'fsrs' ? 'FSRS' : (locale === 'zh' ? '现有' : 'Classic')}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          </View>
        </View>}

        <View style={styles.section}>
          <View style={styles.sectionHeading}>
            <Text style={styles.sectionTitle}>{zh ? '剧情与播放' : 'Story & playback'}</Text>
          </View>
          <View style={styles.group}>
            {favoritesAccess && <SettingRow
              title={zh ? '收藏句子' : 'Saved sentences'}
              onPress={() => router.push('/saved-sentences')}
            />}
            <SettingRow
              title={zh ? '播放历史' : 'Playback history'}
              onPress={() => router.push({ pathname: '/history', params: { locale } })}
              last
            />
          </View>
          <View style={styles.group}>
            <View style={styles.settingRow}>
              <Text style={styles.settingTitle}>{locale === 'zh' ? '剧情语音' : 'Dialogue voice'}</Text>
              <View style={styles.segment}>
                {VOICE_LANGUAGE_OPTIONS.map(({ code: item, label }) => (
                  <TouchableOpacity
                    key={item}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: voiceLanguage === item }}
                    disabled={saving}
                    onPress={() => void updateVoiceLanguage(item)}
                    style={[styles.segmentButton, voiceLanguage === item && styles.segmentButtonActive]}
                  >
                    <Text style={[styles.segmentText, voiceLanguage === item && styles.segmentTextActive]}>{label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
            <SettingRow
              title={locale === 'zh' ? '自动播放定时关闭' : 'Autoplay sleep timer'}
              detail={autoplaySleepTimer.expired
                ? (locale === 'zh' ? '本轮已结束' : 'Ended for this session')
                : autoplaySleepTimer.endsAt !== null
                ? `${locale === 'zh' ? '计时中 · ' : 'Active · '}${Math.max(0, Math.ceil((autoplaySleepTimer.endsAt - Date.now()) / 60_000))}${locale === 'zh' ? ' 分钟' : ' min left'}`
                : autoplaySleepTimer.durationMinutes === 0
                  ? (locale === 'zh' ? '关闭' : 'Off')
                  : `${autoplaySleepTimer.durationMinutes}${locale === 'zh' ? ' 分钟' : ' min'}`}
              onPress={() => {
                if (!autoplaySleepTimerOpen && autoplaySleepTimer.durationMinutes > 0) setCustomSleepMinutes(String(autoplaySleepTimer.durationMinutes));
                setAutoplaySleepTimerOpen(!autoplaySleepTimerOpen);
              }}
            />
            {autoplaySleepTimerOpen && <View style={styles.optionList}>
              <View style={styles.sleepTimerOptions}>
                {[0, 15, 30, 45, 60].map((minutes) => {
                  const active = autoplaySleepTimer.durationMinutes === minutes;
                  return <TouchableOpacity
                    key={minutes}
                    onPress={() => void chooseAutoplaySleepDuration(minutes)}
                    style={[styles.sleepTimerOption, active && styles.segmentButtonActive]}
                  >
                    <Text style={[styles.optionText, active && styles.optionTextActive]}>{minutes === 0 ? (locale === 'zh' ? '关闭' : 'Off') : `${minutes}${locale === 'zh' ? ' 分钟' : ' min'}`}</Text>
                  </TouchableOpacity>;
                })}
              </View>
              <View style={styles.sleepTimerCustomRow}>
                <TextInput
                  value={customSleepMinutes}
                  onChangeText={setCustomSleepMinutes}
                  keyboardType="number-pad"
                  maxLength={3}
                  placeholder={locale === 'zh' ? '自定义分钟' : 'Custom minutes'}
                  placeholderTextColor={colors.mutedForeground}
                  style={styles.sleepTimerInput}
                />
                <TouchableOpacity onPress={() => {
                  if (!/^[1-9]\d*$/.test(customSleepMinutes) || Number(customSleepMinutes) > 180) {
                    setAutoplaySleepTimerError(locale === 'zh' ? '请输入 1 到 180 之间的整数分钟。' : 'Enter a whole number from 1 to 180 minutes.');
                    return;
                  }
                  void chooseAutoplaySleepDuration(Number(customSleepMinutes));
                }} style={styles.sleepTimerCustomButton}>
                  <Text style={styles.sleepTimerCustomButtonText}>{locale === 'zh' ? '设置' : 'Set'}</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.sleepTimerHint}>{locale === 'zh' ? '1–180 分钟，自动播放开始后计时，后台和锁屏时继续。' : 'The 1–180 minute timer starts with autoplay and runs in the background.'}</Text>
              {!!autoplaySleepTimerError && <Text style={styles.sleepTimerError}>{autoplaySleepTimerError}</Text>}
            </View>}
            <SettingRow
              title={locale === 'zh' ? '剧情字体' : 'Dialogue text size'}
              detail={questReaderFontSize === DEFAULT_QUEST_READER_FONT_SIZE
                ? (locale === 'zh' ? '标准' : 'Default')
                : `${questReaderFontSize}px`}
              onPress={() => setFontSizeOpen((value) => !value)}
              last
            />
            {fontSizeOpen && <View style={styles.optionList}>
              {QUEST_READER_FONT_SIZES.map((fontSize) => {
                const active = questReaderFontSize === fontSize;
                const sizeLabel = fontSize === DEFAULT_QUEST_READER_FONT_SIZE
                  ? (locale === 'zh' ? '标准（当前大小）' : 'Default')
                  : fontSize < DEFAULT_QUEST_READER_FONT_SIZE
                    ? (locale === 'zh' ? '小一号' : 'One step smaller')
                    : (locale === 'zh' ? `大${fontSize - DEFAULT_QUEST_READER_FONT_SIZE}号` : `${fontSize - DEFAULT_QUEST_READER_FONT_SIZE} step${fontSize - DEFAULT_QUEST_READER_FONT_SIZE > 1 ? 's' : ''} larger`);
                return <TouchableOpacity
                  key={fontSize}
                  onPress={() => {
                    setQuestReaderFontSize(fontSize);
                    void saveQuestReaderFontSize(fontSize);
                    setFontSizeOpen(false);
                  }}
                  style={styles.optionRow}
                >
                  <View style={styles.optionTextWrap}>
                    <Text style={[styles.optionText, active && styles.optionTextActive]}>{sizeLabel}</Text>
                    <Text style={[styles.optionCaption, { fontSize }]}>{locale === 'zh' ? '剧情正文示例文字' : 'Dialogue text preview'}</Text>
                  </View>
                  {active && <Text style={styles.check}>✓</Text>}
                </TouchableOpacity>;
              })}
            </View>}
          </View>
        </View>

        <View style={styles.section}>
          <View style={styles.sectionHeading}>
            <Text style={styles.sectionTitle}>{zh ? '帮助与关于' : 'Help & about'}</Text>
          </View>
          <View style={styles.group}>
            <SettingRow
              title={zh ? '使用帮助' : 'Help'}
              onPress={() => router.push({ pathname: '/help', params: { locale } })}
            />
            {desktop ? <SettingRow
              title={zh ? '键盘快捷键' : 'Keyboard shortcuts'}
              onPress={() => router.push({ pathname: '/keyboard-shortcuts', params: { locale } })}
            /> : null}
            <SettingRow
              title={locale === 'zh' ? '用户协议' : 'User Agreement'}
              onPress={() => router.push({ pathname: '/legal', params: { document: 'terms', locale } })}
            />
            <SettingRow
              title={locale === 'zh' ? '隐私政策' : 'Privacy Policy'}
              onPress={() => router.push({ pathname: '/legal', params: { document: 'privacy', locale } })}
            />
            {!isLocalWebDemo && <SettingRow
              title={locale === 'zh' ? '交流反馈' : 'Community & feedback'}
              detail={locale === 'zh' ? 'QQ群 1107201195' : 'QQ group 1107201195'}
              onPress={() => setShowFeedback(true)}
            />}
            {!isWebPlatform && <SettingRow
              title={checking ? (locale === 'zh' ? '正在检查更新…' : 'Checking…') : (locale === 'zh' ? '检查更新' : 'Check for updates')}
              detail={updateDetail}
              onPress={versionAction}
            />}
            {isWebPlatform && (
              <View style={[styles.webBuildNumberRow, styles.settingRowLast]}>
                <View style={styles.webBuildNumberHeader}>
                  <Text style={styles.settingTitle}>{locale === 'zh' ? 'Web 构建版' : 'Web build'}</Text>
                  <Text selectable style={styles.webBuildNumberValue}>{webVersionLabel}</Text>
                </View>
                <Text style={styles.webBuildNumberNote}>
                  {locale === 'zh'
                    ? '原语单词也上架了 iOS、鸿蒙和应用宝，移动端可能有更佳体验。'
                    : '原语单词 is also available on iOS, HarmonyOS, and Tencent App Store. The mobile app may offer a better experience.'}{' '}
                  <Link
                    href="https://www.2langs.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    accessibilityLabel={locale === 'zh' ? '访问官网（在新标签页打开）' : 'Visit website (opens in a new tab)'}
                    numberOfLines={1}
                    style={styles.webSiteLink}
                  >
                    {locale === 'zh' ? '访问官网 ↗' : 'Visit website ↗'}
                  </Link>
                </Text>
              </View>
            )}
          </View>
        </View>

        <Text style={styles.copyrightNotice}>
          {locale === 'zh'
            ? '《原神》及相关角色、素材、文本等知识产权归米哈游及相关权利人所有。本应用为玩家制作的非官方学习工具，与米哈游 / HoYoverse 无关联。'
            : 'Genshin Impact and its characters, assets, text, and related intellectual property belong to miHoYo and their respective rights holders. This is an unofficial study tool made by a player and is not affiliated with miHoYo / HoYoverse.'}
        </Text>
      </ScrollView>
      {wordStudyEnabled && <Modal visible={newWordOrderOpen} transparent animationType="slide" onRequestClose={() => setNewWordOrderOpen(false)}>
        <SelectionSheet title={locale === 'zh' ? '新词顺序' : 'New word order'} onClose={() => setNewWordOrderOpen(false)}>
          <Text style={styles.levelPickerSubtitle}>{locale === 'zh'
            ? '适用于尚未学习的单词，收藏词仍优先。'
            : 'Applies to unstarted words. Favorites still come first.'}</Text>
          {NEW_WORD_ORDERS.map(order => (
            <SelectionOption key={order} title={NEW_WORD_ORDER_LABELS[order][locale]}
              detail={order === 'frequency' ? (locale === 'zh' ? '按 COCA 词频排名' : 'By COCA frequency rank') : undefined}
              selected={order === newWordOrder} onPress={() => void chooseNewWordOrder(order)} />
          ))}
        </SelectionSheet>
      </Modal>}
      {showLevelPicker && <Modal visible transparent animationType="slide" onRequestClose={closeLevelPicker}>
        <View style={styles.levelPickerBackdrop}>
          <View style={[styles.levelPickerSheet, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}>
            <View style={styles.sheetHandle} />
            <View style={styles.levelPickerHeader}>
              <View style={styles.levelPickerHeadingCopy}>
                <Text style={styles.levelPickerEyebrow}>{locale === 'zh' ? '学习计划' : 'YOUR STUDY PLAN'}</Text>
                <Text style={styles.levelPickerTitle}>{locale === 'zh' ? '选择学习范围' : 'Choose study levels'}</Text>
                <Text style={styles.levelPickerSubtitle}>
                  {zh ? '单词和原神词组共用学习队列，词组的新学数量单独计算。' : 'Words and Genshin phrases share a queue. Phrases have a separate daily goal.'}
                </Text>
              </View>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={locale === 'zh' ? '关闭学习范围选择' : 'Close study level selection'}
                disabled={saving}
                onPress={closeLevelPicker}
                style={styles.levelPickerClose}
              >
                <Ionicons name="close" size={21} color={colors.mutedForeground} />
              </TouchableOpacity>
            </View>

            <View style={styles.levelSummaryCard}>
              <View style={styles.levelSummaryIcon}>
                <Ionicons name="library-outline" size={21} color={colors.primary} />
              </View>
              <View style={styles.levelSummaryCopy}>
                <Text style={styles.levelSummaryTitle}>
                  {locale === 'zh' ? `已选择 ${levelDraft.length} 个级别` : `${levelDraft.length} levels selected`}
                </Text>
                <Text numberOfLines={1} style={styles.levelSummaryLabels}>
                  {levelDraft.map((level) => STUDY_LEVEL_LABELS[level][locale]).slice(0, 3).join(' · ')}{levelDraft.length > 3 ? ` +${levelDraft.length - 3}` : ''}
                </Text>
              </View>
              <View style={styles.levelSummaryCount}>
                <Text style={styles.levelSummaryNumber}>{(
                  wordLevelsFromStudyLevels(levelDraft).reduce((total, level) => total + (visibleWordLevelCounts[level] ?? 0), 0)
                  + (levelDraft.includes(PHRASE_LEVEL_ONE) ? phraseOneCount : 0)
                  + (levelDraft.includes(PHRASE_LEVEL_TWO) ? phraseTwoCount : 0)
                ).toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US')}</Text>
                <Text style={styles.levelSummaryCountLabel}>{locale === 'zh' ? '个学习条目' : 'items'}</Text>
              </View>
            </View>

            <ScrollView style={styles.levelPickerScroll} contentContainerStyle={styles.levelPickerContent} showsVerticalScrollIndicator={false}>
              <Text style={styles.levelGridTitle}>{locale === 'zh' ? '可选级别' : 'AVAILABLE LEVELS'}</Text>
              <View style={styles.levelGrid}>
                {STUDY_LEVELS.map((level) => {
                  const selected = levelDraft.includes(level);
                  return (
                    <TouchableOpacity
                      key={level}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: selected, disabled: saving }}
                      disabled={saving}
                      onPress={() => {
                        const next = selected
                          ? levelDraft.filter((item) => item !== level)
                          : [...levelDraft, level];
                        if (!next.length) return;
                        setLevelDraft(next);
                      }}
                      style={[styles.levelTile, selected && styles.levelTileSelected, saving && styles.levelTileDisabled]}
                    >
                      <View style={styles.levelTileTop}>
                        <Text style={[styles.levelTileName, selected && styles.levelTileNameSelected]}>
                          {STUDY_LEVEL_LABELS[level][locale]}
                        </Text>
                        <View style={[styles.levelCheck, selected && styles.levelCheckSelected]}>
                          {selected ? <Ionicons name="checkmark" size={14} color={colors.primaryForeground} /> : null}
                        </View>
                      </View>
                      <Text style={[styles.levelTileCount, selected && styles.levelTileCountSelected]}>
                        {level === PHRASE_LEVEL_ONE
                          ? `${phraseOneCount.toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US')} ${locale === 'zh' ? '个词组' : 'phrases'}`
                          : level === PHRASE_LEVEL_TWO
                            ? `${phraseTwoCount.toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US')} ${locale === 'zh' ? '个词组' : 'phrases'}`
                            : `${(visibleWordLevelCounts[level] ?? 0).toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US')} ${locale === 'zh' ? '个词条' : 'words'}`}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

            </ScrollView>

            {!!preferenceError && <Text accessibilityRole="alert" style={styles.settingErrorText}>{preferenceError}</Text>}
            <View style={styles.levelPickerFooter}>
              <Text style={styles.levelPickerFootnote}>{locale === 'zh' ? '点完成保存，关闭则放弃修改' : 'Tap Done to save. Close to discard changes.'}</Text>
              <TouchableOpacity disabled={saving} onPress={() => void confirmLevelPicker()} style={[styles.levelPickerDone, saving && styles.levelTileDisabled]}>
                <Text style={styles.levelPickerDoneText}>{saving ? (locale === 'zh' ? '保存中…' : 'Saving…') : (locale === 'zh' ? '完成' : 'Done')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>}
      <AppBottomNav active="settings" />
      <AccountMenu visible={accountOpen} inPage={accountMenuInPage} onClose={closeAccountMenu}>
        <View style={styles.modalBackdrop}>
          <View style={styles.accountDialog}>
            <Text style={styles.nameDialogTitle}>{locale === 'zh' ? '账户管理' : 'Account'}</Text>
            <Text numberOfLines={1} style={styles.accountEmail}>{user?.phone || user?.email || ''}</Text>
            <View style={styles.accountActions}>
              <View style={styles.group}>
                <SettingRow title={locale === 'zh' ? '修改昵称' : 'Edit nickname'} onPress={openNameEditor} />
                {!isLocalWebDemo && <SettingRow title={locale === 'zh' ? '修改密码' : 'Change password'} onPress={beginPasswordChange} />}
                {!isLocalWebDemo && <SettingRow
                  title={locale === 'zh' ? '通知与公告' : 'Notifications'}
                  detail={announcementState.unreadCount > 0 ? String(announcementState.unreadCount) : undefined}
                  onPress={openNotifications}
                  last
                />}
              </View>
              <View style={styles.group}>
                <SettingRow title={signingOut ? (locale === 'zh' ? '正在退出…' : 'Signing out…') : (locale === 'zh' ? '退出登录' : 'Sign out')}
                  onPress={signingOut ? undefined : signOut} destructive={!isLocalWebDemo} last={isLocalWebDemo} />
                {!isLocalWebDemo && <SettingRow title={locale === 'zh' ? '删除账号' : 'Delete account'} onPress={beginAccountDeletion} destructive last />}
              </View>
            </View>
            {signOutError && <Text accessibilityRole="alert" style={styles.settingErrorText}>{signOutError}</Text>}
            <TouchableOpacity onPress={closeAccountMenu} style={styles.accountCloseButton}>
              <Text style={styles.nameCancelText}>{locale === 'zh' ? '取消' : 'Cancel'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </AccountMenu>
      <Modal visible={editingName} transparent animationType="fade" onRequestClose={() => setEditingName(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.nameDialog}>
            <Text style={styles.nameDialogTitle}>{locale === 'zh' ? '修改昵称' : 'Edit nickname'}</Text>
            <TextInput
              autoFocus
              value={nameDraft}
              onChangeText={(value) => setNameDraft(value.slice(0, 40))}
              maxLength={40}
              placeholder={locale === 'zh' ? '请输入昵称' : 'Enter a nickname'}
              placeholderTextColor={colors.mutedForeground}
              returnKeyType="done"
              onSubmitEditing={() => void saveName()}
              style={styles.nameInput}
            />
            <View style={styles.nameDialogActions}>
              <TouchableOpacity disabled={nameSaving} onPress={() => setEditingName(false)} style={styles.nameCancelButton}>
                <Text style={styles.nameCancelText}>{locale === 'zh' ? '取消' : 'Cancel'}</Text>
              </TouchableOpacity>
              <TouchableOpacity disabled={nameSaving} onPress={() => void saveName()} style={styles.nameSaveButton}>
                <Text style={styles.nameSaveText}>{nameSaving ? '…' : (locale === 'zh' ? '保存' : 'Save')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      <Modal
        visible={passwordDialogOpen}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!changingPassword) setPasswordDialogOpen(false); }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.nameDialog}>
            <Text style={styles.nameDialogTitle}>{locale === 'zh' ? '修改密码' : 'Change password'}</Text>
            <TextInput
              autoFocus
              value={currentPassword}
              editable={!changingPassword}
              onChangeText={setCurrentPassword}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="current-password"
              maxLength={128}
              placeholder={locale === 'zh' ? '当前密码' : 'Current password'}
              placeholderTextColor={colors.mutedForeground}
              returnKeyType="next"
              style={styles.nameInput}
            />
            <TextInput
              value={newPassword}
              editable={!changingPassword}
              onChangeText={setNewPassword}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="new-password"
              maxLength={128}
              placeholder={locale === 'zh' ? '新密码（8–128 位）' : 'New password (8–128 characters)'}
              placeholderTextColor={colors.mutedForeground}
              returnKeyType="next"
              style={styles.nameInput}
            />
            <TextInput
              value={confirmNewPassword}
              editable={!changingPassword}
              onChangeText={setConfirmNewPassword}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="new-password"
              maxLength={128}
              placeholder={locale === 'zh' ? '确认新密码' : 'Confirm new password'}
              placeholderTextColor={colors.mutedForeground}
              returnKeyType="done"
              onSubmitEditing={submitPasswordChange}
              style={styles.nameInput}
            />
            <View style={styles.nameDialogActions}>
              <TouchableOpacity disabled={changingPassword} onPress={() => setPasswordDialogOpen(false)} style={styles.nameCancelButton}>
                <Text style={styles.nameCancelText}>{locale === 'zh' ? '取消' : 'Cancel'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={changingPassword}
                onPress={submitPasswordChange}
                style={[styles.nameSaveButton, changingPassword && styles.buttonDisabled]}
              >
                <Text style={styles.nameSaveText}>{changingPassword ? '…' : (locale === 'zh' ? '更新密码' : 'Update password')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      <Modal
        visible={deleteDialogOpen}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!deletingAccount) setDeleteDialogOpen(false); }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.nameDialog}>
            <Text style={styles.deleteDialogTitle}>{locale === 'zh' ? '删除账号？' : 'Delete account?'}</Text>
            <Text style={styles.deleteWarning}>
              {locale === 'zh'
                ? '这是第一次确认。删除后，账号及云端学习记录将无法恢复。请输入当前密码继续。'
                : 'This is the first confirmation. Your account and cloud learning records cannot be recovered. Enter your current password to continue.'}
            </Text>
            <TextInput
              autoFocus
              value={deletePassword}
              editable={!deletingAccount}
              onChangeText={setDeletePassword}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={128}
              placeholder={locale === 'zh' ? '当前密码' : 'Current password'}
              placeholderTextColor={colors.mutedForeground}
              returnKeyType="done"
              onSubmitEditing={confirmAccountDeletion}
              style={styles.nameInput}
            />
            <View style={styles.nameDialogActions}>
              <TouchableOpacity disabled={deletingAccount} onPress={() => setDeleteDialogOpen(false)} style={styles.nameCancelButton}>
                <Text style={styles.nameCancelText}>{locale === 'zh' ? '取消' : 'Cancel'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={deletingAccount || !deletePassword}
                onPress={confirmAccountDeletion}
                style={[styles.deleteButton, (deletingAccount || !deletePassword) && styles.buttonDisabled]}
              >
                <Text style={styles.deleteButtonText}>{deletingAccount ? (locale === 'zh' ? '正在删除…' : 'Deleting…') : (locale === 'zh' ? '继续删除' : 'Continue')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      <FeedbackModal visible={showFeedback} locale={locale} onClose={() => setShowFeedback(false)} />
    </View>
  );
}

function AccountMenu({ visible, inPage, onClose, children }: {
  visible: boolean;
  inPage: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  if (inPage) {
    // Keep the overlay in the route's own view so it goes away with the route.
    return visible ? (
      <View style={StyleSheet.absoluteFill} accessibilityViewIsModal onAccessibilityEscape={onClose}>
        {children}
      </View>
    ) : null;
  }
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>{children}</Modal>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, paddingBottom: spacing['2xl'], gap: layoutSpacing.section },
  contentTablet: { width: '100%', maxWidth: 900, alignSelf: 'center', paddingHorizontal: spacing['3xl'], paddingTop: spacing.xl },
  copyrightNotice: { marginTop: spacing.xs, paddingHorizontal: spacing.sm, color: colors.mutedForeground, fontSize: typography.sizes.xs, lineHeight: 18, textAlign: 'left' },
  section: { gap: layoutSpacing.group },
  pageHeading: { gap: spacing.xs, paddingTop: spacing.sm },
  pageTitle: { color: colors.foreground, fontSize: typography.sizes['3xl'], lineHeight: 36, fontWeight: typography.weights.bold, letterSpacing: -0.5 },
  pageSubtitle: { color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 20 },
  profileCard: { minHeight: 104, flexDirection: 'row', alignItems: 'center', padding: spacing.lg, borderRadius: surfaceRadius.emphasis, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, ...shadows.sm },
  avatar: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.primarySoft },
  avatarText: { color: colors.primary, fontSize: typography.sizes['2xl'], fontWeight: typography.weights.bold },
  profileText: { flex: 1, marginLeft: spacing.md },
  profileName: { minWidth: 0, flexShrink: 1, color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: typography.weights.bold },
  profileEmail: { minWidth: 0, flexShrink: 1, marginTop: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.sm },
  profileCardAction: { marginLeft: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  profileManage: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, borderRadius: borderRadius.full, backgroundColor: colors.primarySoft },
  profileManageText: { color: colors.primary, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  notificationDot: { width: 7, height: 7, borderRadius: borderRadius.full, backgroundColor: colors.error },
  sectionHeading: { gap: 3, marginBottom: spacing.xs },
  sectionTitle: { color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: typography.weights.bold },
  subsectionLabel: { marginLeft: spacing.xs, marginTop: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold, letterSpacing: 0.5 },
  group: { overflow: 'hidden', borderRadius: surfaceRadius.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, ...shadows.sm },
  preferenceRow: { paddingVertical: spacing.sm, gap: spacing.sm },
  settingRow: { minHeight: 58, gap: spacing.xs, paddingHorizontal: spacing.lg, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: colors.border },
  webBuildNumberRow: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: spacing.xs, borderBottomWidth: 1, borderBottomColor: colors.border },
  webBuildNumberHeader: { minHeight: 34, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  webBuildNumberValue: { color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 20, letterSpacing: 0.2 },
  webBuildNumberNote: { color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 21 },
  webSiteLink: { color: colors.primary, fontWeight: typography.weights.semibold },
  settingRowLast: { borderBottomWidth: 0 },
  settingTitle: { flexShrink: 1, color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.medium },
  studyWordHighlightRecovery: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, gap: spacing.xs },
  settingErrorText: { color: colors.error, fontSize: typography.sizes.xs, lineHeight: 18 },
  studyWordHighlightRecoveryButton: { alignSelf: 'flex-start', minHeight: 36, justifyContent: 'center', paddingHorizontal: spacing.sm, borderRadius: borderRadius.md, backgroundColor: colors.primarySoft },
  studyWordHighlightRecoveryText: { color: colors.primaryDark, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  settingValueWrap: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  settingDetail: { textAlign: 'right', maxWidth: 160, flexShrink: 1, color: colors.mutedForeground, fontSize: typography.sizes.sm },
  destructiveText: { color: colors.error },
  optionList: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  optionRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  optionText: { color: colors.mutedForeground, fontSize: typography.sizes.sm },
  optionTextActive: { color: colors.primary, fontWeight: typography.weights.semibold },
  sleepTimerOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  sleepTimerOption: { minHeight: 38, paddingHorizontal: spacing.sm, borderRadius: borderRadius.md, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  sleepTimerCustomRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  sleepTimerInput: { flex: 1, minHeight: 42, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.md, color: colors.foreground, fontSize: typography.sizes.sm },
  sleepTimerCustomButton: { minWidth: 68, minHeight: 42, borderRadius: borderRadius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  sleepTimerCustomButtonText: { color: colors.primaryForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  sleepTimerHint: { marginTop: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.xs },
  sleepTimerError: { marginTop: spacing.xs, color: colors.error, fontSize: typography.sizes.xs },
  optionTextWrap: { flex: 1 },
  optionCaption: { marginTop: 3, lineHeight: 17, color: colors.mutedForeground, fontSize: typography.sizes.xs },
  check: { color: colors.primary, fontSize: typography.sizes.lg, fontWeight: typography.weights.bold },
  dailyCopy: { flex: 1, paddingRight: spacing.sm },
  dailyControls: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  numberInput: { width: 58, borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.md, paddingHorizontal: spacing.sm, paddingVertical: 7, color: colors.foreground, textAlign: 'center' },
  saveButton: { minWidth: 50, alignItems: 'center', borderRadius: borderRadius.md, backgroundColor: colors.primary, paddingHorizontal: spacing.sm, paddingVertical: 8 },
  saveButtonText: { color: colors.primaryForeground, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  ...createSegmentedControlStyles(colors),
  levelPickerBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15, 23, 42, 0.48)' },
  levelPickerSheet: { width: '100%', maxWidth: 560, maxHeight: '92%', alignSelf: 'center', paddingHorizontal: spacing.lg, paddingTop: spacing.sm, borderTopLeftRadius: surfaceRadius.sheet, borderTopRightRadius: surfaceRadius.sheet, backgroundColor: colors.surface, ...shadows.lg },
  sheetHandle: { width: 38, height: 4, alignSelf: 'center', marginBottom: spacing.md, borderRadius: borderRadius.full, backgroundColor: colors.border },
  levelPickerHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.md },
  levelPickerHeadingCopy: { flex: 1 },
  levelPickerEyebrow: { color: colors.primary, fontSize: typography.sizes.xs, fontWeight: typography.weights.bold, letterSpacing: 1 },
  levelPickerTitle: { marginTop: spacing.xs, color: colors.foreground, fontSize: typography.sizes['2xl'], lineHeight: 30, fontWeight: typography.weights.bold },
  levelPickerSubtitle: { marginTop: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 20 },
  levelPickerClose: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  levelSummaryCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.lg, padding: spacing.md, borderRadius: borderRadius.lg, backgroundColor: colors.muted },
  levelSummaryIcon: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.md, backgroundColor: colors.primarySoft },
  levelSummaryCopy: { flex: 1, minWidth: 0 },
  levelSummaryTitle: { color: colors.foreground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  levelSummaryLabels: { marginTop: 3, color: colors.mutedForeground, fontSize: typography.sizes.xs },
  levelSummaryCount: { alignItems: 'flex-end' },
  levelSummaryNumber: { color: colors.primary, fontSize: typography.sizes.lg, fontWeight: typography.weights.bold },
  levelSummaryCountLabel: { marginTop: 1, color: colors.mutedForeground, fontSize: 10 },
  levelPickerScroll: { flexShrink: 1, marginTop: spacing.lg },
  levelPickerContent: { paddingBottom: spacing.md, gap: spacing.md },
  levelGridTitle: { color: colors.mutedForeground, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold, letterSpacing: 0.5 },
  levelGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: spacing.sm },
  levelTile: { width: '48.5%', minHeight: 84, justifyContent: 'space-between', padding: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.lg, backgroundColor: colors.background },
  levelTileSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  levelTileDisabled: { opacity: 0.65 },
  levelTileTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  levelTileName: { flex: 1, flexWrap: 'wrap', color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.semibold },
  levelTileNameSelected: { color: colors.primary },
  levelCheck: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.full, backgroundColor: colors.surface },
  levelCheckSelected: { borderColor: colors.primary, backgroundColor: colors.primary },
  levelTileCount: { marginTop: spacing.sm, color: colors.mutedForeground, fontSize: typography.sizes.xs },
  levelTileCountSelected: { color: colors.primary },
  levelPickerFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  levelPickerFootnote: { flex: 1, color: colors.mutedForeground, fontSize: typography.sizes.xs },
  levelPickerDone: { minWidth: 112, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.md, backgroundColor: colors.primary },
  levelPickerDoneText: { color: colors.primaryForeground, fontSize: typography.sizes.base, fontWeight: typography.weights.semibold },
  modalBackdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, backgroundColor: 'rgba(15, 23, 42, 0.45)' },
  nameDialog: { width: '100%', maxWidth: 420, padding: spacing.xl, borderRadius: borderRadius.xl, backgroundColor: colors.surface, ...shadows.lg },
  accountDialog: { width: '100%', maxWidth: 420, padding: spacing.xl, borderRadius: borderRadius.xl, backgroundColor: colors.background, ...shadows.lg },
  accountEmail: { marginTop: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.sm },
  accountActions: { marginTop: spacing.lg, gap: spacing.md },
  accountCloseButton: { marginTop: spacing.md, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  nameDialogTitle: { color: colors.foreground, fontSize: typography.sizes.xl, fontWeight: typography.weights.bold },
  nameInput: { marginTop: spacing.lg, height: 48, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.md, color: colors.foreground, fontSize: typography.sizes.base },
  nameDialogActions: { marginTop: spacing.lg, flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm },
  nameCancelButton: { minWidth: 72, alignItems: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  nameCancelText: { color: colors.mutedForeground, fontWeight: typography.weights.semibold },
  nameSaveButton: { minWidth: 72, alignItems: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: borderRadius.md, backgroundColor: colors.primary },
  nameSaveText: { color: colors.primaryForeground, fontWeight: typography.weights.semibold },
  deleteDialogTitle: { color: colors.error, fontSize: typography.sizes.xl, fontWeight: typography.weights.bold },
  deleteWarning: { marginTop: spacing.sm, color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 21 },
  deleteButton: { minWidth: 96, alignItems: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: borderRadius.md, backgroundColor: colors.error },
  deleteButtonText: { color: '#fff', fontWeight: typography.weights.semibold },
  buttonDisabled: { opacity: 0.45 },
});
