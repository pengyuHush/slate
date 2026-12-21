import React, { useState } from 'react';
import { LayoutChangeEvent, StyleSheet, Text, View } from 'react-native';
import { formatClipTime } from '../domain/format';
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
  markEndMs?: number | null;
  cuts?: number[];
  onSeek: (ms: number) => void;
}

/** 设计稿时间轴（qWQki）：已选 Segment + 播放头 + 起止时间标签 */
export function Timeline({ durationMs, segments, currentMs, markStartMs, markEndMs, cuts, onSeek }: TimelineProps) {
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
      {cuts?.map((ms) => <View key={ms} style={[styles.mark, { left: ratio(ms) * width, width: 1 }]} />)}
      {markStartMs != null && markEndMs != null ? (
        <View style={[styles.segment, { left: ratio(markStartMs) * width, width: Math.max(2, ratio(markEndMs - markStartMs) * width), backgroundColor: colors.white }]} />
      ) : null}
      {markStartMs != null && width > 0 ? (
        <View style={[styles.mark, { left: ratio(markStartMs) * width - 1 }]} />
      ) : null}
      {width > 0 ? <View style={[styles.playhead, { left: ratio(currentMs) * width - 1 }]} /> : null}
    </>
  );

  return (
    <View style={styles.wrap}>
      <View
        accessibilityLabel="全局时间轴"
        onLayout={onLayout}
        onStartShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={(event) => seekByX(event.nativeEvent.locationX)}
        onResponderMove={(event) => seekByX(event.nativeEvent.locationX)}
        style={styles.track}
      >
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { justifyContent: 'center' }]}>{track}</View>
      </View>
      <View style={styles.labels}>
        <Text style={styles.label}>{formatClipTime(currentMs)}</Text>
        <Text style={styles.label}>{formatClipTime(durationMs)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  track: { height: 34, justifyContent: 'center' },
  base: { height: 6, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.14)' },
  segment: { position: 'absolute', height: 8, borderRadius: radius.pill, backgroundColor: colors.accent },
  mark: { position: 'absolute', width: 2, height: 16, borderRadius: 1, backgroundColor: colors.white },
  playhead: { position: 'absolute', width: 2, height: 18, borderRadius: 1, backgroundColor: colors.accent },
  labels: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 2 },
  label: { fontSize: fontSize.xxs, color: colors.white, fontVariant: ['tabular-nums'] },
  gap: { height: space.xs },
});
