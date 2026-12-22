import { beforeEach, expect, it, vi } from 'vitest';
import { pkFixture, pkStart } from '../../domain/__tests__/fixtures/pk';
import { probePkMember, canReadPkFile } from '../pkMedia';

const file = vi.hoisted(() => ({ info:vi.fn(), open:vi.fn(), read:vi.fn(), close:vi.fn() }));
vi.mock('expo-file-system', () => ({
  FileMode:{ReadOnly:'r'},
  File:class { info = file.info; open = file.open; },
}));
beforeEach(() => {
  vi.resetAllMocks();
  file.info.mockReturnValue({exists:true, size:1024});
  file.read.mockReturnValue(new Uint8Array([1]));
  file.open.mockReturnValue({readBytesSync:file.read, close:file.close});
});

it.each([undefined,3])('PK10 普通及归镜加拍只读核对入库、实际和冻结字节数 %s', originExtraNo => {
  const f = pkFixture();
  const member = pkStart(f).roster[0];
  const m = {...f.db.materials.find(t => t.id === member.id)!, originExtraNo};
  expect(probePkMember(m)).toBe('present');
  for (const size of [0, 1000, 2048]) {
    file.info.mockReturnValue({exists:true,size});
    expect(probePkMember(m)).toBe('missing');
  }
  expect(probePkMember({...m,sizeBytes:2048},member)).toBe('missing');
  file.info.mockImplementation(() => { throw Error('busy'); });
  expect(probePkMember(m)).toBe('unknown');
  expect(probePkMember({...m,availability:'corrupt'})).toBe('corrupt');
  expect(m.availability).toBe('present');
  expect(file.open).not.toHaveBeenCalled();
});

it('旧库没有可信大小时仍检查文件非空', () => {
  const m = {...pkFixture().db.materials[0],sizeBytes:0};
  expect(probePkMember(m)).toBe('present');
  file.info.mockReturnValue({exists:false});
  expect(probePkMember(m)).toBe('missing');
});

it('PK10 必须实际打开读到首字节，成功、读空、异常都释放句柄', () => {
  const uri = 'file:///1.mov';
  expect(canReadPkFile(uri)).toBe(true);
  expect(file.open).toHaveBeenCalledWith('r');
  expect(file.read).toHaveBeenCalledWith(1);
  file.read.mockReturnValueOnce(new Uint8Array());
  expect(canReadPkFile(uri)).toBe(false);
  file.read.mockImplementationOnce(() => {throw Error('busy');});
  expect(canReadPkFile(uri)).toBe(false);
  expect(file.close).toHaveBeenCalledTimes(3);
  file.open.mockImplementationOnce(() => {throw Error('busy');});
  expect(canReadPkFile(uri)).toBe(false);
  file.open.mockReturnValueOnce(undefined);
  expect(canReadPkFile(uri)).toBe(false);
  expect(file.close).toHaveBeenCalledTimes(3);
});
