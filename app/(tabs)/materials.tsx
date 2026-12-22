import { useRouter } from 'expo-router';
import { planShots,shotMaterials } from '../../src/domain/shot';
import { effectivePreferred, statusOf } from '../../src/domain/field';
import { ReviewEntry } from '../../src/components/ReviewEntry';
import { PkEntry } from '../../src/components/pk/PkEntry';
import { PkHost, usePkHost } from '../../src/components/pk/PkHost';
import React, { useMemo, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MediaPreview } from '../../src/components/MediaPreview';
import { EmptyState } from '../../src/components/SectionHeader';
import { MaterialRow } from '../../src/components/MaterialRow';
import { formatBytes } from '../../src/domain/format';
import { useStore } from '../../src/store';
import { colors, fontSize, space } from '../../src/theme/design';

export default function MaterialsScreen() {
  const insets = useSafeAreaInsets();
  const db = useStore((state) => state.db);
  const router=useRouter();
  const [pendingOnly,setPendingOnly]=useState(false);
  const deleteMaterial = useStore((state) => state.deleteMaterial);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const closePreview = useRef<(() => void) | undefined>(undefined);
  const list = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const scrollY = useRef(0);
  const plansY = useRef(new Map<string,number>());
  const rowsY = useRef(new Map<string,number>());
  const anchor = useRef<{id:string; offset:number; y:number; others:string[]} | null>(null);

  const groups = useMemo(() => {
    return db.plans.map((plan) => {
      const shots = planShots(db, plan.id);
      const rows = shots
        .map((shot,i) => ({
          number:i+1,
          shot,
          materials: shotMaterials(db,shot.id),
        }))
        .filter(row=>pendingOnly
          ? row.materials.length>0 && statusOf(db,row.shot)==='已通过' && !row.materials.some(m=>effectivePreferred(row.shot,m))
          : row.materials.length>0 || !!row.shot.pk);
      const extras = pendingOnly ? [] : plan.extras ?? [];
      const bytes = extras.reduce((sum, e) => sum + e.sizeBytes, 0) + rows.reduce((sum, row) => sum + row.materials.reduce((s, m) => s + m.sizeBytes, 0), 0);
      return { plan, rows, bytes, extras };
    }).filter((group) => group.rows.length > 0 || group.extras.length > 0);
  }, [db,pendingOnly]);

  const rowY = (id:string) => {
    const shot = db.shots.find(s=>s.id===id);
    return (plansY.current.get(shot?.planId ?? '') ?? 0)+(rowsY.current.get(id) ?? 0);
  };
  const pk = usePkHost({
    source:'素材',
    blocked:()=>!!previewId,
    beforeOpen:shot=>{
      const ids=groups.flatMap(g=>g.rows.map(row=>row.shot.id));
      const i=ids.indexOf(shot.id);
      anchor.current={id:shot.id,y:scrollY.current,offset:rowY(shot.id)-scrollY.current,
        others:ids.slice(i+1).concat(ids.slice(0,i).reverse())};
      return true;
    },
    onReturn:()=>{
      const saved=anchor.current;
      if(!saved) return;
      const ids=new Set(groups.flatMap(g=>g.rows.map(row=>row.shot.id)));
      requestAnimationFrame(()=>{
        const target=saved.others.find(id=>ids.has(id));
        const y=ids.has(saved.id) ? saved.y : target ? rowY(target)-Math.max(0,saved.offset) : 0;
        list.current?.scrollTo({y:Math.max(0,y),animated:false});
      });
    },
  });

  const preview = db.materials.find((m) => m.id === previewId);
  const owner=db.shots.find(s=>s.id===preview?.shotId);
  const totalBytes = groups.reduce((sum, g) => sum + g.bytes, 0);

  return (
    <>
      <ScrollView
        ref={list}
        onScroll={e=>{scrollY.current=e.nativeEvent.contentOffset.y;}}
        scrollEventThrottle={32}
        accessibilityElementsHidden={pk.opened} importantForAccessibility={pk.opened?'no-hide-descendants':'auto'}
        style={styles.screen}
        contentContainerStyle={[styles.content, { paddingTop: insets.top + space.md, paddingBottom: 110 + insets.bottom }]}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.title}>素材</Text>
        <Text style={styles.subtitle}>共 {formatBytes(totalBytes)}，按计划与镜头分组</Text>

        <Pressable onPress={()=>setPendingOnly(!pendingOnly)} style={{paddingVertical:10}}>
          <Text style={{color:colors.accent}}>{pendingOnly?'显示全部素材':'已通过 · 未选首选'}</Text>
        </Pressable>
        {pendingOnly && !groups.length ? <Text style={styles.subtitle}>没有待选首选的镜头</Text> : groups.length === 0 ? (
          <EmptyState glyph="🎥" title="还没有拍过素材" hint="从计划里拍摄或加拍，原片会按计划归档到这里" />
        ) : (
          groups.map((group) => (
            <View key={group.plan.id} style={styles.group} onLayout={e=>{plansY.current.set(group.plan.id,e.nativeEvent.layout.y);}}>
              <View style={{flexDirection:'row',alignItems:'center',gap:12}}>
                <Text style={[styles.groupName,{flex:1}]}>{group.plan.title}</Text>
                <Pressable hitSlop={10} onPress={()=>router.push(`/plan/${group.plan.id}/archive`)}><Text style={{color:colors.accent}}>交付</Text></Pressable>
              </View>
              {group.rows.some(row=>row.materials.length>0) && <ReviewEntry plan={group.plan} gate={pk} />}
              {group.extras.length > 0 && <Pressable accessibilityRole="button" style={styles.extras}
                onPress={() => router.push(`/plan/${group.plan.id}/extras`)}>
                <Text style={styles.extraTitle}>临时加拍 · {group.extras.length} 条</Text>
                <Text style={styles.extraHint}>查看与整理  ›</Text>
              </Pressable>}
              {group.rows.map((row) => (
                <View key={row.shot.id} style={styles.shotBlock} onLayout={e=>{rowsY.current.set(row.shot.id,e.nativeEvent.layout.y);}}>
                  <Text style={styles.shotName}>
                    {String(row.number).padStart(2, '0')} · {row.shot.name}（{row.materials.length}）
                  </Text>
                  {!row.shot.cancelled && (row.materials.length ?
                    <ReviewEntry plan={group.plan} shotId={row.shot.id} replay={pendingOnly} gate={pk}>
                      <PkEntry shot={row.shot} materials={row.materials} host={pk}/>
                    </ReviewEntry>
                    : <PkEntry shot={row.shot} materials={row.materials} host={pk}/>)}
                  {row.materials.map((material) => (
                    <MaterialRow
                      key={material.id}
                      material={material}
                      gate={pk}
                      onPress={() => {
                        const release=pk.acquire();
                        if(!release) return;
                        closePreview.current=release;
                        setPreviewId(material.id);
                      }}
                      onDelete={() => {
                        const release=pk.acquire();
                        if(!release) return;
                        Alert.alert('删除素材？', '会同时删掉本地文件，不能恢复。', [
                          { text: '取消', style: 'cancel',onPress:release },
                          { text: '删除', style: 'destructive', onPress: () => void deleteMaterial(material.id).catch(()=>undefined).finally(release) },
                        ]);
                      }}
                    />
                  ))}
                </View>
              ))}
            </View>
          ))
        )}
      </ScrollView>

      {preview && <MediaPreview uri={preview.uri} title={`${owner?.name ?? '素材'} · 第 ${String(preview.takeNo).padStart(2,'0')} 条`} onClose={() => {setPreviewId(null);closePreview.current?.();}} />}
      <PkHost host={pk}/>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: space.lg, gap: space.lg },
  title: { fontSize: fontSize.hero, fontWeight: '700', color: colors.textPrimary },
  subtitle: { fontSize: fontSize.body, color: colors.textSecondary, marginTop: -8 },
  group: { gap: space.sm },
  groupName: { fontSize: fontSize.lg, fontWeight: '600', color: colors.textPrimary },
  extras: { flexDirection:'row', alignItems:'center', justifyContent:'space-between', backgroundColor:colors.surface,
    padding:space.lg, borderRadius:14 },
  extraTitle: { color:colors.textPrimary, fontWeight:'600', fontSize:fontSize.md },
  extraHint: { color:colors.accent, fontSize:fontSize.body },
  shotBlock: { gap: 6 },
  shotName: { fontSize: fontSize.xs, color: colors.textTertiary },
});
