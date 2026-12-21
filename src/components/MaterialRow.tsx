import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { formatDuration, formatMoment } from '../domain/format';
import { colors, fontSize, radius, space } from '../theme/design';

export interface MaterialRowProps {
  name: string;
  durationMs: number;
  createdAt: number;
  thumbUri?: string | null;
  favorite: boolean;
  onPress?: () => void;
  onToggleFavorite?: () => void;
  onDelete?: () => void;
}

export function MaterialRow({
  name,
  durationMs,
  createdAt,
  thumbUri,
  favorite,
  onPress,
  onToggleFavorite,
  onDelete,
}: MaterialRowProps) {
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}，${formatDuration(durationMs)}`}
        onPress={onPress}
        style={({ pressed }) => [styles.main, pressed && { opacity: 0.85 }]}
      >
        <View style={styles.thumb}>
          {thumbUri ? <Image source={{ uri: thumbUri }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
          <View style={styles.playBadge}>
            <Text style={styles.playGlyph}>▶</Text>
          </View>
        </View>
        <View style={styles.info}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            {formatDuration(durationMs)} · {formatMoment(createdAt)}
          </Text>
        </View>
      </Pressable>
      <View style={styles.actions}>
        {onToggleFavorite ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={favorite ? '取消收藏' : '收藏'}
            hitSlop={10}
            onPress={onToggleFavorite}
          >
            <Text style={[styles.action, favorite ? styles.starOn : styles.starOff]}>{favorite ? '★' : '☆'}</Text>
          </Pressable>
        ) : null}
        {onDelete ? (
          <Pressable accessibilityRole="button" accessibilityLabel="删除素材" hitSlop={10} onPress={onDelete}>
            <Text style={[styles.action, styles.trash]}>🗑</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.sm,
    paddingRight: space.md,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
  },
  thumb: {
    width: 52,
    height: 68,
    borderRadius: radius.md,
    backgroundColor: colors.surface2,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playGlyph: { color: colors.white, fontSize: 9 },
  info: { flex: 1, gap: 4 },
  name: { fontSize: fontSize.body, fontWeight: '600', color: colors.textPrimary },
  meta: { fontSize: fontSize.xs, color: colors.textSecondary },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  action: { fontSize: 18 },
  starOn: { color: colors.accent },
  starOff: { color: colors.textTertiary },
  trash: { color: colors.textTertiary, fontSize: 16 },
});
