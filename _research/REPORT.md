# Bambu 云端「抓一帧」失效 —— 上游 open-bamboo-networking 取证报告

## 0. 资料获取情况（先声明）

8 个指定文件**全部拿到**（经 GitHub contents API base64 解码，master 分支）：
06.07-tutk.md、08.11-camera.md、09.04-camera-backends.md、16-quirks.md、12.11-camera.md、12.12-xcam.md、09.02-abi.md、09.03-urls.md。
另外补抓了 4 个被它们交叉引用、且直接回答你问题的文件：**12.01.05-fields-camera-ai.md**（ipcam.tutk_server 字段）、**10.03-mqtt-field-encryption.md**（liveview.prepare）、**09-abi-bambusource.md**（生命周期/重连）、**08.16-errors.md**（错误码表），以及 06.04-port-6000.md、13.02-device-endpoints.md。
GitHub issues 用 search API 查了 camera / liveview / tutk / snapshot / reconnect / "-13" / IOTC / tutk_server / would_block 共 10 组关键词，并读了 #63 #72 #97 #100 #112 #119 #121 #148 #149 #151 #152 #156 的正文。
**没有任何文件"没拿到"。**

---

## 1. 铸 ttcode 之后，打印机什么时候才接受 TUTK 会话

### 1.1 门槛不是时间，是 MQTT 字段

> `research/06.07-tutk.md` §6.7.1「Readiness window」原句：
> "The cloud answers the mint by pushing a signed `liveview.prepare` (with `ttcode_enc`) to the printer …; on success the printer reports `ipcam.tutk_server: "enable"` … and **only then accepts sessions** — stock hands the URL to Studio right after that reply."

> `research/12.01.05-fields-camera-ai.md`「`ipcam`」表原句：
> "`ipcam.tutk_server` | string | `"enable"` / `"disable"` — the printer's TUTK server. Flips to `"enable"` after the cloud-pushed `liveview.prepare` succeeds (triggered by `POST …/user/ttcode`); **sessions opened before that fail** … The plugin waits for the prepare reply or this flip (**up to 5 s**) before returning the TUTK URL"

**字段 = `push_status` → `ipcam.tutk_server`，字符串，值从 `"disable"` 变 `"enable"`。**（不是布尔，不是数字。）

### 1.2 liveview.prepare 的完整时序（stock 流程里客户端根本不发 prepare）

> `research/10.03-mqtt-field-encryption.md`「Who sends it」原句：
> "In the stock flow the client never publishes `liveview.prepare`: **the cloud pushes it** (signed, with `ttcode_enc`) to the printer in response to `POST /v1/iot-service/api/user/ttcode`, and the printer answers on `device/<serial>/report` with `result: "succeed"` (P2S, 2026-09) and then flips `ipcam.tutk_server` to `"enable"`."

时序链：
1. 客户端 `POST /v1/iot-service/api/user/ttcode`（Bearer + PoP 头 + `X-BBL-Client-Name: BambuStudio` / `X-BBL-OS-Type`）→ 返回 `ttcode`(20 字符 UID) / `authkey`(8) / `passwd`(6) / `region`（`08.11-camera.md` §8.11.2、§6.7.1 字段表）。
2. 云端主动向打印机推签名 `prepare`，带 `ttcode_enc`（684 Base64 字符 = 两个 RSA-2048 块），**每次开相机都是新的**（`10.03` 第 41 行）。
3. 打印机在 `device/<serial>/report` 回 `{"liveview":{"command":"prepare","result":"succeed"}}`。
4. `push_status` 里 `ipcam.tutk_server` 翻成 `"enable"`。
5. 这时才可以 `Bambu_Create(bambu:///tutk?uid=…) → Bambu_Open`。

### 1.3 "要多快" —— 实测数字

| 数据点 | 数值 | 出处 |
|---|---|---|
| prepare 回执 `succeed` | **94 ms** after dispatch | issue **#152** 正文（X1C X1Plus） |
| prepare 回执 `succeed` | **~100 ms** | issue **#151** 正文 |
| 从 dispatch 到 `open_tutk: stream ready (1168x720 @ 30 fps)` | **1.3 s** | issue **#149** 正文 |
| OBN 自己的等待上限 | **5 s**（"no liveview.prepare / tutk_server enable within 5s; returning the URL anyway"） | `12.01.05` + issue **#148** 日志 |

**结论：没有"必须等 N 毫秒"的硬性数字；唯一判据是 `ipcam.tutk_server == "enable"`。** 合理做法是等 MQTT 回执/字段翻转，超时上限 5 s（上游自己就是这么做的）。

### 1.4 没准备好就 Bambu_Open 会怎样

> `06.07-tutk.md` §6.7.1 原句：
> "After that the printer **ignores LAN discovery, sends no DTLS ServerHello** and `Bambu_Open` **fails with `-13`** until the next mint."

同一句也适用于"还没 enable 就开"：`08.11-camera.md`「Readiness」——"a session opened earlier fails"。

⚠️ **命名空间陷阱**：`-13` 是 `libBambuSource`/TUTK 侧的返回值；`bambu_networking` 里 `−13` 是另一回事——`08.16-errors.md` 表："`−13` | `BAMBU_NETWORK_ERR_MODIFY_PRINTER_NAME_FAILED` | Rename failure"。别把两者混为一谈。
仓库文档**没有**给出 `-13` 的枚举名；`09.02-abi.md` §9.2.1 的 `Bambu_Error` 只定义 0/1/2/3，并说"Negative returns are **fatal**"。若按 ThroughTek IOTCAPIs 的通用枚举，-13 通常对应 socket connect 失败——这与"不打洞/无 ServerHello"的描述吻合，但**这是推测，仓库里没有这条映射**。

---

## 2. `ipcam.tutk_server` 的 enable 窗口

### 2.1 窗口长度

> `06.07-tutk.md` §6.7.1：
> "The window closes again: on the X2D `tutk_server` went back to `disable` **within ~9 minutes of a mint** (P2S: **~9.5 min**)."

> issue **#151**（X1C X1Plus）："The printer turns its TUTK server off again **roughly 10 minutes after the last viewer**, so the failures look random."

> `12.01.05`："it flips back to `"disable"` **some minutes later**".

即：**≈9–10 分钟**（实测 X2D ~9 min、P2S ~9.5 min；社区 X1C ~10 min）。

### 2.2 窗口关了，重新铸码能重开吗

**能。** `06.07-tutk.md` §6.7.1 的 "…until the next mint" 直接说明下一次 mint 会重开。`10.03` 第 41 行："The cloud publishes one `prepare` **each time the camera is opened in Studio**"。

### 2.3 重复铸码：限流 / 副作用

- **限流：仓库文档里没有任何 TUTK/ttcode 限流记载。** 反证：`10.03` 第 43 行记录同一天做了 **4 次 mint**（"…(2026-10-04, **4 mints**)"），全部成功推 `ttcode_enc` 并被打印机 `succeed`。`08.11` §8.11.2 只写了 PoP 缺失会 `403 code 8`，不是频率限制。
- **副作用（重要）：**
  1. **每次 mint 生成新 ttcode** —— `10.03` 第 41 行 "a `ttcode_enc` (684 Base64 chars, **new on every liveview start**)"; `13.02`「Liveview credentials」："the `ttcode` inside `ttcode_enc` **differs on every prepare**"，而 `passwd`/`authkey` "belong to the device and **stay fixed** across liveview starts"。
  2. **token 一次性** —— `08.11` §8.11.2："**Tokens are single-use** and require a live cloud session."
  3. 每次 mint 都会再推一次 `prepare`（即再次"叫醒"打印机）。
- 所以：**重铸会刷新窗口，但也会作废旧 uid**。缓存旧 URL 必然第二次失败。

---

## 3. 并发会话 / 不干净关闭 / -13

### 3.1 同时允许几个 TUTK 会话

- 文档里**没有硬性上限**。可确证的是"**同一台打印机上多会话是常态**"：
  > `06.07-tutk.md` §6.7.1："**Each Studio consumer — liveview, the Files tab, Send to Printer — mints its own `ttcode` and opens its own session.**"
  > `06.07` §6.7.5："Studio's Device → Files tab mints its own `/user/ttcode` … and opens **a second TUTK session** with it"
  > `06.07` §6.7.6 实测表：同一台 X2D 上视频 + 文件浏览器同时工作（"Video …; file browser (LIST_INFO, SUB_FILE, FILE_DOWNLOAD …)"）。
- 唯一有数字的并发限制**不在 TUTK**：`16-quirks.md` **#2757**："port 6000 accepts **max 2 concurrent camera streams**; 3rd accepted-but-stalled"（那是 LAN `:6000`/BRTC 路径）。

### 3.2 上一个会话没干净关闭（进程被 kill）

- stock 的关闭动作（`06.07` §6.7.2「Session control」）：
  > "stock sends `27 04 21` every ~2 s as a **keepalive** (printer replies `28 04 12`) and `17 04 21` **three times to close**."
  以及 API 序列："`IOTC_Connect_ByUIDEx` → `avClientStartEx` → `avSendIOCtrl`/`avRecvFrameData2` → **`avClientStop` → `IOTC_Session_Close`**."
  **进程被 kill 时这三步全部不发生**（无 `17 04 21`、无 `avClientStop`、无 `IOTC_Session_Close`）。
- 后果有实测数据，来自 **issue #100** 正文：
  > "**Relay Teardown Burst**: Sends 5x burst `0x14 0x05 0x24` close packet to ThroughTek relay upon teardown to **release printer `tutk_server` worker immediately**. Eliminates reconnect latency (**reconnect time dropped from 25–56 s to 0.9–2.5 s**)."
  > "Rapid stop/play toggle cycles tested: reconnect latency verified ~1.0–2.5 s."
  即：**没有显式 teardown，打印机侧的 tutk_server worker 会占着 25–56 秒**，下一次连接就卡/失败；补上关闭包后掉到 ~1–2.5 s。这就是"会话泄漏"在上游的实际表现（虽然仓库里没出现 "session leak" 这个词）。
- 另外 `09-abi-bambusource.md`「Close vs reader race」："Once `Bambu_Close` returns, Studio may call `Bambu_Destroy` even if another thread was in `Bambu_ReadSample`. **Unblock the reader** … otherwise **use-after-free on reconnect**."

### 3.3 关于「-13」的记载

**整个仓库只有一处**：`06.07-tutk.md` §6.7.1（窗口关闭 → 无 ServerHello → `Bambu_Open` = `-13`）。issues 里**没有任何**关于 `-13` 的 camera 记录（搜索 "-13" 命中 20 条，全是 ssdp/plugin_runner/打印机型号无关项）。

---

## 4. `Bambu_Open` 返回 would_block 的正确处理

> `09-abi-bambusource.md`「Lifetime, error propagation and reconnect」原句：
> - "**`Bambu_would_block` is not an error.** `Bambu_Open` and `Bambu_StartStream*` are polled … **Studio retries ~100 ms for 3–5 s**, then gives up."
> - "`Bambu_ReadSample` controls wakeup … it relies on `Bambu_would_block` instead of blocking forever. **An indefinite block freezes the tab.**"
> - "**Negative returns are fatal.** Outside `{0, Bambu_stream_end, Bambu_would_block, Bambu_buffer_limit}` → `Bambu_Close` + `Bambu_Destroy` and **reconnect**."

`09.02-abi.md` §9.2.1 错误表：`0 success` / `1 stream_end` / `2 would_block`（"Not ready — poll again"）/ `3 buffer_limit`；§9.2.17：ReadSample "Return `would_block` when empty; **do not block forever**"。

**正确姿势：** 返回 2 不是错误，按 ~100 ms 轮询、总预算 3–5 s；**绝不能用 `sleep` 阻塞读**。
**超时后：** 文档没给 TUTK 专属超时值，但给了必须遵守的语义——`Close` + `Destroy`，然后**重新走一遍 mint → prepare → 等 enable**（因为 ttcode 一次性、窗口可能已关）。参考实际耗时（`06.07` §6.7.6，X2D）：LAN P2P `Bambu_Open` 0.26 s / 首帧 1.29 s；off-LAN 打洞 0.92 s / 1.64 s；**relay 1.62 s / 2.66 s**。把轮询预算设成 1 s 或 2 s 会在 relay 路径上假失败。

---

## 5. `Bambu_ReadSample` 的 sample 语义 / 多轨 / SPS-PPS / 中途接入

### 5.1 结构（有出处）

> `09.02-abi.md` §9.2.1：「`Bambu_Sample` | `{ itrack, size, flags, buffer, decode_time }` — **one media AU or one CTRL envelope**」
> 同表：「`Bambu_StreamInfo` | Track type / subtype / format union + `format_buffer`」
> §9.2.13 `GetStreamCount`："Return track count (**often `1` for video-only**)."
> §9.2.14 `GetStreamInfo`："Fill `info` (including **`format_buffer` / `format_size` when needed**). Lifetime of `format_buffer` must outlive the call."
> §9.2.17 `ReadSample`："Fill `sample->buffer` / `size` / `flags` / `itrack` / `decode_time`."

### 5.2 `itrack` / `flags` 的位定义 —— **文档没写**

必须明确：`09.02-abi.md` **只列了字段名，没有任何 flags 位含义、没有 itrack 与 track 的映射规则**。可用的间接证据只有：
- `itrack` = 轨道索引，与 `Bambu_GetStreamInfo(index, …)` 的 `index` 对应（§9.2.14 / §9.2.17 组合推断）。
- 视频轨通常只有 1 条（§9.2.13 "often 1 for video-only"）。

### 5.3 多轨（音频/视频）怎么区分

- TUTK 线路上**用 slice header 的 kind 字节区分**：
  > `06.07` §6.7.3「Slices and frames」："20-byte slice header: kind (**`5` keyframe, `7` inter frame, `4` audio**) …"
- 但 stock 客户端**只开视频**：
  > `06.07` §6.7.4：「`IPCAM_START` … "Start video; stock starts **channel 0 only** (legacy: 0 and 1)"」
  > §6.7.3「Legacy stream」："The client also accepts MJPEG and picks the codec from the first frame; **audio is ignored**."
- 结论：framed transport 下 `GetStreamCount` 基本恒为 1（纯视频），`itrack` 恒 0；音频不会以第二条 sample 轨出现。

### 5.4 SPS/PPS 在哪

- **仓库文档没有直接说明 SPS/PPS 在 sample 里还是在 `format_buffer` 里。** `09.02` 只写"`format_buffer` / `format_size` **when needed**"。
- 但有两处强指向"**in-band Annex-B**"：
  > `06.07` §6.7.5「Live video」："Framed login, `IPCAM_START` on channel 0, then H.264 frames as above. **Handed to Studio as Annex-B samples through `Bambu_ReadSample`**."
  > `06.07` §6.7.3：帧 = 拼接的 slices，**Annex-B 数据之后**跟 16 字节 frame-info trailer（`[0]` codec `0x4e`=H.264、`[2]` keyframe flag、`[12]` ms 时间戳）。
  > `09.04-camera-backends.md` §9.4.1（gstbambusrc）："For RTSPS streams the source emits **raw H.264 byte stream** and the playbin attaches `h264parse ! avdec_h264`" —— 解码器靠 `h264parse` 从裸流里自己找 SPS/PPS，而不是从 `format_buffer` 喂 extradata。
  > issue **#72** 正文："reuses the existing RTSPS/H.264 **Annex-B** tunnel (`Bambu_Open` / `Bambu_ReadSample`), converts frames with a new portable **`h264_avcc`** helper" —— 即上游自己实现时要把 Annex-B 转 AVCC（AVCC 需要 SPS/PPS 做 extradata），说明 SPS/PPS 是**从码流里取的**。
- **建议：** 按 Annex-B 处理，从关键帧 AU 里扫 `00 00 00 01 67/68` 取 SPS/PPS；不要假设 `format_buffer` 一定有。

### 5.5 从流中间开始抓会不会解不出来

**会。** 依据：
> `06.07` §6.7.3："After an unrecoverable loss **the client skips inter frames up to the next keyframe** (GOP ≈ **1 s** on P2S and X2D)."
> §6.7.6：X2D "**keyframe once a second**"。

即：会话建立后第一批 sample 可能是 `kind=7` 的 inter frame（或 trailer 里 keyframe flag = 0），没有 SPS/PPS/IDR 就解不出图。**必须丢弃直到第一个 keyframe（slice kind 5 / trailer `[2]` 非零），并且第一次解码前先拿到 SPS/PPS。** 只抓"一帧"尤其容易踩：GOP 1 s，随机时刻命中关键帧的概率约 1/28（30 fps 下每秒 1 个 I 帧）。

---

## 6. `16-quirks.md` 里与 camera / TUTK / 重连 / 并发相关的条目

`16-quirks.md` 一共 9 行表格 + 1 条脚注。**与 camera / TUTK / 重连 / 并发相关的只有 1 条**：

| Issue | 型号 | 条目原文 | 归属页 |
|---|---|---|---|
| **#2757** | P1S | "port 6000 accepts **max 2 concurrent camera streams**; 3rd accepted-but-stalled" | §6.4 / §12.1.5 |

**没有**任何关于 TUTK、`tutk_server`、`liveview.prepare`、重连、`-13`、会话泄漏的条目。其余 8 条分别是：#1618/#2834/#3014（`:3000` detect 卡死）、#2732（`ams_mapping` 8 元素）、#2762（H2 FTPS `:990`）、#2856（`brtc://emmc/` 内部存储，**与 camera 沾边但讲的是存储**）、#1170（P2S FTPS 550）、#2931（H2 `subtask_name`）。脚注 #1200/#2803/#1185 是 draft PR，不是 trap。

---

## 7. GitHub issues 盘点

搜索了 camera(40)/liveview(19)/tutk(17)/snapshot(17)/reconnect(19)/"-13"(20)/IOTC(2)/tutk_server(9)/would_block(0)。**没有任何 issue 报告"第二次抓帧失败 / 会话复用"这个具体现象。** 相关的按主题列：

| # | 标题 | 状态 | 结论 / 与"第二次失败"的关系 |
|---|---|---|---|
| **100** | feat(camera): clean-room off-LAN liveview client (TUTK/Agora), stacked on #97 | closed | **最相关**。Relay Teardown Burst：不发关闭包时"reconnect time **25–56 s**"，发了降到 0.9–2.5 s。→ 不干净关闭会占住打印机 worker。 |
| **151** | Remote liveview fails on firmware without print.fun (X1Plus X1C): printer refuses prepare with "no ttcode" | open | "TUTK server off again **roughly 10 minutes after the last viewer**, so the failures look random"；cleartext ttcode 时 "succeed within **~100 ms**"。 |
| **152** | camera: keep cleartext ttcode for firmware that never reports print.fun | open | "prepare answered **succeed 94 ms** after dispatch"。 |
| **149** | camera: send liveview.prepare through the cloud for cloud-bound printers | closed | 修 #148；"stream ready … **1.3 s later**"。 |
| **148** | Remote liveview never starts on X1C: liveview.prepare is sent over LAN and ignored | closed | 日志 "no liveview.prepare / tutk_server enable **within 5s**; returning the URL anyway" → "The TUTK open that follows **fails**"。 |
| **97** | feat(camera): support cloud liveview on secured printers via signed prepare and ttcode_enc | closed | mint `/user/ttcode` + 签名 prepare 的完整做法。 |
| **112** | 8080cb9 broke cloud liveview … rejected 84033543 (P1S 01.10.00.00) | closed | prepare 被拒 `84033543`（清文 ttcode）→ 首次就失败，不是"第二次"。 |
| **113** | Revert 8080cb9: restore client-side signed liveview.prepare | closed | 同上。 |
| **119** | plugin_runner camera_url: secured X1C rejects cloud prepare with 84033543 | closed | 同上（X1C 01.12.00.00）。 |
| **121** | camera: send Studio executable-info so /user/ttcode mints on H2 | closed | mint 在 H2 上需要 Studio 的 executable-info，否则**静默失败**。 |
| **63** | Add camera streaming and video capture | closed | "**Resolve the camera URL lazily when the camera tab is opened**" —— 每次开都重新铸。 |
| **72** | Added macOS BambuPlayer adapter and H.264 AVCC support | closed | 隧道给的是 **Annex-B**，AVCC 自己转。 |
| **156** | [Bug] P1S LAN live view times out on macOS with v2.3.0 | open | LAN `:6000` TLS 失败，**不是 TUTK**。 |
| **105 / 106 / 107 / 77** | X2D BRTC、LAN Only Liveview 开关、RTSP 被禁、H2C 路由错 | closed | 都是 LAN 路径/开关问题。 |
| **68 / 79** | macOS BambuPlayer / backpressure 冻结 | closed | 播放器侧，不是会话。 |
| **49** | Cross-validation (3/3, misc) … remote-camera URL grammar | closed | `bambu:///tutk?uid=&authkey=&passwd=&region=` 语法来源。 |

---

## 8. 结论清单（重点：什么能解释「第一次成功、后续失败」）

按"能解释程度"排序，每条都给可验证的判据：

1. **ttcode 一次性 + 每次开流必须重新铸（最可能）**
   证据：`08.11-camera.md` §8.11.2 "Tokens are **single-use**"；`06.07` §6.7.1 "each consumer mints its own ttcode and opens its own session"；`10.03` 第 41 行 "new on every liveview start"；#63 "resolve the camera URL lazily when the camera tab is opened"。
   验证：在 Node 里打点，看第二次是否真的又发了 `POST /user/ttcode`。若复用第一次的 `bambu:///tutk?uid=…`，第二次必然失败。

2. **enable 窗口 ~9–10 分钟后关闭**
   证据：`06.07` §6.7.1（X2D ~9 min / P2S ~9.5 min）；#151（~10 min）。
   验证：失败时读 `push_status.ipcam.tutk_server`；若是 `"disable"`，就是窗口关了 → 必须重铸。

3. **进程被 kill → 没走 `17 04 21`×3 / `avClientStop` / `IOTC_Session_Close` → 打印机 worker 占住 25–56 s**
   证据：#100 正文（25–56 s → 0.9–2.5 s）；`06.07` §6.7.2 关闭序列。
   验证：失败后等 60 s 再试一次；若"等一会儿又能出图"，就是这条。修法：`Close`/`Destroy` 前发关闭包（或至少保证每次 `Bambu_Close`+`Bambu_Destroy`，别让 Node 进程直接退出）。

4. **没等 `tutk_server=enable` 就 `Bambu_Open` → `-13`**
   证据：`06.07` §6.7.1；`08.11`「Readiness」；#148。
   验证：记录 `Bambu_Open` 返回值；若是 `-13` 且 MQTT 还没 enable，就是时序问题。注意 `-13` 与 `bambu_networking` 的 `-13`（改名失败）**不是一回事**。

5. **`would_block` 被当错误 / 轮询预算太短**
   证据：`09-abi-bambusource.md`（~100 ms × 3–5 s）；`09.02` §9.2.1（2 = "Not ready — poll again"）；`06.07` §6.7.6 relay 路径 `Bambu_Open` 1.62 s、首帧 2.66 s。
   验证：把轮询放到 ≥5 s，看是否变好。

6. **中途接入 + GOP 1 s + 只读一帧**
   证据：`06.07` §6.7.3（"skips inter frames up to the next keyframe"，GOP ≈1 s）；§6.7.6（keyframe once a second）；`09.04` §9.4.1（`h264parse` 从裸流解析）。
   验证：把前 N 个 sample 的 keyframe flag（trailer `[2]`）打出来；若第二个会话拿到的全是 `kind=7`，就是"抓早了"，需要丢到下一个 I 帧。

**排除项（有出处，别再怀疑）：**
- 并发数不是瓶颈：一台打印机同时跑 liveview + 文件浏览器是 stock 常态（`06.07` §6.7.1/§6.7.5/§6.7.6）。#2757 的"2 路上限"只针对 `:6000`。
- `prepare` 不需要客户端自己发（`10.03` 第 39 行），除非打印机固件不收云端帧（#148/#151/#152 那条支线）。
- 16-quirks 里没有 TUTK/重连相关条目，别指望从那里找答案。

**文档明确没写的三件事（不要编）：**
1. `Bambu_Sample.flags` 的位定义。
2. SPS/PPS 到底在 sample 内联还是 `format_buffer`（间接证据指向 in-band Annex-B）。
3. TUTK 会话的并发上限，以及 `-13` 的枚举名。
