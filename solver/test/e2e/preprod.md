# Solver 公开测试网端到端验收

从 Cardano Preprod 锁仓开始，经 Solver 登记、验锁和 Aave V3 Sepolia 借款，直到用户收到测试币。P0 验证 Sepolia 直接收款，P1 验证 xReserve 在 Preprod 铸造 USDCx。这是需要测试钱包、部署和公开链的手工用例。

## 复跑步骤

1. 按 [Solver 运行说明](../../README.md#run-on-the-testnets) 准备 `deployments/preprod.json`、Solver 签名钱包及 Sepolia ETH/WETH，启动 `MOCK=0`。借款人需要有 tADA，并能通过 off-chain CLI 或前端提交锁仓。P1 还需要 Circle Sepolia USDC 库存和当次验证的费用上限，库存至少覆盖订单金额加费用上限。
2. 为两条路径各建一笔新锁仓。P0 锁 250 tADA 借 25 USDC，收款填独立的 Sepolia 钱包。复现本次 P1 小额测试时锁 100 tADA 借 10 USDC，收款填 Preprod 钱包。用 CLI 时，从仓库根目录运行下列命令并保留对应的 `{ terms, lockTxHash }`。正式 P1 验收以 25 USDCx 净到账为准，按当次费用和风控准备资金。

   ```sh
   just -f off-chain/Justfile lock 250 25 "$SEPOLIA_RECIPIENT"
   just -f off-chain/Justfile lock 100 10 "$PREPROD_RECIPIENT"
   ```

3. 每次把对应的请求体保存为 `order.json`，向 Solver 提交并轮询。首次提交应返回 HTTP 201 和 `orderId`，重复提交同一请求应返回 HTTP 200 和相同的 `orderId`。确认 Solver 先验锁再借款，最后交付，每笔订单只有一次成功借款和一次成功交付。

   ```sh
   curl -i http://127.0.0.1:8787/orders \
     -H 'Content-Type: application/json' --data-binary @order.json
   curl -fsS "http://127.0.0.1:8787/orders/$ORDER_ID"
   curl -fsS --get http://127.0.0.1:8787/positions \
     --data-urlencode "owner=$OWNER_ADDRESS"
   ```

4. P0 核对 Aave 借款回执、ERC-20 转账及收款地址净收 25 USDC，核对仓位健康因子为 2.6（测试 ADA 价格为 0.40 USD）。P1 记录订单金额、存款总额、费用上限和目标地址实收，核对 Sepolia 存款与 Preprod 铸币对应，到账资产指纹为 `asset1ejelsh8crza8dyghxzsjhkjqutzr7q3dnregng`。等待 15 分钟时不应提示延迟。如果等待满 45 分钟，交付应保持 `submitted` 并显示 `DELIVERY_DELAYED`。晚到的铸币应确认原订单。

## 2026-12-11 实测记录

本次使用 `martin/solver` 工作树上的 Koios 和 Aave 修正，以及独立的 Preprod Settings 实例。借款人通过 off-chain 库构建并提交锁仓，经 Solver HTTP API 登记和查询订单。所有交易都广播到公开测试网。[独立 Settings 交易](https://preprod.cardanoscan.io/transaction/eedd07e2f810b2dcecb1e3f96756a0b9932f878362d42bad05d1cd3d6d5c262f)

| 路径 | 订单与结果 | 链上证据 |
| --- | --- | --- |
| P0 Sepolia 直发 | 锁 250 tADA，借 25 Aave 测试 USDC，独立收款钱包实收 25 USDC。三个阶段均确认，仓位健康因子为 2.6。Solver 借后 Aave 账户健康因子约为 1.5015。 | [锁仓](https://preprod.cardanoscan.io/transaction/7abcd53a9a686df1a824dc808d289d1a8b5c3e9f3e61f60b3804e962676d9167) · [借款](https://sepolia.etherscan.io/tx/0xd528536db6131b0697bb3f4a0417e744dfbaa0c9c39b9f77bc5b7a1106512187) · [转账](https://sepolia.etherscan.io/tx/0x8c5f62c363a618d666e1fdd2592a8688830d08a73a54f83ebf40f80860b6e221) |
| P1 Preprod USDCx | 锁 100 tADA，借 10 Aave 测试 USDC。用 Circle 测试 USDC 存入 20，费用上限为 10，用户实收 15 USDCx。延迟提示出现后，原订单自动确认。 | [锁仓](https://preprod.cardanoscan.io/transaction/4475a08acfa4e80ac4978b7844033ec53d3d60cb7db6a6e88587358f1630dee9) · [借款](https://sepolia.etherscan.io/tx/0x1e7e6cc55a1fb7395762ab473039c7f0e64fb84208cff37d258b40b0945e0c53) · [存款](https://sepolia.etherscan.io/tx/0xe7249291958de59090276ce6f13b6b22eb8aaeb52de94a2eaf1289544ca2db79) · [铸币](https://preprod.cardanoscan.io/transaction/383444bea8ae241e7df9ba7341d3679d43585f9e4d32c05a4bf6cf5a89cb539f) |

P1 存款事件的日志索引是 `273`，Sepolia 区块时间为 10:51:00 UTC，Preprod 铸币时间为 11:18:24 UTC，链上间隔 **27 分 24 秒**。两笔订单在 SQLite 中各有一笔成功借款，P0 有一笔成功转账，P1 有一笔成功存款。P0 的重复提交返回了原订单 ID。

本次真链运行修复了 Koios 默认不返回 inline Datum CBOR、以及补仓期间旧债计息使健康因子落到阈值以下的问题。跨链等待期间的**重启恢复**由自动化测试覆盖。可用 `npm --prefix solver run test:bridge` 只读复核历史跨链证据和实收金额。 [Koios 回归](../cardano.test.mjs) · [Aave 与恢复回归](../solver.test.mjs) · [链上回放](../bridge-history.mjs)

正式联调仍需用团队 D5 部署走前端签名，验证 Refund 和仓位更新，并完成 **25 USDCx 净到账**验收。
