import { beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import Materials from '../../app/(tabs)/materials';
import { demoDb } from '../lib/web-demo';
import { useStore } from '../store';
import { saveDb } from '../lib/db';
import type { PkStageHandle, PkStageProps } from '../components/pk/PkStage';

jest.setTimeout(20000);
jest.mock('../lib/db', () => ({saveDb:jest.fn(async()=>{})}));
jest.mock('../lib/pkMedia', () => ({probePkMember:()=> 'present', canReadPkFile:()=>true}));
jest.mock('../components/pk/PkStage',()=>{
  const R = jest.requireActual<typeof import('react')>('react');
  const { Text, View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { PkStage: R.forwardRef<PkStageHandle,PkStageProps>((props,ref)=>{
    const {top,bottom,onStatus}=props;
    R.useLayoutEffect(()=>onStatus({top:'ready',bottom:'ready',expanded:false}),[onStatus,top.id,bottom?.id]);
    R.useImperativeHandle(ref,()=>({
      snapshot:()=>[top,...(bottom?[bottom]:[])].map(m=>({id:m.id,ms:500,ended:false})),
      pause:()=>{},collapse:()=>{},transition:async()=>{},clear:async()=>{},
    }));
    return <View><Text>{top.id+'/'+bottom?.id}</Text>{props.result}</View>;
  })};
});

const db = ()=>useStore.getState().db;
const shot = ()=>db().shots[0]!;
beforeEach(()=>{
  jest.mocked(saveDb).mockReset().mockResolvedValue(undefined);
  const data=demoDb(2);
  const first=data.materials[0]!;
  first.rating='preferred';
  first.availability='present';
  data.shots[0]!.confirmedIds=[first.id];
  data.shots[0]!.lastTakeNo=3;
  for(const [index,id] of ['b','c'].entries()) data.materials.push({...first,id,requestId:id,uri:'file:///'+id+'.mov',takeNo:index+2,rating:'pending'});
  useStore.setState({db:data,ready:true,undo:null,reviewUndo:null});
});

test('PK05 末轮旧按钮消失，结果区决定，确认失败能原位重试',async()=>{
  const v=await render(<Materials/>);
  await fireEvent.press(v.getByText('同镜 PK'));
  await fireEvent.press(await v.findByText('改选下方'));
  await v.findByText('b/c');
  expect(db().materials[0]!.rating).toBe('preferred');
  await fireEvent.press(v.getByText('保留上方'));
  const ok=await v.findByText('确认第 02 条为首选');
  expect(v.queryByText('保留上方')).toBeNull();
  jest.mocked(saveDb).mockRejectedValueOnce(Error('磁盘写满'));
  await fireEvent.press(ok);
  expect(await v.findByText(/磁盘写满/)).toBeTruthy();
  expect(db().materials[0]!.rating).toBe('preferred');
  expect(shot().pk).toBeDefined();
  await fireEvent.press(v.getByText('确认第 02 条为首选'));
  await waitFor(()=>expect(shot().pk).toBeUndefined());
  expect(db().materials[0]!.rating).toBe('backup');
  expect(db().materials.find(m=>m.id==='b')!.rating).toBe('preferred');
  expect(db().materials.every(m=>!m.reviewed)).toBe(true);
});

test('PK04 保存期间连续点不重复晋级，提前结束仍能继续和撤回',async()=>{
  const v=await render(<Materials/>);
  await fireEvent.press(v.getByText('同镜 PK'));
  const btn=await v.findByText('改选下方');
  let finish!:()=>void;
  jest.mocked(saveDb).mockReturnValueOnce(new Promise<void>(resolve=>{finish=resolve;}));
  await fireEvent.press(btn);
  await fireEvent.press(btn);
  await act(async()=>finish());
  await v.findByText('b/c');
  await fireEvent.press(v.getByText('提前结束'));
  expect(await v.findByText('确认第 02 条为首选')).toBeTruthy();
  await fireEvent.press(v.getByLabelText('继续比较'));
  await v.findByText('b/c');
  await fireEvent.press(v.getByLabelText('撤回上一轮'));
  await v.findByText('demo-material-1/b');
  expect(db().materials[0]!.rating).toBe('preferred');
});

test('PK04 外部换首选后允许放弃旧结果，重开采用当前首选',async()=>{
  const v=await render(<Materials/>);
  await fireEvent.press(v.getByText('同镜 PK'));
  await v.findByText('demo-material-1/b');
  await act(async()=>useStore.getState().rateTake('c','preferred'));
  await fireEvent.press(await v.findByText('重新比较'));
  await v.findByText('c/demo-material-1');
  expect(db().materials.find(m=>m.id==='c')!.rating).toBe('preferred');
});

test('PK01 确认后原镜头移出已通过未选筛选，保留筛选与空态',async()=>{
  await useStore.getState().rateTake('demo-material-1','backup');
  const v=await render(<Materials/>);
  await fireEvent.press(v.getByText('已通过 · 未选首选'));
  await fireEvent.press(v.getByText('同镜 PK'));
  await fireEvent.press(await v.findByText('提前结束'));
  await fireEvent.press(await v.findByText('确认第 01 条为首选'));
  await v.findByText('没有待选首选的镜头');
  expect(v.getByText('显示全部素材')).toBeTruthy();
});

test('PK04 暂离反复失败时放弃未存位置，保留已提交的轮次',async()=>{
  const v=await render(<Materials/>);
  await fireEvent.press(v.getByText('同镜 PK'));
  await v.findByText('demo-material-1/b');
  const old=shot().pk;
  jest.mocked(saveDb).mockRejectedValue(Error('无法暂存'));
  for(let i=0;i<2;i++) {
    await fireEvent.press(v.getByLabelText('返回素材'));
    expect(await v.findByText('无法暂存')).toBeTruthy();
  }
  await fireEvent.press(v.getByText('放弃未保存的位置并返回'));
  await waitFor(()=>expect(v.queryByText('PK 台')).toBeNull());
  expect(shot().pk).toEqual(old);
});

test('PK04 判断写失败停在原配对，重试只晋级一次',async()=>{
  const v=await render(<Materials/>);
  await fireEvent.press(v.getByText('同镜 PK'));
  await v.findByText('demo-material-1/b');
  jest.mocked(saveDb).mockRejectedValueOnce(Error('磁盘写满'));
  await fireEvent.press(v.getByText('改选下方'));
  await v.findByText('磁盘写满');
  expect(v.getByText('demo-material-1/b')).toBeTruthy();
  await fireEvent.press(v.getByText('保留上方'));
  expect(shot().pk).toMatchObject({turns:[]});
  await fireEvent.press(v.getByText('重试'));
  await v.findByText('b/c');
  expect(shot().pk).toMatchObject({turns:[{move:'promote'}]});
});

test('PK04 比较时移除候选后仍能返回，重开不足两条不覆盖旧局',async()=>{
  const v=await render(<Materials/>);
  await fireEvent.press(v.getByText('同镜 PK'));
  await v.findByText('demo-material-1/b');
  const old=shot().pk;
  await act(async()=>{useStore.setState({db:{...db(),materials:db().materials.slice(0,2)}});});
  await fireEvent.press(await v.findByText('重新比较'));
  expect(await v.findByText(/可用原片不足两条/)).toBeTruthy();
  await fireEvent.press(v.getByLabelText('返回素材'));
  expect(shot().pk).toEqual(old);
});
