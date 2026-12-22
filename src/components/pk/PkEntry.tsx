import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { candidate } from '../../domain/field';
import type { Material, Shot } from '../../domain/types';
import { useStore } from '../../store';
import { colors, radius, space, typography } from '../../theme/design';
import type { PkController } from './PkHost';

type Props = {
  shot: Shot;
  materials: Material[];
  host: PkController;
  disabled?: boolean;
  compact?: boolean;
};

export function PkEntry({shot,materials,host,disabled,compact}:Props) {
  const count = materials.filter(m=>m.shotId===shot.id && candidate(m)).length;
  const existing = shot.pk;
  if (shot.cancelled || (!existing && count<2)) return null;
  const unavailable = existing && ('blocked' in existing || count<2);
  const label = unavailable ? '查看 PK 暂存' : existing ? '继续 PK' : '同镜 PK';

  function discard() {
    if (!existing) return;
    const release = host.acquire();
    if (!release) return;
    Alert.alert('放弃暂存的 PK？','只清除本镜的比较进度，原片和正式评级保持不变。',[
      {text:'取消',style:'cancel',onPress:release},
      {text:'放弃暂存',style:'destructive',onPress:async()=>{
        try { await useStore.getState().discardPk(existing); }
        catch (e) { Alert.alert('暂存未清除', e instanceof Error ? e.message : '请重试'); }
        finally { release(); }
      }},
    ],{cancelable:false});
  }
  return <View style={styles.row}>
    <Pressable accessibilityRole="button" accessibilityLabel={label}
      disabled={disabled || host.opened} onPress={()=>host.open(shot)}
      style={({pressed})=>[styles.entry,compact && styles.compact,(pressed || disabled) && styles.dim]}>
      <Text style={styles.label}>{label}</Text>
    </Pressable>
    {!compact && existing && <Pressable accessibilityRole="button" accessibilityLabel="放弃暂存的 PK"
      disabled={disabled || host.opened} onPress={discard} style={styles.discard}>
      <Text style={typography.caption}>放弃暂存</Text>
    </Pressable>}
  </View>;
}

const styles=StyleSheet.create({
  row:{flexDirection:'row',alignItems:'center'},
  entry:{minHeight:40,justifyContent:'center',paddingHorizontal:space.md,borderRadius:radius.md,backgroundColor:colors.accentSoft},
  compact:{minHeight:36,paddingHorizontal:space.sm},
  label:{...typography.bodyStrong,color:colors.accent},
  discard:{padding:space.sm,minHeight:40,justifyContent:'center'},
  dim:{opacity:0.5},
});
