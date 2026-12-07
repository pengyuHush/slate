import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { CaptureFormat } from '../../lib/capture';
import { colors, fontSize, radius, space } from '../../theme/design';

export interface CaptureFormatSheetProps {
  visible: boolean;
  formats: CaptureFormat[];
  activeFormatId: string | null;
  disabled?: boolean;
  onSelect: (format: CaptureFormat) => void;
  onClose: () => void;
}

export function formatLabel(format: CaptureFormat): string {
  return `${format.id.startsWith('2160') ? '4K' : '1080p'} · ${format.fps}`;
}

/** 分辨率 / 帧率选择。4K60 排在最前，由原生按设备能力返回。 */
export function CaptureFormatSheet({
  visible,
  formats,
  activeFormatId,
  disabled = false,
  onSelect,
  onClose,
}: CaptureFormatSheetProps) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropTouch} onPress={onClose} accessibilityLabel="关闭画质选择" />
        <View style={styles.sheet}>
          <Text style={styles.title}>画质</Text>
          <Text style={styles.hint}>4K 60fps 优先；设备不支持时自动使用可用档位</Text>
          <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
            {formats.map((format) => {
              const active = format.id === activeFormatId;
              return (
                <Pressable
                  key={format.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active, disabled }}
                  disabled={disabled}
                  onPress={() => onSelect(format)}
                  style={[styles.row, active && styles.rowActive]}
                >
                  <Text style={[styles.rowText, active && styles.rowTextActive]}>{formatLabel(format)}</Text>
                  {format.hdr ? <Text style={styles.badge}>HDR</Text> : null}
                  {active ? <Text style={styles.check}>✓</Text> : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
  backdropTouch: { flex: 1 },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.panel,
    borderTopRightRadius: radius.panel,
    padding: space.lg,
    paddingBottom: space.xxl,
    gap: space.sm,
    maxHeight: '60%',
  },
  title: { fontSize: fontSize.xl, fontWeight: '600', color: colors.textPrimary },
  hint: { fontSize: fontSize.sm, color: colors.textTertiary },
  list: { marginTop: space.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.md,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface2,
    marginBottom: space.sm,
  },
  rowActive: { backgroundColor: colors.accentSoft },
  rowText: { flex: 1, color: colors.textPrimary, fontSize: fontSize.lg, fontWeight: '600' },
  rowTextActive: { color: colors.accent },
  badge: { color: colors.tagBlue, fontSize: fontSize.xxs, fontWeight: '700' },
  check: { color: colors.accent, fontSize: fontSize.lg, fontWeight: '700' },
});
