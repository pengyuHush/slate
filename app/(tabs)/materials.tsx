import React, { useMemo, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LoopVideo } from '../../src/components/LoopVideo';
import { EmptyState } from '../../src/components/SectionHeader';
import { MaterialRow } from '../../src/components/MaterialRow';
import { formatBytes } from '../../src/domain/format';
import { useStore } from '../../src/store';
import { colors, fontSize, space } from '../../src/theme/design';

/** 素材：跨计划聚合，可播放与取消收藏（评审 Q1 最小版） */
export default function MaterialsScreen() {
  const insets = useSafeAreaInsets();
  const db = useStore((state) => state.db);
  const toggleFavorite = useStore((state) => state.toggleFavorite);
  const deleteMaterial = useStore((state) => state.deleteMaterial);
  const [previewId, setPreviewId] = useState<string | null>(null);

  const groups = useMemo(() => {
    return db.plans.map((plan) => {
      const shots = db.shots.filter((s) => s.planId === plan.id).sort((a, b) => a.index - b.index);
      const rows = shots
        .map((shot) => ({
          shot,
          materials: db.materials.filter((m) => m.shotId === shot.id).sort((a, b) => b.createdAt - a.createdAt),
        }))
        .filter((row) => row.materials.length > 0);
      const bytes = rows.reduce((sum, row) => sum + row.materials.reduce((s, m) => s + m.sizeBytes, 0), 0);
      return { plan, rows, bytes };
    }).filter((group) => group.rows.length > 0);
  }, [db]);

  const preview = db.materials.find((m) => m.id === previewId);
  const totalBytes = groups.reduce((sum, g) => sum + g.bytes, 0);

  return (
    <>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[styles.content, { paddingTop: insets.top + space.md, paddingBottom: 110 + insets.bottom }]}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.title}>素材</Text>
        <Text style={styles.subtitle}>共 {formatBytes(totalBytes)}，按计划与镜头分组</Text>

        {groups.length === 0 ? (
          <EmptyState glyph="🎥" title="还没有拍过素材" hint="在拍摄执行页用系统相机拍一条，素材会按镜头归档到这里" />
        ) : (
          groups.map((group) => (
            <View key={group.plan.id} style={styles.group}>
              <Text style={styles.groupName}>{group.plan.title}</Text>
              {group.rows.map((row) => (
                <View key={row.shot.id} style={styles.shotBlock}>
                  <Text style={styles.shotName}>
                    {String(row.shot.index).padStart(2, '0')} · {row.shot.name}（{row.materials.length}）
                  </Text>
                  {row.materials.map((material, index) => (
                    <MaterialRow
                      key={material.id}
                      name={`素材 ${String(index + 1).padStart(2, '0')}`}
                      durationMs={material.durationMs}
                      createdAt={material.createdAt}
                      thumbUri={material.thumbUri}
                      favorite={material.favorite}
                      onPress={() => setPreviewId(material.id)}
                      onToggleFavorite={() => toggleFavorite(material.id)}
                      onDelete={() =>
                        Alert.alert('删除素材？', '会同时删掉本地文件，不能恢复。', [
                          { text: '取消', style: 'cancel' },
                          { text: '删除', style: 'destructive', onPress: () => void deleteMaterial(material.id) },
                        ])
                      }
                    />
                  ))}
                </View>
              ))}
            </View>
          ))
        )}
      </ScrollView>

      <Modal visible={preview !== undefined} animationType="fade" onRequestClose={() => setPreviewId(null)}>
        <View style={styles.previewScreen}>
          {preview ? <LoopVideo uri={preview.uri} autoPlay loopRange={false} style={styles.previewPlayer} /> : null}
          <Pressable accessibilityRole="button" onPress={() => setPreviewId(null)} style={styles.previewClose}>
            <Text style={styles.previewCloseText}>关闭</Text>
          </Pressable>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: space.lg, gap: space.lg },
  title: { fontSize: fontSize.hero, fontWeight: '700', color: colors.textPrimary },
  subtitle: { fontSize: fontSize.body, color: colors.textSecondary, marginTop: -8 },
  group: { gap: space.sm },
  groupName: { fontSize: fontSize.lg, fontWeight: '600', color: colors.textPrimary },
  shotBlock: { gap: 6 },
  shotName: { fontSize: fontSize.xs, color: colors.textTertiary },
  previewScreen: { flex: 1, backgroundColor: '#000', justifyContent: 'center' },
  previewPlayer: { width: '100%', aspectRatio: 9 / 16 },
  previewClose: { position: 'absolute', top: 56, right: 20, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 99, backgroundColor: 'rgba(255,255,255,0.14)' },
  previewCloseText: { color: colors.white, fontSize: fontSize.body },
});
