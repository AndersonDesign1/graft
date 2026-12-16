import { describe, expect, it } from "vitest";
import { isPrivateAddress, rateIdentity, setRequestPeer } from "./peer";

function identityOf(address: string | undefined, forwarded?: string, hops = 0): string {
  const request = new Request(
    "http://localhost/",
    forwarded === undefined ? undefined : { headers: { "x-forwarded-for": forwarded } },
  );
  if (address !== undefined) setRequestPeer(request, address);
  return rateIdentity(request, hops);
}

describe("rateIdentity", () => {
  it("shares one identity across an IPv6 /64", () => {
    expect(identityOf("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe(identityOf("2001:db8:1:2::1"));
    expect(identityOf("2001:db8:1:2::1")).not.toBe(identityOf("2001:db8:1:3::1"));
  });

  it("reads a compressed and an expanded form as the same /64", () => {
    expect(identityOf("2001:0db8:0000:0000:1:2:3:4")).toBe(identityOf("2001:db8::9"));
  });

  it("keeps an IPv4 address, and an IPv4-mapped one, whole", () => {
    expect(identityOf("203.0.113.7")).toBe("203.0.113.7");
    expect(identityOf("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });

  it("groups a trusted forwarded IPv6 entry the same way", () => {
    expect(identityOf(undefined, "198.51.100.1, 2001:db8:1:2::5", 1)).toBe(
      identityOf("2001:db8:1:2::9"),
    );
  });

  it("keeps the shared unknown bucket for a caller with no address", () => {
    expect(identityOf(undefined)).toBe("unknown");
  });

  it("returns text that is not an address unchanged", () => {
    expect(identityOf("not-an-address:::")).toBe("not-an-address:::");
  });
});

describe("isPrivateAddress", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.9",
    "169.254.10.10",
    "::1",
    "[::1]",
    "::ffff:10.0.0.4",
    "fd12:3456::1",
    "fe80::1%eth0",
  ])("treats %s as a proxy's address", (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it.each([
    "203.0.113.7",
    "172.15.0.1",
    "172.32.0.1",
    "192.169.0.1",
    "11.0.0.1",
    "2001:db8::1",
    "::ffff:203.0.113.7",
    "999.1.1.1",
    "not-an-address",
    "",
  ])("treats %s as a visitor's address", (address) => {
    expect(isPrivateAddress(address)).toBe(false);
  });
});
