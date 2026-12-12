# Kiln Solver 规格

## 范围

Solver 由 Martin 负责。用户在 Kiln 前端使用 Cardano 钱包签署锁仓交易。Solver 验证 Preprod 锁仓后，用自己的 Sepolia 账户在 Aave V3 借款，并按用户确认的条款交付。

- **P0** 将 Aave Sepolia 借出的测试 USDC 转给 Sepolia 收款地址。交付真实 Lock、Borrow、Transfer 闭环、可恢复的订单状态和真实仓位查询。
- **P1** 使用 Solver 预充的 Circle Sepolia USDC，经 xReserve 向 Cardano Preprod 铸造 USDCx。Aave 测试 USDC 留在 Solver 钱包，Aave 借款与 Circle 交付分别记账。
- 真实还款、Close、Liquidate 和 P2 签名价格接口由相应任务另行交付。

## 协作接口

| 负责人 | 交接内容 |
|---|---|
| Martin → daft | 在 D5 部署前提供 Solver 的 28 字节 Cardano 支付公钥哈希 `solver_pkh`。 |
| daft → Martin | D2 提供 `@kiln/shared` 的类型、路由、错误码和条款哈希向量。D4 提供锁仓读取和 Datum 解码的接口约定。D5 提供 `deployments/preprod.json`，包含 `network`、`lockAddress`、`policyId`、Settings 引用，以及一笔可查的锁仓交易。 |
| Martin → leo | 提供 Mock 服务及同一套真实模式 HTTP 契约。默认端口 `8787`，默认只监听 `127.0.0.1` 并允许 `http://localhost:3000` 跨域访问；部署时用 `HOST` 和 `CORS_ORIGINS` 改为对外监听并加入站点域名。 |
| leo → Martin | 前端用同一份 `Terms` 构建锁仓和登记订单。用户签名并提交后，前端发送 `{ terms, lockTxHash }`。重试复用原请求，随后按 `orderId` 查询进度。 |

共享类型和哈希算法以 D2 为准。链上脚本 ABI 和脚本字节以 `blueprint/plutus.json` 为准，部署地址和 policy 取 D5 公开产物，连接取根 `.env` 的标准变量。本地端点为空时使用已配置的 Preprod provider。Solver 的链读适配器封装 D4 的读取约定，通过公开接口与产物集成，避免跨组件源码导入。Mock 在缺少 blueprint、Preprod 部署或链上密钥时仍可启动。真实路径所需依赖缺失时，服务应明确报告不可用，并禁止该路径发出交易。

## HTTP 契约

| 请求 | 行为 |
|---|---|
| `GET /health` | 返回 `{ ok: true, mock: boolean }`。 |
| `GET /config` | 返回 shared 的 `SolverConfig`，包含模拟 ADA 价格和风险参数。Compare 的实时利率由前端 `/api/markets` 提供。 |
| `GET /usdcx-limit` | 返回 `{ maxPrincipal }`，以十进制字符串表示可用于单笔 USDCx 交付的本金上限（六位精度的最小单位）。从 Circle 库存扣除已预留订单和本次桥费，最低为零，受单笔限额约束。仅作即时估算，不预占资产，不代表 Aave 授信。未开启或查询失败返回 503。 |
| `POST /orders/:id/reserve-watch` | 仅供本地演示监听程序报告未花费的储备、订单承诺和期限，返回该订单是否触发压力价。拒绝带浏览器来源的请求。 |
| `POST /orders/:id/price-drop` | 仅显式启用 `--price-demo`、绑定 127.0.0.1 的 Preprod Solver 可用。只接受明确允许的本地页面来源、已交付且监听程序最近核验过的单笔订单。与预览不符或重复触发返回 409。有效时返回 202，表示已请求模拟，链上确认后方可展示成功。 |
| `POST /preflight` | 签名前以 `{ terms }` 核验条款、收款路由和 Solver 当前可用的 WETH。Cardano 收款还检查桥和 Circle USDC 库存。成功返回 `{ ok: true }`，不登记订单、不预占资产、不发交易。路由不可用或库存不足时返回 `503 DELIVERY_UNAVAILABLE`。放款时仍须重新检查。 |
| `POST /orders` | 首次有效提交返回 `201 { orderId }`，`orderId` 等于 `lockTxHash`。相同订单重试返回 `200` 和同一 ID。登记成功后由后台核验和放款，参数错误返回 shared 定义的 `400 ApiError`。 |
| `GET /orders/:id` | 返回 `OrderView`，阶段固定为 `lock`、`borrow`、`deliver`。不存在时返回 `404`。 |
| `GET /positions?owner=addr_test1...` | 返回该 owner 的 `Position[]`，包含抵押、借款、风险指标和仓位状态。 |

`Terms` 沿用 shared 字段，包括 `receiveChain`、`receiveAddress`、`receiveAsset`、`borrowAmount`、`collateralLovelace`、`ownerAddress`、`expiresAt` 和 `nonce`。金额以基础单位整数字符串传输，借款和锁仓金额分别按 6 位小数和 lovelace 解析。服务端验证正整数、支持的市场、地址格式和链与资产的配对。错误码和对外状态使用 shared 已定义值，新增契约字段由团队共同确认。

Mock 用内存状态模拟 lock 在第 5 秒确认、borrow 在第 10 秒确认、deliver 在第 15 秒确认。Mock 用预设的有效 `nonce` 触发交付失败或显式模拟 USDCx 交付。D2 的地址校验同样适用于 Mock。

## 放款、交付与恢复

### 核验锁仓与风控

1. 按 `lockTxHash` 查对应交易输出，锁定 `txHash#outputIndex`。验证交易成功且达到确认要求，输出位于 D5 脚本地址并仍未花费，持有精确的 `policyId + termsCommitment` 收据且数量为 `1`。核对 inline Datum 的 `terms_commitment`、抵押额、借款额和 owner 支付凭证，并核对实际输出中的 lovelace。
2. 以链上的锁仓确认时间核对 `expiresAt`，索引器读到交易的时刻仅用于诊断。借款前再确认锁仓输出仍有效。链上证据不符或无法取得时，禁止放款。错误条款先提交时，有效条款仍须能登记和推进。已验证的订单条款保持不可变。
3. 按模拟 ADA 价格、最大 LTV `25%` 和 `MAX_BORROW_USDC` 验证借款。示例配置为 `ADA_USD_PRICE=0.40`、`MAX_BORROW_USDC=100`。借款上限和 LTV 校验使用整数金额，精确接受上限边界。
4. Solver 用 Aave oracle、可借额度、现有债务和抵押清算阈值检查借后健康因子，最低 `1.5`。计算补仓量时为确认期间的债务计息留出余量。WETH supply 确认后重读账户，复核借后健康因子并模拟借款。P1 在借款前确认并分配足够的 Circle USDC 交付库存。

### 交付及链上证据

| 路径 | 交付完成条件 |
|---|---|
| `ethereum-sepolia` + `USDC` | Aave Borrow 已成功确认，Aave 测试 USDC 的成功 `Transfer` 事件与订单收款地址和金额一致。 |
| `cardano-preprod` + `USDCx` | Aave Borrow 已成功确认。xReserve 的 Sepolia deposit 与可归属到该订单的 Preprod 铸币交易对应，验证收款地址、官方 asset unit 及订单约定净到账金额。 |

xReserve 使用 Circle Sepolia USDC 和 Cardano 域 `10004`。`remoteRecipient` 为 4 字节类型标签加 28 字节支付凭证。Base 地址的 `hookData` 为 66 个零字节、1 字节质押凭证类型和 28 字节质押凭证，Enterprise 为 `0x`。实现使用 shared 内的部署常量和 Preprod asset unit。先用独立小额交易测量费用、净到账和两链交易关联，再接入自动交付。根据 Sepolia 交易哈希和存款事件索引核对 Circle attestation，并用完整的 attestation payload 匹配 Preprod 铸币验证器的见证。用匹配交易中分配给收款地址的输出确认净到账。

真实 deposit 广播后保持 `submitted`，自首次提交起满 45 分钟仍未确认时附 `DELIVERY_DELAYED`。该提示不代表失败，前端继续轮询，计时不因中继状态更新而重置。重启后用原存款哈希和日志索引继续核对，晚到的铸币可确认原订单。演示可另开显式的 `simulated` 订单。对外沿用 shared 的单个阶段 `txHash`，P1 的源链及目标链交易证据均在订单侧保存并纳入验收记录。

P1 联调记录分别写明订单约定金额、源链存款、费用上限和目标地址实收。当前 Solver 在实收达到订单金额时确认交付，金额仍需独立验收。2026-12-11 的小额单借出 10 USDC，源链存入 20 USDC，Preprod 实收 15 USDCx，存款至铸币耗时 27 分 24 秒。该结果验证了跨链和延迟后到账，正式的 25 USDCx 净到账仍需单独验收。[Sepolia 存款](https://sepolia.etherscan.io/tx/0xe7249291958de59090276ce6f13b6b22eb8aaeb52de94a2eaf1289544ca2db79) · [Preprod 铸币](https://preprod.cardanoscan.io/transaction/383444bea8ae241e7df9ba7341d3679d43585f9e4d32c05a4bf6cf5a89cb539f)

### 持久化与恢复

SQLite 保存订单、已验证的锁仓输出引用、各阶段交易和回执、失败原因及时间戳。后台单 worker 串行管理同一 Solver 钱包的 nonce，按步骤推进锁仓、借款和交付。各阶段状态由持久化记录映射到 `OrderView`。

- `borrow`、ERC-20 `transfer` 和 `depositToRemote` 在广播前持久化已签名交易、nonce 和预计算哈希。`approve` 和 `supply` 同样需要可恢复的记录或基于链上结果的幂等处理。
- 重启时按已保存的交易哈希查询结果。RPC 接收情况未知时，可以重播相同的签名交易。暂时查不到回执的动作继续等待，避免重新签一笔语义相同的交易。明确 revert 的动作才按 `MAX_RETRIES` 策略重试或结束。
- 订单验锁前禁止借款，借款确认前禁止交付。每个订单最多成功执行一次借款和一次交付。已成功借款但交付失败时，保留借款证据和交付错误。
- 在支持 [TopUp](kiln.md) 的部署上，借款后按当前的交易哈希和输出序号跟踪仓位。确认花费该输出的 Kiln 交易后，若原收据销毁则记为退款。若没有铸造或销毁，核对唯一续存输出的收据、地址、条款、实际余额增量和 Datum 后，单独保存新引用和抵押额。每次轮询最多推进一次，原订单 ID 和 Terms 保持不变。确认补仓后 `Position.topUpTxHash` 返回最新续存交易的哈希，补仓前省略。仓位页以 Solver 已确认的抵押和模拟价格展示健康因子。历史部署不能使用新脚本补仓。
- Positions 用仓位的 Cardano 数据计算健康因子 `抵押 ADA × ADA 价格 × 0.65 ÷ 借款美元`，清算价为 `借款美元 ÷ (抵押 ADA × 0.65)`。以真实 Refund 的链上证据更新 `refunded`，即使对应交付订单已经结束。

## 实施顺序

1. **M1–M3** 交付 `solver_pkh`，对齐 D2 契约，启动 Mock 给 leo。准备 Sepolia 钱包和测试资金，用 `borrow-once` 留下一笔真实 Aave 借款。Circle 库存就绪后即可独立跑 `bridge-once`。
2. **M4** 完成 SQLite、订单推进及广播恢复。先用可控的链读取替身或 devnet 测试，真实模式只接受链上锁仓。
3. **M5–M7** 接入 D4/D5 的 Preprod 锁仓读取，先完成 CLI 提交的 P0 闭环，再与 leo 验收 D6 浏览器签名、Progress 和 Positions。独立桥接通过后接入 P1。

## 验收标准

| 验收项 | 通过条件与证据 |
|---|---|
| 组件与 Mock | `just -f solver/Justfile build`、`test`、`clean` 可独立运行。`just -f solver/Justfile mock` 可启动。用 API 测试及前端演练覆盖五条路由、CORS、重复提交、错误状态和 5、10、15 秒的状态推进。Git 忽略 Solver 密钥和数据库。 |
| 锁仓和恢复测试 | 覆盖错 owner、错收据、已花费锁仓、过期、超限、非法收款配对及错误条款先提交。用故障注入覆盖签名落库后未广播、广播已接收但 RPC 丢响应、回执已确认但状态尚未更新。每单最多一次真实借款和一次真实交付。 |
| P0 真链 | 前端用 Preprod 钱包锁 **250 tADA**，可查后 1 分钟内确认有效锁仓。留存 Lock、Aave Borrow、ERC-20 Transfer 成功证据，Sepolia 用户实收 **25 Aave 测试 USDC**。Progress 展示三段链接。`/positions?owner=...` 显示用户健康因子 **2.6**，Aave 借后账户健康因子 **≥ 1.5**，真实 Refund 后仓位显示 `refunded`。 |
| P1 真桥 | 用另一笔真实订单交付 **25 USDCx 净到账**，记录对应的 Lock、Borrow、deposit 和 Preprod 铸币证据。验证同地址等额订单不会被同一笔铸币同时确认，并覆盖超过 45 分钟后继续跟踪。 |

前 3 项通过即达到 Solver P0 完成标准。P1 以真实 Preprod 到账通过。项目计划的 M6 允许模拟交付作为演示备选，第 12 节对整个项目的 G3 演示写了 USDCx 实收，项目级 G3 口径由 daft、Martin、leo 对齐。

## 参考

- [Solver 运行和配置](../solver/README.md)
- [Solver 技术验证和复跑命令](../experiments/solver/README.md)

- [《Kiln 开发计划》§3、§6、§8、§12、D2、D4–D6、M1–M8、L6–L9](https://docs.google.com/document/d/1rqzNV_xpQuQmP06Yvb7sdCklMF5uL_lBRlHYHc2rOe8/edit?tab=t.0)
- [仓库组件契约](../AGENTS.md)
- [Aave Sepolia 地址簿](https://github.com/aave-dao/aave-address-book/blob/main/src/AaveV3Sepolia.sol) · [Aave V3 Pool](https://aave.com/docs/aave-v3/smart-contracts/pool)
- [Circle xReserve 的测试网部署与资产](https://developers.circle.com/xreserve/references/supported-blockchains-and-domains) · [Cardano 地址编码和交付](https://developers.circle.com/xreserve/tutorials/deposit-usdc-into-xreserve)
