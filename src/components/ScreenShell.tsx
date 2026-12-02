import React from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { colors, fontSize, space } from '../theme/design';

export interface ScreenShellProps {
  title?: string;
  subtitle?: string;
  /** 返回按钮；不传则不显示 */
  back?: boolean;
  right?: React.ReactNode;
  children: React.ReactNode;
  /** 底部固定区（CTA、SelectionBar 等） */
  footer?: React.ReactNode;
  /** 是否把内容包在可滚动容器里（默认 false，由页面自己决定） */
  headerLarge?: boolean;
  contentStyle?: ViewStyle;
}

export function ScreenShell({ title, subtitle, back = false, right, children, footer, headerLarge = false, contentStyle }: ScreenShellProps) {
  const router = useRouter();
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <View style={styles.statusBarSpace} />
      {title !== undefined ? (
        <View style={styles.nav}>
          {back ? (
            <Pressable accessibilityRole="button" accessibilityLabel="返回" hitSlop={10} onPress={() => router.back()} style={styles.backBtn}>
              <Text style={styles.backGlyph}>‹</Text>
            </Pressable>
          ) : (
            <View style={styles.backPlaceholder} />
          )}
          <Text style={[styles.navTitle, headerLarge && styles.navTitleLarge]} numberOfLines={1}>
            {title}
          </Text>
          <View style={styles.rightSlot}>{right}</View>
        </View>
      ) : null}
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
      <View style={[styles.body, contentStyle]}>{children}</View>
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  statusBarSpace: { height: Platform.OS === 'android' ? 8 : 0 },
  nav: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    gap: space.sm,
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backGlyph: { color: colors.textPrimary, fontSize: 24, lineHeight: 26, marginTop: -2 },
  backPlaceholder: { width: 34 },
  navTitle: { flex: 1, fontSize: fontSize.xl, fontWeight: '600', color: colors.textPrimary, textAlign: 'center' },
  navTitleLarge: { textAlign: 'left', fontSize: fontSize.title },
  rightSlot: { minWidth: 34, alignItems: 'flex-end' },
  subtitle: { paddingHorizontal: space.lg, fontSize: fontSize.sm, color: colors.textSecondary },
  body: { flex: 1 },
  footer: { paddingHorizontal: space.lg, paddingBottom: space.md },
});
