import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, fontSize, space } from '../../theme/design';

export interface CaptureGridProps {
  grid: boolean;
  level: boolean;
  rollDegrees: number;
}

/** 取景辅助层：九宫格 + 水平仪，不接收触摸。 */
export function CaptureGrid({ grid, level, rollDegrees }: CaptureGridProps) {
  const levelOk = Math.abs(rollDegrees) < 1.5;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {grid ? (
        <>
          <View style={[styles.vLine, { left: '33.33%' }]} />
          <View style={[styles.vLine, { left: '66.66%' }]} />
          <View style={[styles.hLine, { top: '33.33%' }]} />
          <View style={[styles.hLine, { top: '66.66%' }]} />
        </>
      ) : null}
      {level ? (
        <View style={styles.levelWrap}>
          <View style={[styles.levelLine, levelOk && styles.levelLineOk]} />
          <Text style={[styles.levelText, levelOk && styles.levelTextOk]}>
            {levelOk ? '水平' : `${Math.round(rollDegrees)}°`}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  vLine: { position: 'absolute', top: 0, bottom: 0, width: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.28)' },
  hLine: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.28)' },
  levelWrap: { position: 'absolute', top: '46%', left: space.xxl, right: space.xxl, alignItems: 'center', gap: 6 },
  levelLine: { width: '100%', height: 2, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.5)' },
  levelLineOk: { backgroundColor: colors.success },
  levelText: { color: colors.textSecondary, fontSize: fontSize.xs, fontVariant: ['tabular-nums'] },
  levelTextOk: { color: colors.success, fontWeight: '600' },
});
