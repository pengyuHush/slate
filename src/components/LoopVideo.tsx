import { useFocusEffect } from 'expo-router';
import { useVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import React, { useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { reachedEnd } from '../domain/clip';
import { colors } from '../theme/design';

/** 每路播放器最多缓冲 32MB、向前 8 秒。本地视频默认会占约 200MB，两路会顶满 256MB 堆。 */
const PLAYER_BUFFER = {
  preferredForwardBufferDuration: 8,
  maxBufferBytes: 33_554_432,
  prioritizeTimeOverSizeThreshold: false,
  minBufferForPlayback: 1,
} as const;

function applySeek(player: VideoPlayer, ms: number): void {
  player.currentTime = Math.max(0, ms) / 1000;
}

function applyPlay(player: VideoPlayer): void {
  player.play();
}

function applyPause(player: VideoPlayer): void {
  player.pause();
}

function applyInterval(player: VideoPlayer, seconds: number): void {
  player.timeUpdateEventInterval = seconds;
}

function applyRate(player: VideoPlayer, rate: number): void {
  player.playbackRate = rate;
}

export interface LoopVideoHandle {
  player: VideoPlayer;
  seekTo: (ms: number) => void;
  play: () => void;
  pause: () => void;
}

export interface LoopVideoProps {
  uri: string;
  /** 循环区间；不传则整段播放 */
  startMs?: number;
  endMs?: number;
  autoPlay?: boolean;
  contentFit?: 'contain' | 'cover';
  style?: ViewStyle;
  onTimeUpdate?: (currentMs: number) => void;
  onError?: () => void;
  onEnd?: () => void;
  updateInterval?: number;
  detached?: boolean;
  handleRef?: React.Ref<LoopVideoHandle>;
  /** 关闭循环守卫（拆解页需要自由播放） */
  loopRange?: boolean;
  /** 参考镜头倍速。0 到 16，默认 1。不改变音调校正。 */
  playbackRate?: number;
}

/**
 * 参考镜头播放器：只播放 [startMs, endMs]，到 endMs 回到 startMs（design.md 6.2）。
 * 不使用 expo-video 的原生控件，避免与设计稿播放器 UI 冲突。
 */
export function LoopVideo({
  uri,
  startMs = 0,
  endMs,
  autoPlay = true,
  contentFit = 'contain',
  style,
  onTimeUpdate,
  handleRef,
  onError,
  onEnd,
  updateInterval = 0.1,
  detached = false,
  loopRange = true,
  playbackRate = 1,
}: LoopVideoProps) {
  const rangeRef = useRef({ startMs, endMs, loopRange });
  const timeCallbackRef = useRef(onTimeUpdate);
  const guardRef = useRef(false);

  const player = useVideoPlayer(uri, (p) => {
    p.bufferOptions = PLAYER_BUFFER;
    p.timeUpdateEventInterval = updateInterval;
    p.loop = false;
    if (!loopRange) p.seekTolerance = { toleranceBefore: 0, toleranceAfter: 0 };
    applyRate(p, playbackRate);
    p.currentTime = startMs / 1000;
    if (autoPlay) p.play();
  });

  const focused = useRef(true);
  useEffect(() => {
    applyInterval(player, updateInterval);
  }, [player, updateInterval]);

  useEffect(() => {
    if (!onError) return;
    const subscription = player.addListener('statusChange', ({ status }) => {
      if (status === 'error') onError();
    });
    if (player.status === 'error') onError();
    return () => subscription.remove();
  }, [player, onError]);

  useEffect(() => {
    if (!onEnd) return;
    const subscription = player.addListener('playToEnd', () => {
      if (focused.current) onEnd();
    });
    return () => subscription.remove();
  }, [player, onEnd]);

  const seek = useCallback(
    (ms: number) => {
      applySeek(player, ms);
    },
    [player],
  );

  useImperativeHandle(
    handleRef,
    () => ({
      player,
      seekTo: seek,
      play: () => applyPlay(player),
      pause: () => applyPause(player),
    }),
    [player, seek],
  );

  useEffect(() => {
    rangeRef.current = { startMs, endMs, loopRange };
    timeCallbackRef.current = onTimeUpdate;
  }, [startMs, endMs, loopRange, onTimeUpdate]);

  useEffect(() => {
    const subscription = player.addListener('timeUpdate', ({ currentTime }) => {
      if (!focused.current) return;
      const ms = currentTime * 1000;
      timeCallbackRef.current?.(ms);
      const { startMs: from, endMs: to, loopRange: looping } = rangeRef.current;
      if (!looping || to === undefined) return;
      if (reachedEnd(ms, to) && !guardRef.current) {
        guardRef.current = true;
        applySeek(player, from);
        if (!player.playing) applyPlay(player);
        setTimeout(() => {
          guardRef.current = false;
        }, 150);
      }
    });
    return () => subscription.remove();
  }, [player]);

  useEffect(() => {
    seek(startMs);
    if (autoPlay) applyPlay(player);
  }, [player, seek, startMs, autoPlay]);

  useEffect(() => {
    applyRate(player, playbackRate);
  }, [player, playbackRate]);

  // 被新页面盖住的屏幕仍然挂载，不暂停就会在后台继续出声
  const resumeOnFocusRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      if (resumeOnFocusRef.current) applyPlay(player);
      resumeOnFocusRef.current = false;
      return () => {
        focused.current = false;
        resumeOnFocusRef.current = player.playing;
        applyPause(player);
      };
    }, [player]),
  );

  // The candidate grid borrows this player and renders its own single VideoView.
  if (detached) return null;

  return (
    <View style={[styles.wrap, style]}>
      <VideoView
        player={player}
        style={StyleSheet.absoluteFill}
        nativeControls={false}
        contentFit={contentFit}
        pointerEvents="none"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { backgroundColor: colors.surface2, overflow: 'hidden' },
});
