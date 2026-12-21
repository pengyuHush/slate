import native, { readPreview } from '../../modules/shot-analysis';
import { nearestIndex } from '../domain/shotAnalysis';
import * as VideoThumbnails from 'expo-video-thumbnails';
import React, { useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { NOMINAL_FRAME_MS, dragTime, localScale, type TrimEdge } from '../domain/clip';
import { colors, radius } from '../theme/design';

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
  suspended?: boolean;
  frames?: number[];
  cuts?: number[];
  active: TrimEdge | null;
  onEdgeChange?: (edge: TrimEdge, ms: number) => void;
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
  frames,
  suspended,
  cuts,
  active,
  onEdgeChange,
}: FilmstripProps) {
  const [width, setWidth] = useState(0);
  const [pxPerMs, setPxPerMs] = useState<number | null>(null);
  const [thumbs, setThumbs] = useState<Record<number, string>>({});
  const [anchor, setAnchor] = useState<number | null>(null);
  const cache = useRef(new Map<number, string>());
  const gesture = useRef({ x: 0, ms: 0, px: 0, pinch: 0, edge: null as TrimEdge | null });
  const minPx = width / Math.max(1, durationMs);
  const maxPx = Math.max(minPx, frames ? 2 : 24 / NOMINAL_FRAME_MS);
  const zoom = Math.max(minPx, Math.min(maxPx, pxPerMs ?? localScale(width, durationMs)));
  const center = anchor ?? currentMs;
  const xOf = (ms: number) => width / 2 + (ms - center) * zoom;
  // 固定采样网格，播放头移动时复用相邻格，避免每次进度更新都重启抽图。
  const spacing = Math.max(1, Math.round(CELL / (zoom || 1)));
  const first = Math.max(0, Math.floor((center - width / 2 / (zoom || 1)) / spacing));
  const count = Math.ceil(width / CELL) + 2;

  useEffect(() => {
    if (suspended || !(width > 0) || !(zoom > 0) || !(durationMs > 0)) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        const next: Record<number, string> = {};
        for (let index = first; index < first + count && !cancelled; index += 1) {
          const time = index * spacing;
          const key = frames ? frames[nearestIndex(frames, time)] : time;
          if (key >= durationMs) break;
          const cached = cache.current.get(key);
          if (cached) {
            next[key] = cached;
            continue;
          }
          try {
            const result = native && frames ? { uri: await readPreview(uri, key, () => !cancelled) }
              : await VideoThumbnails.getThumbnailAsync(uri, { time: key, quality: 0.4 });
            if (result?.uri) {
              if (cache.current.size >= 120) cache.current.delete(cache.current.keys().next().value!);
              cache.current.set(key, result.uri);
              next[key] = result.uri;
            }
          } catch {
            // 抽帧失败时格子留空，主画面仍然能定位
          }
        }
        if (!cancelled) setThumbs(next);
      })();
    }, 60);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [uri, first, count, spacing, zoom, width, durationMs, frames, suspended]);

  const edgeAt = (x: number): TrimEdge | null => {
    if (inMs == null || outMs == null) return null;
    const a = Math.abs(x - xOf(inMs));
    const b = Math.abs(x - xOf(outMs));
    if (Math.min(a, b) > 18) return null;
    return a === b ? active : a < b ? 'start' : 'end';
  };

  return (
    <View
      accessibilityLabel="胶片条"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={({ nativeEvent: e }) => {
        onScrubStart?.();
        const edge = edgeAt(e.locationX);
        const ms = edge === 'start' ? inMs! : edge === 'end' ? outMs! : currentMs;
        gesture.current = { x: e.pageX, ms, px: zoom, pinch: 0, edge };
        if (edge) setAnchor(currentMs);
      }}
      onResponderMove={({ nativeEvent: e }) => {
        const drag = gesture.current;
        if (e.touches.length >= 2) {
          const [a, b] = e.touches;
          const dist = Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
          if (!drag.pinch) {
            drag.pinch = dist;
            drag.edge = null;
            setAnchor(null);
          } else {
            setPxPerMs(Math.min(maxPx, Math.max(minPx, drag.px * dist / drag.pinch)));
          }
          return;
        }
        if (drag.pinch) return;
        const dx = e.pageX - drag.x;
        if (drag.edge) onEdgeChange?.(drag.edge, dragTime(drag.ms, dx, drag.px, durationMs));
        else if (active && onEdgeChange) onEdgeChange(active, dragTime(drag.ms, -dx, drag.px, durationMs));
        else onScrub(dragTime(drag.ms, -dx, drag.px, durationMs));
      }}
      onResponderRelease={() => setAnchor(null)}
      onResponderTerminate={() => setAnchor(null)}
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
      {cuts?.filter((ms) => xOf(ms) >= 0 && xOf(ms) <= width).map((ms) => (
        <View key={'cut-' + ms} pointerEvents="none" style={[styles.playhead, { left: xOf(ms), backgroundColor: colors.white, width: 1 }]} />
      ))}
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
    </View>
  );
}

const styles = StyleSheet.create({
  track: { height: 64, borderRadius: radius.md, backgroundColor: 'rgba(0,0,0,0.35)', overflow: 'hidden', justifyContent: 'center' },
  base: { ...StyleSheet.absoluteFill, backgroundColor: colors.surface2 },
  cell: { position: 'absolute', width: CELL, height: 56, top: 4, borderRadius: 4, backgroundColor: colors.surface },
  segment: { position: 'absolute', height: 6, bottom: 4, borderRadius: radius.pill, backgroundColor: colors.accent, opacity: 0.45 },
  selection: { position: 'absolute', top: 18, height: 28, backgroundColor: 'rgba(255,255,255,0.18)' },
  handle: { position: 'absolute', top: 12, width: 12, height: 40, borderRadius: 4, backgroundColor: colors.white },
  outHandle: { backgroundColor: colors.accent },
  playhead: { position: 'absolute', left: '50%', marginLeft: -1, width: 2, height: 64, backgroundColor: colors.accent },
});
