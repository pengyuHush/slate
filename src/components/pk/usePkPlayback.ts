import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Material, PkPosition } from '../../domain/types';
import type { PkStageProps } from './PkStage';
import { usePkPlayer, type PkPlayer, type PkStatus } from './usePkPlayer';

type Single = {
  top: string;
  bottom?: string;
  selected: string;
  hidden?: { id: string; status: PkStatus; position: PkPosition };
  initial?: PkStageProps['positions'];
};

function useStatus(slot: PkPlayer, id?: string): PkStatus {
  return useSyncExternalStore(slot.subscribe, () => id && slot.state.id === id ? slot.state.status : 'loading');
}

function bind(slot: PkPlayer, material: Material, position?: PkPosition, restore = false) {
  if (slot.state.id !== material.id) {
    void slot.bind(material, position);
  } else if (restore && position && slot.state.status === 'ready') {
    const old = slot.snapshot();
    if (old.ms !== position.ms || old.ended !== position.ended) slot.seekTo(position.ms, position.ended);
  }
}

export function usePkPlayback(props: PkStageProps, flipped: boolean, restore: boolean) {
  const { top, bottom, active, busy, muted, autoPlayBottom, positions, onStatus, onCheckpoint } = props;
  const [expandedId, setExpandedId] = useState<string>();
  const [single, setSingle] = useState<Single>();
  const pair = { top: top.id, bottom: bottom?.id };
  if (single && (single.top !== pair.top || single.bottom !== pair.bottom)) {
    setSingle({ ...pair, selected: top.id });
  }
  const [source, setSource] = useState<string | null>(muted || !active ? null : top.id);
  const closed = useRef(false);
  const exhausted = useRef(false);
  const autoHandled = useRef<string | null>(null);
  const callbacks = { onEnd: onCheckpoint, onInterrupt: interrupt, onExhausted: downgrade };
  const a = usePkPlayer(callbacks);
  const b = usePkPlayer(callbacks);
  const selected = single?.selected === bottom?.id && bottom ? bottom : top;
  const upper = single ? a : flipped ? b : a;
  const lower = single ? a : flipped ? a : b;
  const topState = useStatus(upper, top.id);
  const bottomState = useStatus(lower, bottom?.id);
  const hidden = single?.hidden;
  const topStatus = hidden?.id === top.id && selected !== top ? hidden.status : topState;
  const bottomStatus = hidden && hidden.id === bottom?.id && selected === top ? hidden.status : bottomState;
  const expanded = !!expandedId;
  const audible = active && !muted && (source === top.id || source === bottom?.id) ? source : null;
  if (source && (!active || (source !== top.id && source !== bottom?.id))) setSource(null);
  const latestStatus = useRef(onStatus);
  useLayoutEffect(() => { latestStatus.current = onStatus; });
  useLayoutEffect(() => {
    if (!closed.current && !busy) latestStatus.current({ top: topStatus, bottom: bottomStatus, expanded });
  }, [top.id, bottom?.id, topStatus, bottomStatus, expanded, busy]);

  useLayoutEffect(() => {
    closed.current = false;
    return () => { closed.current = true; };
  }, []);

  useLayoutEffect(() => {
    if (closed.current || (exhausted.current && !single)) return;
    const position = (m: Material) => positions.find(p => p.id === m.id);
    if (single) {
      const saved = single.initial?.find(p => p.id === selected.id);
      bind(a, selected, saved ?? position(selected), restore);
      return;
    }
    bind(upper, top, position(top), restore);
    if (!bottom) {
      if (lower.state.id) void lower.clear();
    } else if (topStatus === 'ready' || lower.state.id === bottom.id) {
      bind(lower, bottom, position(bottom), restore);
    }
  }, [a, top, bottom, positions, upper, lower, topStatus, single, selected, restore]);

  // 切音源时先静音原路。自动补位、退场和中断不能获得发声权。
  useLayoutEffect(() => {
    if (closed.current) return;
    a.setMuted(true);
    b.setMuted(true);
    if (busy || !active) {
      a.pause();
      b.pause();
    } else if (audible && (!expanded || audible === expandedId)) {
      if (a.state.id === audible && a.state.status === 'ready') a.setMuted(false);
      if (b.state.id === audible && b.state.status === 'ready') b.setMuted(false);
    }
  }, [a, b, source, audible, active, busy, expanded, expandedId, top.id, bottom?.id, topStatus, bottomStatus]);

  useLayoutEffect(() => {
    if (!autoPlayBottom || !bottom) {
      autoHandled.current = null;
      return;
    }
    if (closed.current || autoHandled.current === bottom.id) return;
    if (single || !active || expanded || bottomStatus === 'error') {
      autoHandled.current = bottom.id;
    } else if (!busy && topStatus === 'ready' && bottomStatus === 'ready') {
      autoHandled.current = bottom.id;
      lower.setMuted(true);
      lower.play();
    }
  }, [autoPlayBottom, bottom, active, busy, expanded, topStatus, bottomStatus, single, lower]);

  function snapshot() {
    function read(m: Material, slot: PkPlayer) {
      const pos = slot.state.id === m.id ? slot.snapshot() :
        hidden?.id === m.id ? hidden.position :
        single?.initial?.find(p => p.id === m.id) ?? positions.find(p => p.id === m.id);
      return { id: m.id, ms: pos?.ms ?? 0, ended: pos?.ended ?? false };
    }
    return [read(top, upper), ...(bottom ? [read(bottom, lower)] : [])];
  }

  function pause() {
    autoHandled.current = bottom?.id ?? null;
    a.setMuted(true);
    b.setMuted(true);
    a.pause();
    b.pause();
  }

  function interrupt() {
    pause();
    setSource(null);
    props.onInterrupt();
  }

  async function clear() {
    closed.current = true;
    await Promise.all([a.clear(), b.clear()]);
  }

  async function downgrade(failed: PkPlayer) {
    if (exhausted.current || closed.current) return;
    exhausted.current = true;
    pause();
    const saved = snapshot();
    setSource(null);
    setExpandedId(undefined);
    // 清源没有释放硬件的保证。降级后只允许 A 继续加载。
    await b.clear();
    if (closed.current) return;
    if (a === failed || a.state.id !== top.id) await a.clear();
    if (!closed.current) setSingle({ ...pair, selected: top.id, initial: saved });
  }

  function toggleView(id?: string) {
    autoHandled.current = bottom?.id ?? null;
    if (single && id && id !== selected.id) {
      pause();
      const previous = { id: selected.id, position: a.snapshot(), status: a.state.status };
      setSingle({ ...pair, selected: id, hidden: previous, initial: snapshot() });
      if (expandedId) setExpandedId(id);
      setSource(null);
    } else {
      if (id && !single) {
        const other = id === top.id ? lower : upper;
        other.pause();
        other.setMuted(true);
        if (source !== id) setSource(null);
      }
      setExpandedId(id);
    }
    onCheckpoint();
  }

  function controls(slot: PkPlayer, m: Material) {
    return {
      audible: audible === m.id,
      onAudio() {
        autoHandled.current = bottom?.id ?? null;
        const silent = audible === m.id;
        a.setMuted(true);
        b.setMuted(true);
        setSource(silent ? null : m.id);
        props.onMute(silent);
      },
      onToggle() {
        autoHandled.current = bottom?.id ?? null;
        if (slot.state.playing) {
          slot.pause();
          onCheckpoint();
        } else {
          if (!muted) {
            if (slot === a) b.setMuted(true);
            else a.setMuted(true);
            slot.setMuted(false);
            setSource(m.id);
          }
          slot.play();
        }
      },
      onRetry() {
        autoHandled.current = bottom?.id ?? null;
        void slot.bind(m, slot.snapshot());
      },
      // iOS 可能只返回本地化错误，仍可由拍摄者主动释放第二路。
      onSingle: !single && bottom ? () => {
        if (slot.state.id === m.id && slot.state.status === 'error') void downgrade(slot);
      } : undefined,
      onSeek(ms: number) {
        autoHandled.current = bottom?.id ?? null;
        slot.seekTo(ms);
        onCheckpoint();
      },
    };
  }

  return {
    a, b, upper, lower, pause, clear, snapshot, controls, toggleView,
    expandedId, singleId: single ? selected.id : undefined,
  };
}
