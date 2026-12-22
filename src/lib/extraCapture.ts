import { newId } from '../domain/ids';
import { Alert } from 'react-native';
import { importVideo, promptRetry, type ImportRequest, type RetryPrompt } from './captureImport';

type Entry = { ticket: string; planId: string; shotId?: string };
let pending: Entry | undefined;

/** 只有入口点击能授权下一次打开相机。路由恢复和深链都没有这份进程内记录。 */
export function beginExtraCapture(planId: string, shotId?: string): string {
  const ticket = newId('extra');
  pending = { ticket, planId, shotId };
  return `/plan/${planId}/extra-capture?ticket=${ticket}`;
}

export function takeExtraCapture(planId: string, ticket?: string): Entry | undefined {
  if (!pending || pending.ticket !== ticket || pending.planId !== planId) return;
  const source = pending;
  pending = undefined;
  return source;
}

/** iOS 预览单独占一页，只有当前等待的容器可以发起这次拍摄。 */
let camera: { planId: string; requestId: string; launchId: string } | undefined;

export function openExtraCamera(planId: string, requestId: string) {
  camera = { planId, requestId, launchId:newId('launch') };
  return { kind: 'extra', ...camera } as const;
}

export function takeExtraCamera(planId: string, requestId: string, launchId: string) {
  if (camera?.planId !== planId || camera.requestId !== requestId || camera.launchId !== launchId) return false;
  camera = undefined;
  return true;
}

/** 同一录制只创建一次入库请求。每轮提示仅接受一次选择，不能让上一次的取消干扰重试。 */
export function saveCapture(
  create: () => ImportRequest,
  saved: (id: string, request: ImportRequest) => void,
  cancel: () => void,
  show?: (prompt:RetryPrompt)=>void,
) {
  let request: ImportRequest | undefined;
  async function attempt() {
    let id: string;
    try {
      request ??= create();
      id = await importVideo(request);
    } catch {
      let chosen = false;
      const choose = (action: () => void) => () => {
        if (chosen) return;
        chosen = true;
        action();
      };
      if (request) promptRetry(request, choose(attempt), choose(cancel), show);
      else {
        const prompt:RetryPrompt = {
          title:'尚未保存原片', message:'未能创建入库记录，退出后可能无法找回这条视频。',
          buttons:[
            { text: '退出', style: 'destructive', onPress: choose(cancel) },
            { text: '重试', onPress: choose(attempt) },
          ],
        };
        if (show) show(prompt);
        else Alert.alert(prompt.title,prompt.message,prompt.buttons);
      }
      return;
    }
    saved(id, request);
  }
  void attempt();
}
