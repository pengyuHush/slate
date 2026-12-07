import * as VideoThumbnails from 'expo-video-thumbnails';
import React, { useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { NOMINAL_FRAME_MS, snapUnit } from '../domain/clip';
import { formatFrameClock } from '../domain/format';
import { colors, fontSize, radius, space } from '../theme/design';

export interface FilmstripSegment {
  id: string;
  startMs: number;
  endMs: number;
}

export interface FilmstripProps {
  uri: string;
  durationMs: number;
  currentMs: number;
  inMs: number | null;
  outMs: number | null;
  segments?: FilmstripSegment[];
  onScrubStart?: () => void;
  onScrub: (ms: number) => void;
  onSetIn: () => void;
  onSetOut: () => void;
  onStep: (direction: -1 | 1) => void;
  onEdgeChange?: (edge: 'in' | 'out', ms: number) => void;
}

const CELL = 44;

/** 固定播放头的胶片条。格子是缩略图，不创建播放器。 */
export function Filmstrip({
  uri,
  durationMs,
  currentMs,
  inMs,
  outMs,
  segments = [],
  onScrubStart,
  onScrub,
  onSetIn,
  onSetOut,
  onStep,
  onEdgeChange,
}: FilmstripProps) {
  const [width, setWidth] = useState(0);
  const [pxPerMs, setPxPerMs] = useState<number | null>(null);
  const [thumbs, setThumbs] = useState<Record<number, string>>({});
  const [loupe, setLoupe] = useState<string | null>(null);
  const cache = useRef(new Map<number, string>());
  const gesture = useRef({ x: 0, t: 0, ms: 0, px: 0, pinch: 0, edge: null as 'in' | 'out' | null });

  const minPx = durationMs > 0 && width > 0 ? width / durationMs : 0;
  const maxPx = NOMINAL_FRAME_MS > 0 ? 24 / NOMINAL_FRAME_MS : 0;
  const zoom = pxPerMs == null || minPx <= 0 ? minPx : Math.min(maxPx, Math.max(minPx, pxPerMs));

  useEffect(() => {
    if (!(width > 0) || !(zoom > 0) || !(durationMs > 0)) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        const half = width / 2 / zoom;
        const start = Math.max(0, currentMs - half);
        const end = Math.min(durationMs, currentMs + half);
        const next: Record<number, string> = {};
        for (let index = 0; index < 8; index += 1) {
          const stamp = start + ((end - start) * index) / 7;
          const key = Math.round(stamp / NOMINAL_FRAME_MS) * NOMINAL_FRAME_MS;
          const cached = cache.current.get(key);
          if (cached) {
            next[key] = cached;
            continue;
          }
          try {
            const result = await VideoThumbnails.getThumbnailAsync(uri, { time: key, quality: 0.4 });
            if (result?.uri) {
              cache.current.set(key, result.uri);
              next[key] = result.uri;
            }
          } catch {
            // 抽帧失败时格子留空，主画面仍然能定位
          }
        }
        if (!cancelled) setThumbs(next);
      })();
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [uri, currentMs, zoom, width, durationMs]);

  const clampMs = (ms: number) => Math.max(0, Math.min(durationMs, ms));
  const xOf = (ms: number) => width / 2 + (ms - currentMs) * zoom;

  const quantize = (ms: number, velocity: number) => {
    const unit = snapUnit(ms, velocity);
    return clampMs(Math.round(ms / unit) * unit);
  };

  const edgeAt = (pageX: number, originX: number): 'in' | 'out' | null => {
    const near = (ms: number | null) => ms != null && Math.abs(pageX - (originX + xOf(ms))) < 28;
    if (near(inMs)) return 'in';
    if (near(outMs)) return 'out';
    return null;
  };

  return (
    <View style={styles.wrap}>
      <Text style={styles.clock}>{formatFrameClock(currentMs)}</Text>
      <Text style={styles.marks}>
        入点 {inMs == null ? '--' : formatFrameClock(inMs)} · 出点 {outMs == null ? '--' : formatFrameClock(outMs)}
      </Text>
      <View
        accessibilityLabel="胶片条"
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        onTouchStart={(event) => {
          onScrubStart?.();
          const touches = event.nativeEvent.touches;
          const origin = event.nativeEvent.pageX - event.nativeEvent.locationX;
          if (touches.length >= 2) {
            const [a, b] = touches;
            gesture.current.pinch = Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
            gesture.current.px = zoom;
            gesture.current.edge = null;
            return;
          }
          gesture.current = {
            x: event.nativeEvent.pageX,
            t: Date.now(),
            ms: currentMs,
            px: zoom,
            pinch: 0,
            edge: edgeAt(event.nativeEvent.pageX, origin),
          };
        }}
        onTouchMove={(event) => {
          if (!(width > 0) || !(zoom > 0)) return;
          const touches = event.nativeEvent.touches;
          if (touches.length >= 2 && gesture.current.pinch > 0) {
            const [a, b] = touches;
            const dist = Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
            const next = gesture.current.px * (dist / gesture.current.pinch);
            setPxPerMs(Math.min(maxPx, Math.max(minPx, next)));
            return;
          }
          const now = Date.now();
          const dx = event.nativeEvent.pageX - gesture.current.x;
          const velocity = (dx / Math.max(1, now - gesture.current.t)) * 1000;
          const origin = event.nativeEvent.pageX - event.nativeEvent.locationX;
          if (gesture.current.edge && onEdgeChange) {
            const ms = quantize(gesture.current.ms + dx / zoom, velocity);
            onEdgeChange(gesture.current.edge, ms);
            const ratio = durationMs <= 0 ? 0 : ms / durationMs;
            const page = origin + ratio * width;
            void loadLoupe(uri, ms).then((image) => setLoupe(image));
            void page;
            return;
          }
          onScrub(quantize(gesture.current.ms - dx / zoom, velocity));
        }}
        onTouchEnd={() => setLoupe(null)}
        style={styles.track}
      >
        <View pointerEvents="none" style={styles.base} />
        {Object.entries(thumbs).map(([stamp, image]) => (
          <Image
            key={stamp}
            pointerEvents="none"
            source={{ uri: image }}
            style={[styles.cell, { left: xOf(Number(stamp)) - CELL / 2 }]}
          />
        ))}
        {width > 0
          ? segments.map((segment) => (
              <View
                key={segment.id}
                pointerEvents="none"
                style={[
                  styles.segment,
                  {
                    left: xOf(segment.startMs),
                    width: Math.max(2, (segment.endMs - segment.startMs) * zoom),
                  },
                ]}
              />
            ))
          : null}
        {inMs != null && outMs != null ? (
          <View
            pointerEvents="none"
            style={[
              styles.selection,
              {
                left: xOf(Math.min(inMs, outMs)),
                width: Math.max(2, Math.abs(outMs - inMs) * zoom),
              },
            ]}
          />
        ) : null}
        {inMs != null ? <View pointerEvents="none" style={[styles.handle, { left: xOf(inMs) - 6 }]} /> : null}
        {outMs != null ? <View pointerEvents="none" style={[styles.handle, styles.outHandle, { left: xOf(outMs) - 6 }]} /> : null}
        <View pointerEvents="none" style={styles.playhead} />
        {loupe ? <Image pointerEvents="none" accessibilityLabel="正在定的这一帧" source={{ uri: loupe }} style={styles.loupe} /> : null}
      </View>
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" onPress={onSetIn} style={styles.action}>
          <Text style={styles.actionText}>设为入点</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="上一帧" onPress={() => onStep(-1)} style={styles.step}>
          <Text style={styles.actionText}>上一帧</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="下一帧" onPress={() => onStep(1)} style={styles.step}>
          <Text style={styles.actionText}>下一帧</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={onSetOut} style={[styles.action, styles.outAction]}>
          <Text style={styles.outText}>设为出点</Text>
        </Pressable>
      </View>
    </View>
  );
}

async function loadLoupe(uri: string, ms: number): Promise<string | null> {
  try {
    const result = await VideoThumbnails.getThumbnailAsync(uri, { time: Math.max(0, Math.round(ms)), quality: 0.6 });
    return result?.uri ?? null;
  } catch {
    return null;
  }
}

const styles = StyleSheet.create({
  wrap: { gap: space.sm },
  clock: { color: colors.white, fontSize: fontSize.sm, fontVariant: ['tabular-nums'], textAlign: 'center' },
  marks: { color: colors.textSecondary, fontSize: fontSize.xs, fontVariant: ['tabular-nums'], textAlign: 'center' },
  track: { height: 64, borderRadius: radius.md, backgroundColor: 'rgba(0,0,0,0.35)', overflow: 'hidden', justifyContent: 'center' },
  base: { ...StyleSheet.absoluteFill, backgroundColor: colors.surface2 },
  cell: { position: 'absolute', width: CELL, height: 56, top: 4, borderRadius: 4, backgroundColor: colors.surface },
  segment: { position: 'absolute', height: 6, bottom: 4, borderRadius: radius.pill, backgroundColor: colors.accent, opacity: 0.45 },
  selection: { position: 'absolute', top: 18, height: 28, backgroundColor: 'rgba(255,255,255,0.18)' },
  handle: { position: 'absolute', top: 12, width: 12, height: 40, borderRadius: 4, backgroundColor: colors.white },
  outHandle: { backgroundColor: colors.accent },
  playhead: { position: 'absolute', left: '50%', marginLeft: -1, width: 2, height: 64, backgroundColor: colors.accent },
  loupe: { position: 'absolute', top: 4, width: 36, height: 48, alignSelf: 'center', left: '50%', marginLeft: -18, borderRadius: 4, borderWidth: 1, borderColor: colors.white },
  actions: { flexDirection: 'row', gap: space.sm },
  action: { flex: 1, height: 40, borderRadius: radius.md, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  outAction: { backgroundColor: colors.accent },
  step: { height: 40, paddingHorizontal: space.sm, borderRadius: radius.md, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  actionText: { color: colors.textPrimary, fontSize: fontSize.sm, fontWeight: '600' },
  outText: { color: colors.onAccent, fontSize: fontSize.sm, fontWeight: '700' },
});
