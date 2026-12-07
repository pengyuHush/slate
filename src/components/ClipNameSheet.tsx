import React, { useEffect, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as VideoThumbnails from 'expo-video-thumbnails';
import { stepFrame, type ClipRange } from '../domain/clip';
import { formatDuration, formatFrameClock } from '../domain/format';
import { colors, fontSize, radius, space } from '../theme/design';
import { Filmstrip } from './Filmstrip';
import { PrimaryButton } from './PrimaryButton';
import { TagChip } from './TagChip';
import type { Tag } from '../domain/types';

export interface ClipNameSheetProps {
  visible: boolean;
  defaultName: string;
  durationMs: number;
  ordinal: number;
  /** create = 新建镜头；edit = 编辑已有镜头（改名 / 改标签） */
  mode?: 'create' | 'edit';
  tags: Tag[];
  defaultTagId?: string | null;
  onCancel: () => void;
  onSave: (input: { name: string; tagId: string | null }) => void;
  onManageTags?: () => void;
  errorMessage?: string | null;
  /** 保存中：禁用输入与按钮，避免连点生成重复镜头 */
  saving?: boolean;
  /** 传入后可单独拖起点和终点。不传则只改名称和标签。 */
  trim?: {
    uri: string;
    videoDurationMs: number;
    range: ClipRange;
    onRangeChange: (range: ClipRange) => void;
  };
}

/** 设计稿命名卡（rKw4a）：命名 + 标签 + 时长 + 保存 */
export function ClipNameSheet({
  visible,
  defaultName,
  durationMs,
  ordinal,
  mode = 'create',
  tags,
  defaultTagId = null,
  onCancel,
  onSave,
  onManageTags,
  errorMessage,
  saving = false,
  trim,
}: ClipNameSheetProps) {
  const [name, setName] = useState(defaultName);
  const [tagId, setTagId] = useState<string | null>(defaultTagId);


  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropTouch} onPress={onCancel} accessibilityLabel="关闭命名卡" />
        <View style={styles.sheet}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>
          <View style={styles.header}>
            <Text style={styles.title}>{mode === 'edit' ? '编辑这个镜头' : '命名这个镜头'}</Text>
            <Text style={styles.hint}>
              {mode === 'edit'
                ? `编号 ${String(ordinal).padStart(2, '0')}`
                : `自动编号 ${String(ordinal).padStart(2, '0')}`}
            </Text>
          </View>

          {trim ? (
            <SheetFilmstrip
              uri={trim.uri}
              videoDurationMs={trim.videoDurationMs}
              range={trim.range}
              onChange={trim.onRangeChange}
            />
          ) : null}

          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="例如：成品特写 · 出餐"
            placeholderTextColor={colors.textTertiary}
            style={styles.input}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={() => onSave({ name, tagId })}
            editable={!saving}
          />

          <View style={styles.tagRow}>
            {tags.map((tag) => (
              <Pressable key={tag.id} onPress={() => setTagId(tag.id === tagId ? null : tag.id)}>
                <TagChip name={tag.name} color={tag.color} active={tag.id === tagId} />
              </Pressable>
            ))}
            {onManageTags ? (
              <Pressable accessibilityRole="button" accessibilityLabel="管理标签" onPress={onManageTags} style={styles.manage}>
                <Text style={styles.manageGlyph}>＋</Text>
              </Pressable>
            ) : null}
          </View>

          {errorMessage ? <Text style={styles.error}>{errorMessage}</Text> : null}

          <View style={styles.footer}>
            <Text style={styles.duration}>时长 {formatDuration(durationMs)} · 竖版 9:16</Text>
            <PrimaryButton
              label={mode === 'edit' ? '保存修改' : '保存镜头'}
              size="sm"
              loading={saving}
              disabled={saving}
              onPress={() => onSave({ name, tagId })}
            />
          </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function SheetFilmstrip({
  uri,
  videoDurationMs,
  range,
  onChange,
}: {
  uri: string;
  videoDurationMs: number;
  range: ClipRange;
  onChange: (range: ClipRange) => void;
}) {
  const [head, setHead] = useState(range.endMs);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void VideoThumbnails.getThumbnailAsync(uri, { time: Math.max(0, Math.round(head)), quality: 0.6 })
        .then((result) => {
          if (!cancelled) setPreview(result?.uri ?? null);
        })
        .catch(() => {
          if (!cancelled) setPreview(null);
        });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [uri, head]);

  return (
    <View style={styles.trim}>
      <View accessibilityLabel="截点预览" style={styles.preview}>
        {preview ? <Image source={{ uri: preview }} style={StyleSheet.absoluteFill} /> : null}
        <Text style={styles.previewClock}>{formatFrameClock(head)}</Text>
      </View>
      <Filmstrip
        uri={uri}
        durationMs={videoDurationMs}
        currentMs={head}
        inMs={range.startMs}
        outMs={range.endMs}
        onScrub={setHead}
        onSetIn={() => onChange({ startMs: head, endMs: range.endMs })}
        onSetOut={() => onChange({ startMs: range.startMs, endMs: head })}
        onStep={(direction) => setHead(stepFrame(head, direction, videoDurationMs))}
        onEdgeChange={(edge, ms) =>
          onChange(edge === 'in' ? { startMs: ms, endMs: range.endMs } : { startMs: range.startMs, endMs: ms })
        }
      />
    </View>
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
    maxHeight: '72%',
  },
  sheetBody: { gap: space.md },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: fontSize.xl, fontWeight: '600', color: colors.textPrimary },
  hint: { fontSize: fontSize.sm, color: colors.textTertiary },
  input: {
    height: 48,
    borderRadius: radius.md,
    backgroundColor: colors.surface2,
    paddingHorizontal: space.md,
    color: colors.textPrimary,
    fontSize: fontSize.lg,
  },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center' },
  manage: {
    width: 30,
    height: 26,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.06)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  manageGlyph: { color: colors.textSecondary, fontSize: 14 },
  error: { color: colors.danger, fontSize: fontSize.sm },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  duration: { fontSize: fontSize.sm, color: colors.textSecondary },
  trim: { gap: space.sm },
  preview: { height: 120, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'flex-end' },
  previewClock: { color: colors.white, fontSize: fontSize.xs, marginBottom: 6, fontVariant: ['tabular-nums'] },
});
