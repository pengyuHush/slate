import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RetryPrompt } from '../lib/captureImport';
import { colors, radius, space, typography } from '../theme/design';
import { PrimaryButton } from './PrimaryButton';

// Android 只保留最后一个系统提示框。把操作留在拍摄页内，相册通知消失后仍能继续。
export function useCaptureRetry() {
  const [prompt, setPrompt] = useState<RetryPrompt>();
  const showRetry = useCallback((next: RetryPrompt) => {
    let chosen = false;
    setPrompt({
      ...next,
      buttons: next.buttons.map(button => ({...button, onPress: () => {
        if (chosen) return;
        chosen = true;
        setPrompt(undefined);
        button.onPress();
      }})),
    });
  }, []);
  const retryPanel = prompt && (
    <View style={styles.overlay} accessibilityViewIsModal>
      <ScrollView contentContainerStyle={styles.center}>
        <View style={styles.panel}>
          <Text accessibilityRole="header" style={typography.sectionTitle}>{prompt.title}</Text>
          <Text style={typography.body}>{prompt.message}</Text>
          {[...prompt.buttons].reverse().map(button =>
            <PrimaryButton key={button.text} label={button.text} onPress={button.onPress}
              variant={button.style === 'cancel' ? 'outline' : button.style === 'destructive' ? 'ghost' : 'primary'} />
          )}
        </View>
      </ScrollView>
    </View>
  );
  return { showRetry, retryPanel };
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, zIndex: 10, backgroundColor: colors.scrim },
  center: { flexGrow: 1, justifyContent: 'center', padding: space.xxl },
  panel: { gap: space.md, padding: space.xl, borderRadius: radius.panel, backgroundColor: colors.surface },
});
