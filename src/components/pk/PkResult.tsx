import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { derivePk, describePkResult } from '../../domain/pk';
import type { PkSession } from '../../domain/types';
import { colors, radius, space, typography } from '../../theme/design';

export const takeName = (n:number) => '第 '+String(n).padStart(2,'0')+' 条';

export function PkResult({session,disabled,onConfirm,onRetry}:{
  session:PkSession; disabled:boolean; onConfirm:()=>void; onRetry:(id:string)=>void;
}) {
  const {winnerId,canConfirm,played,untested,messages}=describePkResult(session);
  const {skipped}=derivePk(session);
  const label=takeName(session.roster.find(m=>m.id===winnerId)!.takeNo);
  return <ScrollView style={styles.container} contentContainerStyle={styles.body} bounces={false}>
    <Text style={typography.sectionTitle}>{untested ? '还有 '+untested+' 条未比' : '本镜比较完成'}</Text>
    <Text style={typography.body}>已比 {played} 轮{skipped.length ? ' · 暂跳 '+skipped.length+' 条' : ''}</Text>
    <View style={styles.notes}>{messages.map(line=><Text key={line} style={typography.bodyStrong}>{line}</Text>)}</View>
    {canConfirm && <Pressable accessibilityRole="button" disabled={disabled} onPress={onConfirm}
      style={({pressed})=>[styles.confirm,(pressed||disabled)&&styles.dim]}>
      <Text style={styles.label}>确认{label}为首选</Text>
    </Pressable>}
    {skipped.map(id=><Pressable accessibilityRole="button" key={id} style={styles.retry} disabled={disabled}
      onPress={()=>onRetry(id)}>
      <Text style={styles.retryText}>重试{takeName(session.roster.find(m=>m.id===id)!.takeNo)}</Text>
    </Pressable>)}
  </ScrollView>;
}

const styles=StyleSheet.create({
  container:{flex:1,backgroundColor:colors.surface,borderRadius:radius.xl},
  body:{flexGrow:1,alignItems:'center',justifyContent:'center',gap:space.xs,padding:space.md},
  notes:{gap:space.xxs,alignItems:'center',marginVertical:space.xs},
  confirm:{backgroundColor:colors.accent,paddingHorizontal:space.xl,paddingVertical:14,borderRadius:radius.md},
  label:{...typography.rowTitle,color:colors.onAccent},
  dim:{opacity:0.45},
  retry:{padding:space.md},retryText:{...typography.bodyStrong,color:colors.accent},
});
