# pi-roam-plugins

[Pi Roam](https://www.npmjs.com/package/@earendil-works/pi-roam) 的插件，给一个自用的 iOS 界面配套，不是官方插件。

| 插件 | 做什么 |
| --- | --- |
| [`plugins/companion`](plugins/companion) | 把 [E2B](https://e2b.dev) 云沙盒当作一台机器，让会话在里面工作 |
| [`plugins/whiteboard`](plugins/whiteboard) | 白板：agent 用图形、箭头、文字和手绘笔迹画图，手机上原生显示。和 Pi Roam 自带的画板是两样东西 |
| [`plugins/miniapps`](plugins/miniapps) | 小应用（mini app），由 App 用原生界面显示：拿来看的指标、图表、表格和图片，拿来用的计算器、待办，可以一直留着 |
| [`plugins/tunnel`](plugins/tunnel) | 访问内网：人在 App 里允许后，agent 经那台手机连接它所在 Wi-Fi 里的设备，比如路由器、NAS |
| [`plugins/images`](plugins/images) | 生图模型：让 Pi Roam 自带的生图工具用上自己服务器里的模型；另带一个[临时补丁](#临时补丁大图先变轻)，免得大图报 413 |
| [`plugins/browser`](plugins/browser) | 共用浏览器：人和 agent 共用一个 [Kernel](https://www.kernel.sh) 云浏览器，随时可以互相交接 |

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
- 可以单独关掉：在 App 的“设置 › 插件”，或者 Pi Roam 网页的 Settings › Agent tools（还能按项目、按会话设）。关掉后 agent 只剩 `look`，画不了也改不了；已有的板照样能看。0.3.0 起。
- 能看会话的人能看白板，能在会话里发消息的人能改。删掉会话，白板一起删。

## 小应用

agent 写一段脚本，App 用系统原生控件显示：有的拿来看（指标、图表、表格、图片），有的拿来用（计算器、待办、表单）。

- 工具有五个：`make` 做一个，由模型直接调用，所以人在 App 里看着它边写边画；它的说明约 9,000 个字符，随每次请求发给模型。其余四个在 codemode 里，用到才读：`edit` 改其中几处，`rewrite` 整个重写，`change` 改数据和图片，`look` 看现在的数据、手机上的画面和上报的错误。
- 组件是固定的一套（`live.ts` 的 `COMPONENTS`）：指标、图表、表格、图片、列表、按钮、开关、滑杆、分段、菜单、输入框、日期、仪表等。脚本只说用哪个、放什么，颜色、字号、间距、玻璃和动画都由 App 决定。
- 脚本在没有网络、没有文件、没有定时器的环境里运行，只能读写自己这个小应用的数据。保存前先在服务器上试一遍：空的、有数据的、每个控件都点一次；手机上放不下、太挤、重点太多的也算错（`design.ts`）。有错就退回给 agent 改，不会保存。
- 图片取自会话里的文件，压小后另存一份，原文件删了也还在；一个小应用最多 40 张。
- 有人在 App 里正看着小应用时，`look` 会带上手机上的画面。画面只在内存里，不落盘。
- 数据存在服务器上，人和 agent 共用。改小应用不丢数据：新版本只能加字段，不能删字段或改类型。留最近 50 个版本，可以恢复。
- 小应用属于会话，会话删除时一起删；在 App 里点“保存小应用”以后就留在 Pi Roam 里，和会话无关。
- 只有 App 能显示和操作；Pi Roam 网页上只列出数据。
- 不想要时，在 App 的“设置 › 插件”里关掉，或者在 Pi Roam 网页的 Settings › Agent tools 里按项目、按会话关。一个开关管全部工具；从下一次请求起 agent 就看不到它们，已有的小应用还在。

以前叫“卡片”（`shanhai.cards`，工具 `shanhai__cards__card__…`）。0.5.0 起插件、工具和说明都改名，agent 看到的是 mini app；没有做兼容，旧卡片不再显示，App 也要一起更新。

## 访问内网

命令在服务器上运行，网络借手机的。手机没有允许时，它不连任何设备，也不监听端口。

- agent 有五个工具：`status` 看手机在不在，`scan` 查找手机所在网络里的设备，`ping` 看一台设备有没有回应，`connect` 给出通往某台设备某个端口的本机入口（SSH、接口、adb 等，TCP 和 UDP 都行），`proxy` 给浏览器一个 SOCKS5 代理，打开的就是设备自己的地址。
- 只连内网 IPv4 地址。这条规则由手机在每次连接前检查，服务器改不了；人还可以排除某些设备。
- 只有打开它的那个人的会话能用，而且会话要在这台服务器上工作；会话里还有别人能发消息时不能用（Pi Roam 的所有者除外）。云沙盒里的会话还不能用。
- 要让手机停在 App 里、不锁屏，否则连接会断。到时间、换了网络或在手机上点断开，全部连接立刻结束。
- 查找设备由手机自己做，每次都要人在手机上点允许，结果是各台设备的地址、开着的常用端口和名称。休眠或不回应的设备可能找不到。
- 不能发广播和组播，比如网络唤醒。
- `scan` 和 `ping` 要新版 App；旧版照常能连设备，agent 会被告知要更新 App。

要知道的风险：

- 打开期间，入口和代理在服务器的 `127.0.0.1` 上，**没有口令，同一台服务器上的其他程序也能用**。服务器被人控制时，对方也能碰到内网。只在信任这台服务器时打开。
- 写在对话里的密码会留在聊天记录里，也会发给模型。查找到的设备清单也一样。
- 别的会话的 agent 可以给正在用内网的 agent 发消息。说明里要求它不照做，但服务器没有拦。

## 生图模型

Pi Roam 自带生图工具 `generate-images`，但内置的供应商里只有 OpenRouter 和 Radius 有生图模型，自己填地址接入的供应商只能聊天。装了这个插件，就能从自己的服务器里选一个模型给它用，不会多出第二个生图工具。

- 只能选一个，在 App 的“设置 › 生图模型”里选，只有 Pi Roam 的所有者能选。没选时，什么都不会多出来。
- 服务器要有 OpenAI 的图片接口：`/images/generations`，带参考图时是 `/images/edits`。用聊天接口出图的模型还不行。
- 用哪个生图模型由 agent 决定。同时接着 OpenRouter 或 Radius 时，它也可能用那边的；想用指定的，在话里说一声。
- 插件拿不到别的供应商存在 Pi Roam 里的密钥，所以由 App 另给一份，存在 Pi Roam 的密钥库里，读不回来，只发给选它时的那个地址。
- 每次只请求一次，失败不自动重试，免得重复扣费。

### 临时补丁：大图先变轻

**这不是生图的功能**，是给 Pi Roam 打的补丁，暂时放在这个插件里：没选生图模型、从不生图，它也生效；关掉或卸载这个插件，它就没了。

- **官方的问题**（1.12.0）：会话里的图片每次请求都要重发一遍，Pi Roam 只管单张不超过 4.5 MB，不管一共多少。两三张大截图或 2K 的 PNG 就可能超过有的供应商一次能收的大小，报 413。Pi Roam 又把 413 当成“对话太长”去压缩，而一张图它只算约 1400 个 token，所以大图常常还留着，接着再报。
- **补丁做的事**（`plugins/images/lighter.ts`）：发给模型前，编码后超过 1 MB 的图转成 JPEG，一般尺寸不变；加起来还超过 4 MB 时，较早的不发，换成一句话，告诉 agent 需要时重新读文件。人发的、agent 用工具看的、以前就在对话里的都算。会话里存的、显示的和硬盘上的原图都不动。
- **什么时候可以撤**：升级 Pi Roam 后，看它的更新说明里有没有提到限制一次请求的图片总量、或者 413 时先减轻图片。也可以自己试：在 Pi Roam 里关掉这个插件，新开一个会话，一次发 4 张大截图给原来会报 413 的模型，不报了就可以撤。
- **怎么撤**：删掉 `plugins/images/lighter.ts`、`worker.ts` 里 `contribute(host, images.id("lighter"), …)` 那一段和用不到的 import；删掉 `test/images.test.ts` 里从 `which pictures stay behind` 起的几项测试；`plugin.json` 的 `description` 去掉最后一句；删掉这一节；再按下面的规矩升版本号。选生图模型不受影响，会话里也没有要清理的东西。

## 共用浏览器

- 每人一个云浏览器，第一次用到才开，最后一个标签关掉就删。最多 5 个标签。
- 工具有七个：`tabs`、`open`、`read`、`act`、`look`、`handoff`、`close`。`act` 一次最多做 12 步，只发一个请求；做完只告诉 agent 变了什么，编号不变。
- **人自己开的标签，agent 看不到**，交给它才行。人接手时 agent 立刻停下，读和截图也不行。
- 去哪个网站、填什么、点什么、网页弹框怎么答，都由 agent 自己判断，插件不拦也不问，给它的说明里也没有禁止的事。注册、登录、填密码、去邮箱取验证码、付款，它都能自己做；做不了或想请人来时用 `handoff`。
- 打不开内网地址和 Pi Roam 自己的地址。会话里还有别人能发消息时不能用。
- 能操作的画面链接等于一把钥匙：只给本人，写明标签，5 分钟后失效。Kernel 不能提前收回它。
- 默认按手机上画面的大小打开网页；人可以随时换成电脑的宽度，网页不用重新打开，但网站看到的始终是电脑版 Chrome。
- 网页上显示成圆点的密码，agent 读到的也是“有内容，不显示”，但可以填。它填的密码会留在聊天记录里，也会发给模型。
- 人接手后自己打的字，在换页面之前不告诉 agent。
- 人可以选择保存登录：存在 Kernel，下次打开还在。
- 可以走自己的代理（HTTP 或 HTTPS，不支持 SOCKS5），密码只存在 Kernel。代理要能从公网连到，而且 Kernel 要 Start-Up 或更高套餐。
- 密钥只有所有者能填，存在 Pi Roam 自己的密钥库，填进去就读不出来。建议在 Kernel 建一把只有 `browsers:*`、`profiles:*`（用代理再加 `proxies:*`）权限的。也可以用环境变量 `KERNEL_API_KEY`。
- 开着才花钱，闲着会休眠。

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
PLAYWRIGHT=<playwright-core 的文件夹> npm test   # 多测一遍共用浏览器在真 Chrome 里怎么读、怎么点
E2B_REAL=1 E2B_API_KEY=… npm test       # sandbox.test.ts 对真 E2B，会花一点额度，建的沙盒跑完就删
```

`contract.ts` 里的 `About`、`Sandbox`、`Key`、`Starts` 是给 App 用的，改了要同时改 App 的 `bridge/sandboxes.ts`；生图模型的 `Choice` 对应 `bridge/images.ts`。共用浏览器的 `contract.ts` 和 `plugin.ts` 在 App 的 `bridge/browser/` 里各有一份一模一样的，改了要复制过去，再改 `RoamCore/Browser.swift`。小应用的 `plugin.ts`、`messages.ts`、`live.ts`、`data.ts` 和 `runtime.ts` 在 App 的 `bridge/miniapps/` 里各有一份一模一样的，白板的 `contract.ts`、`plugin.ts` 和 `messages.ts` 在 `bridge/whiteboard/` 里也是：Pi Roam 按整份契约的指纹认，差一个字段就连不上，改了要一起复制过去；小应用的组件变了，再改 `Design/CardParts.swift`；白板的元素变了，再改 `RoamCore/Whiteboard.swift`。

`plugins/whiteboard/layout.ts` 只做计算：排版、跟随、找问题，不碰存储。

**每次推送都要升版本号。** Pi Roam 按提交判断有没有更新，App 里的「运行版本」只显示 `companion` 的。所以不管改了哪个插件，哪怕只改说明，`companion` 的版本都要一起升，它就是整套插件的版本；改到的插件自己的也要升。没升时 `test/version.test.ts` 会报错。

发新版时，`plugins/companion/` 下 `plugin.json` 和 `server.ts` 里的 `VERSION` 要一起改；`plugins/whiteboard/` 的是 `plugin.json` 和 `contract.ts`；`plugins/miniapps/` 的是 `plugin.json` 和 `live.ts`；`plugins/images/`、`plugins/tunnel/` 和 `plugins/browser/` 的是 `plugin.json` 和 `contract.ts`。

## 许可证

[MIT](LICENSE)
