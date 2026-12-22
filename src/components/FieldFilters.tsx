import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { FieldFilter, ShotStatus, Tag } from '../domain/types';
import { colors, fontSize, radius, space } from '../theme/design';

export const dimensions = { person: '人物', light: '光线', location: '地点', other: '其他' };
const statuses: ShotStatus[] = ['未拍', '待确认', '需补拍', '已通过', '已取消'];
export const allShots: FieldFilter = { tagIds: [], statuses: [] };

export function toggle<T>(items: T[], value: T) {
  return items.includes(value) ? items.filter((item) => item !== value) : [...items, value];
}

export function scopeName(tags: Tag[], filter: FieldFilter) {
  return [...tags.filter((t) => filter.tagIds.includes(t.id)).map(t => t.name), ...filter.statuses].join(' · ') || '全片';
}

export function Choice({ label, active, onPress, accessibilityLabel = label }: {
  label: string;
  active?: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable accessibilityLabel={accessibilityLabel} accessibilityRole="button" accessibilityState={{ selected: !!active }}
      style={[styles.chip, active && styles.active]} onPress={onPress}>
      <Text style={[styles.text, active && styles.selected]}>{label}</Text>
    </Pressable>
  );
}

export function FieldFilters({ tags, filter, change }: {
  tags: Tag[];
  filter: FieldFilter;
  change: (filter: FieldFilter) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const chip = (t: Tag) => (
    <Choice key={t.id} label={t.name} active={filter.tagIds.includes(t.id)}
      onPress={() => change({ ...filter, tagIds: toggle(filter.tagIds, t.id) })} />
  );
  return (
    <View style={{ gap: space.sm }}>
      <View style={styles.row}>
        <Choice label="全部" active={!filter.tagIds.length && !filter.statuses.length} onPress={() => change(allShots)} />
        {tags.filter(t => t.dimension === 'person').map(chip)}
        <Choice label={expanded ? '收起筛选' : '更多筛选'} active={expanded} onPress={() => setExpanded(!expanded)} />
      </View>
      {expanded && <>
        {(['light', 'location', 'other'] as const).map(key => {
          const group = tags.filter(t => t.dimension === key);
          return group.length ? (
            <View style={styles.row} key={key}>
              <Text style={styles.text}>{dimensions[key]}</Text>
              {group.map(chip)}
            </View>
          ) : null;
        })}
        <View style={styles.row}>
          <Text style={styles.text}>状态</Text>
          {statuses.map(status => (
            <Choice key={status} label={status} active={filter.statuses.includes(status)}
              onPress={() => change({ ...filter, statuses: toggle(filter.statuses, status) })} />
          ))}
        </View>
      </>}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.xs },
  chip: { paddingHorizontal: 10, minHeight: 38, justifyContent: 'center', backgroundColor: colors.surface2, borderRadius: radius.pill },
  active: { backgroundColor: colors.accentSoft },
  text: { color: colors.textSecondary, fontSize: fontSize.sm },
  selected: { color: colors.accent, fontWeight: '600' },
});
