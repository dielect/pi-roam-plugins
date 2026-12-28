# pi-roam-plugins

[Pi Roam](https://www.npmjs.com/package/@earendil-works/pi-roam) 的插件，给一个自用的 iOS 界面配套，不是官方插件。

| 插件 | 做什么 |
| --- | --- |
| [`plugins/companion`](plugins/companion) | 把 [E2B](https://e2b.dev) 云沙盒当作一台机器，让会话在里面工作 |
| [`plugins/whiteboard`](plugins/whiteboard) | 白板：agent 用图形、箭头、文字和手绘笔迹画图，手机上原生显示。和 Pi Roam 自带的画板是两样东西 |
| [`plugins/cards`](plugins/cards) | 卡片，由 App 用原生界面显示：回答里的指标、图表和表格；能操作的小工具，比如计算器、待办，可以一直留着用 |

加插件：在 `plugins/` 下新建一个文件夹，放自己的 `plugin.json`、`plugin.ts` 和各部分代码。仓库里的插件**一起安装、一起更新**，新加的在更新后默认开启；不想要的可以在 Pi Roam 里单独关掉。所有插件共用根目录的 `package.json`，它要求的 Pi Roam 版本不满足时，整个仓库都不会更新。

## 云沙盒

- 第一次用到时才创建沙盒，有两档规格，建好后不能改：

  | 规格 | 大小 | E2B 公共模板 |
  | --- | --- | --- |
  | 标准 | 2 核 / 4 GB | `opencode` |
  | 高配 | 4 核 / 8 GB，带 docker（要加 `sudo`） | `mcp-gateway` |

  E2B 的规格跟着模板走。这两个模板由 E2B 维护，大小和工具以后可能会变；里面自带的 agent 程序不用。想换成自己的模板，改 `e2b.ts` 的 `TEMPLATES`。
- 闲着自动休眠，下次使用自动唤醒，文件和进程都还在。
- 命令跑到一半沙盒被暂停，会唤醒后接着跑，不丢输出，不重复执行。
- 有人开着里面的文件夹也照样休眠。
- 沙盒只属于开它的那个会话：不能手动添加，不能给别的会话用，失效后也不能在原会话里换新的。
- 删掉会话，E2B 上的沙盒一起删；归档不删。

## 白板

- agent 用六个工具画：`make` 建一块，`flow` 画流程图（只说有哪些节点、谁连谁，位置由插件排），`draw` 画图形、线、文字、笔迹、图片，`change` 改，`erase` 擦，`look` 看。
- 每次画完都会告诉 agent 哪里有问题：互相压住、字放不下、画出边、箭头穿过别的东西、字太小。
- 一次调用要么全部生效，要么全部不动；同样的内容再发一次不会多画。
- 默认画成手绘的样子，人要工整的图时 agent 写 `hand: false`。0.1.0 时画的板保持原来的工整样子，用同一个编号再调一次 `flow` 才会变。
- 板上只存颜色的名字，日间和夜间各是什么颜色由 App 决定。
- 有人在 App 里开着时，`look` 会带上手机上的画面。画面只在内存里，不落盘。
- 只有 App 能画出来；Pi Roam 网页上只列出板上的文字。
- 能看会话的人能看白板，能在会话里发消息的人能改。删掉会话，白板一起删。

## 卡片

### 回答里的卡片

给模型一个工具 `shanhai__cards__tools__show`。参数是 A2UI 那种平铺的组件表：第一项是 `root`（`Card`），其余是 `Text`、`Stats`、`Chart`、`Table`，各有数量和长度上限，写在 `contract.ts` 的 `PARTS`。插件只检查参数，不画图；画由 App 做，不认识的组件会跳过。

它是直接工具，不经过脚本，所以模型一边写参数，App 就能一边画。代价是工具说明会跟着每次请求发给模型，占一点 token。

不想要时，在 App 的“设置 › 插件”里关掉，或者在 Pi Roam 网页的 Settings › Agent tools 里按项目、按会话关。关掉以后，从下一次请求起模型就看不到这个工具；以前的卡片还在。

### 能操作的卡片

- agent 写一段脚本：数据长什么样、界面由哪些组件搭成、点了以后怎么变。工具有五个：`make` 做一张，`edit` 改其中几处，`write` 整个重写，`change` 改数据，`look` 看现在的数据、画面和手机上报的错误。
- 组件是固定的一套（`live.ts` 的 `COMPONENTS`）：按钮、开关、滑杆、分段、菜单、输入框、日期、列表、仪表、图表等。脚本只说用哪个、放什么，颜色、字号、玻璃和动画都由 App 决定，全部是系统原生控件。
- 脚本在没有网络、没有文件、没有定时器的环境里运行，只能读写自己这张卡片的数据。保存前先在服务器上试一遍：空的、有数据的、每个控件都点一次，有错就退回给 agent 改，不会保存。
- 数据存在服务器上，人和 agent 共用。改卡片不丢数据：新版本只能加字段，不能删字段或改类型。留最近 50 个版本，可以恢复。
- 卡片属于会话，会话删除时一起删；在 App 里“保存为工具”以后就留在 Pi 里，和会话无关。
- 只有 App 能操作；Pi Roam 网页上只列出数据。

## 安装

需要 Pi Roam **1.12.0**，由 owner 在它所在的电脑上运行：

```sh
pi-roam plugin install git:github.com/dielect/pi-roam-plugins
```

插件在服务器上运行，能读到这台 Pi Roam 的全部数据，装之前请自己看过代码。更新用 `pi-roam plugin update`，不会自动安装新版；新版不支持当前的 Pi Roam 时，更新会被拒绝，旧版继续运行。

## E2B 密钥

由 owner 在 App 里填写，先向 E2B 验证，通过才保存，存在 Pi Roam 自己的保险箱里。只能写入、更换、移除，不能读出。密钥只留在服务器上：会话进程只拿到自己那一个沙盒的通行证，沙盒里没有密钥。服务器的环境变量 `E2B_API_KEY` 只在没有填写时使用。沙盒会产生 E2B 的费用。

移除密钥或卸载插件，都不会删除 E2B 上已有的沙盒。

## 一步开沙盒会话

插件一次办完建会话、建沙盒、搬进去、发出消息。手机中途断线，服务器会接着做；同一次发送重试，不会多建也不会重发。没能开始的会话和沙盒一起清掉。会话里默认停用 Pi Roam 所在的电脑，需要时由人打开。

沙盒休眠满 30 天由 E2B 自动删除，里面的文件找不回来。之后再用会说明原因，需要新沙盒就另开一个会话。

只有沙盒确实在休眠、正在叫醒时，才会对外报告“唤醒中”；本来就开着时什么也不报。用不了时会说明原因：E2B 上已删除、密钥失效、没有密钥，或者现在的密钥找不到它（多半属于另一个账号）。除了已删除，换对密钥就自动恢复，同一账号的另一个密钥也可以。

Pi Roam 重启后第一次打开会话，它自己会去工作目录读一遍 AGENTS.md，这也会叫醒沙盒。

## 开发

```sh
npm install --no-save --legacy-peer-deps @earendil-works/pi-roam@1.12.0 @types/node typescript
npm run check
npm test                                # 对着本机的假 E2B，不要密钥
E2B_REAL=1 E2B_API_KEY=… npm test       # sandbox.test.ts 对真 E2B，会花一点额度，建的沙盒跑完就删
```

`contract.ts` 里的 `About`、`Sandbox`、`Key`、`Starts` 是给 App 用的，改了要同时改 App 的 `bridge/sandboxes.ts`。`plugins/cards/contract.ts` 的组件和工具名是给 App 的 `bridge/card.ts` 用的，也要两边一起改。白板的 `contract.ts`、`plugin.ts` 和 `messages.ts` 在 App 的 `bridge/whiteboard/` 里各有一份一模一样的：Pi Roam 按整份契约的指纹认，差一个字段就连不上，改了要一起复制过去；元素变了，再改 `RoamCore/Whiteboard.swift`。

`plugins/whiteboard/layout.ts` 只做计算：排版、跟随、找问题，不碰存储。

发新版时，`plugins/companion/` 下 `plugin.json` 和 `server.ts` 里的 `VERSION` 要一起改；`plugins/whiteboard/` 的是 `plugin.json` 和 `contract.ts`；`plugins/cards/` 只改 `plugin.json`。

## 许可证

[MIT](LICENSE)
