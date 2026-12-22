import { useFocusEffect, useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, FlatList, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { ExtraPlayback } from '../../../src/components/ExtraPlayback';
import { twoDigits } from '../../../src/components/ReviewEntry';
import { formatClipTime, formatMoment } from '../../../src/domain/format';
import { planShots } from '../../../src/domain/shot';
import { useStore } from '../../../src/store';
import { colors, radius, space, typography } from '../../../src/theme/design';

export default function ExtrasScreen() {
  const {planId} = useLocalSearchParams<{planId:string}>();
  const db = useStore(s => s.db);
  const ready = useStore(s => s.ready);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const plan = db.plans.find(p => p.id === planId);
  const extras = plan?.extras ?? [];
  const [previewId, setPreview] = useState<string>();
  const [movingId, setMoving] = useState<string>();
  const [message, setMessage] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const preview = extras.find(e => e.id === previewId);
  const moving = extras.find(e => e.id === movingId);
  const choices = moving ? planShots(db,planId).map((shot,i) => ({shot,no:i+1}))
    .filter(({shot}) => !shot.cancelled) : [];

  useFocusEffect(useCallback(() => {
    setVisible(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
    const sub = AppState.addEventListener('change',state => setVisible(state === 'active'));
    return () => { setVisible(false); sub.remove(); };
  },[]));
  useEffect(() => {
    if (ready && !plan && visible) router.replace('/');
  },[plan,ready,visible,router]);

  function dismiss() {
    if (lock.current) return;
    if (movingId) setMoving(undefined);
    else if (previewId) setPreview(undefined);
    else if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/materials');
  }
  usePreventRemove(busy || !!moving || !!preview, dismiss);

  async function move(id:string, shotId:string) {
    if (lock.current || !visible) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = await useStore.getState().moveExtra(planId,id,shotId);
      setMoving(undefined);
      setPreview(undefined);
      setMessage('已移入 ' + twoDigits(result.shotNo) + ' · 第 ' + twoDigits(result.takeNo) + ' 条');
    } catch (error) {
      Alert.alert('未能移入镜头',error instanceof Error ? error.message : '请检查原片并重试');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  if (!plan) return null;
  return <SafeAreaView style={styles.screen}>
    <View style={styles.header}>
      <Pressable onPress={dismiss} accessibilityLabel="返回" accessibilityRole="button" style={styles.button}>
        <Text style={typography.rowTitle}>‹ 返回</Text>
      </Pressable>
      <Text numberOfLines={1} style={styles.plan}>{plan.title}</Text>
    </View>
    <FlatList data={extras} keyExtractor={e => e.id} contentContainerStyle={styles.content}
      ListHeaderComponent={<View style={styles.intro}>
        <Text style={typography.screenTitle}>临时加拍{extras.length ? ' · '+extras.length+' 条' : ''}</Text>
        <Text style={typography.body}>可直接交付，移入镜头后参与初筛。</Text>
        {!!message && <Text accessibilityLiveRegion="polite" style={styles.success}>{message}</Text>}
      </View>}
      ListEmptyComponent={<Text style={typography.body}>没有待整理的加拍</Text>}
      renderItem={({item}) => {
        const name = '第 '+twoDigits(item.extraNo)+' 条';
        return <View style={styles.row}>
          <Pressable style={styles.main} accessibilityRole="button" accessibilityLabel={'预览加拍'+name}
            onPress={() => {setPreview(item.id); setMessage('');}}>
            <View style={styles.thumb}>
              {!!item.thumbUri && <Image source={{uri:item.thumbUri}} style={StyleSheet.absoluteFill} />}
              <Text style={styles.play}>▶</Text>
            </View>
            <View style={styles.info}>
              <Text style={typography.rowTitle}>{name}</Text>
              <Text style={typography.numeric}>{formatClipTime(item.durationMs)}</Text>
              <Text style={typography.caption}>{formatMoment(item.createdAt)}</Text>
              {['missing','corrupt'].includes(item.availability) &&
                <Text style={styles.warning}>{item.availability==='missing'?'上次检查缺片':'原片已损坏'}</Text>}
            </View>
          </Pressable>
          <Pressable style={styles.button} accessibilityRole="button" accessibilityLabel={'移入镜头，'+name}
            onPress={() => {setMoving(item.id);setMessage('');}}>
            <Text style={styles.action}>移入镜头</Text>
          </Pressable>
        </View>;
      }} />
    {(preview || moving) && <Modal visible transparent animationType="fade" onRequestClose={dismiss}>
      {preview && <View style={[styles.screen,{paddingTop:insets.top,paddingBottom:insets.bottom}]}>
        <View style={styles.header}>
          <Pressable style={styles.button} accessibilityRole="button" accessibilityLabel="关闭预览" onPress={dismiss}>
            <Text style={typography.rowTitle}>‹ 关闭</Text>
          </Pressable>
          <Text style={typography.rowTitle}>加拍 · 第 {twoDigits(preview.extraNo)} 条</Text>
          <Pressable style={styles.button} accessibilityRole="button" accessibilityLabel="预览中移入镜头"
            onPress={() => setMoving(preview.id)}><Text style={styles.action}>移入镜头</Text></Pressable>
        </View>
        <ExtraPlayback key={preview.id} take={preview} active={visible && !moving && !busy} />
      </View>}
      {moving && <View style={styles.overlay} accessibilityViewIsModal>
        <Pressable style={StyleSheet.absoluteFill} onPress={dismiss} accessible={false} />
        <View style={[styles.sheet,{paddingBottom:insets.bottom+space.md}]}>
          <View style={styles.header}>
            <Text style={typography.sectionTitle}>第 {twoDigits(moving.extraNo)} 条移入镜头</Text>
            <Pressable style={styles.button} onPress={dismiss} accessibilityRole="button" disabled={busy}>
              <Text style={typography.body}>{busy?'正在移入…':'取消'}</Text>
            </Pressable>
          </View>
          {!choices.length && <Text style={typography.body}>暂无可选镜头，可先保留在临时加拍。</Text>}
          <ScrollView>
            {choices.map(({shot,no}) => <Pressable key={shot.id} accessibilityRole="button" disabled={busy}
              style={styles.choice} onPress={() => void move(moving.id,shot.id)}>
              <Text style={typography.rowTitle}>{twoDigits(no)} · {shot.name}</Text>
            </Pressable>)}
          </ScrollView>
        </View>
      </View>}
    </Modal>}
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  screen: {flex:1,backgroundColor:colors.bg},
  header: {flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingHorizontal:space.xs},
  plan: {...typography.body,flex:1,textAlign:'right',paddingRight:space.md},
  content: {padding:space.lg,gap:space.sm},
  intro: {gap:space.sm,marginBottom:space.md},
  row: {flexDirection:'row',alignItems:'center',backgroundColor:colors.surface,borderRadius:radius.lg,padding:space.sm},
  main: {flex:1,flexDirection:'row',alignItems:'center',gap:space.md},
  thumb: {width:58,height:78,borderRadius:radius.md,backgroundColor:colors.surface2,overflow:'hidden',
    alignItems:'center',justifyContent:'center'},
  play: {...typography.caption,color:colors.white,backgroundColor:colors.overlay,borderRadius:radius.pill,
    width:26,lineHeight:26,textAlign:'center',overflow:'hidden'},
  info: {flex:1,gap:space.xxs},
  warning: {...typography.caption,color:colors.tagAmber},
  action: {...typography.bodyStrong,color:colors.accent},
  button: {padding:space.md,minHeight:44,justifyContent:'center'},
  success: {...typography.bodyStrong,color:colors.success},
  overlay: {...StyleSheet.absoluteFill,backgroundColor:colors.overlay,justifyContent:'flex-end'},
  sheet: {maxHeight:'80%',backgroundColor:colors.surface,borderTopLeftRadius:radius.panel,
    borderTopRightRadius:radius.panel,paddingHorizontal:space.lg,paddingTop:space.sm},
  choice: {paddingVertical:space.lg,borderTopWidth:StyleSheet.hairlineWidth,borderTopColor:colors.border},
});
