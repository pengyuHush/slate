import React, { useEffect, useRef, useState } from 'react';
import { Alert, Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { formatDuration, formatMoment } from '../domain/format';
import { colors, fontSize, radius, space } from '../theme/design';

import type { Material, Rating } from '../domain/types';
import { useStore } from '../store';
import type { PageGate } from './pk/PkHost';

const labels = { pending: '待筛选', backup: '备选', preferred: '首选', rejected: '淘汰' };
export interface MaterialRowProps {
  material: Material;
  onPress?: () => void;
  onDelete?: () => void;
  gate?: PageGate;
}

export function MaterialRow({material,onPress,onDelete,gate}: MaterialRowProps) {
  const {durationMs, createdAt, thumbUri, rating, takeNo, shotId} = material;
  const name = '第 ' + String(takeNo).padStart(2,'0') + ' 条';
  const [open,setOpen] = useState(false);
  const release=useRef<(() => void) | undefined>(undefined);
  useEffect(()=>()=>release.current?.(),[]);
  const close=()=>{
    setOpen(false);
    release.current?.();
    release.current=undefined;
  };
  const show=()=>{
    const done=gate?.acquire();
    if (gate && !done) return;
    release.current=done;
    setOpen(true);
  };
  const shot = useStore(state=>state.db.shots.find(s=>s.id===shotId));
  const readonly = !shot || shot.cancelled;
  const unconfirmed = material.ratingBeforeLoss === 'preferred' ||
    (rating === 'preferred' && !shot?.confirmedIds.includes(material.id));
  const label = material.availability === 'missing' ? '原片缺失'
    : material.availability === 'corrupt' ? '原片损坏'
    : unconfirmed ? '首选待复核' : labels[rating];
  const choose = (value:Rating) => {
    setOpen(false);
    const store=useStore.getState();
    const done=release.current;
    const save=()=>void store.rateTake(material.id,value).catch((e:Error)=>Alert.alert('评级失败',e.message)).finally(done);
    if(value==='preferred' && store.db.materials.some(m=>m.shotId===shotId && m.id!==material.id && m.rating==='preferred')) {
      Alert.alert('更换首选？','原首选会保留为备选。',[{text:'取消',onPress:done},{text:'更换',onPress:save}]);
    } else save();
  };
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}，${formatDuration(durationMs)}`}
        onPress={onPress}
        style={({ pressed }) => [styles.main, pressed && { opacity: 0.85 }]}
      >
        <View style={styles.thumb}>
          {thumbUri ? <Image source={{ uri: thumbUri }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
          <View style={styles.playBadge}>
            <Text style={styles.playGlyph}>▶</Text>
          </View>
        </View>
        <View style={styles.info}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            {formatDuration(durationMs)} · {formatMoment(createdAt)}
          </Text>
        </View>
      </Pressable>
      <View style={styles.actions}>
        <Pressable disabled={readonly} onPress={show} hitSlop={8} accessibilityRole="button" accessibilityLabel={name+'评级'}>
          <Text style={{color: rating==='preferred' ? colors.accent : colors.textSecondary}}>{label}</Text>
        </Pressable>
        {open && <Modal transparent visible onRequestClose={close} animationType="fade">
          <Pressable onPress={close} style={styles.overlay}>
            <View style={styles.menu}>
              <Text style={styles.meta}>{name} · 选择评级</Text>
              {(Object.keys(labels) as Rating[]).map(value=>(
                <Pressable key={value} onPress={()=>choose(value)} style={styles.choice}>
                  <Text style={[styles.name,value===rating && styles.starOn]}>{value==='preferred'&&unconfirmed?'重新确认首选':labels[value]}</Text>
                </Pressable>
              ))}
              <Pressable style={styles.choice} onPress={close}><Text style={styles.meta}>取消</Text></Pressable>
            </View>
          </Pressable>
        </Modal>}
        {!readonly && onDelete ? (
          <Pressable accessibilityRole="button" accessibilityLabel="删除素材" hitSlop={10} onPress={onDelete}>
            <Text style={[styles.action, styles.trash]}>🗑</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.sm,
    paddingRight: space.md,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
  },
  thumb: {
    width: 52,
    height: 68,
    borderRadius: radius.md,
    backgroundColor: colors.surface2,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playGlyph: { color: colors.white, fontSize: 9 },
  info: { flex: 1, gap: 4 },
  name: { fontSize: fontSize.body, fontWeight: '600', color: colors.textPrimary },
  meta: { fontSize: fontSize.xs, color: colors.textSecondary },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  action: { fontSize: 18 },
  starOn: { color: colors.accent },
  overlay:{flex:1,backgroundColor:'#0009',justifyContent:'flex-end'},
  menu:{backgroundColor:colors.bg,padding:space.lg,paddingBottom:40,borderTopLeftRadius:20,borderTopRightRadius:20},
  choice:{paddingVertical:14},
  trash: { color: colors.textTertiary, fontSize: 16 },
});
