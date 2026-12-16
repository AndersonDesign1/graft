import { describe, expect, it } from "vitest";
import { rateIdentity, setRequestPeer } from "./peer";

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
