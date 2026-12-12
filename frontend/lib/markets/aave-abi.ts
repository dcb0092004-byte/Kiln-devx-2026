// Aave V3 Pool.getReserveData, from @bgd-labs/aave-address-book's IPool ABI
// (its abis entry has no V3 IPool export).
export const POOL_GET_RESERVE_DATA_ABI = [
  {
    "type": "function",
    "name": "getReserveData",
    "inputs": [
      {
        "name": "asset",
        "type": "address"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "tuple",
        "components": [
          {
            "name": "configuration",
            "type": "tuple",
            "components": [
              {
                "name": "data",
                "type": "uint256"
              }
            ]
          },
          {
            "name": "liquidityIndex",
            "type": "uint128"
          },
          {
            "name": "currentLiquidityRate",
            "type": "uint128"
          },
          {
            "name": "variableBorrowIndex",
            "type": "uint128"
          },
          {
            "name": "currentVariableBorrowRate",
            "type": "uint128"
          },
          {
            "name": "currentStableBorrowRate",
            "type": "uint128"
          },
          {
            "name": "lastUpdateTimestamp",
            "type": "uint40"
          },
          {
            "name": "id",
            "type": "uint16"
          },
          {
            "name": "aTokenAddress",
            "type": "address"
          },
          {
            "name": "stableDebtTokenAddress",
            "type": "address"
          },
          {
            "name": "variableDebtTokenAddress",
            "type": "address"
          },
          {
            "name": "interestRateStrategyAddress",
            "type": "address"
          },
          {
            "name": "accruedToTreasury",
            "type": "uint128"
          },
          {
            "name": "unbacked",
            "type": "uint128"
          },
          {
            "name": "isolationModeTotalDebt",
            "type": "uint128"
          }
        ]
      }
    ],
    "stateMutability": "view"
  }
] as const;
