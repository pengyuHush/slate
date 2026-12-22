import { useFocusEffect, usePreventRemove } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { derivePk, newPkCount, pkConflict } from '../../domain/pk';
import type { Material, PkSession, Shot } from '../../domain/types';
import { useStore } from '../../store';
import { colors, radius, space, typography } from '../../theme/design';
import { PkResult, takeName } from './PkResult';
import { PkStage } from './PkStage';
import { usePkSession } from './usePkSession';

type ReturnInfo = {shotId:string; winnerId?:string; interrupted:boolean};
type Options = {
  source:string;
  beforeOpen?:(shot:Shot)=>boolean;
  onReturn?:(info:ReturnInfo)=>void;
  blocked?:()=>boolean;
};
export type PageGate = {acquire:()=>undefined | (()=>void)};
export type PkController = ReturnType<typeof usePkHost>;

export function usePkHost({source,beforeOpen,onReturn,blocked}:Options) {
  const [origin,setOrigin]=useState<Shot>();
  const [focused,setFocused]=useState(true);
  const [shield,setShield]=useState(false);
  const current=useRef<symbol | null>(null);
  const owner=useRef<(()=>void) | undefined>(undefined);
  const timer=useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const blockedRef=useRef(blocked);
  const returnRef=useRef(onReturn);
  useLayoutEffect(()=>{
    blockedRef.current=blocked;
    returnRef.current=onReturn;
  },[blocked,onReturn]);
  const locked=useCallback(()=>!!current.current,[]);
  const acquire=useCallback(()=>{
    if(current.current || blockedRef.current?.()) return;
    const token=Symbol();
    current.current=token;
    return ()=>{if(current.current===token) current.current=null;};
  },[]);
  useFocusEffect(useCallback(()=>{
    setFocused(true);
    return ()=>setFocused(false);
  },[]));
  usePreventRemove(!!origin,()=>{});
  useEffect(()=>()=>clearTimeout(timer.current),[]);

  function open(shot:Shot) {
    if(!focused || shot.cancelled || origin) return;
    const release=acquire();
    if(!release) return;
    if(beforeOpen && !beforeOpen(shot)) return release();
    owner.current=release;
    setOrigin(shot);
  }

  function resumeShield() {
    clearTimeout(timer.current);
    timer.current=setTimeout(()=>{
      setShield(false);
      owner.current?.();
      owner.current=undefined;
    },300);
  }
  function close(interrupted:boolean,winnerId?:string) {
    if(!origin) return;
    setOrigin(undefined);
    if(winnerId) {
      setShield(true);
      resumeShield();
    } else {
      owner.current?.();
      owner.current=undefined;
    }
    returnRef.current?.({shotId:origin.id,winnerId,interrupted:interrupted || !focused});
  }
  return {opened:!!origin, origin, focused, source, open, close, locked, acquire, shield,
    touch:()=>clearTimeout(timer.current), lift:resumeShield};
}

export function PkHost({host}:{host:PkController}) {
  if(host.origin) return <Session origin={host.origin} host={host}/>;
  if(!host.shield) return null;
  return <View style={styles.shield} onStartShouldSetResponder={()=>true} onResponderGrant={host.touch}
    onResponderRelease={host.lift} onResponderTerminate={host.lift}/>;
}

function role(s:PkSession,m:Material,upper:boolean) {
  const pending=m.ratingBeforeLoss==='preferred'||(m.rating==='preferred' && m.id!==s.starId);
  const label = !upper ? '候选' : m.id===s.starId ? '★ 当前首选'
    : s.turns.some(t=>t.move==='promote') ? '暂时领先' : '起始条';
  return pending ? label+' · 待复核' : label;
}

function Session({origin,host}:{origin:Shot;host:PkController}) {
  const pk=usePkSession({origin,focused:host.focused,onClose:host.close});
  const {session:s,perform,busy,active,stage,status,problem}=pk;
  const db=useStore(state=>state.db);
  const shot=db.shots.find(item=>item.id===origin.id && item.planId===origin.planId);
  const plan=db.plans.find(p=>p.id===origin.planId);
  const pair=s && derivePk(s);
  const top=db.materials.find(m=>m.id===pair?.top);
  const bottom=db.materials.find(m=>m.id===pair?.bottom) ?? null;
  const conflict=s && !busy ? pkConflict(db,s) : null;
  const changed=problem?.action==='restart' ? problem.message :
    conflict || (problem?.conflict ? problem.message : undefined);
  const invalid=!!changed || !shot || shot.cancelled || !plan;
  const modalError=invalid || (!s && !!problem);
  const locked=busy || !active;
  const expanded=status.expanded && !modalError;
  const result=s?.mode==='result';
  const ready=status.top==='ready' && status.bottom==='ready';
  const extra=s ? newPkCount(db,s) : 0;
  const skipped=pair?.skipped ?? [];
  const rounds = (s?.roster.length ?? 1)-1;
  const played=pair?.played ?? 0;
  const error=problem && !modalError ? problem : undefined;
  const frozen=locked || (!!error && error.action!=='confirm');
  const back=()=>{
    if(locked) return;
    if(modalError) return void perform('close');
    if(error) return pk.dismissProblem();
    if(expanded) return stage.current?.collapse();
    if(s?.mode==='retry') return void perform('backToResult');
    if(result && pair?.remaining.length) return void perform('continue');
    void perform('leave');
  };
  const number=plan ? String(plan.editOrder.indexOf(origin.id)+1).padStart(2,'0') : '';
  const title=number+' · '+(shot?.name ?? origin.name);
  const canSkip=status.top==='ready' && status.bottom==='error';
  const decisionLocked=frozen || !ready;
  return <Modal visible testID="pk-modal" animationType="none" onRequestClose={back} presentationStyle="fullScreen">
    <SafeAreaView style={styles.screen} accessibilityViewIsModal>
      {!expanded && <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel={'返回'+host.source} disabled={locked}
          onPress={()=>void perform(modalError?'close':'leave')} style={styles.headerButton}>
          <Text style={typography.bodyStrong}>‹ {host.source}</Text>
        </Pressable>
        <Text style={styles.title} numberOfLines={1}>{title}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="撤回上一轮"
          disabled={frozen || !s?.turns.length || invalid} onPress={()=>void perform('undo')}
          style={[styles.headerButton, styles.undo, (!s?.turns.length || invalid) && styles.dim]}>
          <Text style={styles.link}>撤回</Text>
        </Pressable>
      </View>}
      {modalError ? <View style={styles.center}>
        <Text style={typography.sectionTitle}>{invalid ? '本次比较已失效' : '暂时无法比较'}</Text>
        <Text style={styles.message}>{changed || problem?.message || '镜头已取消或不存在'}</Text>
        {changed && !problem?.stale && shot && !shot.cancelled && shot.pk && <Pressable accessibilityRole="button"
          disabled={locked} style={styles.retry} onPress={()=>void perform('restart')}>
          <Text style={styles.link}>重新比较</Text>
        </Pressable>}
        <Pressable accessibilityRole="button" disabled={locked} style={styles.retry} onPress={()=>void perform('close')}>
          <Text style={typography.bodyStrong}>返回{host.source}</Text>
        </Pressable>
      </View> : s && top && pair ? <>
        {!expanded && <View style={styles.meta}>
          <Text style={styles.name}>PK 台</Text>
          <Text style={typography.caption}>{result ? '已比 '+played+' / '+rounds :
            s.mode==='retry'?'重试暂跳项':'第 '+(played+1)+' / '+rounds+' 轮'}</Text>
          <View style={styles.track}><View style={[styles.fill,{width:`${played/rounds*100}%`}]} /></View>
          {s.mode==='duel' ? <Pressable accessibilityRole="button" disabled={frozen || (!ready && played===0 && !skipped.length)}
            onPress={()=>void perform('finish')} style={styles.option}>
            <Text style={styles.link}>提前结束</Text>
          </Pressable> : s.mode==='retry' ? <Pressable accessibilityRole="button" disabled={frozen}
            onPress={()=>void perform('backToResult')} style={styles.option}><Text style={styles.link}>返回结果</Text></Pressable>
            : pair.remaining.length>0 && <Pressable accessibilityRole="button" accessibilityLabel="继续比较" disabled={frozen}
              onPress={()=>void perform('continue')} style={styles.option}><Text style={styles.link}>继续 PK</Text></Pressable>}
        </View>}
        <View style={styles.stage}>
          <PkStage ref={stage} key={s.id} top={top} bottom={bottom}
            topLabel={role(s,top,true)} bottomLabel={bottom?role(s,bottom,false):''}
            positions={s.positions} muted={pk.muted} active={active} busy={busy}
            autoPlayBottom={!!bottom && pk.autoId===bottom.id}
            onMute={pk.checkpoint} onCheckpoint={pk.checkpoint} onStatus={pk.setStatus} onInterrupt={pk.interrupt}
            result={result ? <PkResult session={s} disabled={frozen || status.top!=='ready'}
              onConfirm={()=>void perform('confirm')} onRetry={id=>void perform('retry',id)}/> : null}/>
        </View>
        {!expanded && <View>
          <Text numberOfLines={2} accessibilityLiveRegion="polite" style={styles.hint}>{extra
            ? '新增 '+extra+' 条将在下次 PK 参加' : result ? '确认前不会改动正式评级'
            : canSkip ? '暂跳不判负，结果中可重试' : '最后确认首选 · 落选不改评级'}</Text>
          <View style={styles.actions} pointerEvents={result?'none':'auto'}>
            {!result && bottom && (canSkip ?
              <Pressable accessibilityRole="button" disabled={frozen}
                style={styles.skip} onPress={()=>void perform(s.mode==='retry'?'backToResult':'skip')}>
                <Text style={typography.rowTitle}>{s.mode==='retry'?'返回结果区':'暂跳本条'}</Text>
              </Pressable> :
              (['keep','promote'] as const).map((action,i)=><Pressable key={action} accessibilityRole="button"
                disabled={decisionLocked} onPress={()=>void perform(action)}
                style={({pressed})=>[styles.choice,i===1 && styles.promote,(decisionLocked||pressed) && styles.dim]}>
                <Text style={[styles.choiceText,i===1 && styles.dark]}>{i===0?'保留上方':'改选下方'}</Text>
                <Text style={[typography.caption,i===1 && styles.dark]}>{takeName((i===0?top:bottom).takeNo)}</Text>
              </Pressable>))}
          </View>
        </View>}
        {error && <View accessibilityLiveRegion="assertive" style={styles.error}>
          <Text style={styles.message}>{error.message}</Text>
          {error.action==='leave' && <Text style={typography.caption}>已保存 {played} 轮，返回后可继续</Text>}
          <View style={styles.errorActions}>
            <Pressable accessibilityRole="button" style={styles.option}
              disabled={locked} onPress={()=>void perform(error.action,error.retryId)}>
              <Text style={styles.link}>重试</Text>
            </Pressable>
            <Pressable accessibilityRole="button" style={styles.option} onPress={pk.dismissProblem}>
              <Text style={styles.link}>取消</Text>
            </Pressable>
          </View>
          {error.action==='leave' &&
            <Pressable accessibilityRole="button" style={styles.option} onPress={()=>void perform('close')}>
              <Text style={styles.link}>放弃未保存的位置并返回</Text>
            </Pressable>}
        </View>}
      </> : <View style={styles.center}><Text style={typography.body}>正在检查原片…</Text></View>}
    </SafeAreaView>
  </Modal>;
}

const styles=StyleSheet.create({
  screen:{flex:1,backgroundColor:colors.bg,paddingHorizontal:space.md},
  shield:{...StyleSheet.absoluteFill,zIndex:9999,elevation:99},
  center:{flex:1,alignItems:'center',justifyContent:'center',gap:space.md,padding:space.lg},
  header:{flexDirection:'row',alignItems:'center',minHeight:44},
  headerButton:{minWidth:67,minHeight:44,justifyContent:'center'},
  undo:{alignItems:'flex-end'},
  link:{...typography.bodyStrong,color:colors.accent},
  title:{...typography.rowTitle,flex:1,textAlign:'center'},
  meta:{flexDirection:'row',alignItems:'center',gap:space.sm,minHeight:40,paddingBottom:space.xs},
  name:{...typography.sectionTitle,fontWeight:'800'},
  track:{flex:1,height:3,backgroundColor:colors.surface2,borderRadius:2},
  fill:{backgroundColor:colors.accent,height:3,borderRadius:2},
  option:{paddingVertical:10,paddingHorizontal:space.xs},
  stage:{flex:1},
  hint:{...typography.caption,textAlign:'center',marginVertical:space.sm},
  actions:{height:66,flexDirection:'row',gap:space.md,paddingBottom:space.sm},
  choice:{flex:1,justifyContent:'center',alignItems:'center',gap:2,backgroundColor:colors.surface2,borderRadius:radius.lg},
  promote:{backgroundColor:colors.accent},
  choiceText:{...typography.sectionTitle,fontWeight:'700'},
  dark:{color:colors.onAccent},
  skip:{flex:1,justifyContent:'center',alignItems:'center',backgroundColor:colors.surface2,borderRadius:radius.lg},
  dim:{opacity:0.45},
  retry:{backgroundColor:colors.surface2,borderRadius:radius.md,paddingVertical:space.md,paddingHorizontal:space.xl},
  errorActions:{flexDirection:'row',gap:space.xl},
  error:{position:'absolute',top:'16%',alignSelf:'center',backgroundColor:colors.surface2,borderWidth:1,
    borderColor:colors.border,padding:space.sm,borderRadius:radius.md,maxWidth:'96%',alignItems:'center'},
  message:{...typography.body,color:colors.textPrimary,textAlign:'center'},
});
