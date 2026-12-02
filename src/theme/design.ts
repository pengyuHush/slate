import { Platform, TextStyle } from 'react-native';

/**
 * 设计 token，来源：.ai/spec-assets/FEAT-2026-12-01-shooting-plan-assistant/ui-design/shooting-plan.pen
 * 的 design variables（见同目录 tokens.json）。
 *
 * 字体说明：设计稿用 Noto Sans SC / Inter，本 App 未内置字体文件，改用系统字体，
 * 这是与设计稿的已知可见差异（已记录在 self-test 视觉差异清单）。
 */
export const colors = {
  bg: '#0C0C0E',
  surface: '#17171B',
  surface2: '#22222A',
  border: '#2E2E36',
  textPrimary: '#F6F5F3',
  textSecondary: '#9C9CA6',
  textTertiary: '#6E6E78',
  accent: '#FF6B4A',
  accentSoft: 'rgba(255, 107, 74, 0.14)',
  onAccent: '#17100E',
  overlay: 'rgba(0, 0, 0, 0.55)',
  scrim: 'rgba(12, 12, 14, 0.72)',
  success: '#4ADE80',
  danger: '#F87171',
  white: '#FFFFFF',
  tagBlue: '#60A5FA',
  tagGreen: '#34D399',
  tagAmber: '#FBBF24',
} as const;

export const radius = {
  xs: 3,
  sm: 6,
  md: 12,
  lg: 14,
  xl: 16,
  xxl: 18,
  panel: 22,
  pill: 99,
} as const;

export const space = {
  xxs: 3,
  xs: 6,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 22,
  xxxl: 28,
} as const;

export const fontSize = {
  xxs: 10,
  xs: 11,
  sm: 12,
  body: 13,
  md: 14,
  lg: 15,
  xl: 17,
  title: 22,
  hero: 26,
} as const;

/** 数字/时长专用字体族（设计稿的 $font-num / Inter） */
export const numericFont = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

export const typography = {
  heroTitle: { fontSize: fontSize.hero, fontWeight: '700', color: colors.textPrimary, letterSpacing: -0.2 },
  screenTitle: { fontSize: fontSize.title, fontWeight: '600', color: colors.textPrimary },
  sectionTitle: { fontSize: fontSize.xl, fontWeight: '600', color: colors.textPrimary },
  rowTitle: { fontSize: fontSize.lg, fontWeight: '600', color: colors.textPrimary },
  body: { fontSize: fontSize.body, fontWeight: '500', color: colors.textSecondary },
  bodyStrong: { fontSize: fontSize.body, fontWeight: '600', color: colors.textPrimary },
  caption: { fontSize: fontSize.sm, fontWeight: '400', color: colors.textSecondary },
  micro: { fontSize: fontSize.xs, fontWeight: '400', color: colors.textTertiary },
  microStrong: { fontSize: fontSize.sm, fontWeight: '600', color: colors.textPrimary },
  numeric: { fontFamily: numericFont, fontSize: fontSize.sm, color: colors.textSecondary },
} satisfies Record<string, TextStyle>;
