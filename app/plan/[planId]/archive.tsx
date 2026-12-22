import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { FolderCard } from '../../../src/components/FolderCard';
import { PrimaryButton } from '../../../src/components/PrimaryButton';
import { ScreenShell } from '../../../src/components/ScreenShell';
import { MAX_PACKAGE, planParts } from '../../../src/domain/exportParts';
import { takeLabel, type Scope } from '../../../src/domain/exportTree';
import { formatBytes } from '../../../src/domain/format';
import { planStats } from '../../../src/domain/shot';
import { canShareCsv, createBatch, deliver, inspect, outputName, RESERVE, restoreBatch, shareBatchCsv, type Action, type Batch } from '../../../src/lib/export';
import { listDeliveryHistory, needsReceiptOrRelease, sharedCopyUnavailable } from '../../../src/lib/deliveryHistory';
import { availableBytes } from '../../../src/lib/fs';
import { listLegacyCopies, releaseLegacyCopy, type LegacyCopy } from '../../../src/lib/legacyDelivery';
import { useStore } from '../../../src/store';
import { colors, fontSize, radius, space } from '../../../src/theme/design';

const labels: Record<Scope, string> = {
  default: '排除已淘汰', all: '全部原片', picks: '首选和备选', preferred: '仅首选',
};

export default function ArchiveScreen() {
  const router = useRouter();
  const { planId } = useLocalSearchParams<{ planId: string }>();
  const db = useStore(state => state.db);
  const plan = db.plans.find(p => p.id === planId);
  const stats = useMemo(() => planStats(db, planId), [db, planId]);
  const [scope, setScope] = useState<Scope>('default');
  const [batch, setBatch] = useState<Batch>();
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(0);
  const [history, setHistory] = useState<Batch[]>([]);
  const [historyError, setHistoryError] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const historyRevision = useRef(0);
  const loadHistory = useCallback(async () => {
    const token = ++historyRevision.current;
    try {
      const batches = await listDeliveryHistory(planId);
      if (historyRevision.current !== token) return;
      setHistory(batches);
      setHistoryError(false);
    } catch {
      if (historyRevision.current === token) setHistoryError(true);
    }
  }, [planId]);
  useFocusEffect(useCallback(() => {
    void loadHistory();
    return () => { historyRevision.current++; };
  }, [loadHistory]));
  const previous = useMemo(() => history.filter(saved =>
    saved.tree.planId === planId && saved.id !== batch?.id), [history, planId, batch?.id]);
  const [legacy, setLegacy] = useState<Awaited<ReturnType<typeof listLegacyCopies>>>();
  const [expanded, setExpanded] = useState(false);
  const [legacyError, setLegacyError] = useState(false);
  const legacyRevision = useRef(0);
  const loadLegacy = useCallback(async () => {
    const token = ++legacyRevision.current;
    try {
      const result = await listLegacyCopies(planId);
      if (token !== legacyRevision.current) return;
      setLegacy(result);
      setLegacyError(false);
    } catch {
      if (token === legacyRevision.current) setLegacyError(true);
    }
  }, [planId]);
  useFocusEffect(useCallback(() => {
    void loadLegacy();
    return () => { legacyRevision.current++; };
  }, [loadLegacy]));
  const locked = useRef(false);
  const revision = useRef(0);
  const current = useCallback(() => inspect(useStore.getState().db, planId, scope), [planId, scope]);
  const refresh = useCallback(async () => {
    if (locked.current) return;
    const token = ++revision.current;
    setBatch(undefined);
    setAccepted(false);
    setError('');
    try {
      const verify = useStore.getState().verifyDeliveryMedia;
      let verified = await verify(planId, scope);
      if (revision.current !== token) return;
      let tree = current();
      if (verified && tree.needsVerification) {
        verified = await verify(planId, scope);
        if (revision.current !== token) return;
        tree = current();
      }
      if (!verified || tree.needsVerification) {
        const blocked = tree.dirs.flatMap(dir => dir.missing.filter(f => f.reason === 'unknown')
          .map(f => takeLabel(dir, f.takeNo)));
        throw Error(blocked.join('、') + ' 原片暂时无法核实，请重新检查原片。');
      }
      const restored = await restoreBatch(tree);
      if (revision.current === token) setBatch(restored);
    } catch (e) {
      if (revision.current === token) setError(e instanceof Error ? e.message : '原片检查失败');
    }
  }, [current, planId, scope]);
  useFocusEffect(useCallback(() => {
    void refresh();
    return () => { revision.current++; };
  }, [refresh]));

  const parts = useMemo(() => batch ? planParts(batch.tree, batch.budget) : [], [batch]);
  const destinations = new Map<string, string>();
  parts.forEach((part, i) => part.files.forEach(file =>
    destinations.set(file.id, (part.kind === 'zip' ? '包 ' : '原片直传 ') + (i + 1))));
  const releaseOld = async (copy: LegacyCopy) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      await releaseLegacyCopy(copy);
    } catch (e) {
      Alert.alert('释放失败', e instanceof Error ? e.message : '请重试');
    } finally {
      await loadLegacy();
      locked.current = false;
      setBusy(false);
    }
  };
  const run = async (i: number, action: Action | 'csv', historical?: Batch) => {
    if (locked.current || (!batch && !historical)) return;
    locked.current = true;
    setBusy(true);
    setProgress(0);
    let failed = false;
    try {
      if (historical) {
        if (action === 'receive' || action === 'release') await deliver(historical, i, action, current);
      } else if (batch) {
        if (action === 'csv') await shareBatchCsv(batch, current);
        else setBatch(await deliver(batch, i, action, current, (n, total) => setProgress(Math.round(n * 100 / total))));
      }
    } catch (e) {
      failed = true;
      Alert.alert('交付未完成', e instanceof Error ? e.message : '请重试');
    } finally {
      if (action !== 'csv') await loadHistory();
      locked.current = false;
      setBusy(false);
      if (failed && !historical) void refresh();
    }
  };
  const free = availableBytes();
  const smaller = Math.max(0, Math.min(150 * 1024 ** 2, free - RESERVE));
  return (
    <ScreenShell title="素材归档" back>
      <ScrollView contentContainerStyle={styles.content}>
        {!plan ? <Text style={styles.title}>计划不存在</Text> : <>
          <Text style={styles.title}>{plan.title}</Text>
          <Text style={styles.sub}>{stats.shotDone} / {stats.shotCount} 个镜头已通过</Text>
          <Text style={styles.sub}>按成片顺序交付。精简范围只认已确认的首选。</Text>
          {([['default', 'all'], ['picks', 'preferred']] as const).map(row => (
          <View key={row[0]} style={styles.row}>
            {row.map(value => (
              <PrimaryButton key={value} size="sm" style={{ flex: 1 }}
                variant={scope === value ? 'primary' : 'outline'} disabled={busy}
                label={labels[value]} onPress={() => setScope(value)} />
            ))}
          </View>))}
          {historyError ? <PrimaryButton variant="outline" label="重试读取历史交付" onPress={loadHistory} /> :
            previous.length > 0 && <View style={styles.card}>
              <PrimaryButton variant="outline" label="历史交付" onPress={() => setShowHistory(!showHistory)} />
              {showHistory && <>
                <Text style={styles.hint}>请按电脑上的文件名核对。需要补发时，请使用当前预览。</Text>
                {previous.map(saved => {
                  const oldParts = planParts(saved.tree, saved.budget);
                  return <View key={saved.id} style={{ gap: space.sm }}>
                    <Text style={styles.sub}>批次 {saved.id} · {labels[saved.tree.scope]}</Text>
                    {saved.items.map((item, index) => needsReceiptOrRelease(item) && (
                      <View key={index} style={{ gap: space.sm }}>
                        <Text style={styles.sub}>{oldParts[index].kind === 'zip' ? '包' : '原片直传'} {index + 1} / {oldParts.length} · {item.status}</Text>
                        <Text style={styles.hint}>{item.sharedName}</Text>
                        {item.status === '已发起分享' ?
                          <PrimaryButton label="确认电脑已收到" variant="outline" disabled={busy}
                            onPress={() => run(index, 'receive', saved)} /> :
                          <PrimaryButton label="释放此项临时副本" variant="outline" disabled={busy}
                            onPress={() => Alert.alert('释放临时副本？', item.sharedName + '\n仅删除此项导出副本，保留拍摄原片。', [
                              { text: '取消' }, { text: '释放', onPress: () => void run(index, 'release', saved) },
                            ])} />}
                      </View>
                    ))}
                  </View>;
                })}
              </>}
            </View>}
          {legacyError ? <PrimaryButton variant="outline" label="重试读取旧版交付副本" onPress={loadLegacy} /> :
            legacy?.hasRecords && <View style={styles.card}>
              <Text style={styles.hint}>旧包不会自动续传。新版按当前范围重新生成。</Text>
              <PrimaryButton variant="outline" label="旧版交付副本" onPress={() => setExpanded(!expanded)} />
              {expanded && (!legacy.copies.length ? <Text style={styles.sub}>暂无可释放的旧版副本</Text> :
                legacy.copies.map(copy => (
                  <View key={copy.name} style={{ gap: space.sm }}>
                    <Text style={styles.sub}>批次 {copy.batchId} · {copy.name} · 可释放 {formatBytes(copy.bytes)}</Text>
                    <PrimaryButton label="释放旧版副本" variant="outline" disabled={busy}
                      onPress={() => Alert.alert('释放旧版副本？', copy.name + '\n仅删除此项已收到的副本，保留原片。', [
                        { text: '取消' }, { text: '释放', onPress: () => void releaseOld(copy) },
                      ])} />
                  </View>
                )))}
            </View>}
          {!error && !batch && <Text style={styles.sub}>正在核实原片…</Text>}
          {!!error && <Text style={styles.sub}>{error}</Text>}
          {batch && batch.tree.scope === scope && batch.tree.planId === planId && <>
            <FolderCard tree={batch.tree} destinations={destinations} />
            {batch.tree.missingCount > 0 && (
              <Text style={styles.sub}>缺失或损坏 {batch.tree.missingCount} 条。请核对上方镜头与条次。</Text>
            )}
            {!parts.length ? <PrimaryButton label="导出到电脑（zip）" disabled /> : <>
              <Text style={styles.sub}>批次 {batch.id} · 共 {parts.length} 项 · 可用空间 {formatBytes(free)}</Text>
              <Text style={styles.hint}>每项另留 {formatBytes(RESERVE)}。空间不足时直传使用原文件名。分享后请在电脑上核对。</Text>
              <Text style={styles.hint}>每个 ZIP 的 00_拍摄说明/清单.csv 只列本包视频。所有分享文件名确定后，可单独分享整批清单。</Text>
              {!!batch.tree.missingCount && !accepted &&
                <PrimaryButton label={`仅导出其余 ${batch.tree.fileCount} 条`} onPress={() => setAccepted(true)} />}
              {parts.map((part, i) => {
                const item = batch.items[i];
                const direct = part.kind === 'original';
                const received = item.status === '已确认收到';
                const unavailable = sharedCopyUnavailable(batch, part, i);
                return (
                  <View key={i} style={styles.card}>
                    <Text style={styles.sub}>{direct ? '原片直传' : '包'} {i + 1} · {part.files.length} 条 · {formatBytes(part.bytes)} · {item.status}</Text>
                    <Text style={styles.hint}>{item.sharedName ?? outputName(batch, part, i)}</Text>
                    {direct && (item.original || (item.status === '待生成' && free < part.bytes + RESERVE)) &&
                      <Text style={styles.sub}>原文件名 {part.files[0].uri.split('/').pop()}</Text>}
                    {unavailable && <Text style={styles.hint}>本机副本缺失或已变化，仍可核对电脑上的文件名。需要补发时请新建批次。</Text>}
                    {!received && !unavailable && <PrimaryButton
                      label={item.status !== '待生成' ? '重新分享' : direct ? '分享原片' : '导出到电脑（zip）'}
                      disabled={busy || (!!batch.tree.missingCount && !accepted)} onPress={() => run(i, 'share')} />}
                    {item.status === '已发起分享' && <PrimaryButton label="确认电脑已收到" disabled={busy}
                      variant="outline" onPress={() => run(i, 'receive')} />}
                    {received && !item.original && !item.released && <PrimaryButton label="释放此项临时副本"
                      variant="outline" disabled={busy} onPress={() => Alert.alert('释放临时副本？', '仅删除此项导出副本，保留拍摄原片。', [
                        { text: '取消' }, { text: '释放', onPress: () => void run(i, 'release') },
                      ])} />}
                  </View>
                );
              })}
              {busy && <Text style={styles.sub}>交付处理中 {progress}%</Text>}
              <PrimaryButton label="分享整批清单（CSV）" variant="outline"
                disabled={busy || !canShareCsv(batch) || (!!batch.tree.missingCount && !accepted)}
                onPress={() => run(0, 'csv')} />
              {batch.items.every(item => item.status === '已确认收到') && <Text style={styles.sub}>本批全部已收到</Text>}
              {batch.items.every(item => item.status === '待生成') && (
                <View style={styles.row}>
                  {smaller > 0 && <PrimaryButton size="sm" label="缩小分包" variant="outline" disabled={busy}
                    onPress={() => setBatch(createBatch(batch.tree, smaller))} />}
                  <PrimaryButton size="sm" label="逐条直传" variant="outline" disabled={busy}
                    onPress={() => setBatch(createBatch(batch.tree, 0))} />
                </View>
              )}
              <PrimaryButton label="新建标准批次" disabled={busy} variant="outline"
                onPress={() => setBatch(createBatch(batch.tree, MAX_PACKAGE))} />
            </>}
          </>}
          <PrimaryButton label="重新检查原片" variant="ghost" disabled={busy} onPress={refresh} />
          <PrimaryButton label="返回计划" variant="ghost" disabled={busy} onPress={() => router.dismissTo(`/plan/${plan.id}`)} />
        </>}
      </ScrollView>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, gap: space.md, paddingBottom: space.xxl },
  row: { flexDirection: 'row', gap: space.sm },
  card: { backgroundColor: colors.surface, borderRadius: radius.panel, padding: space.lg, gap: space.sm },
  title: { fontSize: fontSize.hero, fontWeight: '700', color: colors.textPrimary },
  sub: { fontSize: fontSize.body, color: colors.textSecondary, lineHeight: 20 },
  hint: { fontSize: fontSize.sm, color: colors.textTertiary },
});
