# pi-roam-plugins

[Pi Roam](https://www.npmjs.com/package/@earendil-works/pi-roam) 的插件，给一个自用的 iOS 界面配套，不是官方插件。

| 插件 | 做什么 |
| --- | --- |
| [`plugins/companion`](plugins/companion) | 把 [E2B](https://e2b.dev) 云沙盒当作一台机器，让会话在里面工作 |

加插件：在 `plugins/` 下新建一个文件夹，放自己的 `plugin.json`、`plugin.ts` 和各部分代码。仓库里的插件**一起安装、一起更新**，新加的在更新后默认开启；不想要的可以在 Pi Roam 里单独关掉。所有插件共用根目录的 `package.json`，它要求的 Pi Roam 版本不满足时，整个仓库都不会更新。

## 云沙盒

- 第一次用到时才创建沙盒，用 E2B 自带的 `base` 模板。
- 闲着自动休眠，下次使用自动唤醒，文件和进程都还在。
- 命令跑到一半沙盒被暂停，会唤醒后接着跑，不丢输出，不重复执行。
- 在 Pi Roam 里删掉这台机器，E2B 上的沙盒一起删。

## 安装

需要 Pi Roam **1.12.0**，由 owner 在它所在的电脑上运行：

```sh
pi-roam plugin install git:github.com/dielect/pi-roam-plugins
```

插件在服务器上运行，能读到这台 Pi Roam 的全部数据，装之前请自己看过代码。更新用 `pi-roam plugin update`，不会自动安装新版；新版不支持当前的 Pi Roam 时，更新会被拒绝，旧版继续运行。

## E2B 密钥

目前从 Pi Roam 服务器的环境变量 `E2B_API_KEY` 读。密钥只留在服务器上，会话进程只拿到自己那一个沙盒的通行证，沙盒里没有密钥。沙盒会产生 E2B 的费用。

## 现状

还在开发。在 App 里填密钥、一步开沙盒会话、休眠 30 天自动删除都还没做。

发新版时，`plugins/companion/` 下 `plugin.json` 和 `server.ts` 里的 `VERSION` 要一起改。

## 许可证

[MIT](LICENSE)
