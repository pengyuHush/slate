import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { formatBytes } from '../domain/format';
import { colors, fontSize, radius, space } from '../theme/design';

export interface FolderRow {
  key: string;
  name: string;
  count: number;
}

export interface FolderCardProps {
  rootName: string;
  totalBytes: number;
  rows: FolderRow[];
  favoriteCount: number;
}

/** 设计稿 Folder Card（Gkycp）：本地文件夹树 + 收藏虚拟目录 */
export function FolderCard({ rootName, totalBytes, rows, favoriteCount }: FolderCardProps) {
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title}>本地文件夹</Text>
        <Text style={styles.size}>{formatBytes(totalBytes)}</Text>
      </View>

      <View style={styles.rootRow}>
        <Text style={styles.folderGlyph}>📁</Text>
        <Text style={styles.rootName} numberOfLines={1}>
          {rootName}
        </Text>
        <Text style={styles.meta}>{rows.length + (favoriteCount > 0 ? 1 : 0)} 个文件夹</Text>
      </View>

      {rows.map((row) => (
        <View key={row.key} style={styles.row}>
          <Text style={styles.folderGlyphSmall}>📂</Text>
          <Text style={styles.rowName} numberOfLines={1}>
            {row.name}
          </Text>
          <Text style={styles.meta}>{row.count} 条</Text>
        </View>
      ))}

      {favoriteCount > 0 ? (
        <View style={styles.row}>
          <Text style={[styles.folderGlyphSmall, { color: colors.accent }]}>★</Text>
          <Text style={styles.rowName}>收藏</Text>
          <Text style={styles.meta}>{favoriteCount} 条</Text>
        </View>
      ) : null}
    </View>
  );
}

export interface StatPillProps {
  value: string;
  label: string;
}

export function StatPill({ value, label }: StatPillProps) {
  return (
    <View style={styles.pill}>
      <Text style={styles.pillValue}>{value}</Text>
      <Text style={styles.pillLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radius.panel, padding: space.lg, gap: space.sm },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: fontSize.lg, fontWeight: '600', color: colors.textPrimary },
  size: { fontSize: fontSize.sm, color: colors.textTertiary },
  rootRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 4 },
  folderGlyph: { fontSize: 16, color: colors.accent },
  folderGlyphSmall: { fontSize: 13, color: colors.textTertiary, width: 16 },
  rootName: { flex: 1, fontSize: fontSize.body, fontWeight: '600', color: colors.textPrimary },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 5, paddingLeft: space.md },
  rowName: { flex: 1, fontSize: fontSize.body, color: colors.textSecondary },
  meta: { fontSize: fontSize.xs, color: colors.textTertiary },
  pill: { flex: 1, backgroundColor: colors.surface, borderRadius: radius.lg, paddingVertical: space.md, paddingHorizontal: space.md, gap: 2 },
  pillValue: { fontSize: fontSize.title, fontWeight: '700', color: colors.textPrimary },
  pillLabel: { fontSize: fontSize.xs, color: colors.textTertiary },
});
