# Solver 技术验证

分支 `martin/solver-validation`。本目录是独立实验，使用 D4 提交 `42336f94f11971be795ef18cf2a16dc0e1bbe33d`（含 D2 契约）与 Aiken `1.1.24`。实验使用 Node.js 22。测试账户由本地程序生成和注资，公开测试网数据由只读 API 获取。

## 结果

上游 D2 的 16 项测试、D4 的 27 项单元及构建测试和 Aiken 的 29 项检查通过。D4 的 Yaci 集成测试也通过，覆盖提前 Refund 被拒、暂停期间拒绝新 Lock 以及暂停期间允许到期 Refund。

| 实验 | 结果 |
|---|---|
| HTTP 与订单登记 | Hono 在真实 loopback socket 运行。在缺少 blueprint 和链凭证时仍覆盖五个路由、CORS、`201 → 200`、固定三阶段、超 LTV、错误回包和 owner 仓位查询。验证 D2 条款哈希向量及 P1 延迟后仍可确认。SQLite 测试验证先登记错条款不会占住有效锁仓。 |
| Cardano 锁仓和 Refund | Yaci DevKit `0.12.0` 上用 D4 真实构建、签名、提交 Settings、250 tADA Lock 和 Refund。校验改变收款地址会拒绝原收据，退款后的历史输出依然可查，未花费集合移除该输出。 |
| Aave 与 EVM 交付 | Anvil `1.7.1` fork Sepolia 区块 `12313565`，使用链上部署的 Aave 合约。供应 `0.05 WETH`，借出并实际转给另一个测试账户 `25 Aave USDC`。借后 Solver 健康因子 `6.6`。 |
| P0 联合实验 | 一次运行从真实 Yaci Lock 读取并验证 `250 tADA` 和条款承诺，把锁仓中承诺的金额与收款地址传给 Sepolia fork。对应账户收到 `25 Aave USDC`，Solver 借后健康因子约 `6.6`。 |
| 广播恢复 | 子进程分别在转账签名落库后广播前、借款广播后落确认状态前、xReserve 回执已确认落状态前收到 `SIGKILL`。每次重启两次，以同一签名及预计算哈希恢复。验证借款及 EVM 收款余额正确，存款只出现一个匹配事件。 |
| xReserve 源链 | 同一 fork 上真实执行 Circle USDC `approve` 及域 `10004` 的 `depositToRemote`。核对事件域、token、收款凭证、hookData 和数量，确认 Aave USDC 在该域没有映射。 |
| xReserve 目标链 | 在公开测试网上复核两笔同地址同金额的 Deposit。逐笔用 Sepolia 事件的交易哈希和 log index 计算 nonce，找到 Circle attestation，再按完整 payload 对上 Preprod 的授权铸币见证。两笔交易分别存入 15 USDC，用户各净收 10 USDCx，耗时 1183 秒和 1194 秒。 |

| Sepolia 存款 | Cardano Preprod 铸币 | 存入 / 净到账 |
|---|---|---|
| [交易 log 40](https://sepolia.etherscan.io/tx/0x7c0f784ccb99478d3bf366a37c578b69be8f9bb1a756daf8eb5e9e1c86177fe0) | [Preprod 交易](https://preprod.cardanoscan.io/transaction/01e0e83b00f9454bdf5ccb3eb27df87f18b2df18337cec296ef6656f43ff1943) | 15 USDC / 10 USDCx |
| [交易 log 342](https://sepolia.etherscan.io/tx/0x11cd7e5b0c60e6571a7a21b8b74280d3c57aca35cef9d52a43b7b83ade9110bf) | [Preprod 交易](https://preprod.cardanoscan.io/transaction/46998a9b03618d0abfe46afaf584f2aadd0fd5a3149bff83486c97a4c35f1609) | 15 USDC / 10 USDCx |

本地 Cardano 交易哈希为 `dbba8230ad21526df5756dfeea3f981134b48cea83d88f17631bb7a0a060174e#0`（Lock）和 `72507320908571f53ee328966dabf86975a9f48a1cba478c8b40b42add2f6b03`（Refund）。本地 fork 的借款和转账哈希为 `0x89a8f6ac250dc7ad544ae547e21bedcecf5dedec99dc1a51e0f14e8404a32f2c` 和 `0x92f16df8867648c22ff1d20efde452ebc2deb1a11e95b83407e9bbe501a4c444`。联合实验的 Lock、Borrow、Transfer 哈希依次为 `0d483fa255e103bce37e0341282db0d7ee080c075fa4ac06542a93dd4f33780f#0`、`0x1fc8f6bdb5eba6f4bf9e0d4a03f414922d4a41156bec7276062cefd4a27669a0`、`0x4b5a6f702e5d7b8413c9cfa8ad57907f6216243c1cf0bc0c6f48b233c52a4ed9`。这些哈希来自各自的本地链。

## 对实现的约束

- D2 的地址格式拒绝 `fail` 字面后缀。Mock 实验用专用有效 nonce 触发失败，真实地址和条款验证继续走 shared。
- Cardano 的交易曾经有锁仓输出与该输出仍未花费是两个查询。确认时间从区块读取，并统一转为毫秒。Yaci 的交易详情返回 `block_height`，对应区块端点提供 `time`。
- xReserve 交付以 Circle attestation payload 和 Preprod 铸币输出归属订单。同地址、同金额和大致相同时间无法区分两笔订单。
- 公开桥接样本显示了实际扣费与超过 15 分钟的成功铸币。P1 接受订单前要确认该次桥接的费用和用户净到账可达，广播后到时继续追踪。源链合约接受 `maxFee=0` 只能证明 deposit 可执行。
- 公共测试网的发币点对新账户设有 CAPTCHA、授权或余额要求。实验中的实际写入都在本地 Yaci / Anvil 进行，公开桥接使用已有链上历史。上线前仍需用 Kiln 自己的公开测试网钱包完成一笔锁仓到放款，以及当前费率下的 `25 USDCx` 净到账验收。远端在验证时只有 D1–D4 分支，D5 的 Preprod 部署产物尚未发现。

## 复跑

准备一个独立的 D4 checkout，构建其中的 shared、蓝图和 off-chain。用 `D4_CHECKOUT` 指向它。以下命令从此目录执行。

```sh
npm ci
D4_CHECKOUT=/path/to/built-d4 npm test
D4_CHECKOUT=/path/to/built-d4 npm run bridge-history
```

另开一个本地终端运行 Anvil。默认 RPC 使用 `127.0.0.1:18545`，测试只允许本地链 ID 31337 与 Sepolia fork。没有归档权限时可用最新区块，以输出的 `forkBlock` 记录该次运行。

```sh
anvil --fork-url https://ethereum-sepolia-rpc.publicnode.com --chain-id 31337 --accounts 0 --port 18545 --host 127.0.0.1
D4_CHECKOUT=/path/to/built-d4 npm run fork
```

用专用 Yaci devnet 运行以下命令。脚本在本地创建 Settings、Lock 和 Refund，测试资金来自 devnet faucet。

```sh
yaci-devkit up --enable-yaci-store
D4_CHECKOUT=/path/to/built-d4 npm run cardano
# 同时运行上述 Anvil 和 Yaci 时可执行联合实验
D4_CHECKOUT=/path/to/built-d4 npm run local-p0
```

[Circle xReserve API](https://developers.circle.com/openapi/xreserve.yaml) · [Circle DepositIntent 参考](https://developers.circle.com/xreserve/concepts/technical-guide) · [deposit nonce 参考实现](https://github.com/digital-asset/xreserve-deposits/tree/main/deposit-intent-hash)
