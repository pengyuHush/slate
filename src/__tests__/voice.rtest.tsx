import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Alert, PermissionsAndroid, Platform } from 'react-native';
import speech from '../../modules/offline-speech';
import { VoiceInput } from '../components/VoiceInput';

jest.mock('../../modules/offline-speech', () => ({
  __esModule: true,
  default: { requestPermission: jest.fn(async () => true), reserve: jest.fn(() => true), listen: jest.fn(), stop: jest.fn(), addListener: jest.fn(() => ({ remove: jest.fn() })) },
}));

const down = { nativeEvent: { pageX: 10, pageY: 20 } };
const os = Platform.OS;
const listen = jest.mocked(speech!.listen);
beforeEach(() => {
  Platform.OS = 'android';
  jest.clearAllMocks();
  jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
});
afterEach(() => {
  Platform.OS = os;
  jest.restoreAllMocks();
});

describe('中文离线输入', () => {
  it('iOS 长按使用原生权限，松手完成识别', async () => {
    Platform.OS = 'ios';
    let finish!: (text: string) => void;
    listen.mockImplementationOnce(() => new Promise<string>((resolve) => { finish = resolve; }));
    const view = await render(<VoiceInput voiceLabel="镜头" value="" />);
    const field = view.getByLabelText('镜头');
    await fireEvent(field, 'touchStart', down);
    await waitFor(() => expect(listen).toHaveBeenCalled());
    expect(PermissionsAndroid.request).not.toHaveBeenCalled();
    expect(speech!.requestPermission).toHaveBeenCalled();
    await fireEvent(field, 'touchEnd');
    expect(speech!.stop).toHaveBeenCalledWith(expect.any(String), false);
    await act(() => finish('近景'));
    expect(view.getByText('近景')).toBeTruthy();
  });

  it('轻点和滑动不会启动录音', async () => {
    const view = await render(<VoiceInput voiceLabel="名称" value="" />);
    const field = view.getByLabelText('名称');
    await fireEvent(field, 'touchStart', down);
    await fireEvent(field, 'touchEnd');
    await fireEvent(field, 'touchStart', down);
    await fireEvent(field, 'touchMove', { nativeEvent: { pageX: 12, pageY: 60 } });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 450)); });
    expect(listen).not.toHaveBeenCalled();
    expect(PermissionsAndroid.request).not.toHaveBeenCalled();
  });

  it('先展示文字，确认后才追加到已有简介', async () => {
    let finish!: (text: string) => void;
    listen.mockImplementationOnce(() => new Promise<string>((resolve) => { finish = resolve; }));
    const change = jest.fn();
    const view = await render(<VoiceInput voiceLabel="计划描述" value="开场" onChangeText={change} multiline />);
    await fireEvent(view.getByLabelText('计划描述'), 'touchStart', down);
    await waitFor(() => expect(listen).toHaveBeenCalled());
    await fireEvent(view.getByLabelText('计划描述'), 'touchEnd');
    expect(speech!.stop).toHaveBeenCalledWith(expect.any(String), false);
    await act(() => finish('切到手部特写'));
    expect(await view.findByText('切到手部特写')).toBeTruthy();
    expect(change).not.toHaveBeenCalled();
    await fireEvent.press(view.getByText('追加'));
    expect(change).toHaveBeenCalledWith('开场\n切到手部特写');
  });

  it('取消录音后丢弃迟到结果', async () => {
    let finish!: (text: string) => void;
    listen.mockImplementationOnce(() => new Promise<string>((resolve) => { finish = resolve; }));
    const change = jest.fn();
    const view = await render(<VoiceInput voiceLabel="标签" value="旧标签" onChangeText={change} />);
    await fireEvent(view.getByLabelText('标签'), 'touchStart', down);
    await waitFor(() => expect(listen).toHaveBeenCalled());
    await fireEvent(view.getByLabelText('标签'), 'touchCancel');
    expect(speech!.stop).toHaveBeenCalledWith(expect.any(String), true);
    await act(() => finish('新标签'));
    expect(change).not.toHaveBeenCalled();
    expect(view.queryByText('新标签')).toBeNull();
  });

  it('拒绝麦克风权限后保留键盘输入', async () => {
    jest.mocked(PermissionsAndroid.request).mockResolvedValueOnce(PermissionsAndroid.RESULTS.DENIED);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const change = jest.fn();
    const view = await render(<VoiceInput voiceLabel="名称" value="原名" onChangeText={change} />);
    await fireEvent(view.getByLabelText('名称'), 'touchStart', down);
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(listen).not.toHaveBeenCalled();
    await fireEvent.changeText(view.getByDisplayValue('原名'), '新名称');
    expect(change).toHaveBeenCalledWith('新名称');
  });
});
