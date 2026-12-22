import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { formatBytes } from '../domain/format';
import { colors, fontSize, radius, space } from '../theme/design';

import { reasons, takeLabel, type Manifest } from '../domain/exportTree';

export function FolderCard({ tree, destinations }: { tree: Manifest; destinations: Map<string, string> }) {
  const { unshot, removed, noPreferred, pendingReview, excludedExtras = 0 } = tree.counts;
  const excluded = tree.counts.excluded - excludedExtras;
  const summary = [
    unshot && `未拍 ${unshot} 镜`, removed && `已移除 ${removed} 镜`,
    noPreferred && `未选首选 ${noPreferred} 镜`, pendingReview && `待复核 ${pendingReview} 条`,
    excluded && `已排除 ${excluded} 条`,
  ].filter(Boolean).join(' · ');
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title}>本地文件夹</Text>
        <Text style={styles.size}>{tree.fileCount} 条 · {formatBytes(tree.totalBytes)}</Text>
      </View>
      {!!summary && <Text style={styles.size}>{summary}</Text>}
      {excludedExtras > 0 && <Text style={styles.size}>未包含 {excludedExtras} 条临时加拍</Text>}
      <View style={styles.rootRow}>
        <Text style={styles.folderGlyph}>📁</Text>
        <Text style={styles.rootName}>{tree.rootName}</Text>
      </View>
      {tree.dirs.map(dir => (
        <View key={dir.kind === 'extra' ? 'extra' : 'shot-' + dir.id}>
          <View style={styles.row}>
            <Text style={styles.folderGlyphSmall}>📂</Text>
            <Text style={styles.rowName}>{dir.dirName}</Text>
            <Text style={styles.meta}>{dir.files.length} 条</Text>
          </View>
          {!!dir.note && <Text style={styles.detail}>{dir.note}</Text>}
          {dir.files.map(file => (
            <Text key={file.id} style={styles.detail}>
              {file.name} · {formatBytes(file.size)} · {destinations.get(file.id)}
            </Text>
          ))}
          {dir.missing.map(file => (
            <Text key={file.id} style={[styles.detail, { color: colors.accent }]}>
              {takeLabel(dir, file.takeNo)} · {reasons[file.reason ?? 'missing']}
            </Text>
          ))}
        </View>
      ))}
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
  detail: { paddingLeft: space.xl, fontSize: fontSize.sm, color: colors.textSecondary, lineHeight: 22 },
});
