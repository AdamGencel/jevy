import type { ResolvedWeb3 } from "../config.js";
import { ConfigError } from "../errors.js";
import { isRecord } from "../guards.js";
import {
  readBoolean,
  readEnum,
  readEnvName,
  readPlainString,
  rejectUnknown,
} from "./read.js";

/** Readers for `web3`: the wallet pack's driver, chain and account. */

const MAINNET_CHAIN_IDS = new Map<number, string>([
  [1, "Ethereum"],
  [10, "Optimism"],
  [56, "BNB Smart Chain"],
  [137, "Polygon"],
  [324, "zkSync"],
  [8453, "Base"],
  [42161, "Arbitrum One"],
  [43114, "Avalanche"],
]);

export function readWeb3(value: unknown): {
  web3: ResolvedWeb3 | null;
  warnings: string[];
} {
  if (value === undefined) return { web3: null, warnings: [] };
  if (!isRecord(value)) throw new ConfigError("web3 must be an object");
  rejectUnknown(
    value,
    ["driver", "chain", "account", "policy", "allowMainnetSigning"],
    "web3",
  );
  const driver =
    value["driver"] === undefined
      ? "mock"
      : readEnum(
          value["driver"],
          ["mock", "extension"] as const,
          "web3.driver",
        );
  const chain = readChain(value["chain"]);
  const account = readAccount(value["account"]);
  const policy =
    value["policy"] === undefined
      ? null
      : readPlainString(value["policy"], "web3.policy");
  const allowMainnetSigning =
    value["allowMainnetSigning"] === undefined
      ? false
      : readBoolean(value["allowMainnetSigning"], "web3.allowMainnetSigning");
  const warnings: string[] = [];
  if (allowMainnetSigning) {
    warnings.push(
      "web3.allowMainnetSigning is true. Mainnet signing stays off unless a later milestone is explicitly configured to honour this flag.",
    );
  }
  if (chain !== null && "id" in chain) {
    const network = MAINNET_CHAIN_IDS.get(chain.id);
    if (network !== undefined && !allowMainnetSigning) {
      warnings.push(
        `web3.chain.id ${String(chain.id)} is ${network} mainnet. allowMainnetSigning is false, so the wallet pack refuses to sign or send on this chain.`,
      );
    }
  }
  return {
    web3: { driver, chain, account, policy, allowMainnetSigning },
    warnings,
  };
}

function readChain(value: unknown): ResolvedWeb3["chain"] {
  if (value === undefined) return null;
  if (!isRecord(value)) throw new ConfigError("web3.chain must be an object");
  const fork = Object.hasOwn(value, "fork");
  const id = Object.hasOwn(value, "id");
  if (fork && id) {
    throw new ConfigError(
      "web3.chain must be either { id, rpcUrlEnv } or { fork }",
    );
  }
  if (fork) {
    rejectUnknown(value, ["fork"], "web3.chain");
    if (!isRecord(value["fork"])) {
      throw new ConfigError("web3.chain.fork must be an object");
    }
    rejectUnknown(value["fork"], ["rpcUrlEnv"], "web3.chain.fork");
    return {
      fork: {
        rpcUrlEnv: readEnvName(
          value["fork"]["rpcUrlEnv"],
          "web3.chain.fork.rpcUrlEnv",
        ),
      },
    };
  }
  rejectUnknown(value, ["id", "rpcUrlEnv"], "web3.chain");
  return {
    id: readChainId(value["id"]),
    rpcUrlEnv: readEnvName(value["rpcUrlEnv"], "web3.chain.rpcUrlEnv"),
  };
}

function readAccount(value: unknown): ResolvedWeb3["account"] {
  if (value === undefined) return null;
  if (!isRecord(value)) throw new ConfigError("web3.account must be an object");
  rejectUnknown(value, ["privateKeyEnv"], "web3.account");
  return {
    privateKeyEnv: readEnvName(
      value["privateKeyEnv"],
      "web3.account.privateKeyEnv",
    ),
  };
}

function readChainId(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new ConfigError("web3.chain.id must be a positive integer");
  }
  return value;
}
