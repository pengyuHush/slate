import { useCallback, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LoopVideo, type LoopVideoHandle } from './LoopVideo';
import { colors, space } from '../theme/design';

interface Props {
  uri: string;
  title: string;
  startMs?: number;
  endMs?: number;
  onClose: () => void;
}

/** Mount once for the selected row. An omitted end plays the entire recording once. */
export function MediaPreview({ uri, title, startMs = 0, endMs, onClose }: Props) {
  const ref = useRef<LoopVideoHandle>(null);
  const [playing, setPlaying] = useState(true);
  const [ended, setEnded] = useState(false);
  const [failed, setFailed] = useState(false);
  const close = () => {
    ref.current?.pause();
    onClose();
  };
  const onEnd = useCallback(() => {
    if (!playing) return;
    if (endMs != null) {
      ref.current?.seekTo(startMs);
      ref.current?.play();
    } else {
      setEnded(true);
      setPlaying(false);
    }
  }, [startMs, endMs, playing]);
  const toggle = () => {
    if (playing) ref.current?.pause();
    else {
      if (ended) ref.current?.seekTo(startMs);
      setEnded(false);
      ref.current?.play();
    }
    setPlaying(!playing);
  };

  return (
    <Modal visible animationType="fade" onRequestClose={close}>
      <SafeAreaView style={styles.screen}>
        <View style={styles.header}>
          <Text style={styles.title} numberOfLines={1}>{title}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="关闭预览" onPress={close} hitSlop={10}>
            <Text style={styles.close}>关闭</Text>
          </Pressable>
        </View>
        {failed ? <Text style={styles.error}>无法播放，请检查本地视频是否还在。</Text> : (
          <Pressable style={styles.stage} accessibilityRole="button"
            accessibilityLabel={playing ? '暂停预览' : ended ? '重新播放' : '继续预览'} onPress={toggle}>
            <LoopVideo uri={uri} startMs={startMs} handleRef={ref} loopRange={false}
              updateInterval={endMs == null ? 0 : 0.016}
              onTimeUpdate={(ms) => {
                if (playing && endMs != null && ms >= endMs) ref.current?.seekTo(startMs);
              }}
              onEnd={onEnd} onError={() => setFailed(true)} style={StyleSheet.absoluteFill} />
            {!playing && <Text style={styles.play}>{ended ? '↻ 重播' : '▶'}</Text>}
          </Pressable>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000' },
  header: { flexDirection: 'row', alignItems: 'center', padding: space.lg, gap: space.md },
  title: { color: colors.white, flex: 1, fontSize: 16 },
  close: { color: colors.accent, fontSize: 16 },
  stage: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  error: { color: colors.textSecondary, padding: space.xl, textAlign: 'center' },
  play: { color: colors.white, fontSize: 24, padding: 20, backgroundColor: colors.overlay, borderRadius: 36 },
});
