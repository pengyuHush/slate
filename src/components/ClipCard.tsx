import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { formatDuration } from '../domain/format';
import { colors, fontSize, radius } from '../theme/design';
import { TagChip } from './TagChip';

export interface ClipCardProps {
  title: string;
  source: string;
  durationMs: number;
  thumbUri?: string | null;
  tagName?: string | null;
  tagColor?: string;
  selected?: boolean;
  onPress?: () => void;
  width?: number;
}

/** 设计稿 Clip Card（I0TK6s）：9:16 缩略图 + 复选圈 + 时长 + 标题 + 来源 */
export function ClipCard({
  title,
  source,
  durationMs,
  thumbUri,
  tagName,
  tagColor = colors.accent,
  selected = false,
  onPress,
  width = 167,
}: ClipCardProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`${title}，${formatDuration(durationMs)}`}
      onPress={onPress}
      style={({ pressed }) => [{ width }, pressed && { opacity: 0.9 }]}
    >
      <View style={[styles.thumb, selected && styles.thumbSelected]}>
        {thumbUri ? <Image source={{ uri: thumbUri }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
        <View style={[styles.check, selected && styles.checkSelected]}>
          {selected ? <Text style={styles.checkMark}>✓</Text> : null}
        </View>
        <View style={styles.durationPill}>
          <Text style={styles.durationText}>{formatDuration(durationMs)}</Text>
        </View>
      </View>
      <Text style={styles.title} numberOfLines={1}>
        {title}
      </Text>
      <View style={styles.footer}>
        {tagName ? <TagChip name={tagName} color={tagColor} compact /> : null}
        <Text style={styles.source} numberOfLines={1}>
          {source}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  thumb: {
    width: '100%',
    aspectRatio: 9 / 16,
    borderRadius: radius.lg,
    backgroundColor: colors.surface2,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  thumbSelected: { borderColor: colors.accent },
  check: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.65)',
    backgroundColor: 'rgba(0,0,0,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkSelected: { backgroundColor: colors.accent, borderColor: colors.accent },
  checkMark: { color: colors.onAccent, fontSize: 12, fontWeight: '700' },
  durationPill: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.sm,
    backgroundColor: 'rgba(0,0,0,0.65)',
  },
  durationText: { fontSize: fontSize.xxs, color: colors.white, fontVariant: ['tabular-nums'] },
  title: { marginTop: 6, fontSize: fontSize.body, fontWeight: '600', color: colors.textPrimary },
  footer: { marginTop: 3, flexDirection: 'row', alignItems: 'center', gap: 6 },
  source: { flex: 1, fontSize: fontSize.xs, color: colors.textTertiary },
});
