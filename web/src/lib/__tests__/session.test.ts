import { Keypair } from "@stellar/stellar-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  accountExistsOnSorobanMock,
  fundWithFriendbotMock,
  getUsdcHorizonBalanceMock,
  getUsdcSacBalanceStroopsMock,
  getXlmBalanceMock,
} = vi.hoisted(() => ({
  accountExistsOnSorobanMock: vi.fn(),
  fundWithFriendbotMock: vi.fn(),
  getUsdcHorizonBalanceMock: vi.fn(),
  getUsdcSacBalanceStroopsMock: vi.fn(),
  getXlmBalanceMock: vi.fn(),
}));

vi.mock("../stellar/friendbot", () => ({
  accountExistsOnSoroban: accountExistsOnSorobanMock,
  fundWithFriendbot: fundWithFriendbotMock,
  getUsdcHorizonBalance: getUsdcHorizonBalanceMock,
  getUsdcSacBalanceStroops: getUsdcSacBalanceStroopsMock,
  getXlmBalance: getXlmBalanceMock,
}));

import { getBalances, hasUsdcTrustline } from "../session";

const VALID_CONTRACT_ID = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

describe("lib/session", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("queries SAC balance on Soroban RPC for C... contract addresses without calling Horizon", async () => {
    getUsdcSacBalanceStroopsMock.mockResolvedValueOnce(123_456_789n);

    const res = await getBalances(VALID_CONTRACT_ID);

    expect(res).toEqual({
      xlm: "0",
      usdc: "12.3456789",
      exists: true,
    });
    expect(getUsdcSacBalanceStroopsMock).toHaveBeenCalledWith(VALID_CONTRACT_ID);
    expect(getXlmBalanceMock).not.toHaveBeenCalled();
    expect(getUsdcHorizonBalanceMock).not.toHaveBeenCalled();
    expect(accountExistsOnSorobanMock).not.toHaveBeenCalled();
  });

  it("returns exists=false for C... contract addresses when SAC RPC lookup fails", async () => {
    getUsdcSacBalanceStroopsMock.mockRejectedValueOnce(new Error("RPC unreachable"));

    const res = await getBalances(VALID_CONTRACT_ID);

    expect(res).toEqual({ xlm: "0", usdc: "0", exists: false });
    expect(getXlmBalanceMock).not.toHaveBeenCalled();
    expect(getUsdcHorizonBalanceMock).not.toHaveBeenCalled();
  });

  it("returns exists=false immediately for invalid C... or malformed addresses without hitting Horizon", async () => {
    expect(await getBalances("CINVALIDADDRESS")).toEqual({
      xlm: "0",
      usdc: "0",
      exists: false,
    });
    expect(await getBalances("not-a-stellar-key")).toEqual({
      xlm: "0",
      usdc: "0",
      exists: false,
    });
    expect(getUsdcSacBalanceStroopsMock).not.toHaveBeenCalled();
    expect(getXlmBalanceMock).not.toHaveBeenCalled();
    expect(getUsdcHorizonBalanceMock).not.toHaveBeenCalled();
    expect(accountExistsOnSorobanMock).not.toHaveBeenCalled();
  });

  it("skips Horizon queries when a G... account does not exist on Soroban", async () => {
    const gAddr = Keypair.random().publicKey();
    accountExistsOnSorobanMock.mockResolvedValueOnce(false);

    const res = await getBalances(gAddr);

    expect(res).toEqual({ xlm: "0", usdc: "0", exists: false });
    expect(accountExistsOnSorobanMock).toHaveBeenCalledWith(gAddr);
    expect(getXlmBalanceMock).not.toHaveBeenCalled();
    expect(getUsdcHorizonBalanceMock).not.toHaveBeenCalled();
  });

  it("queries Horizon balances when a G... account exists on Soroban", async () => {
    const gAddr = Keypair.random().publicKey();
    accountExistsOnSorobanMock.mockResolvedValueOnce(true);
    getXlmBalanceMock.mockResolvedValueOnce("9999.9999000");
    getUsdcHorizonBalanceMock.mockResolvedValueOnce("25.5000000");

    const res = await getBalances(gAddr);

    expect(res).toEqual({
      xlm: "9999.9999000",
      usdc: "25.5000000",
      exists: true,
    });
    expect(getXlmBalanceMock).toHaveBeenCalledWith(gAddr);
    expect(getUsdcHorizonBalanceMock).toHaveBeenCalledWith(gAddr);
  });

  it("treats valid C... contracts as having SAC support in hasUsdcTrustline and rejects malformed keys", async () => {
    expect(await hasUsdcTrustline(VALID_CONTRACT_ID)).toBe(true);
    expect(await hasUsdcTrustline("CINVALID")).toBe(false);
    expect(await hasUsdcTrustline("")).toBe(false);
    expect(accountExistsOnSorobanMock).not.toHaveBeenCalled();
  });
});
