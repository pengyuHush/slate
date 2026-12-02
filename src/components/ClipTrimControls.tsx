import React, { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { moveTrimEdge, scrubMsFromPageX, type ClipRange, type TrimEdge } from '../domain/clip';
import { formatDuration } from '../domain/format';
import { colors, fontSize, radius, space } from '../theme/design';
import { LoopVideo } from './LoopVideo';

export interface ClipTrimControlsProps {
  uri: string;
  videoDurationMs: number;
  range: ClipRange;
  onChange: (range: ClipRange) => void;
}

/** 新建截取时的起止微调。主播放器保持暂停，这里单独显示正在拖的那一端。 */
export function ClipTrimControls({ uri, videoDurationMs, range, onChange }: ClipTrimControlsProps) {
  const [active, setActive] = useState<TrimEdge>('end');
  const previewMs = active === 'start' ? range.startMs : range.endMs;

  const scrub = (edge: TrimEdge, nextMs: number) => {
    setActive(edge);
    onChange(moveTrimEdge(range, edge, nextMs, videoDurationMs));
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.previewFrame}>
        <View style={styles.preview} accessibilityLabel="截点预览">
          <LoopVideo
            uri={uri}
            startMs={previewMs}
            loopRange={false}
            autoPlay={false}
            style={StyleSheet.absoluteFill}
          />
        </View>
      </View>
      <TrimSlider label="起点" ms={range.startMs} durationMs={videoDurationMs} onScrub={(nextMs) => scrub('start', nextMs)} />
      <TrimSlider label="终点" ms={range.endMs} durationMs={videoDurationMs} onScrub={(nextMs) => scrub('end', nextMs)} />
    </View>
  );
}

function TrimSlider({
  label,
  ms,
  durationMs,
  onScrub,
}: {
  label: string;
  ms: number;
  durationMs: number;
  onScrub: (nextMs: number) => void;
}) {
  const trackRef = useRef<View>(null);
  const originRef = useRef({ x: 0, width: 0 });
  const ratio = durationMs <= 0 ? 0 : Math.max(0, Math.min(1, ms / durationMs));

  const rememberOrigin = () => {
    trackRef.current?.measureInWindow((x, _y, width) => {
      if (width > 0) originRef.current = { x, width };
    });
  };

  const scrubAt = (pageX: number) => {
    const { x, width } = originRef.current;
    const nextMs = scrubMsFromPageX(pageX, x, width, durationMs);
    if (nextMs == null) return;
    onScrub(nextMs);
  };

  return (
    <View style={styles.slider}>
      <View style={styles.sliderLabel}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.time}>{formatDuration(ms)}</Text>
      </View>
      <View
        ref={trackRef}
        accessibilityRole="adjustable"
        accessibilityLabel={`${label}微调`}
        accessibilityValue={{ text: formatDuration(ms) }}
        onLayout={rememberOrigin}
        onTouchStart={(event) => {
          rememberOrigin();
          scrubAt(event.nativeEvent.pageX);
        }}
        onTouchMove={(event) => scrubAt(event.nativeEvent.pageX)}
        style={styles.track}
      >
        <View pointerEvents="none" style={[styles.fill, { width: `${ratio * 100}%` }]} />
        <View pointerEvents="none" style={[styles.thumb, { left: `${ratio * 100}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.sm },
  previewFrame: { alignItems: 'center' },
  preview: {
    height: 220,
    aspectRatio: 9 / 16,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
  },
  slider: { gap: 6 },
  sliderLabel: { flexDirection: 'row', justifyContent: 'space-between' },
  label: { color: colors.textSecondary, fontSize: fontSize.sm },
  time: { color: colors.textPrimary, fontSize: fontSize.sm, fontVariant: ['tabular-nums'] },
  track: {
    height: 28,
    borderRadius: radius.pill,
    backgroundColor: colors.surface2,
    justifyContent: 'center',
  },
  fill: {
    position: 'absolute',
    left: 0,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  thumb: {
    position: 'absolute',
    width: 16,
    height: 16,
    marginLeft: -8,
    borderRadius: 8,
    backgroundColor: colors.white,
  },
});
