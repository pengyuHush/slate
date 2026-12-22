import React, { useEffect, useRef, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { candidate, statusOf, summarizeScope } from '../domain/field';
import { shootingOrder, wrapScope } from '../domain/shootingRound';
import type { FieldFilter, Plan } from '../domain/types';
import { useStore } from '../store';
import { colors, fontSize, radius, space } from '../theme/design';
import { allShots, Choice } from './FieldFilters';
import { LoopVideo } from './LoopVideo';
import { PrimaryButton } from './PrimaryButton';

export function WrapSheet({ plan, filter, visible, close, shoot, undo }: {
  plan: Plan;
  filter: FieldFilter;
  visible: boolean;
  close: () => void;
  shoot: (id: string) => void;
  undo?: () => void;
}) {
  const db = useStore(state => state.db);
  const [whole, setWhole] = useState(false);
  const [preview, setPreview] = useState<string>();
  const [verified, setVerified] = useState<{ key: string; ok: boolean }>();
  const [retry, setRetry] = useState(0);
  const saving = useRef(false);
  const offset = useRef(0);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const insets = useSafeAreaInsets();
  const people = db.tags.filter(t => t.dimension === 'person' && t.role !== 'empty' && filter.tagIds.includes(t.id));
  const scoped = people.length && !whole;
  const shots = wrapScope(db, plan.id, scoped ? filter : allShots);
  const stats = summarizeScope(db, shots);
  const global = summarizeScope(db, shootingOrder(db, plan.id));
  const scopeKey = JSON.stringify(shots.map(s => s.id));
  const ids = new Set(shots.map(s => s.id));
  const filesKey = JSON.stringify(db.materials.filter(m => ids.has(m.shotId)).map(m => [m.id, m.uri]));
  const candidates = db.materials.filter(m => m.shotId === preview && candidate(m));
  const [selected, setSelected] = useState<string>();
  const current = candidates.find(m => m.id === selected) ?? candidates[0];
  const [failed, setFailed] = useState<string>();

  const key = JSON.stringify([scopeKey, filesKey, retry]);
  const verification = verified?.key !== key ? 'checking' : verified.ok ? 'ready' : 'unknown';

  useEffect(() => {
    if (!visible) return;
    let active = true;
    useStore.getState().checkMedia(JSON.parse(scopeKey))
      .then(ok => { if (active) setVerified({ key, ok }); })
      .catch(() => { if (active) setVerified({ key, ok: false }); });
    return () => { active = false; };
  }, [scopeKey, key, visible]);

  const confirm = async () => {
    if (!current || saving.current) return;
    saving.current = true;
    try {
      await useStore.getState().decideTake(current.id, 'confirm', 'wrap');
      setPreview(undefined);
    } catch (error) {
      Alert.alert('确认失败', String(error));
    } finally {
      saving.current = false;
    }
  };
  const back = () => preview ? setPreview(undefined) : close();

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={back}>
      <View style={styles.shade}>
        <View style={[styles.panel, { paddingBottom: insets.bottom + space.md }]}>
          <View style={styles.row}>
            <Text style={styles.title}>{preview ? '确认候选 · ' + shots.find(s => s.id === preview)?.name : '收工检查'}</Text>
            <Choice label={preview ? '返回检查' : '关闭'} onPress={back} />
          </View>
          {preview ? <>
            {current ? <>
              <LoopVideo key={current.id} uri={current.uri} style={{ flex: 1 }} onError={() => setFailed(current.id)} />
              <ScrollView horizontal style={{ flexGrow: 0 }}>
                {candidates.map(m => (
                  <Choice key={m.id} label={`第${String(m.takeNo).padStart(2, '0')}条`} active={m === current}
                    onPress={() => setSelected(m.id)} />
                ))}
              </ScrollView>
              {failed === current.id ? <Text style={styles.note}>无法播放，返回检查或换一条</Text> :
                <PrimaryButton label="确认可用" onPress={confirm} />}
            </> : <Text style={styles.note}>没有可用原片，请返回检查</Text>}
          </> : <>
            <View style={styles.row}>
              {people.length > 0 && <Choice label={`全部${people.map(t => t.name).join('、')}镜头`}
                active={!!scoped} onPress={() => { offset.current = 0; setWhole(false); }} />}
              <Choice label="全计划" active={!scoped} onPress={() => { offset.current = 0; setWhole(true); }} />
              {undo && <Choice label="撤销上一步" onPress={undo} />}
            </View>
            <Text style={styles.note}>已忽略光线、地点及状态等条件</Text>
            {verification === 'checking' ? <Text style={styles.note}>正在核对原片…</Text> :
              verification === 'unknown' ? <Choice label="尚有原片待核对 · 重试" onPress={() => setRetry(retry + 1)} /> :
              <Text style={styles.title}>{stats.target ? `已通过 ${stats.approved}/${stats.target} · 全片剩 ${global.remaining} 镜` : '无拍摄目标'}</Text>}
            <ScrollView ref={scroll} onScroll={event => { offset.current = event.nativeEvent.contentOffset.y; }}
              onContentSizeChange={() => scroll.current?.scrollTo({ y: offset.current, animated: false })}
              contentContainerStyle={{ gap: space.sm }}>
              {(['需补拍', '待确认', '未拍'] as const).map(status => {
                const group = shots.filter(s => statusOf(db, s) === status);
                return group.length ? (
                  <View key={status} style={{ gap: space.sm }}>
                    <Text style={styles.note}>{status} · {group.length}</Text>
                    {group.map(s => (
                      <Pressable key={s.id} accessibilityRole="button" style={styles.item} onPress={() => {
                        if (status === '待确认') {
                          setSelected(undefined);
                          setFailed(undefined);
                          setPreview(s.id);
                        } else { setVerified(undefined); shoot(s.id); }
                      }}>
                        <Text style={styles.name}>{String(plan.editOrder.indexOf(s.id) + 1).padStart(2, '0')}  {s.name}</Text>
                        <Text style={styles.link}>{status === '待确认' ? '看候选' : '去拍摄'} ›</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null;
              })}
            </ScrollView>
          </>}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  shade: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.scrim },
  panel: { height: '85%', borderTopLeftRadius: radius.panel, borderTopRightRadius: radius.panel, padding: space.lg, backgroundColor: colors.surface, gap: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  title: { flexShrink: 1, color: colors.textPrimary, fontSize: fontSize.lg, fontWeight: '600' },
  note: { color: colors.textSecondary, fontSize: fontSize.sm },
  item: { flexDirection: 'row', gap: space.sm, backgroundColor: colors.surface2, padding: space.md, borderRadius: radius.md },
  name: { flex: 1, color: colors.textPrimary },
  link: { color: colors.accent },
});
