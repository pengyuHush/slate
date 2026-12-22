import {expect, test} from '@jest/globals';
import {act, render} from '@testing-library/react-native';
import {createRef} from 'react';
import {createVideoPlayer} from 'expo-video';
import {LoopVideo, type LoopVideoHandle} from '../components/LoopVideo';

test('PK09 抽屉恢复时暂停状态的 iOS 播放器不会提前写非零倍速',async()=>{
  const ref=createRef<LoopVideoHandle>();
  const props={handleRef:ref,uri:'file:///ref.mp4',autoPlay:false,initialPositionMs:2000};
  Object.assign(createVideoPlayer(null), {status:'readyToPlay'});
  const v=await render(<LoopVideo {...props} playbackRate={0.5}/>);
  const player=ref.current!.player;
  expect(player.currentTime).toBe(2);
  expect(player.playbackRate).not.toBe(0.5);
  await v.rerender(<LoopVideo {...props} playbackRate={1.5}/>);
  expect(player.playbackRate).not.toBe(1.5);
  await act(async()=>ref.current?.play());
  expect(player.playbackRate).toBe(1.5);
});

test('普通参考初始暂停、再次暂停时变速都不得启动播放',async()=>{
  const ref=createRef<LoopVideoHandle>();
  const props={handleRef:ref,uri:'file:///other.mov',autoPlay:false};
  const v=await render(<LoopVideo {...props} playbackRate={0.25}/>);
  const player=ref.current!.player;
  expect(player.playbackRate).not.toBe(0.25);
  await act(async()=>ref.current?.play());
  expect(player.playbackRate).toBe(0.25);
  await act(async()=>ref.current?.pause());
  await v.rerender(<LoopVideo {...props} playbackRate={2}/>);
  expect(player.playbackRate).toBe(0.25);
  await act(async()=>ref.current?.play());
  expect(player.playbackRate).toBe(2);
});
