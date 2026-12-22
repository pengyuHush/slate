import { VoiceInput } from './VoiceInput';
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, fontSize, radius, space } from '../theme/design';

export interface TeleprompterProps {
  text: string;
  active: boolean;
  onChangeText: (text: string) => void;
  onVoiceStart?: () => void;
  onClose: () => void;
}

/**
 * 预览区小窗提词（评审 Q2 决议）。
 * 已知限制：录制由系统相机完成，录制中无法叠加文字，因此提词只在 App 页面内可见。
 */
export function Teleprompter({ text, active, onChangeText, onVoiceStart, onClose }: TeleprompterProps) {
  const [editing, setEditing] = useState(text.trim().length === 0);
  const [fontSizeValue, setFontSizeValue] = useState(16);
  const [scrolling, setScrolling] = useState(false);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const offsetRef = useRef(0);
  const contentHeight = useRef(0);
  const viewportHeight = useRef(0);

  useEffect(() => {
    if (!active || editing) {
      contentHeight.current = 0;
      return;
    }
    if (!scrolling) return;
    const timer = setInterval(() => {
      const limit = contentHeight.current - viewportHeight.current;
      if (offsetRef.current >= limit) return;
      offsetRef.current = Math.min(limit, offsetRef.current + 2);
      scrollRef.current?.scrollTo({ y: offsetRef.current, animated: false });
    }, 120);
    return () => clearInterval(timer);
  }, [scrolling, active, editing]);

  // 保留字号、编辑状态及进度，卸载 VoiceInput 以取消当前语音会话。
  if (!active) return null;

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title}>提词</Text>
        <View style={styles.headerActions}>
          <Pressable accessibilityLabel="缩小字号" onPress={() => setFontSizeValue((v) => Math.max(12, v - 2))} hitSlop={6}>
            <Text style={styles.control}>A-</Text>
          </Pressable>
          <Pressable accessibilityLabel="放大字号" onPress={() => setFontSizeValue((v) => Math.min(28, v + 2))} hitSlop={6}>
            <Text style={styles.control}>A+</Text>
          </Pressable>
          <Pressable accessibilityLabel={scrolling ? '暂停提词' : '开始提词'} onPress={() => setScrolling((v) => !v)} hitSlop={6}>
            <Text style={[styles.control, scrolling && styles.controlActive]}>{scrolling ? '暂停' : '滚动'}</Text>
          </Pressable>
          <Pressable accessibilityLabel="编辑提词" onPress={() => setEditing((v) => !v)} hitSlop={6}>
            <Text style={styles.control}>{editing ? '完成' : '编辑'}</Text>
          </Pressable>
          <Pressable accessibilityLabel="收起提词" onPress={onClose} hitSlop={6}>
            <Text style={styles.control}>收起</Text>
          </Pressable>
        </View>
      </View>

      {editing ? (
        <VoiceInput voiceLabel="提词" onVoiceStart={onVoiceStart}
          value={text}
          onChangeText={onChangeText}
          placeholder="把要念的台词写在这里，录制前先过几遍"
          placeholderTextColor={colors.textTertiary}
          multiline
          style={styles.input}
        />
      ) : (
        <ScrollView ref={scrollRef} style={styles.scroller} showsVerticalScrollIndicator={false}
          accessibilityLabel="提词内容" scrollEventThrottle={16}
          onLayout={event => { viewportHeight.current = event.nativeEvent.layout.height; }}
          onScroll={event => { offsetRef.current = Math.max(0, event.nativeEvent.contentOffset.y); }}
          onContentSizeChange={(_, height) => {
            contentHeight.current = height;
            offsetRef.current = Math.max(0, Math.min(offsetRef.current, height - viewportHeight.current));
            if (offsetRef.current) scrollRef.current?.scrollTo({ y: offsetRef.current, animated: false });
          }}>
          <Text style={[styles.script, { fontSize: fontSizeValue }]}>{text || '还没有提词内容，点「编辑」添加'}</Text>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: 'rgba(12,12,14,0.92)',
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: space.sm,
    gap: 6,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: fontSize.sm, fontWeight: '600', color: colors.textSecondary },
  headerActions: { flexDirection: 'row', gap: space.md },
  control: { fontSize: fontSize.xs, color: colors.textTertiary },
  controlActive: { color: colors.accent },
  input: {
    minHeight: 64,
    maxHeight: 120,
    color: colors.textPrimary,
    fontSize: fontSize.body,
    lineHeight: 20,
    backgroundColor: colors.surface2,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    textAlignVertical: 'top',
  },
  scroller: { maxHeight: 76 },
  script: { color: colors.textPrimary, lineHeight: 24 },
});
