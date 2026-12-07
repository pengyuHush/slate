import React, { useState } from 'react';
import { LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import { formatDuration } from '../domain/format';
import { colors, fontSize, radius, space } from '../theme/design';

export interface TimelineSegment {
  id: string;
  startMs: number;
  endMs: number;
}

export interface TimelineProps {
  durationMs: number;
  segments: TimelineSegment[];
  currentMs: number;
  markStartMs?: number | null;
  /** 为 false 时只展示区间，点击不再跳转 */
  interactive?: boolean;
  onSeek: (ms: number) => void;
}

/** 设计稿时间轴（qWQki）：已选 Segment + 播放头 + 起止时间标签 */
export function Timeline({ durationMs, segments, currentMs, markStartMs, interactive = true, onSeek }: TimelineProps) {
  const [width, setWidth] = useState(0);
  const total = Math.max(1, durationMs);
  const ratio = (ms: number) => Math.max(0, Math.min(1, ms / total));

  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);

  const seekByX = (x: number) => {
    if (!width) return;
    onSeek(Math.max(0, Math.min(total, (x / width) * total)));
  };

  const track = (
    <>
      <View style={styles.base} />
      {width > 0
        ? segments.map((segment) => (
            <View
              key={segment.id}
              style={[
                styles.segment,
                {
                  left: ratio(segment.startMs) * width,
                  width: Math.max(2, ratio(segment.endMs - segment.startMs) * width),
                },
              ]}
            />
          ))
        : null}
      {markStartMs != null && width > 0 ? (
        <View style={[styles.mark, { left: ratio(markStartMs) * width - 1 }]} />
      ) : null}
      {width > 0 ? <View style={[styles.playhead, { left: ratio(currentMs) * width - 1 }]} /> : null}
    </>
  );

  return (
    <View style={styles.wrap}>
      {interactive ? (
        <Pressable
          accessibilityRole="adjustable"
          accessibilityLabel="视频时间轴，点击可跳转"
          onLayout={onLayout}
          onPress={(event) => seekByX(event.nativeEvent.locationX)}
          style={styles.track}
        >
          {track}
        </Pressable>
      ) : (
        <View accessibilityLabel="已拆区间" onLayout={onLayout} style={styles.track}>
          {track}
        </View>
      )}
      <View style={styles.labels}>
        <Text style={styles.label}>00:00</Text>
        <Text style={styles.label}>{formatDuration(durationMs)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  track: { height: 22, justifyContent: 'center' },
  base: { height: 6, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.14)' },
  segment: { position: 'absolute', height: 8, borderRadius: radius.pill, backgroundColor: colors.accent },
  mark: { position: 'absolute', width: 2, height: 16, borderRadius: 1, backgroundColor: colors.white },
  playhead: { position: 'absolute', width: 2, height: 18, borderRadius: 1, backgroundColor: colors.accent },
  labels: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 2 },
  label: { fontSize: fontSize.xxs, color: colors.textTertiary, fontVariant: ['tabular-nums'] },
  gap: { height: space.xs },
});
