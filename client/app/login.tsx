import { useThemeStyles, useAppTheme } from '../components/AppThemeProvider';
import { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Keyboard, KeyboardAvoidingView, Platform, Animated, ScrollView, Image, useWindowDimensions } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import appIcon from '../assets/icon.png';
import { signIn, register, resetPassword, sendPasswordResetCode, sendRegistrationCode, setStoredUser, setToken } from '../lib/api';
import { getTranslation, defaultLocale } from '../lib/i18n';
import { publicClientConfig } from '../lib/public-client-config';
import { readSharedSentenceParams, sharedSentenceParams, sharedSentenceReaderHref, SHARED_SENTENCE_PATH } from '../lib/shared-sentence';
import { validateWebQuestLoginReturn } from '../lib/web-quest-link';
import { readSentencePresentation } from '../lib/sentence-presentation';
import { spacing, borderRadius, typography, animations, type ThemePalette } from '../theme';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^1[3-9]\d{9}$/;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

function t(key: string, params?: Record<string, string | number>) {
  return getTranslation(defaultLocale, key, params);
}

export default function Login() {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();

  const router = useRouter();
  const { kind, source, lang, shareAction, questReturn } = useLocalSearchParams<{ kind?: string; source?: string; lang?: string; shareAction?: string; questReturn?: string }>();
  const returnPresentation = readSentencePresentation(lang) ?? undefined;
  const returnSentence = Platform.OS === 'web' ? readSharedSentenceParams(kind, source) : null;
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const availableHeight = windowHeight - insets.top - insets.bottom;
  const compactLayout = availableHeight < 840;
  const tightLayout = availableHeight < 620;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [verificationChannel, setVerificationChannel] = useState<'email' | 'sms'>('email');
  const [verificationPhone, setVerificationPhone] = useState('');
  const [accountType, setAccountType] = useState<'email' | 'phone'>('email');
  const [isSignUp, setIsSignUp] = useState(false);
  const [isResetPassword, setIsResetPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [codeCooldown, setCodeCooldown] = useState(0);
  const [smsEnabled, setSmsEnabled] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pressedField, setPressedField] = useState<string | null>(null);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const scrollOffsetRef = useRef(0);
  const passwordTooShort = (isSignUp || isResetPassword) && password.length > 0 && password.length < MIN_PASSWORD_LENGTH;

  const scrollToFocusedInput = () => {
    // The keyboard-driven focus/scroll APIs below are native-only. On Web the
    // browser manages input scrolling, and React Native Web does not implement
    // TextInput.State.currentlyFocusedInput().
    if (Platform.OS === 'web') return;
    const focusedInput = TextInput.State.currentlyFocusedInput();
    const scrollView = scrollRef.current;
    if (!Keyboard.isVisible() || !focusedInput || !scrollView) return;
    scrollView.getNativeScrollRef()?.measureInWindow((_x, viewportY, _width, viewportHeight) => {
      focusedInput.measureInWindow((_inputX, inputY, _inputWidth, inputHeight) => {
        if (!Keyboard.isVisible() || TextInput.State.currentlyFocusedInput() !== focusedInput) return;
        const visibleBottom = Math.min(viewportY + viewportHeight, Keyboard.metrics()?.screenY ?? viewportY + viewportHeight) - spacing.md;
        const visibleTop = viewportY + spacing.sm;
        const delta = inputY + inputHeight > visibleBottom
          ? inputY + inputHeight - visibleBottom
          : inputY < visibleTop ? inputY - visibleTop : 0;
        if (delta !== 0) scrollView.scrollTo({ y: Math.max(0, scrollOffsetRef.current + delta), animated: true });
      });
    });
  };

  const handleFieldFocus = (field: string) => {
    setPressedField(field);
    requestAnimationFrame(scrollToFocusedInput);
  };

  const dismissFormKeyboard = () => {
    Keyboard.dismiss();
    setPressedField(null);
  };

  const handleViewportLayout = () => {
    if (Keyboard.isVisible()) requestAnimationFrame(scrollToFocusedInput);
    else {
      scrollOffsetRef.current = 0;
      scrollRef.current?.scrollTo({ y: 0, animated: false });
    }
  };

  // Animation values
  const [buttonScale] = useState(() => new Animated.Value(1));

  const animateButton = (pressed: boolean) => {
    Animated.timing(buttonScale, {
      toValue: pressed ? 0.98 : 1,
      duration: animations.fast,
      useNativeDriver: true,
    }).start();
  };

  useEffect(() => {
    if (codeCooldown <= 0) return;
    const timer = setInterval(() => setCodeCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => clearInterval(timer);
  }, [codeCooldown]);

  const handleSendCode = async () => {
    if (!acceptedTerms) {
      setError('发送验证码前，请先阅读并勾选同意《用户协议》和《隐私政策》');
      return;
    }
    const normalizedEmail = email.trim();
    if (accountType === 'email' && !EMAIL_PATTERN.test(normalizedEmail)) {
      setError('请先输入有效的邮箱地址');
      return;
    }
    const normalizedAccountPhone = normalizedEmail.replace(/[\s-]/g, '').replace(/^\+86/, '');
    const normalizedPhone = verificationPhone.trim().replace(/[\s-]/g, '').replace(/^\+86/, '');
    if (accountType === 'phone' && !PHONE_PATTERN.test(normalizedAccountPhone)) {
      setError('请输入有效的中国大陆手机号');
      return;
    }
    if (accountType === 'email' && verificationChannel === 'sms' && !PHONE_PATTERN.test(normalizedPhone)) {
      setError('请输入有效的中国大陆手机号');
      return;
    }
    setError(null);
    setNotice(null);
    setSendingCode(true);
    try {
      const result = await sendRegistrationCode(accountType === 'phone' ? '' : normalizedEmail, accountType === 'phone' ? 'sms' : verificationChannel, accountType === 'phone' ? normalizedAccountPhone : normalizedPhone || undefined, accountType);
      setCodeCooldown(result.cooldownSecs || 60);
      setSmsEnabled(result.smsEnabled === true);
      setNotice(accountType === 'phone' || verificationChannel === 'sms'
        ? '如果收不到验证码，请核对手机号；如果该账号已注册，请返回登录或使用“忘记密码”。'
        : '如果收不到验证码，请核对邮箱地址或改用手机号注册；如果该邮箱已注册，请返回登录或使用“忘记密码”。');
    } catch (error: unknown) {
      setError(error instanceof Error ? error.message : '验证码发送失败');
    } finally {
      setSendingCode(false);
    }
  };

  const handleSendResetCode = async () => {
    const identifier = email.trim();
    const normalizedPhone = identifier.replace(/[\s-]/g, '').replace(/^\+86/, '');
    if (!EMAIL_PATTERN.test(identifier) && !PHONE_PATTERN.test(normalizedPhone)) {
      setError('请输入有效的邮箱或中国大陆手机号');
      return;
    }
    setError(null); setNotice(null); setSendingCode(true);
    try {
      const result = await sendPasswordResetCode(identifier);
      setCodeCooldown(60);
      setNotice(result.message);
    } catch (error: unknown) {
      setError(error instanceof Error ? error.message : '验证码发送失败');
    } finally {
      setSendingCode(false);
    }
  };

  const handleSubmit = async () => {
    setError(null);
    if (!isResetPassword && !acceptedTerms) {
      setError('请先阅读并勾选同意《用户协议》和《隐私政策》');
      return;
    }
    const normalizedEmail = email.trim();
    const normalizedAccountPhone = normalizedEmail.replace(/[\s-]/g, '').replace(/^\+86/, '');
    if (isSignUp && accountType === 'email' && !EMAIL_PATTERN.test(normalizedEmail)) {
      setError('请输入有效的邮箱地址');
      return;
    }
    if (!isSignUp && !EMAIL_PATTERN.test(normalizedEmail) && !PHONE_PATTERN.test(normalizedAccountPhone)) { setError('请输入有效的邮箱或中国大陆手机号'); return; }
    if (isSignUp && accountType === 'phone' && !PHONE_PATTERN.test(normalizedAccountPhone)) { setError('请输入有效的中国大陆手机号'); return; }
    if (!password) {
      setError('请输入密码');
      return;
    }
    if ((isSignUp || isResetPassword) && (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH)) {
      setError(`密码需要 ${MIN_PASSWORD_LENGTH}–${MAX_PASSWORD_LENGTH} 位`);
      return;
    }
    if ((isSignUp || isResetPassword) && verificationCode.length !== 6) {
      const codeChannel = isResetPassword ? normalizedEmail.includes('@') ? '邮箱' : '短信' : verificationChannel === 'sms' ? '短信' : '邮件';
      setError(`请输入${codeChannel}中的 6 位验证码`);
      return;
    }
    const normalizedPhone = verificationPhone.trim().replace(/[\s-]/g, '').replace(/^\+86/, '');
    if (isSignUp && accountType === 'email' && verificationChannel === 'sms' && !PHONE_PATTERN.test(normalizedPhone)) {
      setError('请输入有效的中国大陆手机号');
      return;
    }

    setLoading(true);
    try {
      if (isResetPassword) {
        await resetPassword(normalizedEmail, verificationCode, password);
        setIsResetPassword(false);
        setIsSignUp(false);
        setPassword(''); setVerificationCode(''); setCodeCooldown(0);
        setNotice('密码已重置，请使用新密码登录');
      } else if (isSignUp) {
        await register(accountType === 'phone' ? '' : normalizedEmail, password, verificationCode, name || undefined, acceptedTerms, accountType === 'phone' ? 'sms' : verificationChannel, accountType === 'phone' ? normalizedAccountPhone : normalizedPhone || undefined, accountType);
        await signIn(normalizedEmail, password);
        navigateAfterAuthentication();
      } else {
        await signIn(normalizedEmail, password);
        navigateAfterAuthentication();
      }
    } catch (error: unknown) {
      setError(error instanceof Error ? error.message : (isResetPassword ? '密码重置失败，请稍后重试' : isSignUp ? '注册失败，请稍后重试' : '登录失败，请稍后重试'));
    } finally {
      setLoading(false);
    }
  };

  const navigateAfterAuthentication = () => {
    if (Platform.OS === 'web') {
      if (returnSentence && shareAction === 'reader') window.location.replace(sharedSentenceReaderHref(returnSentence));
      else if (returnSentence) router.replace({ pathname: SHARED_SENTENCE_PATH, params: sharedSentenceParams(returnSentence, returnPresentation) });
      else {
        const questHref = validateWebQuestLoginReturn(questReturn);
        if (questHref) window.location.replace(questHref);
        else router.replace('/main');
      }
      return;
    }
    router.replace('/');
  };

  const handleEnterLocal = async () => {
    setError(null);
    setLoading(true);
    try {
      const localUser = { id: 'local-user', email: 'local@example.invalid', name: '本地账户', phone: null };
      await setToken('local-token', localUser.id);
      await setStoredUser(localUser);
      navigateAfterAuthentication();
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : '无法进入学习，请重试。');
    } finally {
      setLoading(false);
    }
  };

  if (Platform.OS === 'web' && publicClientConfig.localMode) {
    return (
      <KeyboardAvoidingView style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <ScrollView contentContainerStyle={styles.localScrollContent} showsVerticalScrollIndicator={false}>
          <View style={styles.content}>
            <View style={styles.brand}>
              <Image source={appIcon} accessibilityLabel={t('app.title')} alt={t('app.title')} style={styles.logo} resizeMode="contain" />
              <Text style={styles.brandName}>{t('app.title')}</Text>
            </View>
            {error ? <View style={styles.errorBox}><Text style={styles.errorText}>{error}</Text></View> : null}
            <TouchableOpacity
              accessibilityRole="button"
              style={[styles.button, loading && styles.buttonDisabled]}
              onPress={() => void handleEnterLocal()}
              disabled={loading}
              activeOpacity={0.9}
            >
              <Text style={styles.buttonText}>{loading ? '正在加载…' : '开始学习'}</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined}
      style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
    >
      <ScrollView
        ref={scrollRef}
        onLayout={handleViewportLayout}
        onContentSizeChange={() => { if (Keyboard.isVisible()) requestAnimationFrame(scrollToFocusedInput); }}
        onScroll={(event) => { scrollOffsetRef.current = event.nativeEvent.contentOffset.y; }}
        scrollEventThrottle={16}
        contentContainerStyle={[styles.scrollContent, compactLayout && styles.compactScrollContent, tightLayout && styles.tightScrollContent]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
      <View style={styles.content}>
        {/* Logo / Brand */}
        <View style={[styles.brand, compactLayout && styles.compactBrand, tightLayout && styles.tightBrand]}>
          <Image source={appIcon} accessibilityLabel={t('app.title')} alt={t('app.title')} style={styles.logo} resizeMode="contain" />
          <Text style={styles.brandName}>{t('app.title')}</Text>
        </View>

        {/* Title */}
        <Text style={[styles.title, compactLayout && styles.compactTitle, tightLayout && styles.tightTitle]}>
          {isResetPassword ? '重置密码' : isSignUp ? t('auth.signUp') : t('auth.signIn')}
        </Text>
        <Text style={[styles.subtitle, compactLayout && styles.compactSubtitle, tightLayout && styles.tightSubtitle]}>
          {isResetPassword ? '使用绑定邮箱或手机号接收验证码' : isSignUp ? '创建账号，开始你的单词学习' : '欢迎回来，继续今天的学习'}
        </Text>
        {returnSentence ? <TouchableOpacity accessibilityRole="link" onPress={() => {
          router.replace({ pathname: SHARED_SENTENCE_PATH, params: sharedSentenceParams(returnSentence, returnPresentation) });
        }}><Text style={styles.agreementLink}>返回分享的台词</Text></TouchableOpacity> : null}

        {/* Error Message */}
        {error && (
          <View style={[styles.errorBox, compactLayout && styles.compactMessageBox]}>
            <Text style={[styles.errorText, compactLayout && styles.compactMessageText]}>{error}</Text>
          </View>
        )}
        {notice && (
          <View style={[styles.noticeBox, compactLayout && styles.compactMessageBox]}>
            <Text style={[styles.noticeText, compactLayout && styles.compactMessageText]}>{notice}</Text>
          </View>
        )}

        {/* Form Fields */}
        <View style={[styles.form, compactLayout && styles.compactForm, tightLayout && styles.tightForm]}>
          {isSignUp && (
            <View style={[styles.field, tightLayout && styles.tightField]}>
              <Text style={styles.label}>{t('auth.name')}</Text>
              <TextInput
                style={[
                  styles.input,
                  compactLayout && styles.compactInput,
                  pressedField === 'name' && styles.inputFocused,
                ]}
                placeholder="怎么称呼你"
                placeholderTextColor={colors.mutedForeground}
                value={name}
                onChangeText={setName}
                autoCapitalize="words"
                maxLength={100}
                onFocus={() => handleFieldFocus('name')}
                onBlur={() => setPressedField(null)}
              />
            </View>
          )}

          <View style={[styles.field, tightLayout && styles.tightField]}>
            <View style={styles.identifierLabelRow}>
              <Text style={styles.label}>
                {isSignUp && accountType === 'phone' ? '手机号' : !isSignUp ? '邮箱或手机号' : t('auth.email')}
                {isSignUp && accountType === 'phone' ? null : <Text style={styles.identifierExample}>（例：you@example.com）</Text>}
              </Text>
              {isSignUp ? <TouchableOpacity hitSlop={10} onPress={() => {
                dismissFormKeyboard();
                const next = accountType === 'email' ? 'phone' : 'email';
                setAccountType(next);
                setVerificationChannel(next === 'phone' ? 'sms' : 'email');
                setEmail(''); setVerificationPhone(''); setCodeCooldown(0);
                setVerificationCode(''); setNotice(null); setError(null);
              }}>
                <Text style={styles.verificationFallbackLink}>{accountType === 'email' ? '改用手机号注册' : '改用邮箱注册'}</Text>
              </TouchableOpacity> : null}
            </View>
            <TextInput
              style={[
                styles.input,
                compactLayout && styles.compactInput,
                pressedField === 'email' && styles.inputFocused,
              ]}
              placeholder={isSignUp && accountType === 'phone' ? '中国大陆手机号' : undefined}
              placeholderTextColor={colors.mutedForeground}
              value={email}
              keyboardType={isSignUp && accountType === 'phone' ? 'phone-pad' : isSignUp ? 'email-address' : 'default'}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete={isSignUp && accountType === 'phone' ? 'tel' : isSignUp ? 'email' : 'username'}
              maxLength={isSignUp && accountType === 'phone' ? 11 : 320}
              onChangeText={(value) => setEmail(isSignUp && accountType === 'phone' ? value.replace(/\D/g, '').slice(0, 11) : value)}
              onFocus={() => handleFieldFocus('email')}
              onBlur={() => setPressedField(null)}
            />
          </View>

          {(isSignUp || isResetPassword) && (
            <View style={[styles.field, tightLayout && styles.tightField]}>
              {isSignUp && verificationChannel === 'sms' && accountType === 'email' ? <TextInput
                style={[styles.input, compactLayout && styles.compactInput, pressedField === 'verificationPhone' && styles.inputFocused]}
                placeholder="中国大陆手机号"
                placeholderTextColor={colors.mutedForeground}
                value={verificationPhone}
                onChangeText={(value) => setVerificationPhone(value.replace(/\D/g, '').slice(0, 11))}
                keyboardType="phone-pad"
                autoComplete="tel"
                maxLength={11}
                onFocus={() => handleFieldFocus('verificationPhone')}
                onBlur={() => setPressedField(null)}
              /> : null}
              <Text style={styles.label}>{isResetPassword ? '验证码' : verificationChannel === 'sms' ? '短信验证码' : '邮箱验证码'}</Text>
              <View style={styles.codeRow}>
                <TextInput
                  style={[
                    styles.input,
                    styles.codeInput,
                    compactLayout && styles.compactInput,
                    pressedField === 'verificationCode' && styles.inputFocused,
                  ]}
                  placeholder="6 位验证码"
                  placeholderTextColor={colors.mutedForeground}
                  value={verificationCode}
                  onChangeText={(value) => setVerificationCode(value.replace(/\D/g, '').slice(0, 6))}
                  keyboardType="number-pad"
                  maxLength={6}
                  onFocus={() => handleFieldFocus('verificationCode')}
                  onBlur={() => setPressedField(null)}
                />
                <TouchableOpacity
                  style={[styles.codeButton, compactLayout && styles.compactCodeButton, (sendingCode || codeCooldown > 0) && styles.buttonDisabled]}
                  onPress={isResetPassword ? handleSendResetCode : handleSendCode}
                  disabled={sendingCode || codeCooldown > 0}
                >
                  <Text style={styles.codeButtonText}>
                    {sendingCode ? '发送中…' : codeCooldown > 0 ? `${codeCooldown}s` : '发送验证码'}
                  </Text>
                </TouchableOpacity>
              </View>
              {!isResetPassword && accountType === 'email' && verificationChannel === 'email' && codeCooldown === 0 && notice ? <View style={styles.verificationFallback}>
                <Text style={styles.verificationFallbackText}>60 秒未收到验证码？可以更换邮箱{smsEnabled ? '，或改用短信验证' : ''}。</Text>
                {smsEnabled ? <TouchableOpacity onPress={() => {
                  setVerificationChannel('sms');
                  setVerificationCode('');
                  setNotice(null);
                  setError(null);
                }}>
                  <Text style={styles.verificationFallbackLink}>改用短信验证</Text>
                </TouchableOpacity> : null}
              </View> : null}
              {!isResetPassword && accountType === 'email' && verificationChannel === 'sms' ? <TouchableOpacity onPress={() => {
                setVerificationChannel('email');
                setVerificationCode('');
                setNotice(null);
                setError(null);
              }}>
                <Text style={styles.verificationFallbackLink}>改用邮箱验证</Text>
              </TouchableOpacity> : null}
            </View>
          )}

          <View style={[styles.field, tightLayout && styles.tightField]}>
            <View style={styles.identifierLabelRow}>
              <Text style={styles.label}>{isResetPassword ? '新密码' : t('auth.password')}</Text>
              {!isSignUp && !isResetPassword ? <TouchableOpacity hitSlop={10} onPress={() => {
                dismissFormKeyboard();
                setError(null); setNotice(null); setVerificationCode(''); setPassword(''); setCodeCooldown(0); setIsResetPassword(true);
              }}><Text style={styles.verificationFallbackLink}>忘记密码？</Text></TouchableOpacity> : null}
            </View>
            <TextInput
              style={[
                styles.input,
                compactLayout && styles.compactInput,
                pressedField === 'password' && styles.inputFocused,
              ]}
              placeholderTextColor={colors.mutedForeground}
              value={password}
              onChangeText={(value) => {
                setPassword(value);
                if (error) setError(null);
              }}
              secureTextEntry
              maxLength={MAX_PASSWORD_LENGTH}
              autoComplete={isSignUp || isResetPassword ? 'new-password' : 'current-password'}
              onFocus={() => handleFieldFocus('password')}
              onBlur={() => setPressedField(null)}
            />
            {(isSignUp || isResetPassword) && (
              <Text style={[styles.fieldHint, passwordTooShort && styles.fieldHintError]}>
                {passwordTooShort
                  ? `还差 ${MIN_PASSWORD_LENGTH - password.length} 位，密码至少需要 ${MIN_PASSWORD_LENGTH} 位`
                  : `请使用 ${MIN_PASSWORD_LENGTH}–${MAX_PASSWORD_LENGTH} 位密码`}
              </Text>
            )}
          </View>

          {!isResetPassword ?
          <View style={[styles.agreementRow, tightLayout && styles.tightAgreementRow]}>
              <TouchableOpacity
                accessibilityRole="checkbox"
                accessibilityState={{ checked: acceptedTerms }}
                accessibilityLabel="我已阅读并同意用户协议和隐私政策"
                hitSlop={10}
                onPress={() => {
                  setAcceptedTerms((value) => !value);
                  setError(null);
                }}
                style={[styles.checkbox, acceptedTerms && styles.checkboxChecked]}
              >
                {acceptedTerms && <Text style={styles.checkboxMark}>✓</Text>}
              </TouchableOpacity>
              <Text style={styles.agreementText}>
                我已阅读并同意
                <Text accessibilityRole="link" style={styles.agreementLink} onPress={() => router.push({ pathname: '/legal', params: { document: 'terms', locale: defaultLocale } })}>《用户协议》</Text>
                和
                <Text accessibilityRole="link" style={styles.agreementLink} onPress={() => router.push({ pathname: '/legal', params: { document: 'privacy', locale: defaultLocale } })}>《隐私政策》</Text>
              </Text>
            </View> : null}

          {/* Submit Button */}
          <Animated.View style={{ transform: [{ scale: buttonScale }] }}>
            <TouchableOpacity
              style={[styles.button, compactLayout && styles.compactButton, loading && styles.buttonDisabled]}
              onPress={handleSubmit}
              disabled={loading}
              onPressIn={() => animateButton(true)}
              onPressOut={() => animateButton(false)}
              activeOpacity={0.9}
            >
              <Text style={styles.buttonText}>
                {loading ? (isResetPassword ? '正在重置…' : isSignUp ? '正在注册…' : '正在登录…') : (isResetPassword ? '重置密码' : isSignUp ? t('auth.signUp') : t('auth.signIn'))}
              </Text>
            </TouchableOpacity>
          </Animated.View>

          {/* Switch Mode */}
          <TouchableOpacity
            style={[styles.switchButton, tightLayout && styles.tightSwitchButton]}
            hitSlop={6}
            onPress={() => {
              dismissFormKeyboard();
              if (isResetPassword) {
                setIsResetPassword(false); setIsSignUp(false); setError(null); setNotice(null); setPassword(''); setVerificationCode(''); setCodeCooldown(0);
                return;
              }
              setIsSignUp(!isSignUp);
              setError(null);
              setNotice(null);
              setAcceptedTerms(false);
              setPassword('');
              setVerificationCode('');
              setVerificationChannel('email');
              setAccountType('email');
              setVerificationPhone('');
              setSmsEnabled(false);
            }}
          >
            <Text style={styles.switchText}>
              {isResetPassword ? '返回登录' : isSignUp ? '已有账号？' : '还没有账号？'}
              <Text style={styles.switchLink}>
                {isResetPassword ? '' : isSignUp ? t('auth.signIn') : t('auth.signUp')}
              </Text>
            </Text>
          </TouchableOpacity>
        </View>
      </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: spacing.xl,
  },
  localScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: spacing.xl,
  },
  content: {
    width: '100%',
    maxWidth: 380,
    alignSelf: 'center',
  },
  compactScrollContent: {
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
  },
  tightScrollContent: {
    paddingHorizontal: 20,
    paddingVertical: spacing.xs,
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginBottom: 20,
  },
  compactBrand: {
    marginBottom: spacing.lg,
  },
  tightBrand: {
    marginBottom: spacing.sm,
  },
  logo: {
    width: 32,
    height: 32,
    borderRadius: Platform.OS === 'web' ? 16 : 7,
  },
  brandName: {
    fontSize: typography.sizes.lg,
    lineHeight: 24,
    includeFontPadding: false,
    fontWeight: typography.weights.semibold,
    color: colors.foreground,
  },
  title: {
    fontSize: 26,
    lineHeight: 34,
    includeFontPadding: false,
    fontWeight: typography.weights.bold,
    color: colors.foreground,
    marginBottom: spacing.xs,
    textAlign: 'center',
  },
  compactTitle: {
    fontSize: typography.sizes['2xl'],
    lineHeight: 32,
  },
  tightTitle: {
    lineHeight: 28,
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 20,
    includeFontPadding: false,
    color: colors.mutedForeground,
    marginBottom: spacing.xl,
    textAlign: 'center',
  },
  compactSubtitle: {
    marginBottom: 20,
  },
  tightSubtitle: {
    marginBottom: spacing.sm,
  },
  errorBox: {
    backgroundColor: colors.errorLight,
    borderRadius: borderRadius.md,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  errorText: {
    color: colors.error,
    fontSize: typography.sizes.sm,
    textAlign: 'center',
  },
  noticeBox: {
    backgroundColor: colors.primarySoft,
    borderRadius: borderRadius.md,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  noticeText: {
    color: colors.primary,
    fontSize: typography.sizes.sm,
    textAlign: 'center',
  },
  compactMessageBox: {
    padding: spacing.sm,
    marginBottom: spacing.sm,
  },
  compactMessageText: {
    fontSize: typography.sizes.xs,
    lineHeight: 18,
    includeFontPadding: false,
  },
  form: {
    gap: 14,
  },
  compactForm: {
    gap: 10,
  },
  tightForm: {
    gap: 6,
  },
  field: {
    gap: 6,
  },
  tightField: {
    gap: spacing.xs,
  },
  agreementRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 32,
    gap: spacing.sm,
  },
  tightAgreementRow: {
    minHeight: 28,
  },
  checkbox: {
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: borderRadius.sm,
    backgroundColor: colors.surface,
  },
  checkboxChecked: {
    borderColor: colors.primary,
    backgroundColor: colors.primary,
  },
  checkboxMark: {
    color: colors.primaryForeground,
    fontSize: typography.sizes.sm,
    lineHeight: 18,
    includeFontPadding: false,
    textAlign: 'center',
    fontWeight: typography.weights.bold,
  },
  agreementText: {
    flex: 1,
    color: colors.mutedForeground,
    fontSize: typography.sizes.xs,
    lineHeight: 20,
    includeFontPadding: false,
  },
  agreementLink: {
    color: colors.primary,
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.semibold,
    lineHeight: 20,
    includeFontPadding: false,
  },
  label: {
    fontSize: 13,
    lineHeight: 18,
    includeFontPadding: false,
    fontWeight: typography.weights.medium,
    color: colors.foreground,
  },
  identifierExample: {
    color: colors.mutedForeground,
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.normal,
  },
  identifierLabelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  input: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 15,
    lineHeight: 20,
    includeFontPadding: false,
    textAlignVertical: 'center',
    color: colors.foreground,
    backgroundColor: colors.surface,
  },
  compactInput: {
    minHeight: 44,
    paddingVertical: spacing.sm,
  },
  inputFocused: {
    borderColor: colors.primary,
    backgroundColor: colors.surface,
  },
  fieldHint: {
    color: colors.mutedForeground,
    fontSize: typography.sizes.xs,
    lineHeight: 18,
    includeFontPadding: false,
  },
  fieldHintError: {
    color: colors.error,
  },
  codeRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  codeInput: {
    flex: 1,
  },
  codeButton: {
    minWidth: 106,
    minHeight: 46,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primarySoft,
  },
  compactCodeButton: {
    minHeight: 44,
  },
  codeButtonText: {
    color: colors.primary,
    fontSize: 13,
    lineHeight: 18,
    includeFontPadding: false,
    textAlign: 'center',
    fontWeight: typography.weights.semibold,
  },
  verificationFallback: {
    gap: spacing.xs,
  },
  verificationFallbackText: {
    color: colors.mutedForeground,
    fontSize: typography.sizes.xs,
    lineHeight: 18,
  },
  verificationFallbackLink: {
    color: colors.primary,
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.semibold,
    lineHeight: 18,
    includeFontPadding: false,
  },
  button: {
    minHeight: 46,
    backgroundColor: colors.primary,
    paddingVertical: 10,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.xs,
  },
  compactButton: {
    minHeight: 44,
    paddingVertical: spacing.sm,
    marginTop: 0,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    color: colors.primaryForeground,
    fontSize: 15,
    lineHeight: 20,
    includeFontPadding: false,
    textAlign: 'center',
    fontWeight: typography.weights.semibold,
  },
  switchButton: {
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
  },
  tightSwitchButton: {
    minHeight: 32,
    paddingVertical: spacing.xs,
  },
  switchText: {
    fontSize: typography.sizes.sm,
    lineHeight: 20,
    includeFontPadding: false,
    color: colors.mutedForeground,
  },
  switchLink: {
    color: colors.primary,
    fontWeight: typography.weights.semibold,
  },
});
