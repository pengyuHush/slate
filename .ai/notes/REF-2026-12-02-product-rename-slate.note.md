# Engineering Note: REF-2026-12-02-product-rename-slate

- spec: REF-2026-12-02-product-rename-slate
- version: 0.1.0
- author: wupen
- date: 2026-12-02

## Context

把产品中文名改成「成片」，英文名改成 Slate。安装包名改为 com.slate.app。

## Findings

- 计划、视频和素材都在应用沙盒的 Documents 目录里。bundle id 一变，系统就会当成另一个应用，新应用读不到旧应用沙盒。
- 因此不能在新包名下自动迁移旧的 FShot 目录。

## Decision

新应用的文档目录直接叫 Slate，不写迁移代码。旧的 com.fshot.app 安装留在原地，里面的数据不动。

## Alternatives Considered

- 包名不动，只在同一应用里把 FShot 目录改名为 Slate：能保住已有计划。用户在 Q5 选择了改包名并从空库开始，所以没采用。

## Open Questions

- 2026-12-02：在 C:\Users\wupen 下执行 Rename-Item 时，系统返回「文件正被另一个进程占用」。随后由人工把工程目录从 D:\fshot 改为 D:\slate，并用新目录重新打开。D:\fshot 已不存在，D:\slate\package.json 的 name 为 slate，README 中的本机路径为 D:\slate。目标仓已按人工确认改为 D:\slate。

## applied_lessons

- id: LESSON-2026-12-01-delete-cascade-predicate
  checklist_results:
    - item: 级联删除先算 id 集合再过滤
      status: not_applicable
      evidence: 本次只改产品名、包名和文档目录名，没有改删除逻辑。
