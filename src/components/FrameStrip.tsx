import { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import native, { readPreview } from '../../modules/shot-analysis';
import { nearestIndex } from '../domain/shotAnalysis';
import { colors, radius } from '../theme/design';

interface Props {
  uri: string;
  frames: number[];
  currentMs: number;
  onChoose: (ms: number) => void;
}

export function FrameStrip({ uri, frames, currentMs, onChoose }: Props) {
  const center = nearestIndex(frames, currentMs);
  const [images, setImages] = useState<Record<number, string>>({});
  useEffect(() => {
    let valid = true;
    const timer = setTimeout(async () => {
      if (!native) return;
      const next: Record<number, string> = {};
      for (const offset of [0, -1, 1, -2, 2, -3, 3]) {
        if (!valid) return;
        const i = center + offset;
        if (i < 0 || i >= frames.length - 1) continue;
        try {
          const image = await readPreview(uri, frames[i], () => valid);
          if (image) next[i] = image;
          if (valid) setImages({ ...next });
        } catch { /* A missing thumbnail does not prevent stepping the player. */ }
      }
    }, 100);
    return () => { valid = false; clearTimeout(timer); };
  }, [center, frames, uri]);

  return (
    <View style={{ flexDirection: 'row', gap: 3 }}>
      {[-3, -2, -1, 0, 1, 2, 3].map((offset) => {
        const i = center + offset;
        const enabled = i >= 0 && i < frames.length - 1;
        return (
          <Pressable key={offset} accessibilityLabel={enabled ? '第' + (i + 1) + '帧' : undefined} disabled={!enabled}
            style={[styles.cell, i === center && styles.active]} onPress={() => onChoose(frames[i])}>
            {images[i] && <Image style={StyleSheet.absoluteFill} source={{ uri: images[i] }} />}
            {enabled && <Text style={styles.number}>{i + 1}</Text>}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  cell: { height: 50, flex: 1, justifyContent: 'flex-end', backgroundColor: colors.surface2, overflow: 'hidden', borderRadius: radius.sm },
  active: { borderColor: colors.accent, borderWidth: 2 },
  number: { textAlign: 'center', color: colors.white, backgroundColor: colors.overlay, fontSize: 10 },
});
